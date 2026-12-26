// Firmware: fail closed at boot, task watchdog on the loop, tap logic driving
// the relays, the MQTT protocol layer and client, Wi-Fi with a setup portal,
// the active flag in flash, boot log, status LED (DESIGN.md §3, §4).

#include <Arduino.h>
#include <WiFi.h>
#include <device_identity.h>
#include <active_flag_store.h>
#include <device_protocol.h>
#include <esp_heap_caps.h>
#include <driver/gpio.h>
#include <esp_err.h>
#include <esp_system.h>
#include <esp_task_wdt.h>
#include <esp_wifi.h>
#include <network_supervisor.h>
#include <reset_reason.h>
#include <slowest_pass.h>
#include <status_led.h>
#include <tap_channels.h>
#include <tap_controller.h>

#include <cstring>
#include <optional>

#include "esp_random_source.h"
#include "esp_time_source.h"
#include "mqtt_link.h"
#include "nvs_active_storage.h"
#include "pins.h"
#include "settings_store.h"
#include "setup_portal.h"
#include "watchdog_config.h"

// Credentials are never committed (DESIGN.md §9): copy secrets.h.example.
#if !__has_include("../secrets.h")
#error "firmware/secrets.h is missing: copy firmware/secrets.h.example to firmware/secrets.h and fill it in (README)."
#endif
#include "../secrets.h"

static_assert(MQTT_PAYLOAD_CAPACITY == MAX_COMMAND_LENGTH && MQTT_PAYLOAD_CAPACITY == MAX_PAYLOAD_LENGTH,
              "the MQTT queues must hold every command and every payload the protocol builds");
static_assert(sizeof(MQTT_USERNAME) > 1, "MQTT_USERNAME is empty (secrets.h)");
static_assert(sizeof(SETUP_AP_PASSWORD) - 1 >= 8, "SETUP_AP_PASSWORD needs at least 8 characters (WPA2)");
static_assert(sizeof(SETUP_AP_PASSWORD) - 1 <= 63, "SETUP_AP_PASSWORD has at most 63 characters (WPA2)");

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

constexpr uint32_t RELAY_ON_LEVEL = RELAY_OFF_LEVEL ? 0 : 1;

const EspTimeSource timeSource;
// The blue LED shows the network state (README, Status LED).
StatusLed statusLed(timeSource);
// Starts inactive with every tap closed (DESIGN.md §3).
TapController tapController(timeSource);

MqttLink mqttLink(timeSource);
// What loop() knows of the connection, from the link's queue: publishes are
// made only while connected, tagged with the connection they are for.
bool mqttConnected = false;
uint32_t mqttGeneration = 0;

// Hands every publish to the MQTT link, and logs it, e.g.
// "publish irrigation/state {...} (qos 1, retained)". Nothing is kept for
// later while MQTT is down: announce() sends a fresh state on every connect.
class MqttPublisher : public Publisher {
 public:
  void publish(const TopicSpec& spec, const char* payload) override {
    const char* outcome = "";
    if (!mqttConnected) {
      outcome = ", not sent: MQTT down";
    } else if (!mqttLink.send(spec, mqttGeneration, payload)) {
      outcome = ", not sent: queue full";
    }
    Serial.printf("publish %s %s (qos %u%s%s)\n", spec.topic, payload, static_cast<unsigned>(spec.qos),
                  spec.retain ? ", retained" : "", outcome);
  }
};

class SerialLogger : public Logger {
 public:
  void log(const char* line) override { Serial.println(line); }
};

EspRandomSource randomSource;
MqttPublisher publisher;
SerialLogger logger;
// Made in setup() after Wi-Fi has started, so bootId is truly random
// (DESIGN.md §4).
std::optional<DeviceIdentity> identity;
std::optional<DeviceProtocol> protocol;

NvsActiveStorage activeStorage;
ActiveFlagStore activeFlag(activeStorage);
const SettingsStore settingsStore;
NetworkSettings networkSettings;
std::optional<NetworkSupervisor> network;
SetupPortal setupPortal(settingsStore);
bool stationWasConnected = false;
bool powerSaveLogged = false;
// Set once the portal saved new settings; the reboot follows a second later, so
// the phone gets the "Saved" page first.
int64_t rebootAtUs = -1;
SlowestPass slowestPass(0);

// The BOOT button: held 5 s, it opens the setup portal. GPIO 0 is a strapping
// pin, read only after boot; the board has a pull-up on it.
constexpr uint8_t BOOT_BUTTON_PIN = 0;
constexpr const char* DEVICE_HOSTNAME = "irrigation-esp32";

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

