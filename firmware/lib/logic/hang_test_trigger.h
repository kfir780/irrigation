#pragma once

#include <cstdint>

// The steps of the hang test build (env:esp32-hang-test only, see README):
// CH8 turns on, then the loop freezes so the task watchdog resets the chip.
// Pure, so the timing is tested on the PC.
enum class HangTestStep { Running, RelayOn, Hang };

constexpr int64_t HANG_TEST_RELAY_ON_AT_US = 15LL * 1000 * 1000;
constexpr int64_t HANG_TEST_HANG_AT_US = 20LL * 1000 * 1000;

constexpr HangTestStep hangTestStep(int64_t uptimeUs) {
  if (uptimeUs >= HANG_TEST_HANG_AT_US) {
    return HangTestStep::Hang;
  }
  if (uptimeUs >= HANG_TEST_RELAY_ON_AT_US) {
    return HangTestStep::RelayOn;
  }
  return HangTestStep::Running;
}
