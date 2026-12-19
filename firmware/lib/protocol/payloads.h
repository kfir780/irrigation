#pragma once

// The MQTT payloads (DESIGN.md §4): parsing commands and building what the
// device publishes. Mirrors apps/simulator/src/messages.ts and the zod schemas
// in packages/contract/src/mqtt.ts; packages/contract/golden/mqtt/ holds
// examples that both sides are tested against.

// The same number types on the board and on the PC, so both parse alike.
#define ARDUINOJSON_USE_DOUBLE 1
#define ARDUINOJSON_USE_LONG_LONG 1
#include <ArduinoJson.h>

#include <contract_constants.h>
#include <device_identity.h>
#include <tap_controller.h>

#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>

// Longer messages are ignored (and logged). The largest valid command is
// about 120 bytes.
constexpr size_t MAX_COMMAND_LENGTH = 512;

// Room for every payload the device publishes; the largest, a state with
// every tap open for the max time, is about 360 bytes (tested).
constexpr size_t MAX_PAYLOAD_LENGTH = 512;

constexpr size_t UUID_LENGTH = 36;

// A valid command, or Invalid. Invalid commands are logged and ignored, never
// answered (DESIGN.md §4).
struct ParsedCommand {
  enum class Kind : uint8_t { Invalid, Open, Close, Active, Report };

  Kind kind = Kind::Invalid;
  char commandId[UUID_LENGTH + 1] = {};
  // Clamped to int32_t / uint32_t: larger values are still unknown / too long.
  int32_t tapId = 0;
  uint32_t durationSec = 0;
  bool active = false;
};

namespace payloads_detail {

inline bool isHex(char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F'); }

}  // namespace payloads_detail

// Like z.uuid() in zod 4 (commandIdSchema): 8-4-4-4-12 hex digits, version 1
// to 8, variant 8, 9, a or b; or the nil or max UUID.
inline bool isUuid(const char* text) {
  using payloads_detail::isHex;
  if (std::strlen(text) != UUID_LENGTH) {
    return false;
  }
  if (std::strcmp(text, "00000000-0000-0000-0000-000000000000") == 0 ||
      std::strcmp(text, "ffffffff-ffff-ffff-ffff-ffffffffffff") == 0) {
    return true;
  }
  for (size_t i = 0; i < UUID_LENGTH; ++i) {
    const bool dash = i == 8 || i == 13 || i == 18 || i == 23;
    if (dash ? text[i] != '-' : !isHex(text[i])) {
      return false;
    }
  }
  const char version = text[14];
  const char variant = text[19];
  return version >= '1' && version <= '8' &&
         (variant == '8' || variant == '9' || variant == 'a' || variant == 'b' || variant == 'A' ||
          variant == 'B');
}

namespace payloads_detail {

// Checks the text is strict JSON (RFC 8259), as JSON.parse() on the backend
// requires. ArduinoJson alone also accepts single quotes, unquoted keys and
// other relaxed syntax, so this runs first.
class StrictJsonChecker {
 public:
  StrictJsonChecker(const char* data, size_t length) : next_(data), end_(data + length) {}

  bool check() {
    skipSpace();
    if (!value(0)) {
      return false;
    }
    skipSpace();
    return next_ == end_;
  }

 private:
  // As deep as ArduinoJson goes by default (ARDUINOJSON_DEFAULT_NESTING_LIMIT).
  static constexpr int MAX_DEPTH = 10;

  bool atEnd() const { return next_ >= end_; }
  char peek() const { return atEnd() ? '\0' : *next_; }
  static bool isDigit(char c) { return c >= '0' && c <= '9'; }

  void skipSpace() {
    while (!atEnd() && (*next_ == ' ' || *next_ == '\t' || *next_ == '\n' || *next_ == '\r')) {
      ++next_;
    }
  }

  bool literal(const char* word) {
    const size_t length = std::strlen(word);
    if (static_cast<size_t>(end_ - next_) < length || std::strncmp(next_, word, length) != 0) {
      return false;
    }
    next_ += length;
    return true;
  }

