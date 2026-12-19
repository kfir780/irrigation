#pragma once

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>

#include "contract_constants.h"

// Lines typed in the serial terminal, for env:esp32-serial-commands only
// (Wokwi and the bench, see README). Pure, so it is tested on the PC.
//
// A raw MQTT message, as the device would receive it (the topic may start at
// cmd/, irrigation/ is added):
//   cmd/tap {"commandId":"<uuid>","action":"open","tapId":1,"durationSec":10}
// or a shortcut, sent as the MQTT message it stands for:
//   active on | active off | open <tap> <sec> | close <tap> | report
// or, handled in the terminal only:
//   state | help
struct SerialCommand {
  enum class Kind : uint8_t { Invalid, Help, State, ActiveOn, ActiveOff, Open, Close, Report, Mqtt };

  // The longest topic a raw message may name.
  static constexpr size_t MAX_TOPIC_LENGTH = 64;

  Kind kind = Kind::Invalid;
  int32_t tapId = 0;
  uint32_t durationSec = 0;
  // For Mqtt: the full topic, and where the payload starts in the line.
  char topic[MAX_TOPIC_LENGTH + 1] = {};
  size_t payloadOffset = 0;
};

namespace serial_command_detail {

constexpr size_t MAX_TOKENS = 4;
constexpr const char* TOPIC_PREFIX = "irrigation/";

inline bool isSpace(char c) { return c == ' ' || c == '\t'; }

// Splits `line` in place at spaces. Returns the number of tokens, or
// MAX_TOKENS + 1 if there are more than MAX_TOKENS.
inline size_t split(char* line, char* tokens[MAX_TOKENS]) {
  size_t count = 0;
  char* p = line;
  while (*p != '\0') {
    while (isSpace(*p)) {
      *p++ = '\0';
    }
    if (*p == '\0') {
      break;
    }
    if (count == MAX_TOKENS) {
      return MAX_TOKENS + 1;
    }
    tokens[count++] = p;
    while (*p != '\0' && !isSpace(*p)) {
      ++p;
    }
  }
  return count;
}

// Whole decimal number, optionally negative, within [min, max].
inline bool parseNumber(const char* text, int64_t min, int64_t max, int64_t& out) {
  bool negative = false;
  if (*text == '-') {
    negative = true;
    ++text;
  }
  if (*text == '\0') {
    return false;
  }
  int64_t value = 0;
  for (; *text != '\0'; ++text) {
    if (*text < '0' || *text > '9') {
      return false;
    }
    value = value * 10 + (*text - '0');
    if (value > max + 1) {  // Stops before it can overflow; the range check is below.
      return false;
    }
  }
  if (negative) {
    value = -value;
  }
  if (value < min || value > max) {
    return false;
  }
  out = value;
  return true;
}

inline bool parseTapId(const char* text, int32_t& out) {
  int64_t value = 0;
  if (!parseNumber(text, INT32_MIN, INT32_MAX, value)) {
    return false;
  }
  out = static_cast<int32_t>(value);
  return true;
}

inline bool parseDurationSec(const char* text, uint32_t& out) {
  int64_t value = 0;
  if (!parseNumber(text, 0, UINT32_MAX, value)) {
    return false;
  }
  out = static_cast<uint32_t>(value);
  return true;
}

inline bool startsWith(const char* text, const char* prefix) {
  return std::strncmp(text, prefix, std::strlen(prefix)) == 0;
}

// "<topic> <payload>", the topic starting with cmd/ or irrigation/.
inline SerialCommand parseRawMessage(const char* line, const char* topicStart) {
  SerialCommand command;
  size_t topicLength = 0;
  while (topicStart[topicLength] != '\0' && !isSpace(topicStart[topicLength])) {
    ++topicLength;
  }
  const bool shortTopic = startsWith(topicStart, "cmd/");
  const size_t fullLength = topicLength + (shortTopic ? std::strlen(TOPIC_PREFIX) : 0);
  if (fullLength > SerialCommand::MAX_TOPIC_LENGTH) {
    return command;
  }
  std::snprintf(command.topic, sizeof(command.topic), "%s%.*s", shortTopic ? TOPIC_PREFIX : "",
                static_cast<int>(topicLength), topicStart);

  const char* payload = topicStart + topicLength;
  while (isSpace(*payload)) {
    ++payload;
  }
  command.payloadOffset = static_cast<size_t>(payload - line);
  command.kind = SerialCommand::Kind::Mqtt;
  return command;
}

}  // namespace serial_command_detail

