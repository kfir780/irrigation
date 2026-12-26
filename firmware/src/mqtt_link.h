#pragma once

#include <Arduino.h>
#include <contract_constants.h>
#include <mqtt_client.h>
#include <mqtt_items.h>
#include <mqtt_reconnect_policy.h>
#include <device_protocol.h>
#include <payloads.h>

#include <atomic>
#include <cstring>
#include <string>

#include "esp_time_source.h"

// The MQTT connection to the broker (DESIGN.md §4), and the only code that
// calls esp-mqtt. It runs in its own task: every esp-mqtt call can wait for the
// client's lock, which the MQTT task holds through a whole connect attempt
// (seconds), and loop() must never block for more than 2 s (README, Watchdog).
//
// loop() only uses receive(), send() and setNetworkAllowed(), which never
// wait: a FreeRTOS queue each way and an atomic flag.
//
// Every connection gets a new client; a lost one is stopped and destroyed,
// which empties its outbox, so nothing from before a reconnect is sent after
// it. Publishes carry the generation of the connection they were made for, and
// the ones for an earlier connection are dropped.
class MqttLink {
 public:
  static constexpr uint32_t PORT = 1883;
  static constexpr int KEEPALIVE_SEC = 30;
  static constexpr const char* CLIENT_ID = "irrigation-esp32";

  explicit MqttLink(const EspTimeSource& time) : time_(time) {}

 private:
  static constexpr size_t QUEUE_LENGTH = 8;
  static constexpr uint32_t TASK_STACK = 6144;
  static constexpr UBaseType_t TASK_PRIORITY = 2;
  static constexpr uint32_t BIT_CONNECTED = 1U << 0;
  static constexpr uint32_t BIT_DISCONNECTED = 1U << 1;
  // An outbox that never fills the heap while the broker is slow to answer.
  static constexpr uint64_t OUTBOX_LIMIT_BYTES = 8 * 1024;

  void pushInbound(const InboundItem& item, TickType_t wait) {
    if (xQueueSend(inbound_, &item, wait) != pdTRUE) {
      ++inboundDropped_;
    }
  }

  // In the MQTT task. Only copies into the queue and sets flags.
  static void handleEvent(void* arg, esp_event_base_t, int32_t eventId, void* eventData) {
    MqttLink& link = *static_cast<MqttLink*>(arg);
    const esp_mqtt_event_handle_t event = static_cast<esp_mqtt_event_handle_t>(eventData);
    if (event->client != link.client_.load()) {
      return;  // A client that is being stopped.
    }
    switch (static_cast<esp_mqtt_event_id_t>(eventId)) {
      case MQTT_EVENT_CONNECTED: {
        // Set before loop() can hear of it, so its first publish is not
        // dropped as being for no connection.
        link.connected_ = true;
        // Connected first, then subscribe: the retained cmd/active arrives
        // after loop() knows the connection is up.
        link.pushInbound(connectionItem(InboundItem::Kind::Connected, link.generation_.load()),
                         pdMS_TO_TICKS(1000));
        for (const TopicSpec& spec : COMMAND_TOPICS) {
          esp_mqtt_client_subscribe(event->client, spec.topic, spec.qos);
        }
        xTaskNotify(link.task_, BIT_CONNECTED, eSetBits);
        break;
      }
      case MQTT_EVENT_DISCONNECTED:
        if (link.connected_.exchange(false)) {
          link.pushInbound(connectionItem(InboundItem::Kind::Disconnected, link.generation_.load()),
                           pdMS_TO_TICKS(1000));
        }
        xTaskNotify(link.task_, BIT_DISCONNECTED, eSetBits);
        break;
      case MQTT_EVENT_DATA:
        switch (classifyData(event->current_data_offset, event->data_len, event->total_data_len)) {
          case DataChunk::LaterFragment:
            break;  // Its start was queued as too long.
          case DataChunk::Whole:
          case DataChunk::TooLong:
            link.pushInbound(messageItem(link.generation_.load(), event->topic, event->topic_len, event->data,
                                         event->data_len, event->total_data_len),
                             0);
            break;
        }
        break;
      default:
        break;
    }
  }

  void startClient() {
    const uint32_t generation = ++generation_;
    esp_mqtt_client_config_t config = {};
    config.broker.address.hostname = host_.c_str();
    config.broker.address.port = PORT;
    config.broker.address.transport = MQTT_TRANSPORT_OVER_TCP;
    config.credentials.username = username_;
    config.credentials.client_id = CLIENT_ID;
    config.credentials.authentication.password = password_;
    config.session.keepalive = KEEPALIVE_SEC;
    config.session.disable_clean_session = false;
    config.session.last_will.topic = TOPIC_STATUS.topic;
    config.session.last_will.msg = lastWill_;
    config.session.last_will.msg_len = static_cast<int>(std::strlen(lastWill_));
    config.session.last_will.qos = TOPIC_STATUS.qos;
    config.session.last_will.retain = TOPIC_STATUS.retain ? 1 : 0;
    config.network.disable_auto_reconnect = true;
    config.outbox.limit = OUTBOX_LIMIT_BYTES;

    const esp_mqtt_client_handle_t client = esp_mqtt_client_init(&config);
    if (client == nullptr) {
      Serial.println("mqtt: could not create the client");
      policy_.onDisconnected();
      return;
    }
    client_ = client;
    esp_mqtt_client_register_event(client, MQTT_EVENT_ANY, handleEvent, this);
    Serial.printf("mqtt: connecting to %s:%lu (connection %lu)\n", host_.c_str(), static_cast<unsigned long>(PORT),
                  static_cast<unsigned long>(generation));
    if (esp_mqtt_client_start(client) != ESP_OK) {
      Serial.println("mqtt: could not start the client");
      policy_.onDisconnected();
    }
  }

