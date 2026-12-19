// Firmware: fail closed at boot, task watchdog on the loop, tap logic driving
// the relays, the MQTT protocol layer, boot log, status LED. No Wi-Fi or MQTT
// client yet (the next task, DESIGN.md §3): what would be published is printed
// to Serial, and nothing can make the system active yet, so no relay opens.

#include <Arduino.h>
#include <blinker.h>
#include <device_identity.h>
#include <device_protocol.h>
#include <driver/gpio.h>
#include <esp_err.h>
#include <esp_system.h>
#include <esp_task_wdt.h>
#include <reset_reason.h>
#include <tap_channels.h>
#include <tap_controller.h>

#include <cstring>
#include <optional>

#include "esp_random_source.h"
#include "esp_time_source.h"
#include "pins.h"
#include "watchdog_config.h"

#ifndef IRRIGATION_HANG_TEST
#define IRRIGATION_HANG_TEST 0
#endif

#ifndef IRRIGATION_SERIAL_COMMANDS
#define IRRIGATION_SERIAL_COMMANDS 0
#endif

#if IRRIGATION_HANG_TEST
#include <hang_test_trigger.h>
#endif

#if IRRIGATION_SERIAL_COMMANDS
#include <serial_command.h>
#endif

static_assert(RELAY_CHANNEL_COUNT == RELAY_COUNT, "the tap mapping and pins.h must agree on the channel count");

