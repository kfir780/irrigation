#pragma once

#include <cstddef>
#include <cstdint>
#include <cstring>

// Commands typed in the serial terminal, for env:esp32-serial-commands only
// (Wokwi and the bench, see README). Pure, so it is tested on the PC.
//
//   active on | active off | open <tap> <sec> | close <tap> | state | help
struct SerialCommand {
  enum class Kind : uint8_t { Invalid, Help, State, ActiveOn, ActiveOff, Open, Close };

  Kind kind = Kind::Invalid;
  int32_t tapId = 0;
  uint32_t durationSec = 0;
};

namespace serial_command_detail {

constexpr size_t MAX_TOKENS = 4;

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

}  // namespace serial_command_detail

// Parses one line (without its line ending). Tap ids are not checked here: an
// unknown tap goes to the controller, which rejects it like an MQTT command.
inline SerialCommand parseSerialCommand(const char* line) {
  using namespace serial_command_detail;
  SerialCommand command;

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
