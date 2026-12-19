#pragma once

#include <cstddef>
#include <cstdint>
#include <cstring>

#include "contract_constants.h"

// What travels between loop() and the MQTT link task, through a FreeRTOS queue
// each way (README, MQTT). Fixed-size, so a queue can copy them. Pure, so the
// rules are tested on the PC.

// The longest topic kept; a longer one is cut, so it matches no command topic
// and the protocol ignores the message.
constexpr size_t MQTT_TOPIC_CAPACITY = 64;
// Bytes of payload kept. Equal to MAX_COMMAND_LENGTH and MAX_PAYLOAD_LENGTH in
// lib/protocol (checked in main.cpp): a longer command is ignored anyway.
constexpr size_t MQTT_PAYLOAD_CAPACITY = 512;

// From the MQTT client to loop(), in the order it happened.
struct InboundItem {
  enum class Kind : uint8_t { Connected, Disconnected, Message };

  Kind kind = Kind::Message;
  // Which connection: loop() tags its publishes with it.
  uint32_t generation = 0;
  char topic[MQTT_TOPIC_CAPACITY + 1] = {};
  // The first MQTT_PAYLOAD_CAPACITY bytes; `length` is the full length, so a
  // longer message reaches the protocol as too long (and is logged, ignored).
  char payload[MQTT_PAYLOAD_CAPACITY] = {};
  uint32_t length = 0;
};

// One MQTT_EVENT_DATA. esp-mqtt splits a message longer than its buffer into
// several events; only the first has the topic.
enum class DataChunk : uint8_t { Whole, TooLong, LaterFragment };

inline DataChunk classifyData(int offset, int dataLength, int totalLength) {
  if (offset > 0) {
    return DataChunk::LaterFragment;
  }
  if (totalLength > dataLength || totalLength > static_cast<int>(MQTT_PAYLOAD_CAPACITY)) {
    return DataChunk::TooLong;
  }
  return DataChunk::Whole;
}

inline InboundItem connectionItem(InboundItem::Kind kind, uint32_t generation) {
  InboundItem item;
  item.kind = kind;
  item.generation = generation;
  return item;
}

// A received message (or the start of a too long one), cut to fit.
inline InboundItem messageItem(uint32_t generation, const char* topic, int topicLength, const char* data,
                               int dataLength, int totalLength) {
  InboundItem item;
  item.kind = InboundItem::Kind::Message;
  item.generation = generation;
  const size_t topicKept = topicLength < 0 ? 0 : static_cast<size_t>(topicLength);
  std::memcpy(item.topic, topic, topicKept < MQTT_TOPIC_CAPACITY ? topicKept : MQTT_TOPIC_CAPACITY);
  const size_t dataKept = dataLength < 0 ? 0 : static_cast<size_t>(dataLength);
  std::memcpy(item.payload, data, dataKept < MQTT_PAYLOAD_CAPACITY ? dataKept : MQTT_PAYLOAD_CAPACITY);
  item.length = totalLength < 0 ? 0 : static_cast<uint32_t>(totalLength);
  return item;
}

// From loop() to the MQTT link task.
struct OutboundItem {
  const TopicSpec* spec = nullptr;
  uint32_t generation = 0;
  char payload[MQTT_PAYLOAD_CAPACITY] = {};
  uint32_t length = 0;
};

// False if the payload does not fit (never cut off).
inline bool outboundItem(const TopicSpec& spec, uint32_t generation, const char* payload, OutboundItem& out) {
  const size_t length = std::strlen(payload);
  if (length > MQTT_PAYLOAD_CAPACITY) {
    return false;
  }
  out.spec = &spec;
  out.generation = generation;
  std::memcpy(out.payload, payload, length);
  out.length = static_cast<uint32_t>(length);
  return true;
}

// Only a publish made for the connection that is up now is sent: nothing from
// before a reconnect reaches the broker after it (DESIGN.md §4).
inline bool isForCurrentConnection(uint32_t itemGeneration, uint32_t currentGeneration, bool connected) {
  return connected && itemGeneration == currentGeneration;
}