// Turns Wi-Fi power save (modem sleep) off (DESIGN.md §3): it can delay or lose
// traffic to the board, which is mains powered. The router's APSD must be off
// too: this alone does not make MQTT connect with it on (README). The core turns
// power save on by default. Called again after every mode change and before
// every join, as the driver does not document that it keeps the setting.
// Logs what the driver really uses: once when off, every time when not.
void keepWifiAwake() {
  const bool set = WiFi.setSleep(false);
  if (!WiFi.STA.started()) {
    return;  // Stored; the core applies it when the station starts.
  }
  wifi_ps_type_t powerSave = WIFI_PS_MIN_MODEM;
  if (!set || esp_wifi_get_ps(&powerSave) != ESP_OK || powerSave != WIFI_PS_NONE) {
    Serial.println("WARNING: wifi power save is not off; the board may be unreachable");
    powerSaveLogged = true;
  } else if (!powerSaveLogged) {
    Serial.println("wifi: power save off");
    powerSaveLogged = true;
  }
}

// Starts the Wi-Fi radio in station mode. Nothing is joined yet: the network
// supervisor decides when. The core does not store or retry anything itself.
void startWifi() {
  WiFi.persistent(false);
  WiFi.setAutoReconnect(false);
  WiFi.setHostname(DEVICE_HOSTNAME);
  keepWifiAwake();
  WiFi.mode(WIFI_STA);
}

void warnAboutExampleSecrets() {
  if (std::strcmp(MQTT_PASSWORD, "change-me") == 0 || std::strcmp(SETUP_AP_PASSWORD, "change-me") == 0) {
    Serial.println("WARNING: secrets.h still has the example values (change-me)");
  }
}

void logStationChange() {
  const bool connected = WiFi.isConnected();
  if (connected == stationWasConnected) {
    return;
  }
  stationWasConnected = connected;
  if (connected) {
    keepWifiAwake();
    Serial.printf("wifi: joined %s, address %s\n", networkSettings.wifiSsid.c_str(), WiFi.localIP().toString().c_str());
  } else {
    Serial.println("wifi: disconnected");
  }
}

// Setup mode (DESIGN.md §3): every tap closed, no MQTT; only a reboot ends it.
void startSetupMode() {
  if (tapController.closeAllTaps()) {
    logState();
  }
  WiFi.disconnect();
  if (setupPortal.start(networkSettings, SETUP_AP_PASSWORD)) {
    keepWifiAwake();  // The mode changed to access point + station.
    Serial.printf("setup mode: join Wi-Fi \"%s\" and open http://%s/\n", SetupPortal::AP_NAME,
                  WiFi.softAPIP().toString().c_str());
  } else {
    Serial.println("setup mode: the access point did not start; restarting");
    rebootAtUs = timeSource.nowUs();
  }
}

// Carries out what the network supervisor decides. Every call here returns at
// once: WiFi.begin() only starts joining, and the portal runs in its own task.
void runNetwork() {
  const int64_t nowUs = timeSource.nowUs();
  if (rebootAtUs >= 0) {
    if (nowUs >= rebootAtUs) {
      Serial.println("network: restarting");
      Serial.flush();
      ESP.restart();
    }
    return;
  }
  if (setupPortal.saved()) {
    Serial.println("setup mode: settings saved");
    rebootAtUs = nowUs + 1000 * 1000;
    return;
  }

  if (!powerSaveLogged) {
    keepWifiAwake();  // Until the radio has started, so the boot log has it.
  }
  logStationChange();
  const bool inPortal = network->inPortal();
  const NetworkSupervisor::Inputs inputs{nowUs, WiFi.isConnected(), inPortal ? setupPortal.clients() : 0U,
                                         digitalRead(BOOT_BUTTON_PIN) == LOW};
  switch (network->update(inputs)) {
    case NetworkSupervisor::Action::None:
      break;
    case NetworkSupervisor::Action::ConnectStation:
      Serial.printf("wifi: joining %s\n", networkSettings.wifiSsid.c_str());
      keepWifiAwake();
      WiFi.begin(networkSettings.wifiSsid.c_str(), networkSettings.wifiPassword.c_str());
      break;
    case NetworkSupervisor::Action::AbandonStation:
      Serial.println("wifi: not joined, trying again later");
      WiFi.disconnect();
      break;
    case NetworkSupervisor::Action::StartPortal:
      startSetupMode();
      break;
    case NetworkSupervisor::Action::Reboot:
      Serial.println(inputs.stationConnected ? "setup mode: joined the saved network"
                                             : "setup mode: no phone for 10 minutes");
      rebootAtUs = nowUs;
      break;
  }
  if (network->inPortal() && tapController.closeAllTaps()) {
    logState();
  }
}

// Once a minute: the slowest loop() pass, and the heap, which must stay stable
// while MQTT clients are made and destroyed on every reconnect (README, MQTT).
void logSlowestPass(int64_t passStartUs) {
  const int64_t nowUs = timeSource.nowUs();
  slowestPass.record(passStartUs, nowUs);
  int64_t slowestUs = 0;
  if (slowestPass.report(nowUs, slowestUs)) {
    Serial.printf("loop: slowest pass %lu ms in the last minute; heap free %lu, largest block %lu, lowest %lu bytes\n",
                  static_cast<unsigned long>(slowestUs / 1000), static_cast<unsigned long>(ESP.getFreeHeap()),
                  static_cast<unsigned long>(heap_caps_get_largest_free_block(MALLOC_CAP_8BIT)),
                  static_cast<unsigned long>(ESP.getMinFreeHeap()));
  }
}