  bool digits() {
    if (atEnd() || !isDigit(*next_)) {
      return false;
    }
    while (!atEnd() && isDigit(*next_)) {
      ++next_;
    }
    return true;
  }

  bool number() {
    if (peek() == '-') {
      ++next_;
    }
    if (peek() == '0') {
      ++next_;  // No leading zeros.
    } else if (!digits()) {
      return false;
    }
    if (peek() == '.') {
      ++next_;
      if (!digits()) {
        return false;
      }
    }
    if (peek() == 'e' || peek() == 'E') {
      ++next_;
      if (peek() == '+' || peek() == '-') {
        ++next_;
      }
      if (!digits()) {
        return false;
      }
    }
    return true;
  }

  bool string() {
    ++next_;  // The opening quote.
    while (!atEnd()) {
      const char c = *next_++;
      if (c == '"') {
        return true;
      }
      if (static_cast<unsigned char>(c) < 0x20) {
        return false;
      }
      if (c == '\\') {
        if (atEnd()) {
          return false;
        }
        const char escaped = *next_++;
        if (escaped == 'u') {
          for (int i = 0; i < 4; ++i) {
            if (atEnd() || !isHex(*next_++)) {
              return false;
            }
          }
        } else if (std::strchr("\"\\/bfnrt", escaped) == nullptr || escaped == '\0') {
          return false;
        }
      }
    }
    return false;
  }

  bool members(int depth, char close, bool keyed) {
    ++next_;  // The opening bracket.
    skipSpace();
    if (peek() == close) {
      ++next_;
      return true;
    }
    while (true) {
      if (keyed) {
        if (peek() != '"' || !string()) {
          return false;
        }
        skipSpace();
        if (peek() != ':') {
          return false;
        }
        ++next_;
        skipSpace();
      }
      if (!value(depth + 1)) {
        return false;
      }
      skipSpace();
      if (peek() == close) {
        ++next_;
        return true;
      }
      if (peek() != ',') {
        return false;
      }
      ++next_;
      skipSpace();
    }
  }

  bool value(int depth) {
    switch (peek()) {
      case '{':
        return depth < MAX_DEPTH && members(depth, '}', true);
      case '[':
        return depth < MAX_DEPTH && members(depth, ']', false);
      case '"':
        return string();
      case 't':
        return literal("true");
      case 'f':
        return literal("false");
      case 'n':
        return literal("null");
      default:
        return (peek() == '-' || isDigit(peek())) && number();
    }
  }

