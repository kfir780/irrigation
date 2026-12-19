#pragma once

#include <cstdint>
#include <optional>

#include "blinker.h"
#include "time_source.h"

// The blue status LED shows the network state, so it can be read without a PC
// (README, Status LED). Pure, so it is tested on the PC.
enum class LedPattern : uint8_t {
  SlowBlink,  // Wi-Fi connected.
  FastBlink,  // Not connected, or reconnecting.
  On,         // Setup portal open.
  HangTest,   // The hang test build only: very fast, so it is easy to spot.
};

inline LedPattern networkLedPattern(bool inPortal, bool wifiConnected) {
  if (inPortal) {
    return LedPattern::On;
  }
  return wifiConnected ? LedPattern::SlowBlink : LedPattern::FastBlink;
}

// Drives the LED from a pattern, without blocking. Call update() on every
// loop() pass with the current pattern; write the LED when it returns true.
class StatusLed {
 public:
  static constexpr int64_t SLOW_HALF_PERIOD_US = 1000 * 1000;
  static constexpr int64_t FAST_HALF_PERIOD_US = 250 * 1000;
  static constexpr int64_t HANG_TEST_HALF_PERIOD_US = 100 * 1000;

  explicit StatusLed(const TimeSource& time) : time_(time) {}

 private:
  static int64_t halfPeriodUs(LedPattern pattern) {
    switch (pattern) {
      case LedPattern::SlowBlink:
        return SLOW_HALF_PERIOD_US;
      case LedPattern::FastBlink:
        return FAST_HALF_PERIOD_US;
      case LedPattern::HangTest:
      case LedPattern::On:
        break;
    }
    return HANG_TEST_HALF_PERIOD_US;
  }

  // A new pattern takes effect at once: on for On, off to start a blink.
  bool start(LedPattern pattern) {
    pattern_ = pattern;
    if (pattern == LedPattern::On) {
      blinker_.reset();
      on_ = true;
    } else {
      blinker_.emplace(time_, halfPeriodUs(pattern));
      blinker_->start();
      on_ = blinker_->isOn();
    }
    return true;
  }

 public:
  // True when the LED must be written; isOn() is then its level.
  bool update(LedPattern pattern) {
    if (!pattern_.has_value() || *pattern_ != pattern) {
      return start(pattern);
    }
    if (!blinker_.has_value() || !blinker_->update()) {
      return false;
    }
    on_ = blinker_->isOn();
    return true;
  }

  bool isOn() const { return on_; }

 private:
  const TimeSource& time_;
  std::optional<LedPattern> pattern_;
  std::optional<Blinker> blinker_;
  bool on_ = false;
};
