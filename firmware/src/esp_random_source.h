#pragma once

#include <esp_random.h>

#include <device_identity.h>

// The hardware random number generator. Truly random only once Wi-Fi (or
// Bluetooth) has started; before that it is a pseudo-random sequence
// (ESP-IDF docs, Random Number Generation).
class EspRandomSource : public RandomSource {
 public:
  uint32_t next() override { return esp_random(); }
};