// Parses one line (without its line ending). Shortcut values are not checked
// here: they go out as MQTT messages, and the protocol layer ignores or
// rejects them like any other.
inline SerialCommand parseSerialCommand(const char* line) {
  using namespace serial_command_detail;
  SerialCommand command;

  const char* start = line;
  while (isSpace(*start)) {
    ++start;
  }
  if (startsWith(start, "cmd/") || startsWith(start, TOPIC_PREFIX)) {
    return parseRawMessage(line, start);
  }

  constexpr size_t MAX_LINE = 64;
  char copy[MAX_LINE + 1];
  if (std::strlen(line) > MAX_LINE) {
    return command;
  }
  std::strcpy(copy, line);

  char* tokens[MAX_TOKENS] = {};
  const size_t count = split(copy, tokens);
  if (count == 0 || count > MAX_TOKENS) {
    return command;
  }
  const char* name = tokens[0];

  if (count == 1 && std::strcmp(name, "help") == 0) {
    command.kind = SerialCommand::Kind::Help;
  } else if (count == 1 && std::strcmp(name, "state") == 0) {
    command.kind = SerialCommand::Kind::State;
  } else if (count == 1 && std::strcmp(name, "report") == 0) {
    command.kind = SerialCommand::Kind::Report;
  } else if (count == 2 && std::strcmp(name, "active") == 0) {
    if (std::strcmp(tokens[1], "on") == 0) {
      command.kind = SerialCommand::Kind::ActiveOn;
    } else if (std::strcmp(tokens[1], "off") == 0) {
      command.kind = SerialCommand::Kind::ActiveOff;
    }
  } else if (count == 3 && std::strcmp(name, "open") == 0) {
    if (parseTapId(tokens[1], command.tapId) && parseDurationSec(tokens[2], command.durationSec)) {
      command.kind = SerialCommand::Kind::Open;
    }
  } else if (count == 2 && std::strcmp(name, "close") == 0) {
    if (parseTapId(tokens[1], command.tapId)) {
      command.kind = SerialCommand::Kind::Close;
    }
  }
  return command;
}

// A commandId for the n-th shortcut: a valid UUID (version 4, variant 8), so
// the protocol layer accepts it like one from the backend.
inline void shortcutCommandId(uint32_t sequence, char (&out)[37]) {
  std::snprintf(out, sizeof(out), "00000000-0000-4000-8000-%012lx", static_cast<unsigned long>(sequence));
}

// The MQTT message a shortcut stands for. Returns the topic, or nullptr for
// lines that are not shortcuts (help, state, raw messages, invalid).
inline const TopicSpec* shortcutMessage(const SerialCommand& command, uint32_t sequence, char* payload,
                                        size_t size) {
  char commandId[37];
  shortcutCommandId(sequence, commandId);
  switch (command.kind) {
    case SerialCommand::Kind::ActiveOn:
    case SerialCommand::Kind::ActiveOff:
      std::snprintf(payload, size, R"({"commandId":"%s","active":%s})", commandId,
                    command.kind == SerialCommand::Kind::ActiveOn ? "true" : "false");
      return &TOPIC_CMD_ACTIVE;
    case SerialCommand::Kind::Open:
      std::snprintf(payload, size, R"({"commandId":"%s","action":"open","tapId":%ld,"durationSec":%lu})",
                    commandId, static_cast<long>(command.tapId), static_cast<unsigned long>(command.durationSec));
      return &TOPIC_CMD_TAP;
    case SerialCommand::Kind::Close:
      std::snprintf(payload, size, R"({"commandId":"%s","action":"close","tapId":%ld})", commandId,
                    static_cast<long>(command.tapId));
      return &TOPIC_CMD_TAP;
    case SerialCommand::Kind::Report:
      std::snprintf(payload, size, R"({"commandId":"%s"})", commandId);
      return &TOPIC_CMD_REPORT;
    case SerialCommand::Kind::Invalid:
    case SerialCommand::Kind::Help:
    case SerialCommand::Kind::State:
    case SerialCommand::Kind::Mqtt:
      return nullptr;
  }
  return nullptr;
}

// Collects characters into lines without blocking: feed it what
// Serial.available() says is there. A line ends at '\r' or '\n' (terminals
// send either or both); empty lines are skipped.
template <size_t Capacity>
class LineBuffer {
 public:
  enum class Result : uint8_t { Pending, Line, TooLong };

  // Returns Line when a full line is ready in line(), TooLong when a line
  // longer than Capacity ended (it is dropped), otherwise Pending.
  Result push(char c) {
    if (c == '\r' || c == '\n') {
      const bool tooLong = overflow_;
      const bool empty = length_ == 0;
      buffer_[length_] = '\0';
      length_ = 0;
      overflow_ = false;
      if (tooLong) {
        return Result::TooLong;
      }
      return empty ? Result::Pending : Result::Line;
    }
    if (length_ == Capacity) {
      overflow_ = true;
      return Result::Pending;
    }
    buffer_[length_++] = c;
    return Result::Pending;
  }

  // The last line; valid after push() returned Line, until the next push().
  const char* line() const { return buffer_; }

 private:
  char buffer_[Capacity + 1] = {};
  size_t length_ = 0;
  bool overflow_ = false;
};
