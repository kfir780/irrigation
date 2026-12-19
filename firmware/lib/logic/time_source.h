#pragma once

#include <cstdint>

// Microseconds since boot, from a 64-bit monotonic clock. On the ESP32 this is
// esp_timer_get_time(), never millis(), which starts again at 0 after 49 days
// (DESIGN.md §4). Injected, so tests use a fake clock.
class TimeSource {
 public:
  virtual ~TimeSource() = default;
  virtual int64_t nowUs() const = 0;
};