  const char* next_;
  const char* end_;
};

constexpr int64_t MAX_SAFE_INTEGER = 9007199254740991LL;  // 2^53 - 1, as in JavaScript.

// A whole number like z.number().int(): a safe integer, also when written as
// 10.0 or 1e2 (JSON.parse() gives the same number).
inline bool readSafeInteger(JsonVariantConst value, int64_t& out) {
  if (value.is<int64_t>()) {
    const int64_t number = value.as<int64_t>();
    if (number < -MAX_SAFE_INTEGER || number > MAX_SAFE_INTEGER) {
      return false;
    }
    out = number;
    return true;
  }
  if (value.is<double>()) {
    const double number = value.as<double>();
    if (!std::isfinite(number) || std::floor(number) != number ||
        std::fabs(number) > static_cast<double>(MAX_SAFE_INTEGER)) {
      return false;
    }
    out = static_cast<int64_t>(number);
    return true;
  }
  return false;
}

// tapIdSchema: a positive integer. Ids above 6 are valid here and rejected as
// UNKNOWN_TAP by the controller.
inline bool readTapId(JsonVariantConst value, int32_t& out) {
  int64_t number = 0;
  if (!readSafeInteger(value, number) || number < 1) {
    return false;
  }
  out = number > INT32_MAX ? INT32_MAX : static_cast<int32_t>(number);
  return true;
}

// An integer of at least 1 (the simulator's schema, without the max: the
// controller answers DURATION_TOO_LONG). 0 is invalid.
inline bool readDurationSec(JsonVariantConst value, uint32_t& out) {
  int64_t number = 0;
  if (!readSafeInteger(value, number) || number < 1) {
    return false;
  }
  out = number > UINT32_MAX ? UINT32_MAX : static_cast<uint32_t>(number);
  return true;
}

inline bool readCommandId(JsonVariantConst value, char (&out)[UUID_LENGTH + 1]) {
  if (!value.is<const char*>()) {
    return false;
  }
  const char* text = value.as<const char*>();
  if (!isUuid(text)) {
    return false;
  }
  std::memcpy(out, text, UUID_LENGTH + 1);
  return true;
}

}  // namespace payloads_detail

// Parses a message on one of the command topics. Unknown fields are ignored.
inline ParsedCommand parseCommand(const char* topic, const char* payload, size_t length) {
  using namespace payloads_detail;
  ParsedCommand command;
  if (length > MAX_COMMAND_LENGTH) {
    return command;
  }

  if (!StrictJsonChecker(payload, length).check()) {
    return command;
  }
  JsonDocument doc;
  if (deserializeJson(doc, payload, length) != DeserializationError::Ok || !doc.is<JsonObjectConst>()) {
    return command;
  }
  const JsonObjectConst message = doc.as<JsonObjectConst>();
  if (!readCommandId(message["commandId"], command.commandId)) {
    return command;
  }

  if (std::strcmp(topic, TOPIC_CMD_TAP.topic) == 0) {
    const JsonVariantConst action = message["action"];
    if (!action.is<const char*>() || !readTapId(message["tapId"], command.tapId)) {
      return command;
    }
    if (std::strcmp(action.as<const char*>(), "open") == 0) {
      if (readDurationSec(message["durationSec"], command.durationSec)) {
        command.kind = ParsedCommand::Kind::Open;
      }
    } else if (std::strcmp(action.as<const char*>(), "close") == 0) {
      command.kind = ParsedCommand::Kind::Close;
    }
  } else if (std::strcmp(topic, TOPIC_CMD_ACTIVE.topic) == 0) {
    const JsonVariantConst active = message["active"];
    if (active.is<bool>()) {
      command.active = active.as<bool>();
      command.kind = ParsedCommand::Kind::Active;
    }
  } else if (std::strcmp(topic, TOPIC_CMD_REPORT.topic) == 0) {
    command.kind = ParsedCommand::Kind::Report;
  }
  return command;
}

namespace payloads_detail {

// False (and nothing written) if it does not fit: never cut off.
inline bool serialize(const JsonDocument& doc, char* out, size_t size) {
  if (measureJson(doc) >= size) {
    return false;
  }
  serializeJson(doc, out, size);
  return true;
}

}  // namespace payloads_detail

// irrigation/state: always every zone tap; remainingSec only when open.
inline bool buildState(const TapController& taps, const DeviceIdentity& identity, char* out, size_t size) {
  JsonDocument doc;
  doc["bootId"] = identity.bootId();
  doc["uptimeSec"] = identity.uptimeSec();
  doc["resetReason"] = identity.resetReason();
  doc["active"] = taps.active();
  const JsonArray list = doc["taps"].to<JsonArray>();
  for (int32_t tapId = 1; tapId <= ZONE_TAP_COUNT; ++tapId) {
    const JsonObject tap = list.add<JsonObject>();
    tap["tapId"] = tapId;
    tap["open"] = taps.isOpen(tapId);
    if (taps.isOpen(tapId)) {
      tap["remainingSec"] = taps.remainingSec(tapId);
    }
  }
  return payloads_detail::serialize(doc, out, size);
}

// irrigation/status: {"online":true}, or {"online":false} as the Last Will.
inline bool buildStatus(bool online, char* out, size_t size) {
  JsonDocument doc;
  doc["online"] = online;
  return payloads_detail::serialize(doc, out, size);
}

// irrigation/event/rejected
inline bool buildRejection(const char* commandId, RejectionReason reason, char* out, size_t size) {
  JsonDocument doc;
  doc["commandId"] = commandId;
  doc["reason"] = rejectionReasonName(reason);
  return payloads_detail::serialize(doc, out, size);
}