// What came from the broker: at most a few items per pass, so loop() stays
// short. Only loop() touches the protocol and the tap controller.
void readMqtt() {
  constexpr int MAX_ITEMS_PER_PASS = 4;
  static InboundItem item;  // Too big for the loop task's stack to spare.
  for (int i = 0; i < MAX_ITEMS_PER_PASS && mqttLink.receive(item); ++i) {
    switch (item.kind) {
      case InboundItem::Kind::Connected:
        mqttConnected = true;
        mqttGeneration = item.generation;
        Serial.printf("mqtt: connected to %s\n", networkSettings.brokerHost.c_str());
        protocol->announce();
        break;
      case InboundItem::Kind::Disconnected:
        if (mqttConnected && item.generation == mqttGeneration) {
          mqttConnected = false;
          Serial.println("mqtt: disconnected");
        }
        break;
      case InboundItem::Kind::Message:
        protocol->receive(item.topic, item.payload, item.length);
        logState();
        break;
    }
  }
  const uint32_t dropped = mqttLink.takeInboundDropped();
  if (dropped > 0) {
    Serial.printf("mqtt: %lu received messages dropped, queue full\n", static_cast<unsigned long>(dropped));
  }
}

// Saves the mode when a command changed it (only then: flash wear).
void saveActiveFlag() {
  const bool active = tapController.active();
  static bool lastFailed = false;
  const bool ok = activeFlag.update(active);
  if (!ok && !lastFailed) {
    Serial.println("active flag: could not save to flash; trying again");
  }
  lastFailed = !ok;
}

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
  warnAboutExampleSecrets();
  logState();

  networkSettings = settingsStore.load();
  Serial.printf("network: wifi %s, broker %s\n",
                networkSettings.hasWifi() ? networkSettings.wifiSsid.c_str() : "(none saved)",
                networkSettings.brokerHost.c_str());
  startWifi();
  network.emplace(networkSettings.hasWifi());
  pinMode(BOOT_BUTTON_PIN, INPUT_PULLUP);

  // Inactive if never stored; the retained cmd/active corrects it once MQTT
  // connects (DESIGN.md §3).
  const bool storedActive = activeFlag.load();
  tapController.setActive(storedActive);
  Serial.printf("active flag from flash: %s\n", storedActive ? "active" : "inactive");

  // After startWifi(): esp_random() is truly random only with the radio on.
  identity.emplace(randomSource, timeSource, resetReasonName(reason));
  protocol.emplace(tapController, timeSource, *identity, publisher, logger);
  // announce() follows every MQTT connect (readMqtt()).
  if (!mqttLink.begin(networkSettings.brokerHost, MQTT_USERNAME, MQTT_PASSWORD)) {
    Serial.println("mqtt: could not start the link task; restarting");
    Serial.flush();
    ESP.restart();
  }
#if IRRIGATION_SERIAL_COMMANDS
  printHelp();
#endif

  pinMode(STATUS_LED_PIN, OUTPUT);
  digitalWrite(STATUS_LED_PIN, LOW);
}

void loop() {
  const int64_t passStartUs = timeSource.nowUs();
  // The only place that feeds the watchdog. Nothing in loop() may block for
  // more than 2 s (README, Watchdog).
  ESP_ERROR_CHECK(esp_task_wdt_reset());

  // Commands first (serial, then MQTT), then the network (setup mode closes
  // every tap), then the timers, then the relays: an open that has already
  // ended (0 s) is closed by tick() before it can reach a relay.
#if IRRIGATION_SERIAL_COMMANDS
  readSerialCommands();
#endif
  readMqtt();
  saveActiveFlag();
  runNetwork();
  mqttLink.setNetworkAllowed(WiFi.isConnected() && !network->inPortal());

  // Closes the taps whose time is up, and publishes the state on a change or
  // when it is due.
  if (protocol->tick()) {
    logState();
  }

  RelayChannels channels = relayChannels(tapController);
#if IRRIGATION_HANG_TEST
  hangTestSetChannels(channels);
#endif
  applyRelays(channels);

#if IRRIGATION_HANG_TEST
  const LedPattern ledPattern = LedPattern::HangTest;
#else
  const LedPattern ledPattern = networkLedPattern(network->inPortal(), WiFi.isConnected(), mqttConnected);
#endif
  if (statusLed.update(ledPattern)) {
    digitalWrite(STATUS_LED_PIN, statusLed.isOn() ? HIGH : LOW);
  }

#if IRRIGATION_HANG_TEST
  hangTestFreezeWhenDue();
#endif
  logSlowestPass(passStartUs);
}
