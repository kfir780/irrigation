#pragma once

#include <cstdint>
#include <optional>

#include "blinker.h"
#include "time_source.h"

// The blue status LED shows the network state, so it can be read without a PC
// (README, Status LED). Pure, so it is tested on the PC.
enum class LedPattern : uint8_t {
  SlowBlink,    // Wi-Fi and MQTT connected: all good.
  DoubleFlash,  // Wi-Fi connected, MQTT not.
  FastBlink,    // Wi-Fi not connected, or reconnecting.
  On,           // Setup portal open.
  HangTest,     // The hang test build only: very fast, so it is easy to spot.
};

inline LedPattern networkLedPattern(bool inPortal, bool wifiConnected, bool mqttConnected) {
  if (inPortal) {
    return LedPattern::On;
  }
  if (!wifiConnected) {
    return LedPattern::FastBlink;
  }
  return mqttConnected ? LedPattern::SlowBlink : LedPattern::DoubleFlash;
}

// Drives the LED from a pattern, without blocking. Call update() on every
// loop() pass with the current pattern; write the LED when it returns true.
class StatusLed {
 public:
  static constexpr int64_t SLOW_HALF_PERIOD_US = 1000 * 1000;
  static constexpr int64_t FAST_HALF_PERIOD_US = 250 * 1000;
  static constexpr int64_t HANG_TEST_HALF_PERIOD_US = 100 * 1000;
  // Double flash: on, off, on, then off for the rest of a 2 s cycle.
  static constexpr int64_t DOUBLE_FLASH_STEPS_US[] = {150 * 1000, 150 * 1000, 150 * 1000, 1550 * 1000};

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
      case LedPattern::DoubleFlash:
        break;
    }
    return HANG_TEST_HALF_PERIOD_US;
  }

  // Steps through the double flash; true when the level changes.
  bool updateDoubleFlash() {
    const int64_t now = time_.nowUs();
    if (now - stepStartUs_ < DOUBLE_FLASH_STEPS_US[step_]) {
      return false;
    }
    step_ = (step_ + 1) % 4;
    stepStartUs_ = now;
    on_ = step_ % 2 == 0;
    return true;
  }

  // A new pattern takes effect at once: on for On and the double flash, off to
  // start a blink.
  bool start(LedPattern pattern) {
    pattern_ = pattern;
    if (pattern == LedPattern::On) {
      blinker_.reset();
      on_ = true;
    } else if (pattern == LedPattern::DoubleFlash) {
      blinker_.reset();
      step_ = 0;
      stepStartUs_ = time_.nowUs();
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
    if (pattern == LedPattern::DoubleFlash) {
      return updateDoubleFlash();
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
  int step_ = 0;
  int64_t stepStartUs_ = 0;
};
