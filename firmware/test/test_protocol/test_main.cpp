// Native tests for the MQTT protocol layer (lib/protocol) and the device
// identity and state report timer (lib/logic). Ported from
// apps/simulator/src/messages.test.ts, which tests the same behaviour
// (DESIGN.md §3, §4) in TypeScript. Run with `pio test -e native`.

#include <device_identity.h>
#include <device_protocol.h>
#include <payloads.h>
#include <serial_command.h>
#include <state_report_timer.h>
#include <tap_controller.h>
#include <unity.h>

#include <cstring>
#include <string>
#include <vector>

namespace {

class FakeTimeSource : public TimeSource {
 public:
  int64_t nowUs() const override { return now_; }
  void setMs(int64_t ms) { now_ = ms * 1000; }

 private:
  int64_t now_ = 0;
};

class FakeRandom : public RandomSource {
 public:
  explicit FakeRandom(uint32_t value) : value_(value) {}
  uint32_t next() override { return value_; }

 private:
  uint32_t value_;
};

struct Published {
  std::string topic;
  std::string payload;
};

class RecordingPublisher : public Publisher {
 public:
  void publish(const TopicSpec& spec, const char* payload) override { published.push_back({spec.topic, payload}); }
  std::vector<Published> published;
};

class RecordingLogger : public Logger {
 public:
  void log(const char* line) override { lines.emplace_back(line); }
  std::vector<std::string> lines;
};

const char* const COMMAND_ID = "3f2b8a52-6c1d-4e0f-9a7b-5d4c3b2a1f00";

FakeTimeSource* fakeTime = nullptr;
FakeRandom* random = nullptr;
DeviceIdentity* identity = nullptr;
TapController* taps = nullptr;
RecordingPublisher* publisher = nullptr;
RecordingLogger* logger = nullptr;
DeviceProtocol* protocol = nullptr;

void tearDownProtocol() {
  delete protocol;
  delete logger;
  delete publisher;
  delete taps;
  delete identity;
  delete random;
  delete fakeTime;
}

// Like the simulator's beforeEach: time 0, active, every tap closed.
void setUpProtocol() {
  fakeTime = new FakeTimeSource();
  random = new FakeRandom(0x0a1b2c3d);
  identity = new DeviceIdentity(*random, *fakeTime, "POWER_ON");
  taps = new TapController(*fakeTime, COMMAND_MAX_DURATION_SEC, true);
  publisher = new RecordingPublisher();
  logger = new RecordingLogger();
  protocol = new DeviceProtocol(*taps, *fakeTime, *identity, *publisher, *logger);
}

void receive(const TopicSpec& spec, const std::string& payload) {
  protocol->receive(spec.topic, payload.data(), payload.size());
}

std::string openCommand(int tapId, long long durationSec) {
  return std::string(R"({"commandId":")") + COMMAND_ID + R"(","action":"open","tapId":)" + std::to_string(tapId) +
         R"(,"durationSec":)" + std::to_string(durationSec) + "}";
}

std::string closeCommand(int tapId) {
  return std::string(R"({"commandId":")") + COMMAND_ID + R"(","action":"close","tapId":)" + std::to_string(tapId) +
         "}";
}

std::string activeCommand(bool active) {
  return std::string(R"({"commandId":")") + COMMAND_ID + R"(","active":)" + (active ? "true" : "false") + "}";
}

std::string reportCommand() { return std::string(R"({"commandId":")") + COMMAND_ID + R"("})"; }

// The expected state payload. `remaining` has one entry per tap: -1 when
// closed, otherwise its remainingSec.
std::string state(bool active, std::vector<long> remaining, unsigned uptimeSec) {
  remaining.resize(ZONE_TAP_COUNT, -1);
  std::string json = std::string(R"({"bootId":"0a1b2c3d","uptimeSec":)") + std::to_string(uptimeSec) +
                     R"(,"resetReason":"POWER_ON","active":)" + (active ? "true" : "false") + R"(,"taps":[)";
  for (int tapId = 1; tapId <= ZONE_TAP_COUNT; ++tapId) {
    const long left = remaining[tapId - 1];
    json += std::string(tapId > 1 ? "," : "") + R"({"tapId":)" + std::to_string(tapId) + R"(,"open":)" +
            (left < 0 ? "false}" : "true,\"remainingSec\":" + std::to_string(left) + "}");
  }
  return json + "]}";
}

void assertPublished(size_t index, const char* topic, const std::string& payload) {
  TEST_ASSERT_TRUE_MESSAGE(index < publisher->published.size(), "missing publish");
  TEST_ASSERT_EQUAL_STRING(topic, publisher->published[index].topic.c_str());
  TEST_ASSERT_EQUAL_STRING(payload.c_str(), publisher->published[index].payload.c_str());
}

void assertPublishedCount(size_t count) { TEST_ASSERT_EQUAL_UINT(count, publisher->published.size()); }

void assertState(size_t index, bool active, std::vector<long> remaining) {
  assertPublished(index, "irrigation/state", state(active, remaining, identity->uptimeSec()));
}

void tickEvery200MsUntil(int64_t endMs) {
  for (int64_t ms = 0; ms <= endMs; ms += 200) {
    fakeTime->setMs(ms);
    protocol->tick();
  }
}

// identity

void test_boot_id_is_8_lowercase_hex_digits() {
  FakeRandom small(0x2a);
  TEST_ASSERT_EQUAL_STRING("0000002a", DeviceIdentity(small, *fakeTime, "OTHER").bootId());
  FakeRandom large(0xDEADBEEF);
  TEST_ASSERT_EQUAL_STRING("deadbeef", DeviceIdentity(large, *fakeTime, "OTHER").bootId());
}

void test_uptime_is_whole_seconds_since_boot() {
  fakeTime->setMs(61900);
  TEST_ASSERT_EQUAL_UINT32(61, identity->uptimeSec());
  TEST_ASSERT_EQUAL_STRING("POWER_ON", identity->resetReason());
}

// state report timer

void test_report_timer_uses_30_seconds_while_open_and_60_while_closed() {
  StateReportTimer timer;
  timer.markPublished(10LL * 1000 * 1000);
  TEST_ASSERT_FALSE(timer.isDue(40LL * 1000 * 1000 - 1, true));
  TEST_ASSERT_TRUE(timer.isDue(40LL * 1000 * 1000, true));
  TEST_ASSERT_FALSE(timer.isDue(70LL * 1000 * 1000 - 1, false));
  TEST_ASSERT_TRUE(timer.isDue(70LL * 1000 * 1000, false));
}

// protocol

void test_subscribes_to_the_command_topics() {
  TEST_ASSERT_EQUAL_UINT(3, sizeof(COMMAND_TOPICS) / sizeof(COMMAND_TOPICS[0]));
  TEST_ASSERT_EQUAL_STRING("irrigation/cmd/tap", COMMAND_TOPICS[0].topic);
  TEST_ASSERT_EQUAL_STRING("irrigation/cmd/active", COMMAND_TOPICS[1].topic);
  TEST_ASSERT_EQUAL_STRING("irrigation/cmd/report", COMMAND_TOPICS[2].topic);
}

void test_announces_its_state_and_that_it_is_online() {
  protocol->announce();
  assertPublishedCount(2);
  assertState(0, true, {});
  assertPublished(1, "irrigation/status", R"({"online":true})");
}

void test_publishes_the_full_state_after_open_and_close() {
  receive(TOPIC_CMD_TAP, openCommand(2, 60));
  receive(TOPIC_CMD_TAP, closeCommand(2));
  assertPublishedCount(2);
  assertState(0, true, {-1, 60});
  assertState(1, true, {});
}

void test_publishes_the_state_when_the_mode_changes() {
  receive(TOPIC_CMD_ACTIVE, activeCommand(false));
  assertPublishedCount(1);
  assertState(0, false, {});
}

void test_publishes_nothing_when_nothing_changed() {
  receive(TOPIC_CMD_TAP, closeCommand(1));
  receive(TOPIC_CMD_ACTIVE, activeCommand(true));
  assertPublishedCount(0);
}

void assertOnlyRejection(const std::string& command, const char* reason) {
  receive(TOPIC_CMD_TAP, command);
  assertPublishedCount(1);
  assertPublished(0, "irrigation/event/rejected",
                  std::string(R"({"commandId":")") + COMMAND_ID + R"(","reason":")" + reason + R"("})");
}

void test_publishes_only_the_rejection_for_unknown_tap() { assertOnlyRejection(openCommand(7, 60), "UNKNOWN_TAP"); }

void test_publishes_only_the_rejection_for_duration_too_long() {
  assertOnlyRejection(openCommand(1, COMMAND_MAX_DURATION_SEC + 1), "DURATION_TOO_LONG");
}

void test_publishes_only_the_rejection_while_inactive() {
  taps->setActive(false);
  assertOnlyRejection(openCommand(1, 60), "SYSTEM_INACTIVE");
}

// Larger than int32_t or uint32_t: still unknown / too long, not invalid.
void test_rejects_huge_tap_ids_and_durations_instead_of_ignoring_them() {
  assertOnlyRejection(openCommand(1, 1LL << 40), "DURATION_TOO_LONG");
  publisher->published.clear();
  receive(TOPIC_CMD_TAP, std::string(R"({"commandId":")") + COMMAND_ID +
                             R"(","action":"close","tapId":9007199254740991})");
  assertPublishedCount(1);
  TEST_ASSERT_TRUE(publisher->published[0].payload.find("UNKNOWN_TAP") != std::string::npos);
}

void test_echoes_the_command_id_as_received() {
  receive(TOPIC_CMD_TAP, R"({"commandId":"3F2B8A52-6C1D-4E0F-9A7B-5D4C3B2A1F00","action":"open","tapId":7,"durationSec":60})");
  assertPublished(0, "irrigation/event/rejected",
                  R"({"commandId":"3F2B8A52-6C1D-4E0F-9A7B-5D4C3B2A1F00","reason":"UNKNOWN_TAP"})");
}

void test_ignores_unknown_fields() {
  receive(TOPIC_CMD_TAP, std::string(R"({"commandId":")") + COMMAND_ID +
                             R"(","action":"open","tapId":1,"durationSec":60,"extra":{"a":[1,2]}})");
  assertPublishedCount(1);
  assertState(0, true, {60});
}

// JSON.parse() reads 10.0 and 1e2 as integers, so the contract accepts them.
void test_accepts_whole_numbers_written_as_decimals() {
  receive(TOPIC_CMD_TAP, std::string(R"({"commandId":")") + COMMAND_ID +
                             R"(","action":"open","tapId":1.0,"durationSec":1e2})");
  assertPublishedCount(1);
  assertState(0, true, {100});
}

struct IgnoredCase {
  const char* name;
  const char* topic;
  std::string payload;
};

void test_logs_and_ignores_invalid_messages() {
  const std::string id = COMMAND_ID;
  const std::string head = R"({"commandId":")" + id + R"(",)";
  const IgnoredCase cases[] = {
      {"text that is not JSON", TOPIC_CMD_TAP.topic, "open!"},
      {"an empty message", TOPIC_CMD_ACTIVE.topic, ""},
      {"an open without a duration", TOPIC_CMD_TAP.topic, head + R"("action":"open","tapId":1})"},
      {"an open for 0 seconds", TOPIC_CMD_TAP.topic, openCommand(1, 0)},
      {"a negative duration", TOPIC_CMD_TAP.topic, openCommand(1, -5)},
      {"a tap command without an action", TOPIC_CMD_TAP.topic, head + R"("tapId":1,"durationSec":60})"},
      {"an unknown action", TOPIC_CMD_TAP.topic, head + R"("action":"toggle","tapId":1})"},
      {"a report without a commandId", TOPIC_CMD_REPORT.topic, "{}"},
      {"another topic", "irrigation/other", head + R"("tapId":1})"},
      {"a commandId that is not a UUID", TOPIC_CMD_TAP.topic,
       R"({"commandId":"a1","action":"open","tapId":1,"durationSec":10})"},
      {"a UUID with version 0", TOPIC_CMD_REPORT.topic, R"({"commandId":"3f2b8a52-6c1d-0e0f-9a7b-5d4c3b2a1f00"})"},
      {"a commandId that is a number", TOPIC_CMD_REPORT.topic, R"({"commandId":5})"},
      {"tap 0", TOPIC_CMD_TAP.topic, closeCommand(0)},
      {"a negative tap", TOPIC_CMD_TAP.topic, closeCommand(-1)},
      {"a tap id that is a string", TOPIC_CMD_TAP.topic, head + R"("action":"close","tapId":"1"})"},
      {"a duration that is not whole", TOPIC_CMD_TAP.topic, head + R"("action":"open","tapId":1,"durationSec":1.5})"},
      {"a duration that is not a safe integer", TOPIC_CMD_TAP.topic,
       head + R"("action":"open","tapId":1,"durationSec":1e20})"},
      {"active that is not a boolean", TOPIC_CMD_ACTIVE.topic, head + R"("active":"yes"})"},
      {"a JSON array", TOPIC_CMD_REPORT.topic, "[1,2]"},
      {"text after the JSON", TOPIC_CMD_REPORT.topic, reportCommand() + " x"},
      {"a message over 512 bytes", TOPIC_CMD_REPORT.topic, head + R"("pad":")" + std::string(500, 'x') + R"("})"},
  };
  for (const IgnoredCase& ignored : cases) {
    tearDownProtocol();
    setUpProtocol();
    protocol->receive(ignored.topic, ignored.payload.data(), ignored.payload.size());
    TEST_ASSERT_EQUAL_UINT_MESSAGE(0, publisher->published.size(), ignored.name);
    TEST_ASSERT_EQUAL_UINT_MESSAGE(1, logger->lines.size(), ignored.name);
    TEST_ASSERT_TRUE_MESSAGE(logger->lines[0].rfind("ignored invalid message on ", 0) == 0, ignored.name);
    TEST_ASSERT_FALSE_MESSAGE(taps->anyOpen(), ignored.name);
  }
}

void test_logs_what_it_ignored_cut_to_120_bytes() {
  const std::string payload(300, 'x');
  protocol->receive("irrigation/cmd/tap", payload.data(), payload.size());
  const std::string expected = "ignored invalid message on irrigation/cmd/tap (300 bytes): " + std::string(120, 'x') + "...";
  TEST_ASSERT_EQUAL_STRING(expected.c_str(), logger->lines[0].c_str());
}

void test_answers_a_report_command_at_once_with_the_current_time_left() {
  receive(TOPIC_CMD_TAP, openCommand(1, 600));
  publisher->published.clear();
  fakeTime->setMs(10000);
  receive(TOPIC_CMD_REPORT, reportCommand());
  assertPublishedCount(2);
  assertState(0, true, {590});
  assertPublished(1, "irrigation/status", R"({"online":true})");
}

void test_answers_a_report_command_also_when_every_tap_is_closed() {
  receive(TOPIC_CMD_REPORT, reportCommand());
  assertPublishedCount(2);
  assertState(0, true, {});
  assertPublished(1, "irrigation/status", R"({"online":true})");
}

void test_publishes_the_state_every_30_seconds_while_a_tap_is_open() {
  receive(TOPIC_CMD_TAP, openCommand(1, 600));
  publisher->published.clear();
  tickEvery200MsUntil(60000);
  assertPublishedCount(2);
  TEST_ASSERT_EQUAL_STRING(state(true, {570}, 30).c_str(), publisher->published[0].payload.c_str());
  TEST_ASSERT_EQUAL_STRING(state(true, {540}, 60).c_str(), publisher->published[1].payload.c_str());
}

void test_counts_the_30_seconds_from_the_last_state_it_published() {
  receive(TOPIC_CMD_TAP, openCommand(1, 600));
  fakeTime->setMs(20000);
  receive(TOPIC_CMD_REPORT, reportCommand());
  publisher->published.clear();
  fakeTime->setMs(49999);
  protocol->tick();
  assertPublishedCount(0);
  fakeTime->setMs(50000);
  protocol->tick();
  assertPublishedCount(1);
}

void test_publishes_the_state_every_60_seconds_while_every_tap_is_closed() {
  protocol->announce();
  publisher->published.clear();
  tickEvery200MsUntil(130000);
  assertPublishedCount(2);  // At 60 and 120 seconds.
  TEST_ASSERT_EQUAL_STRING(state(true, {}, 60).c_str(), publisher->published[0].payload.c_str());
  TEST_ASSERT_EQUAL_STRING(state(true, {}, 120).c_str(), publisher->published[1].payload.c_str());
}

void test_counts_the_60_seconds_from_the_last_state_it_published() {
  fakeTime->setMs(40000);
  receive(TOPIC_CMD_REPORT, reportCommand());
  publisher->published.clear();
  fakeTime->setMs(99999);
  protocol->tick();
  assertPublishedCount(0);
  fakeTime->setMs(100000);
  protocol->tick();
  assertPublishedCount(1);
}

void test_goes_from_60_to_30_seconds_when_a_tap_opens() {
  protocol->announce();
  fakeTime->setMs(50000);
  receive(TOPIC_CMD_TAP, openCommand(1, 600));
  publisher->published.clear();
  fakeTime->setMs(79999);
  protocol->tick();
  assertPublishedCount(0);
  fakeTime->setMs(80000);
  protocol->tick();
  assertPublishedCount(1);
}

void test_goes_back_to_60_seconds_once_every_tap_is_closed() {
  receive(TOPIC_CMD_TAP, openCommand(1, 600));
  fakeTime->setMs(10000);
  receive(TOPIC_CMD_TAP, closeCommand(1));
  publisher->published.clear();
  fakeTime->setMs(69999);
  protocol->tick();
  assertPublishedCount(0);
  fakeTime->setMs(70000);
  protocol->tick();
  assertPublishedCount(1);
}

void test_publishes_the_state_when_a_tap_closes_by_itself_and_only_then() {
  receive(TOPIC_CMD_TAP, openCommand(1, 60));
  fakeTime->setMs(59000);
  protocol->tick();  // The regular report: still open.
  publisher->published.clear();
  fakeTime->setMs(59999);
  protocol->tick();
  assertPublishedCount(0);
  fakeTime->setMs(60000);
  protocol->tick();
  protocol->tick();
  assertPublishedCount(1);
  assertState(0, true, {});
  TEST_ASSERT_EQUAL_STRING("time is up, tap closed", logger->lines.back().c_str());
}

// main.cpp prints the state line when it does.
void test_tick_says_whether_a_tap_closed() {
  receive(TOPIC_CMD_TAP, openCommand(1, 60));
  fakeTime->setMs(30000);
  publisher->published.clear();
  TEST_ASSERT_FALSE(protocol->tick());  // Publishes the regular report only.
  assertPublishedCount(1);
  fakeTime->setMs(60000);
  TEST_ASSERT_TRUE(protocol->tick());
  TEST_ASSERT_FALSE(protocol->tick());
}

// The serial build's shortcuts go through the protocol like MQTT commands.
void test_accepts_the_serial_shortcut_messages() {
  const char* lines[] = {"open 1 10", "close 1", "active off", "report"};
  for (uint32_t i = 0; i < 4; ++i) {
    char payload[MAX_COMMAND_LENGTH];
    const TopicSpec* topic = shortcutMessage(parseSerialCommand(lines[i]), i + 1, payload, sizeof(payload));
    protocol->receive(topic->topic, payload, std::strlen(payload));
  }
  // open, close, active off: a state each; report: state and status.
  assertPublishedCount(5);
  assertState(0, true, {10});
  assertState(1, true, {});
  assertState(2, false, {});
  assertPublished(4, "irrigation/status", R"({"online":true})");
}

// payloads

void test_the_largest_state_fits_the_payload_buffer() {
  fakeTime->setMs(4000000000000LL);  // About 126 years of uptime: more digits than ever needed.
  for (int32_t tapId = 1; tapId <= ZONE_TAP_COUNT; ++tapId) {
    taps->open(tapId, COMMAND_MAX_DURATION_SEC);
  }
  char out[MAX_PAYLOAD_LENGTH];
  TEST_ASSERT_TRUE(buildState(*taps, *identity, out, sizeof(out)));
  // 362 bytes today: room for about 150 more before the buffer must grow.
  TEST_ASSERT_LESS_THAN_UINT(MAX_PAYLOAD_LENGTH - 100, std::strlen(out));
}

void test_does_not_cut_off_a_payload_that_does_not_fit() {
  char small[10] = "unchanged";
  TEST_ASSERT_FALSE(buildState(*taps, *identity, small, sizeof(small)));
  TEST_ASSERT_EQUAL_STRING("unchanged", small);
}

void test_builds_status_and_rejection() {
  char out[MAX_PAYLOAD_LENGTH];
  TEST_ASSERT_TRUE(buildStatus(false, out, sizeof(out)));
  TEST_ASSERT_EQUAL_STRING(R"({"online":false})", out);
  TEST_ASSERT_TRUE(buildRejection(COMMAND_ID, RejectionReason::SystemInactive, out, sizeof(out)));
  TEST_ASSERT_EQUAL_STRING(R"({"commandId":"3f2b8a52-6c1d-4e0f-9a7b-5d4c3b2a1f00","reason":"SYSTEM_INACTIVE"})", out);
}

void test_accepts_the_nil_and_max_uuids_like_zod() {
  TEST_ASSERT_TRUE(isUuid("00000000-0000-0000-0000-000000000000"));
  TEST_ASSERT_TRUE(isUuid("ffffffff-ffff-ffff-ffff-ffffffffffff"));
  TEST_ASSERT_FALSE(isUuid("FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF"));
  TEST_ASSERT_FALSE(isUuid("3f2b8a52-6c1d-4e0f-7a7b-5d4c3b2a1f00"));  // Variant 7.
  TEST_ASSERT_FALSE(isUuid("3f2b8a52-6c1d-4e0f-9a7b-5d4c3b2a1f0"));   // Too short.
  TEST_ASSERT_FALSE(isUuid("3f2b8a52x6c1d-4e0f-9a7b-5d4c3b2a1f00"));  // No dash.
}

}  // namespace

void setUp() { setUpProtocol(); }

void tearDown() { tearDownProtocol(); }

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_boot_id_is_8_lowercase_hex_digits);
  RUN_TEST(test_uptime_is_whole_seconds_since_boot);
  RUN_TEST(test_report_timer_uses_30_seconds_while_open_and_60_while_closed);
  RUN_TEST(test_subscribes_to_the_command_topics);
  RUN_TEST(test_announces_its_state_and_that_it_is_online);
  RUN_TEST(test_publishes_the_full_state_after_open_and_close);
  RUN_TEST(test_publishes_the_state_when_the_mode_changes);
  RUN_TEST(test_publishes_nothing_when_nothing_changed);
  RUN_TEST(test_publishes_only_the_rejection_for_unknown_tap);
  RUN_TEST(test_publishes_only_the_rejection_for_duration_too_long);
  RUN_TEST(test_publishes_only_the_rejection_while_inactive);
  RUN_TEST(test_rejects_huge_tap_ids_and_durations_instead_of_ignoring_them);
  RUN_TEST(test_echoes_the_command_id_as_received);
  RUN_TEST(test_ignores_unknown_fields);
  RUN_TEST(test_accepts_whole_numbers_written_as_decimals);
  RUN_TEST(test_logs_and_ignores_invalid_messages);
  RUN_TEST(test_logs_what_it_ignored_cut_to_120_bytes);
  RUN_TEST(test_answers_a_report_command_at_once_with_the_current_time_left);
  RUN_TEST(test_answers_a_report_command_also_when_every_tap_is_closed);
  RUN_TEST(test_publishes_the_state_every_30_seconds_while_a_tap_is_open);
  RUN_TEST(test_counts_the_30_seconds_from_the_last_state_it_published);
  RUN_TEST(test_publishes_the_state_every_60_seconds_while_every_tap_is_closed);
  RUN_TEST(test_counts_the_60_seconds_from_the_last_state_it_published);
  RUN_TEST(test_goes_from_60_to_30_seconds_when_a_tap_opens);
  RUN_TEST(test_goes_back_to_60_seconds_once_every_tap_is_closed);
  RUN_TEST(test_publishes_the_state_when_a_tap_closes_by_itself_and_only_then);
  RUN_TEST(test_tick_says_whether_a_tap_closed);
  RUN_TEST(test_accepts_the_serial_shortcut_messages);
  RUN_TEST(test_the_largest_state_fits_the_payload_buffer);
  RUN_TEST(test_does_not_cut_off_a_payload_that_does_not_fit);
  RUN_TEST(test_builds_status_and_rejection);
  RUN_TEST(test_accepts_the_nil_and_max_uuids_like_zod);
  return UNITY_END();
}
