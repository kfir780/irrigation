#pragma once

#include <cstdint>

// The slowest loop() pass in each period, for the log: the bench check that
// nothing in loop() blocks for more than 2 s (README, Watchdog). Pure.
class SlowestPass {
 public:
  static constexpr int64_t PERIOD_US = 60LL * 1000 * 1000;

  explicit SlowestPass(int64_t startUs) : periodStartUs_(startUs) {}

  // One pass, from its start to its end.
  void record(int64_t startUs, int64_t endUs) {
    if (endUs - startUs > slowestUs_) {
      slowestUs_ = endUs - startUs;
    }
  }

  // Once a period: true with the slowest pass in it, in µs, then starts over.
  bool report(int64_t nowUs, int64_t& slowestUs) {
    if (nowUs - periodStartUs_ < PERIOD_US) {
      return false;
    }
    slowestUs = slowestUs_;
    slowestUs_ = 0;
    periodStartUs_ = nowUs;
    return true;
  }

 private:
  int64_t periodStartUs_;
  int64_t slowestUs_ = 0;
};
