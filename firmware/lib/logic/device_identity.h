#pragma once

#include <cstdint>
#include <cstdio>

#include "time_source.h"

// 32 random bits. On the board this is esp_random(), which is only truly
// random once Wi-Fi has started (DESIGN.md §4). Injected, so tests use a fake.
class RandomSource {
 public:
  virtual ~RandomSource() = default;
  virtual uint32_t next() = 0;
};

// Which boot this is, why it booted and how long ago: the fields every state
// carries (DESIGN.md §4), so the backend can tell a restart from a reconnect.
class DeviceIdentity {
 public:
  // Make it once per boot. bootId stays the same across reconnects.
  DeviceIdentity(RandomSource& random, const TimeSource& time, const char* resetReason)
      : time_(time), resetReason_(resetReason) {
    std::snprintf(bootId_, sizeof(bootId_), "%08lx", static_cast<unsigned long>(random.next()));
  }

  // 8 lowercase hex digits, like bootIdSchema in packages/contract.
  const char* bootId() const { return bootId_; }

  // Whole seconds since boot. The TimeSource counts from boot (esp_timer).
  uint32_t uptimeSec() const { return static_cast<uint32_t>(time_.nowUs() / (1000 * 1000)); }

  // POWER_ON, WATCHDOG, BROWNOUT, SOFTWARE or OTHER (reset_reason.h).
  const char* resetReason() const { return resetReason_; }

 private:
  const TimeSource& time_;
  const char* resetReason_;
  char bootId_[9] = {};
};
