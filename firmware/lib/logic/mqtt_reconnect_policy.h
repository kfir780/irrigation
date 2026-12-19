#pragma once

#include <cstdint>

// When the MQTT link task creates and destroys its client (README, MQTT). Pure.
//
// A client is made only while the network is allowed (Wi-Fi joined, not in
// setup mode). Every connection gets a new client, and a lost or failed one is
// destroyed at once, so nothing left in its outbox is sent later (DESIGN.md
// §4). Before the next client: 2 s, doubling after every attempt that did not
// connect, up to 30 s; back to 2 s once connected.
class MqttReconnectPolicy {
 public:
  enum class Action : uint8_t { None, StartClient, StopClient };

  static constexpr int64_t FIRST_WAIT_US = 2LL * 1000 * 1000;
  static constexpr int64_t MAX_WAIT_US = 30LL * 1000 * 1000;

 private:
  Action stop(int64_t nowUs) {
    hasClient_ = false;
    connected_ = false;
    nextStartUs_ = nowUs + waitUs_;
    waitUs_ = waitUs_ * 2 > MAX_WAIT_US ? MAX_WAIT_US : waitUs_ * 2;
    return Action::StopClient;
  }

 public:
  // The client said it connected.
  void onConnected() {
    connected_ = true;
    waitUs_ = FIRST_WAIT_US;
  }

  // The client said it lost or could not make its connection.
  void onDisconnected() { lost_ = true; }

  // Call often; carry out the action it returns.
  Action update(int64_t nowUs, bool networkAllowed) {
    if (hasClient_ && (lost_ || !networkAllowed)) {
      lost_ = false;
      return stop(nowUs);
    }
    lost_ = false;
    if (!hasClient_ && networkAllowed && nowUs >= nextStartUs_) {
      hasClient_ = true;
      return Action::StartClient;
    }
    return Action::None;
  }

  bool connected() const { return connected_; }

 private:
  bool hasClient_ = false;
  bool connected_ = false;
  bool lost_ = false;
  int64_t nextStartUs_ = 0;
  int64_t waitUs_ = FIRST_WAIT_US;
};
