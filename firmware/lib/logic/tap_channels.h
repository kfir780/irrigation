#pragma once

#include <array>
#include <cstddef>

#include "tap_controller.h"

// The tap-to-relay-channel mapping, the only place it is defined (DESIGN.md
// §6: it lives only in the firmware). Channels are 0-based indexes into
// RELAY_PINS in include/pins.h: index 0 is CH1.
constexpr size_t RELAY_CHANNEL_COUNT = 8;

// Taps 1 to 6 on CH1 to CH6.
constexpr size_t ZONE_TAP_CHANNEL[ZONE_TAP_COUNT] = {0, 1, 2, 3, 4, 5};

// The main tap on CH7. CH8 has nothing on it and is always off.
constexpr size_t MAIN_TAP_CHANNEL = 6;

using RelayChannels = std::array<bool, RELAY_CHANNEL_COUNT>;

// Which relay channels are on for the controller's state. main.cpp writes
// this to the relays on every loop pass, so the outputs always follow the logic.
inline RelayChannels relayChannels(const TapController& taps) {
  RelayChannels on{};
  for (int32_t tapId = 1; tapId <= ZONE_TAP_COUNT; ++tapId) {
    on[ZONE_TAP_CHANNEL[tapId - 1]] = taps.isOpen(tapId);
  }
  on[MAIN_TAP_CHANNEL] = taps.mainOpen();
  return on;
}
