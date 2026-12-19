#pragma once

#include <cstdint>

#include "time_source.h"

// Decides when a status LED toggles, without blocking (no delay()). The caller
// polls update() from loop() and writes the LED when it returns true.
class Blinker {
 public:
  Blinker(const TimeSource& time, int64_t halfPeriodUs) : time_(time), halfPeriodUs_(halfPeriodUs) {}

  // Starts with the LED off; the first toggle is one half period from now.
  void start() {
    on_ = false;
    lastToggleUs_ = time_.nowUs();
  }

  // Returns true when the LED should change; isOn() is then its new level.
  // After a long stall it toggles once and counts the next half period from
  // now, so it never catches up with a burst of toggles.
  bool update() {
    const int64_t now = time_.nowUs();
    if (now - lastToggleUs_ < halfPeriodUs_) {
      return false;
    }
    on_ = !on_;
    lastToggleUs_ = now;
    return true;
  }

  bool isOn() const { return on_; }

 private:
  const TimeSource& time_;
  const int64_t halfPeriodUs_;
  int64_t lastToggleUs_ = 0;
  bool on_ = false;
};
