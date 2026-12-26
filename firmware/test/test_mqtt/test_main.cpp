// Native tests for the MQTT link's pure parts: the queue items
// (lib/logic/mqtt_items.h), the reconnect policy (mqtt_reconnect_policy.h)
// and the active flag in flash (active_flag_store.h). Run with
// `pio test -e native`.

#include <active_flag_store.h>
#include <mqtt_items.h>
#include <mqtt_reconnect_policy.h>
#include <unity.h>

#include <cstring>
#include <string>

namespace {

using Action = MqttReconnectPolicy::Action;
constexpr int64_t SEC = 1000 * 1000;

// items

void test_classifies_whole_too_long_and_fragmented_messages() {
  TEST_ASSERT_TRUE(classifyData(0, 100, 100) == DataChunk::Whole);
  TEST_ASSERT_TRUE(classifyData(0, 512, 512) == DataChunk::Whole);
  TEST_ASSERT_TRUE(classifyData(0, 513, 513) == DataChunk::TooLong);
  TEST_ASSERT_TRUE(classifyData(0, 900, 2000) == DataChunk::TooLong);  // Split by esp-mqtt.
  TEST_ASSERT_TRUE(classifyData(900, 900, 2000) == DataChunk::LaterFragment);
}

void test_copies_a_message_with_its_full_length() {
  const char* topic = "irrigation/cmd/report";
  const InboundItem item = messageItem(3, topic, static_cast<int>(std::strlen(topic)), "{\"a\":1}x", 7, 7);
  TEST_ASSERT_TRUE(item.kind == InboundItem::Kind::Message);
  TEST_ASSERT_EQUAL_UINT32(3, item.generation);
  TEST_ASSERT_EQUAL_STRING(topic, item.topic);
  TEST_ASSERT_EQUAL_UINT32(7, item.length);
  TEST_ASSERT_EQUAL_MEMORY("{\"a\":1}", item.payload, 7);
}

// The protocol gets the full length, so it logs and ignores the message, and
// the bytes it logs (at most 120) are really there.
void test_keeps_the_start_of_a_too_long_message() {
  const std::string data(900, 'x');
  const InboundItem item = messageItem(1, "irrigation/cmd/tap", 18, data.data(), 900, 2000);
  TEST_ASSERT_EQUAL_UINT32(2000, item.length);
  TEST_ASSERT_EQUAL_MEMORY(data.data(), item.payload, MQTT_PAYLOAD_CAPACITY);
}

void test_cuts_a_long_topic_so_it_matches_nothing() {
  const std::string topic = "irrigation/cmd/tap/" + std::string(100, 't');
  const InboundItem item = messageItem(1, topic.data(), static_cast<int>(topic.size()), "{}", 2, 2);
  TEST_ASSERT_EQUAL_UINT(MQTT_TOPIC_CAPACITY, std::strlen(item.topic));
  TEST_ASSERT_TRUE(std::strcmp(item.topic, "irrigation/cmd/tap") != 0);
}

void test_builds_an_outbound_item_and_never_cuts_it() {
  OutboundItem item;
  TEST_ASSERT_TRUE(outboundItem(TOPIC_STATE, 4, "{\"online\":true}", item));
  TEST_ASSERT_EQUAL_PTR(&TOPIC_STATE, item.spec);
  TEST_ASSERT_EQUAL_UINT32(4, item.generation);
  TEST_ASSERT_EQUAL_UINT32(15, item.length);
  const std::string tooLong(513, 'x');
  TEST_ASSERT_FALSE(outboundItem(TOPIC_STATE, 4, tooLong.c_str(), item));
}

void test_sends_only_for_the_connection_that_is_up() {
  TEST_ASSERT_TRUE(isForCurrentConnection(5, 5, true));
  TEST_ASSERT_FALSE(isForCurrentConnection(4, 5, true));  // Made before a reconnect.
  TEST_ASSERT_FALSE(isForCurrentConnection(5, 5, false));
}

void test_connection_items_carry_their_generation() {
  const InboundItem item = connectionItem(InboundItem::Kind::Connected, 9);
  TEST_ASSERT_TRUE(item.kind == InboundItem::Kind::Connected);
  TEST_ASSERT_EQUAL_UINT32(9, item.generation);
}

// reconnect policy

void test_starts_a_client_only_while_the_network_is_allowed() {
  MqttReconnectPolicy policy;
  TEST_ASSERT_TRUE(policy.update(0, false) == Action::None);
  TEST_ASSERT_TRUE(policy.update(1 * SEC, true) == Action::StartClient);
  TEST_ASSERT_TRUE(policy.update(2 * SEC, true) == Action::None);
  TEST_ASSERT_TRUE(policy.update(3 * SEC, false) == Action::StopClient);  // Wi-Fi lost or setup mode.
  TEST_ASSERT_TRUE(policy.update(10 * SEC, false) == Action::None);
}

void test_destroys_a_lost_client_and_waits_longer_after_each_failure() {
  MqttReconnectPolicy policy;
  int64_t now = 0;
  TEST_ASSERT_TRUE(policy.update(now, true) == Action::StartClient);
  const int64_t expectedWaits[] = {2, 4, 8, 16, 30, 30};
  for (const int64_t wait : expectedWaits) {
    policy.onDisconnected();  // Could not connect.
    TEST_ASSERT_TRUE(policy.update(now, true) == Action::StopClient);
    TEST_ASSERT_TRUE(policy.update(now + wait * SEC - 1, true) == Action::None);
    now += wait * SEC;
    TEST_ASSERT_TRUE(policy.update(now, true) == Action::StartClient);
  }
}

void test_waits_2_seconds_again_after_a_connection() {
  MqttReconnectPolicy policy;
  policy.update(0, true);
  policy.onDisconnected();
  policy.update(0, true);  // Failed: waits 2 s, next 4 s.
  policy.update(2 * SEC, true);
  policy.onConnected();
  TEST_ASSERT_TRUE(policy.connected());
  policy.onDisconnected();  // Lost after connecting.
  TEST_ASSERT_TRUE(policy.update(100 * SEC, true) == Action::StopClient);
  TEST_ASSERT_FALSE(policy.connected());
  TEST_ASSERT_TRUE(policy.update(102 * SEC - 1, true) == Action::None);
  TEST_ASSERT_TRUE(policy.update(102 * SEC, true) == Action::StartClient);
}

void test_ignores_a_disconnect_without_a_client() {
  MqttReconnectPolicy policy;
  policy.onDisconnected();
  TEST_ASSERT_TRUE(policy.update(0, true) == Action::StartClient);
  TEST_ASSERT_TRUE(policy.update(1, true) == Action::None);
}

// active flag

class FakeStorage : public ActiveFlagStorage {
 public:
  bool load(bool& active) override {
    if (!stored) {
      return false;
    }
    active = value;
    return true;
  }
  bool save(bool active) override {
    ++writes;
    if (failWrites) {
      return false;
    }
    stored = true;
    value = active;
    return true;
  }
  bool stored = false;
  bool value = false;
  bool failWrites = false;
  int writes = 0;
};

void test_starts_inactive_when_never_stored() {
  FakeStorage storage;
  ActiveFlagStore store(storage);
  TEST_ASSERT_FALSE(store.load());
  TEST_ASSERT_TRUE(store.update(false));
  TEST_ASSERT_EQUAL_INT(0, storage.writes);  // Nothing changed: no write.
}

void test_loads_the_stored_mode_and_writes_only_changes() {
  FakeStorage storage;
  storage.stored = true;
  storage.value = true;
  ActiveFlagStore store(storage);
  TEST_ASSERT_TRUE(store.load());
  store.update(true);
  store.update(true);
  TEST_ASSERT_EQUAL_INT(0, storage.writes);
  store.update(false);
  store.update(false);
  TEST_ASSERT_EQUAL_INT(1, storage.writes);
  TEST_ASSERT_FALSE(storage.value);
}

void test_tries_a_failed_write_again() {
  FakeStorage storage;
  ActiveFlagStore store(storage);
  store.load();
  storage.failWrites = true;
  TEST_ASSERT_FALSE(store.update(true));
  storage.failWrites = false;
  TEST_ASSERT_TRUE(store.update(true));
  TEST_ASSERT_EQUAL_INT(2, storage.writes);
  TEST_ASSERT_TRUE(storage.value);
}

}  // namespace

void setUp() {}
void tearDown() {}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_classifies_whole_too_long_and_fragmented_messages);
  RUN_TEST(test_copies_a_message_with_its_full_length);
  RUN_TEST(test_keeps_the_start_of_a_too_long_message);
  RUN_TEST(test_cuts_a_long_topic_so_it_matches_nothing);
  RUN_TEST(test_builds_an_outbound_item_and_never_cuts_it);
  RUN_TEST(test_sends_only_for_the_connection_that_is_up);
  RUN_TEST(test_connection_items_carry_their_generation);
  RUN_TEST(test_starts_a_client_only_while_the_network_is_allowed);
  RUN_TEST(test_destroys_a_lost_client_and_waits_longer_after_each_failure);
  RUN_TEST(test_waits_2_seconds_again_after_a_connection);
  RUN_TEST(test_ignores_a_disconnect_without_a_client);
  RUN_TEST(test_starts_inactive_when_never_stored);
  RUN_TEST(test_loads_the_stored_mode_and_writes_only_changes);
  RUN_TEST(test_tries_a_failed_write_again);
  return UNITY_END();
}
