// Firmware skeleton: fail closed at boot, log to Serial, blink the status LED.
// No Wi-Fi, MQTT or watchdog yet (later tasks, DESIGN.md §3).

#include <Arduino.h>
#include <blinker.h>
#include <driver/gpio.h>
#include <esp_err.h>
#include <esp_system.h>

#include "esp_time_source.h"
#include "pins.h"

namespace {

constexpr int64_t BLINK_HALF_PERIOD_US = 500 * 1000;

const EspTimeSource timeSource;
Blinker blinker(timeSource, BLINK_HALF_PERIOD_US);

// Fail closed (DESIGN.md §3): every relay off, before anything else runs.
// Not digitalWrite(): in Arduino core 3.x it writes nothing on a pin that
// pinMode() has not claimed yet (esp32-hal-gpio.c logs "IO is not set as
// GPIO"). So the off level is latched first with ESP-IDF, and only then is the
// output enabled, so the pin never drives the "on" level. gpio_config() also
// selects the pin's GPIO function and releases GPIO 25 to 27 from the RTC
// domain, which gpio_set_direction() does not.
void setAllRelaysOff() {
  uint64_t mask = 0;
  for (const gpio_num_t pin : RELAY_PINS) {
    ESP_ERROR_CHECK(gpio_set_level(pin, RELAY_OFF_LEVEL));
    mask |= 1ULL << pin;
  }
  const gpio_config_t config = {
      .pin_bit_mask = mask,
      .mode = RELAY_DRIVE_MODE,
      .pull_up_en = GPIO_PULLUP_DISABLE,
      .pull_down_en = GPIO_PULLDOWN_DISABLE,
      .intr_type = GPIO_INTR_DISABLE,
  };
  ESP_ERROR_CHECK(gpio_config(&config));
}

}  // namespace

void setup() {
  setAllRelaysOff();

  Serial.begin(115200);
  Serial.printf("irrigation firmware: boot, reset reason %d\n", static_cast<int>(esp_reset_reason()));
  Serial.printf("all %u relays off (off level %lu)\n", static_cast<unsigned>(RELAY_COUNT),
                static_cast<unsigned long>(RELAY_OFF_LEVEL));

  pinMode(STATUS_LED_PIN, OUTPUT);
  digitalWrite(STATUS_LED_PIN, LOW);
  blinker.start();
}

void loop() {
  if (blinker.update()) {
    digitalWrite(STATUS_LED_PIN, blinker.isOn() ? HIGH : LOW);
  }
}
