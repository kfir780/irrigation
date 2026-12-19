// Firmware: fail closed at boot, task watchdog on the loop, boot log, status LED.
// No Wi-Fi or MQTT yet (later tasks, DESIGN.md §3).

#include <Arduino.h>
#include <blinker.h>
#include <driver/gpio.h>
#include <esp_err.h>
#include <esp_system.h>
#include <esp_task_wdt.h>
#include <reset_reason.h>

#include "esp_time_source.h"
#include "pins.h"
#include "watchdog_config.h"

#ifndef IRRIGATION_HANG_TEST
#define IRRIGATION_HANG_TEST 0
#endif

#if IRRIGATION_HANG_TEST
#include <hang_test_trigger.h>
#endif

namespace {

#if IRRIGATION_HANG_TEST
// Fast blink, so a board running the hang test build is easy to spot.
constexpr int64_t BLINK_HALF_PERIOD_US = 100 * 1000;
#else
constexpr int64_t BLINK_HALF_PERIOD_US = 500 * 1000;
#endif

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

// The task watchdog (DESIGN.md §3) watches this task, the loop task: if loop()
// is not called again within WATCHDOG_TIMEOUT_MS, the chip panics and reboots,
// and boots fail closed. Arduino starts the watchdog but does not watch the
// loop task by default. Not enableLoopWDT(): it only logs when it fails, which
// would leave the loop unwatched. A failure here aborts, so the chip reboots
// with all relays off.
void startWatchdog() {
  const esp_task_wdt_config_t config = {
      .timeout_ms = WATCHDOG_TIMEOUT_MS,
      .idle_core_mask = WATCHDOG_IDLE_CORE_MASK,
      .trigger_panic = true,
  };
  ESP_ERROR_CHECK(esp_task_wdt_reconfigure(&config));
  ESP_ERROR_CHECK(esp_task_wdt_add(nullptr));
}

#if IRRIGATION_HANG_TEST
// CH8 has no valve on it.
constexpr gpio_num_t HANG_TEST_RELAY_PIN = RELAY_PINS[RELAY_COUNT - 1];
constexpr uint32_t RELAY_ON_LEVEL = RELAY_OFF_LEVEL ? 0 : 1;
bool hangTestRelayOn = false;

// Turns CH8 on, then freezes the loop without feeding the watchdog.
void runHangTest() {
  const HangTestStep step = hangTestStep(timeSource.nowUs());
  if (step != HangTestStep::Running && !hangTestRelayOn) {
    ESP_ERROR_CHECK(gpio_set_level(HANG_TEST_RELAY_PIN, RELAY_ON_LEVEL));
    hangTestRelayOn = true;
    Serial.println("HANG TEST: CH8 on");
  }
  if (step == HangTestStep::Hang) {
    Serial.printf("HANG TEST: freezing loop now; the watchdog resets the chip in %lu ms\n",
                  static_cast<unsigned long>(WATCHDOG_TIMEOUT_MS));
    Serial.flush();
    // volatile, so the compiler keeps the endless loop.
    volatile bool frozen = true;
    while (frozen) {
    }
  }
}
#endif

}  // namespace

void setup() {
  setAllRelaysOff();
  startWatchdog();

  Serial.begin(115200);
#if IRRIGATION_HANG_TEST
  Serial.println("*** HANG TEST BUILD: NOT FOR USE WITH VALVES ***");
#endif
  const esp_reset_reason_t reason = esp_reset_reason();
  Serial.printf("irrigation firmware: boot, reset reason %s (raw %d)\n", resetReasonName(reason),
                static_cast<int>(reason));
  Serial.printf("all %u relays off (off level %lu), watchdog %lu ms\n", static_cast<unsigned>(RELAY_COUNT),
                static_cast<unsigned long>(RELAY_OFF_LEVEL), static_cast<unsigned long>(WATCHDOG_TIMEOUT_MS));

  pinMode(STATUS_LED_PIN, OUTPUT);
  digitalWrite(STATUS_LED_PIN, LOW);
  blinker.start();
}

void loop() {
  // The only place that feeds the watchdog. Nothing in loop() may block for
  // more than 2 s (README, Watchdog).
  ESP_ERROR_CHECK(esp_task_wdt_reset());

  if (blinker.update()) {
    digitalWrite(STATUS_LED_PIN, blinker.isOn() ? HIGH : LOW);
  }

#if IRRIGATION_HANG_TEST
  runHangTest();
#endif
}
