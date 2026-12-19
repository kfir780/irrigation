// The golden MQTT examples in packages/contract/golden/mqtt/, which the
// contract's zod schemas are tested against too (golden.test.ts). This checks
// that the firmware treats every command as the file says, and builds every
// device payload byte for byte. Run with `pio test -e native` (from firmware/).

#include <device_identity.h>
#include <device_protocol.h>
#include <payloads.h>
#include <tap_controller.h>
#include <unity.h>

#include <cstring>
#include <fstream>
#include <functional>
#include <map>
#include <sstream>
#include <string>
#include <vector>

namespace {

// pio test runs from the firmware folder.
const char* const GOLDEN_DIR = "../packages/contract/golden/mqtt/";

class FakeTimeSource : public TimeSource {
 public:
  int64_t nowUs() const override { return now_; }
  void setSec(int64_t sec) { now_ = sec * 1000 * 1000; }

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

class RecordingPublisher : public Publisher {
 public:
  void publish(const TopicSpec& spec, const char* payload) override {
    topics.emplace_back(spec.topic);
    (void)payload;
  }
  std::vector<std::string> topics;
};

class RecordingLogger : public Logger {
 public:
  void log(const char* line) override { lines.emplace_back(line); }
  std::vector<std::string> lines;
};

std::string readFile(const std::string& name) {
  std::ifstream file(GOLDEN_DIR + name, std::ios::binary);
  std::ostringstream text;
  text << file.rdbuf();
  return text.str();
}

void loadGolden(const std::string& name, JsonDocument& doc) {
  const std::string text = readFile(name);
  TEST_ASSERT_FALSE_MESSAGE(text.empty(), ("cannot read " + std::string(GOLDEN_DIR) + name).c_str());
  TEST_ASSERT_TRUE_MESSAGE(deserializeJson(doc, text) == DeserializationError::Ok, name.c_str());
}

// What the device did, in the words of commands.json.
std::string outcome(const RecordingPublisher& publisher, const RecordingLogger& logger) {
  const std::vector<std::string>& topics = publisher.topics;
  if (topics.empty()) {
    const bool ignored = !logger.lines.empty() && logger.lines[0].rfind("ignored invalid message", 0) == 0;
    return ignored ? "ignored" : "unchanged";
  }
  if (topics.size() == 1 && topics[0] == TOPIC_STATE.topic) {
    return "changed";
  }
  if (topics.size() == 2 && topics[0] == TOPIC_STATE.topic && topics[1] == TOPIC_STATUS.topic) {
    return "report";
  }
  if (topics.size() == 1 && topics[0] == TOPIC_EVENT_REJECTED.topic) {
    // The reason is checked below, from the controller's answer.
    return "rejected";
  }
  return "published " + std::to_string(topics.size()) + " messages";
}

void test_every_golden_command_does_what_the_file_says() {
  JsonDocument doc;
  loadGolden("commands.json", doc);
  const JsonArrayConst commands = doc["commands"].as<JsonArrayConst>();
  TEST_ASSERT_TRUE(commands.size() > 0);

  for (JsonObjectConst command : commands) {
    const std::string name = command["name"].as<const char*>();
    const char* topic = command["topic"].as<const char*>();
    const std::string payload = command["payload"].as<const char*>();
    const std::string expected = command["firmware"].as<const char*>();

    FakeTimeSource time;
    FakeRandom random(1);
    const DeviceIdentity identity(random, time, "POWER_ON");
    TapController taps(time, COMMAND_MAX_DURATION_SEC, true);
    for (JsonVariantConst tapId : command["given"]["open"].as<JsonArrayConst>()) {
      taps.open(tapId.as<int32_t>(), 600);
    }
    if (command["given"]["active"].is<bool>()) {
      taps.setActive(command["given"]["active"].as<bool>());
    }
    RecordingPublisher publisher;
    RecordingLogger logger;
    DeviceProtocol protocol(taps, time, identity, publisher, logger);
    protocol.receive(topic, payload.data(), payload.size());

    std::string actual = outcome(publisher, logger);
    if (actual == "rejected") {
      // The last log line is "command received on <topic>: rejected <REASON>".
      const std::string& line = logger.lines.back();
      actual = line.substr(line.rfind(": ") + 2);
    }
    TEST_ASSERT_EQUAL_STRING_MESSAGE(expected.c_str(), actual.c_str(), name.c_str());
  }
}

// One setup per payload name in device.json: builds what the device would
// publish in that situation.
using Builder = std::function<bool(char*, size_t)>;

bool buildStateWith(uint32_t bootId, const char* resetReason, int64_t uptimeSec, bool active,
                    const std::vector<std::pair<int32_t, uint32_t>>& open, char* out, size_t size) {
  FakeTimeSource time;
  FakeRandom random(bootId);
  const DeviceIdentity identity(random, time, resetReason);
  TapController taps(time, COMMAND_MAX_DURATION_SEC, true);
  time.setSec(uptimeSec);
  for (const auto& tap : open) {
    taps.open(tap.first, tap.second);
  }
  taps.setActive(active);
  return buildState(taps, identity, out, size);
}

const char* const COMMAND_ID = "3f2b8a52-6c1d-4e0f-9a7b-5d4c3b2a1f00";

const std::map<std::string, Builder> BUILDERS = {
    {"state, every tap closed",
     [](char* out, size_t size) { return buildStateWith(0x0a1b2c3d, "POWER_ON", 0, true, {}, out, size); }},
    {"state, taps 2 and 5 open",
     [](char* out, size_t size) {
       return buildStateWith(0x0a1b2c3d, "WATCHDOG", 3600, true, {{2, 90}, {5, 1}}, out, size);
     }},
    {"state, inactive after a brownout",
     [](char* out, size_t size) { return buildStateWith(0xdeadbeef, "BROWNOUT", 12, false, {}, out, size); }},
    {"status online", [](char* out, size_t size) { return buildStatus(true, out, size); }},
    {"status offline (Last Will)", [](char* out, size_t size) { return buildStatus(false, out, size); }},
    {"rejected, unknown tap",
     [](char* out, size_t size) { return buildRejection(COMMAND_ID, RejectionReason::UnknownTap, out, size); }},
    {"rejected, duration too long",
     [](char* out, size_t size) { return buildRejection(COMMAND_ID, RejectionReason::DurationTooLong, out, size); }},
    {"rejected, system inactive",
     [](char* out, size_t size) { return buildRejection(COMMAND_ID, RejectionReason::SystemInactive, out, size); }},
};

void test_builds_every_golden_device_payload_byte_for_byte() {
  JsonDocument doc;
  loadGolden("device.json", doc);
  const JsonArrayConst payloads = doc["payloads"].as<JsonArrayConst>();
  TEST_ASSERT_EQUAL_UINT_MESSAGE(BUILDERS.size(), payloads.size(), "a setup per golden payload, and no other");

  for (JsonObjectConst golden : payloads) {
    const std::string name = golden["name"].as<const char*>();
    const auto builder = BUILDERS.find(name);
    TEST_ASSERT_TRUE_MESSAGE(builder != BUILDERS.end(), ("no setup for " + name).c_str());

    std::string expected;
    serializeJson(golden["payload"], expected);  // Minified, keys in file order.
    char out[MAX_PAYLOAD_LENGTH];
    TEST_ASSERT_TRUE_MESSAGE(builder->second(out, sizeof(out)), name.c_str());
    TEST_ASSERT_EQUAL_STRING_MESSAGE(expected.c_str(), out, name.c_str());
  }
}

}  // namespace

void setUp() {}

void tearDown() {}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_every_golden_command_does_what_the_file_says);
  RUN_TEST(test_builds_every_golden_device_payload_byte_for_byte);
  return UNITY_END();
}
