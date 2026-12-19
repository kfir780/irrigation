#pragma once

#include <cstddef>

// Which ESP32 (classic, ESP-WROOM-32) GPIOs may drive a relay (DESIGN.md §1,
// hardware safety checks). Used by a static_assert in include/pins.h, so a
// relay on a wrong pin does not compile.
//
// Allowed: plain output pins that do not toggle or get sampled at boot.
// Not allowed, among others:
//   0, 2, 5, 12, 15  strapping pins (sampled at boot; some toggle)
//   1, 3             Serial (UART0): toggles during boot logging
//   6 to 11          the module's flash
//   13, 14           JTAG; 14 outputs a signal at boot
//   34 to 39         input only
// GPIO 16 and 17 are free on ESP-WROOM-32 (no PSRAM); on a WROVER module they
// are taken by PSRAM.
constexpr bool isAllowedRelayPin(int gpio) {
  switch (gpio) {
    case 4:
    case 16:
    case 17:
    case 18:
    case 19:
    case 21:
    case 22:
    case 23:
    case 25:
    case 26:
    case 27:
    case 32:
    case 33:
      return true;
    default:
      return false;
  }
}

template <typename T, size_t N>
constexpr bool allAllowedRelayPins(const T (&pins)[N]) {
  for (size_t i = 0; i < N; ++i) {
    if (!isAllowedRelayPin(static_cast<int>(pins[i]))) {
      return false;
    }
  }
  return true;
}

template <typename T, size_t N>
constexpr bool allDistinct(const T (&pins)[N]) {
  for (size_t i = 0; i < N; ++i) {
    for (size_t j = i + 1; j < N; ++j) {
      if (pins[i] == pins[j]) {
        return false;
      }
    }
  }
  return true;
}