  // Stops and destroys the client: its outbox goes with it.
  void stopClient() {
    const esp_mqtt_client_handle_t client = client_.exchange(nullptr);
    if (connected_.exchange(false)) {
      pushInbound(connectionItem(InboundItem::Kind::Disconnected, generation_.load()), pdMS_TO_TICKS(1000));
    }
    if (client != nullptr) {
      esp_mqtt_client_stop(client);
      esp_mqtt_client_destroy(client);
    }
    Serial.println("mqtt: client stopped");
  }

  // Sends what loop() published, if it is for the connection that is up now.
  void sendOutbound() {
    unsigned dropped = 0;
    while (xQueueReceive(outbound_, &outItem_, 0) == pdTRUE) {
      const esp_mqtt_client_handle_t client = client_.load();
      if (client == nullptr || !isForCurrentConnection(outItem_.generation, generation_.load(), connected_.load())) {
        ++dropped;
        continue;
      }
      const TopicSpec& spec = *outItem_.spec;
      if (esp_mqtt_client_publish(client, spec.topic, outItem_.payload, static_cast<int>(outItem_.length), spec.qos,
                                  spec.retain ? 1 : 0) < 0) {
        Serial.printf("mqtt: publish on %s failed\n", spec.topic);
      }
    }
    if (dropped > 0) {
      Serial.printf("mqtt: dropped %u messages made for an earlier connection\n", dropped);
    }
  }

  static void run(void* self) {
    MqttLink& link = *static_cast<MqttLink*>(self);
    while (true) {
      uint32_t bits = 0;
      xTaskNotifyWait(0, UINT32_MAX, &bits, pdMS_TO_TICKS(20));
      if ((bits & BIT_CONNECTED) != 0) {
        link.policy_.onConnected();
      }
      if ((bits & BIT_DISCONNECTED) != 0) {
        link.policy_.onDisconnected();
      }
      link.sendOutbound();
      switch (link.policy_.update(link.time_.nowUs(), link.networkAllowed_.load())) {
        case MqttReconnectPolicy::Action::StartClient:
          link.startClient();
          break;
        case MqttReconnectPolicy::Action::StopClient:
          link.stopClient();
          break;
        case MqttReconnectPolicy::Action::None:
          break;
      }
    }
  }

 public:
  // Creates the queues and the task. The host is resolved by esp-mqtt on every
  // connect (lwIP resolves .local names with mDNS). False if out of memory.
  bool begin(const std::string& host, const char* username, const char* password) {
    host_ = host;
    username_ = username;
    password_ = password;
    if (!buildStatus(false, lastWill_, sizeof(lastWill_))) {
      return false;
    }
    inbound_ = xQueueCreate(QUEUE_LENGTH, sizeof(InboundItem));
    outbound_ = xQueueCreate(QUEUE_LENGTH, sizeof(OutboundItem));
    return inbound_ != nullptr && outbound_ != nullptr &&
           xTaskCreate(run, "mqtt_link", TASK_STACK, this, TASK_PRIORITY, &task_) == pdPASS;
  }

  // From loop(): MQTT runs only while Wi-Fi is joined and not in setup mode.
  void setNetworkAllowed(bool allowed) { networkAllowed_ = allowed; }

  // From loop(): the next item from the broker, without waiting.
  bool receive(InboundItem& item) { return xQueueReceive(inbound_, &item, 0) == pdTRUE; }

  // From loop(): queues a publish for the connection `generation`, without
  // waiting. False if the queue is full or the payload too long.
  bool send(const TopicSpec& spec, uint32_t generation, const char* payload) {
    OutboundItem item;
    return outboundItem(spec, generation, payload, item) && xQueueSend(outbound_, &item, 0) == pdTRUE;
  }

  // Messages from the broker dropped because loop() had not read the queue.
  uint32_t takeInboundDropped() { return inboundDropped_.exchange(0); }

 private:
  const EspTimeSource& time_;
  std::string host_;
  const char* username_ = "";
  const char* password_ = "";
  char lastWill_[32] = {};
  QueueHandle_t inbound_ = nullptr;
  QueueHandle_t outbound_ = nullptr;
  TaskHandle_t task_ = nullptr;
  MqttReconnectPolicy policy_;
  OutboundItem outItem_;  // The task's copy; too big for its stack to spare.
  std::atomic<esp_mqtt_client_handle_t> client_{nullptr};
  std::atomic<uint32_t> generation_{0};
  std::atomic<bool> connected_{false};
  std::atomic<bool> networkAllowed_{false};
  std::atomic<uint32_t> inboundDropped_{0};
};
