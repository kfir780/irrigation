#pragma once

#include <esp_system.h>

// Why the ESP32 last booted, as named in the MQTT contract (DESIGN.md §4,
// resetReasonSchema in packages/contract): POWER_ON, WATCHDOG (any watchdog),
// BROWNOUT, SOFTWARE (esp_restart()), OTHER (everything else, e.g. a crash).
//
// Uses ESP-IDF's esp_reset_reason_t by name. The board build compiles it
// against the real header, so a renamed value fails to build; the native tests
// use a copy of the enum (test/stubs/esp_system.h). A value added to ESP-IDF
// later is OTHER.
//
// On the classic ESP32, pressing the EN button reports POWERON, so POWER_ON.
inline const char* resetReasonName(esp_reset_reason_t reason) {
  switch (reason) {
    case ESP_RST_POWERON:
      return "POWER_ON";
    case ESP_RST_INT_WDT:
    case ESP_RST_TASK_WDT:
    case ESP_RST_WDT:
      return "WATCHDOG";
    case ESP_RST_BROWNOUT:
      return "BROWNOUT";
    case ESP_RST_SW:
      return "SOFTWARE";
    default:
      return "OTHER";
  }
}