namespace {

#if IRRIGATION_HANG_TEST
// Fast blink, so a board running the hang test build is easy to spot.
constexpr int64_t BLINK_HALF_PERIOD_US = 100 * 1000;
#else
constexpr int64_t BLINK_HALF_PERIOD_US = 500 * 1000;
#endif

constexpr uint32_t RELAY_ON_LEVEL = RELAY_OFF_LEVEL ? 0 : 1;

const EspTimeSource timeSource;
Blinker blinker(timeSource, BLINK_HALF_PERIOD_US);
// Starts inactive with every tap closed (DESIGN.md §3).
TapController tapController(timeSource);

// Prints what would be published, until the MQTT client replaces it (next
// task), e.g. "publish irrigation/state {...} (qos 1, retained)".
class SerialPublisher : public Publisher {
 public:
  void publish(const TopicSpec& spec, const char* payload) override {
    Serial.printf("publish %s %s (qos %u%s)\n", spec.topic, payload, static_cast<unsigned>(spec.qos),
                  spec.retain ? ", retained" : "");
  }
};

class SerialLogger : public Logger {
 public:
  void log(const char* line) override { Serial.println(line); }
};

EspRandomSource randomSource;
SerialPublisher publisher;
SerialLogger logger;
// Made in setup(), once the reset reason is known. The next task makes the
// identity after Wi-Fi starts, so bootId is truly random (DESIGN.md §4).
std::optional<DeviceIdentity> identity;
std::optional<DeviceProtocol> protocol;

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

// Writes every relay from the channels, on every loop pass, so the outputs
// always follow the tap logic.
void applyRelays(const RelayChannels& channels) {
  for (size_t channel = 0; channel < RELAY_CHANNEL_COUNT; ++channel) {
    ESP_ERROR_CHECK(gpio_set_level(RELAY_PINS[channel], channels[channel] ? RELAY_ON_LEVEL : RELAY_OFF_LEVEL));
  }
}

// One line, e.g. "state: active, open 1 (57 s), 3 (600 s), main open".
void logState() {
  Serial.print("state: ");
  Serial.print(tapController.active() ? "active" : "inactive");
  bool anyOpen = false;
  for (int32_t tapId = 1; tapId <= ZONE_TAP_COUNT; ++tapId) {
    if (tapController.isOpen(tapId)) {
      Serial.printf("%s %ld (%lu s)", anyOpen ? "," : ", open", static_cast<long>(tapId),
                    static_cast<unsigned long>(tapController.remainingSec(tapId)));
      anyOpen = true;
    }
  }
  Serial.println(anyOpen ? ", main open" : ", no tap open");
}

#if IRRIGATION_HANG_TEST
// CH8 has no valve on it.
constexpr size_t HANG_TEST_CHANNEL = RELAY_CHANNEL_COUNT - 1;
bool hangTestRelayOn = false;

// Turns CH8 on from HANG_TEST_RELAY_ON_AT_US. The relays follow the channels on
// every pass, so CH8 is set in the channels, not on the pin.
void hangTestSetChannels(RelayChannels& channels) {
  if (hangTestStep(timeSource.nowUs()) == HangTestStep::Running) {
    return;
  }
  channels[HANG_TEST_CHANNEL] = true;
  if (!hangTestRelayOn) {
    hangTestRelayOn = true;
    Serial.println("HANG TEST: CH8 on");
  }
}

// Freezes the loop without feeding the watchdog, after CH8 has been on.
void hangTestFreezeWhenDue() {
  if (hangTestStep(timeSource.nowUs()) != HangTestStep::Hang) {
    return;
  }
  Serial.printf("HANG TEST: freezing loop now; the watchdog resets the chip in %lu ms\n",
                static_cast<unsigned long>(WATCHDOG_TIMEOUT_MS));
  Serial.flush();
  // volatile, so the compiler keeps the endless loop.
  volatile bool frozen = true;
  while (frozen) {
  }
}
#endif

#if IRRIGATION_SERIAL_COMMANDS
// Long enough for any valid MQTT command (MAX_COMMAND_LENGTH) plus its topic.
constexpr size_t SERIAL_LINE_CAPACITY = 600;
LineBuffer<SERIAL_LINE_CAPACITY> serialLine;
uint32_t shortcutSequence = 0;

void printHelp() {
  Serial.println("commands: active on | active off | open <tap> <sec> | close <tap> | report | state | help");
  Serial.println(R"(or an MQTT message: cmd/tap {"commandId":"<uuid>","action":"open","tapId":1,"durationSec":10})");
}

// Everything goes through the protocol layer, as if it came over MQTT, so the
// terminal shows exactly what the device would publish.
void runSerialCommand(const char* line, const SerialCommand& command) {
  char payload[MAX_COMMAND_LENGTH];
  switch (command.kind) {
    case SerialCommand::Kind::Help:
      printHelp();
      return;
    case SerialCommand::Kind::State:
      logState();
      return;
    case SerialCommand::Kind::Mqtt:
      protocol->receive(command.topic, line + command.payloadOffset, std::strlen(line + command.payloadOffset));
      break;
    case SerialCommand::Kind::ActiveOn:
    case SerialCommand::Kind::ActiveOff:
    case SerialCommand::Kind::Open:
    case SerialCommand::Kind::Close:
    case SerialCommand::Kind::Report: {
      const TopicSpec* topic = shortcutMessage(command, ++shortcutSequence, payload, sizeof(payload));
      Serial.printf("receive %s %s\n", topic->topic, payload);
      protocol->receive(topic->topic, payload, std::strlen(payload));
      break;
    }
    case SerialCommand::Kind::Invalid:
      Serial.print("unknown command; ");
      printHelp();
      return;
  }
  logState();
}

// Reads only what has arrived, so it never blocks the loop.
void readSerialCommands() {
  while (Serial.available() > 0) {
    const int c = Serial.read();
    if (c < 0) {
      return;
    }
    switch (serialLine.push(static_cast<char>(c))) {
      case LineBuffer<SERIAL_LINE_CAPACITY>::Result::Line:
        Serial.printf("> %s\n", serialLine.line());
        runSerialCommand(serialLine.line(), parseSerialCommand(serialLine.line()));
        break;
      case LineBuffer<SERIAL_LINE_CAPACITY>::Result::TooLong:
        Serial.printf("line too long (max %u characters)\n", static_cast<unsigned>(SERIAL_LINE_CAPACITY));
        break;
      case LineBuffer<SERIAL_LINE_CAPACITY>::Result::Pending:
        break;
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
#if IRRIGATION_SERIAL_COMMANDS
  Serial.println("*** SERIAL COMMAND BUILD: NOT FOR USE WITH VALVES ***");
#endif
  const esp_reset_reason_t reason = esp_reset_reason();
  Serial.printf("irrigation firmware: boot, reset reason %s (raw %d)\n", resetReasonName(reason),
                static_cast<int>(reason));
  Serial.printf("all %u relays off (off level %lu), watchdog %lu ms\n", static_cast<unsigned>(RELAY_COUNT),
                static_cast<unsigned long>(RELAY_OFF_LEVEL), static_cast<unsigned long>(WATCHDOG_TIMEOUT_MS));
  logState();

  identity.emplace(randomSource, timeSource, resetReasonName(reason));
  protocol.emplace(tapController, timeSource, *identity, publisher, logger);
  // As if just connected: the next task calls this once subscribed.
  protocol->announce();
#if IRRIGATION_SERIAL_COMMANDS
  printHelp();
#endif

  pinMode(STATUS_LED_PIN, OUTPUT);
  digitalWrite(STATUS_LED_PIN, LOW);
  blinker.start();
}

void loop() {
  // The only place that feeds the watchdog. Nothing in loop() may block for
  // more than 2 s (README, Watchdog).
  ESP_ERROR_CHECK(esp_task_wdt_reset());

  // Commands first, then the timers, then the relays: an open that has already
  // ended (0 s) is closed by tick() before it can reach a relay.
#if IRRIGATION_SERIAL_COMMANDS
  readSerialCommands();
#endif

  // Closes the taps whose time is up, and publishes the state on a change or
  // when it is due.
  protocol->tick();

  RelayChannels channels = relayChannels(tapController);
#if IRRIGATION_HANG_TEST
  hangTestSetChannels(channels);
#endif
  applyRelays(channels);

  if (blinker.update()) {
    digitalWrite(STATUS_LED_PIN, blinker.isOn() ? HIGH : LOW);
  }

#if IRRIGATION_HANG_TEST
  hangTestFreezeWhenDue();
#endif
}
