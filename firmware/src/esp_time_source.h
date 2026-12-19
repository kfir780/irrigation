#pragma once

#include <esp_timer.h>
#include <time_source.h>

// The real clock: microseconds since boot, 64-bit (DESIGN.md §4).
class EspTimeSource : public TimeSource {
 public:
  int64_t nowUs() const override { return esp_timer_get_time(); }
};
