// Native tests for the serial command parser (lib/logic/serial_command.h),
// used only by env:esp32-serial-commands. Run with `pio test -e native`.

#include <serial_command.h>
#include <unity.h>

#include <string>

namespace {

using Kind = SerialCommand::Kind;

void assertKind(Kind expected, const char* line) {
  TEST_ASSERT_TRUE_MESSAGE(parseSerialCommand(line).kind == expected, line);
}

void test_parses_the_commands_without_arguments() {
  assertKind(Kind::Help, "help");
  assertKind(Kind::State, "state");
  assertKind(Kind::Report, "report");
  assertKind(Kind::ActiveOn, "active on");
  assertKind(Kind::ActiveOff, "active off");
}

void test_parses_open_with_tap_and_seconds() {
  const SerialCommand command = parseSerialCommand("open 1 10");
  TEST_ASSERT_TRUE(command.kind == Kind::Open);
  TEST_ASSERT_EQUAL_INT32(1, command.tapId);
  TEST_ASSERT_EQUAL_UINT32(10, command.durationSec);
}

void test_parses_close_with_tap() {
  const SerialCommand command = parseSerialCommand("close 6");
  TEST_ASSERT_TRUE(command.kind == Kind::Close);
  TEST_ASSERT_EQUAL_INT32(6, command.tapId);
}

void test_ignores_extra_spaces_and_tabs() {
  const SerialCommand command = parseSerialCommand("  open\t2   30 ");
  TEST_ASSERT_TRUE(command.kind == Kind::Open);
  TEST_ASSERT_EQUAL_INT32(2, command.tapId);
  TEST_ASSERT_EQUAL_UINT32(30, command.durationSec);
}

// Unknown taps, long durations and 0 s are passed on, so the protocol layer
// rejects or ignores them exactly like an MQTT command.
void test_passes_unknown_taps_and_long_durations_to_the_controller() {
  const SerialCommand main = parseSerialCommand("open 7 10");
  TEST_ASSERT_TRUE(main.kind == Kind::Open);
  TEST_ASSERT_EQUAL_INT32(7, main.tapId);

  const SerialCommand negative = parseSerialCommand("close -1");
  TEST_ASSERT_TRUE(negative.kind == Kind::Close);
  TEST_ASSERT_EQUAL_INT32(-1, negative.tapId);

  const SerialCommand tooLong = parseSerialCommand("open 1 99999");
  TEST_ASSERT_TRUE(tooLong.kind == Kind::Open);
  TEST_ASSERT_EQUAL_UINT32(99999, tooLong.durationSec);
}

void test_rejects_unknown_or_malformed_commands() {
  const char* invalid[] = {
      "",          "   ",           "opne 1 10",   "open",          "open 1",      "open 1 10 5",
      "open x 10", "open 1 ten",    "open 1 -5",   "open 1 1.5",    "close",       "close 1 2",
      "active",    "active maybe",  "help me",     "report 1",     "OPEN 1 10",     "open 1 4294967296",
      "close 2147483648",           "open - 10",
  };
  for (const char* line : invalid) {
    assertKind(Kind::Invalid, line);
  }
}

void test_accepts_the_number_limits() {
  TEST_ASSERT_EQUAL_UINT32(4294967295U, parseSerialCommand("open 1 4294967295").durationSec);
  TEST_ASSERT_EQUAL_INT32(INT32_MIN, parseSerialCommand("close -2147483648").tapId);
}

void test_rejects_a_line_over_64_characters() {
  assertKind(Kind::Invalid, "open 1 1                                                          0");
}

void test_parses_a_raw_mqtt_message_with_a_short_or_full_topic() {
  const char* line = R"(cmd/tap {"commandId":"x","action":"close","tapId":1})";
  const SerialCommand shortTopic = parseSerialCommand(line);
  TEST_ASSERT_TRUE(shortTopic.kind == Kind::Mqtt);
  TEST_ASSERT_EQUAL_STRING("irrigation/cmd/tap", shortTopic.topic);
  TEST_ASSERT_EQUAL_STRING(R"({"commandId":"x","action":"close","tapId":1})", line + shortTopic.payloadOffset);

  const char* full = "  irrigation/cmd/report \t {\"a\": 1}";
  const SerialCommand fullTopic = parseSerialCommand(full);
  TEST_ASSERT_TRUE(fullTopic.kind == Kind::Mqtt);
  TEST_ASSERT_EQUAL_STRING("irrigation/cmd/report", fullTopic.topic);
  TEST_ASSERT_EQUAL_STRING("{\"a\": 1}", full + fullTopic.payloadOffset);
}

// The protocol layer logs and ignores what is wrong with it, like on MQTT.
void test_passes_any_raw_payload_and_topic_on() {
  const char* empty = "cmd/active";
  const SerialCommand noPayload = parseSerialCommand(empty);
  TEST_ASSERT_TRUE(noPayload.kind == Kind::Mqtt);
  TEST_ASSERT_EQUAL_STRING("", empty + noPayload.payloadOffset);

  TEST_ASSERT_EQUAL_STRING("irrigation/cmd/other", parseSerialCommand("cmd/other not json").topic);

  // Longer than any command shortcut may be.
  const std::string longPayload = "cmd/report " + std::string(300, 'x');
  TEST_ASSERT_TRUE(parseSerialCommand(longPayload.c_str()).kind == Kind::Mqtt);
}

void test_rejects_a_raw_topic_over_64_characters() {
  const std::string topic = "cmd/" + std::string(50, 't');  // 65 with irrigation/.
  assertKind(Kind::Invalid, (topic + " {}").c_str());
  assertKind(Kind::Mqtt, ("cmd/" + std::string(49, 't') + " {}").c_str());
}

void test_turns_shortcuts_into_mqtt_messages_with_a_uuid() {
  char payload[200];
  const TopicSpec* topic = shortcutMessage(parseSerialCommand("open 1 10"), 7, payload, sizeof(payload));
  TEST_ASSERT_EQUAL_STRING("irrigation/cmd/tap", topic->topic);
  TEST_ASSERT_EQUAL_STRING(
      R"({"commandId":"00000000-0000-4000-8000-000000000007","action":"open","tapId":1,"durationSec":10})",
      payload);

  topic = shortcutMessage(parseSerialCommand("close -1"), 8, payload, sizeof(payload));
  TEST_ASSERT_EQUAL_STRING("irrigation/cmd/tap", topic->topic);
  TEST_ASSERT_EQUAL_STRING(R"({"commandId":"00000000-0000-4000-8000-000000000008","action":"close","tapId":-1})",
                           payload);

  topic = shortcutMessage(parseSerialCommand("active off"), 9, payload, sizeof(payload));
  TEST_ASSERT_EQUAL_STRING("irrigation/cmd/active", topic->topic);
  TEST_ASSERT_EQUAL_STRING(R"({"commandId":"00000000-0000-4000-8000-000000000009","active":false})", payload);

  topic = shortcutMessage(parseSerialCommand("report"), 0xffffffff, payload, sizeof(payload));
  TEST_ASSERT_EQUAL_STRING("irrigation/cmd/report", topic->topic);
  TEST_ASSERT_EQUAL_STRING(R"({"commandId":"00000000-0000-4000-8000-0000ffffffff"})", payload);
}

void test_has_no_mqtt_message_for_terminal_commands() {
  char payload[200];
  TEST_ASSERT_NULL(shortcutMessage(parseSerialCommand("help"), 1, payload, sizeof(payload)));
  TEST_ASSERT_NULL(shortcutMessage(parseSerialCommand("state"), 1, payload, sizeof(payload)));
  TEST_ASSERT_NULL(shortcutMessage(parseSerialCommand("cmd/tap {}"), 1, payload, sizeof(payload)));
  TEST_ASSERT_NULL(shortcutMessage(parseSerialCommand("nonsense"), 1, payload, sizeof(payload)));
}

void test_line_buffer_returns_a_line_at_newline_or_carriage_return() {
  LineBuffer<64> buffer;
  for (const char c : "open 1 10") {
    if (c != '\0') {
      TEST_ASSERT_TRUE(buffer.push(c) == LineBuffer<64>::Result::Pending);
    }
  }
  TEST_ASSERT_TRUE(buffer.push('\r') == LineBuffer<64>::Result::Line);
  TEST_ASSERT_EQUAL_STRING("open 1 10", buffer.line());
  // "\r\n": the "\n" ends an empty line, which is skipped.
  TEST_ASSERT_TRUE(buffer.push('\n') == LineBuffer<64>::Result::Pending);

  buffer.push('s');
  TEST_ASSERT_TRUE(buffer.push('\n') == LineBuffer<64>::Result::Line);
  TEST_ASSERT_EQUAL_STRING("s", buffer.line());
}

void test_line_buffer_drops_a_line_that_is_too_long() {
  LineBuffer<4> buffer;
  for (const char c : "toolong") {
    if (c != '\0') {
      TEST_ASSERT_TRUE(buffer.push(c) == LineBuffer<4>::Result::Pending);
    }
  }
  TEST_ASSERT_TRUE(buffer.push('\n') == LineBuffer<4>::Result::TooLong);
  // The next line is read normally.
  buffer.push('o');
  buffer.push('k');
  TEST_ASSERT_TRUE(buffer.push('\n') == LineBuffer<4>::Result::Line);
  TEST_ASSERT_EQUAL_STRING("ok", buffer.line());
}

}  // namespace

void setUp() {}
void tearDown() {}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_parses_the_commands_without_arguments);
  RUN_TEST(test_parses_open_with_tap_and_seconds);
  RUN_TEST(test_parses_close_with_tap);
  RUN_TEST(test_ignores_extra_spaces_and_tabs);
  RUN_TEST(test_passes_unknown_taps_and_long_durations_to_the_controller);
  RUN_TEST(test_rejects_unknown_or_malformed_commands);
  RUN_TEST(test_accepts_the_number_limits);
  RUN_TEST(test_rejects_a_line_over_64_characters);
  RUN_TEST(test_parses_a_raw_mqtt_message_with_a_short_or_full_topic);
  RUN_TEST(test_passes_any_raw_payload_and_topic_on);
  RUN_TEST(test_rejects_a_raw_topic_over_64_characters);
  RUN_TEST(test_turns_shortcuts_into_mqtt_messages_with_a_uuid);
  RUN_TEST(test_has_no_mqtt_message_for_terminal_commands);
  RUN_TEST(test_line_buffer_returns_a_line_at_newline_or_carriage_return);
  RUN_TEST(test_line_buffer_drops_a_line_that_is_too_long);
  return UNITY_END();
}
