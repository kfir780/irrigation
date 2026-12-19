#pragma once

#include <cstdint>

// Decides what the network does next: join the saved Wi-Fi, back off, open the
// setup portal, or reboot (DESIGN.md §3, Network). Pure: loop() passes what it
// sees and carries out the action, so every rule is tested on the PC.
//
// Station mode:
//   - nothing saved: open the portal at once;
//   - saved, but not joined within PORTAL_AFTER_US of boot: open the portal
//     (a router still booting after a power cut gets that long);
//   - once joined in this boot, a drop only means reconnecting, with a growing
//     wait between attempts (2, 4, 8 ... 60 s);
//   - BOOT held for BUTTON_HOLD_US opens the portal at any time.
// Setup mode (the portal), which only a reboot ends:
//   - the saved network is retried every PORTAL_RETRY_US, but not while a
//     phone is connected to the setup access point (joining could move the
//     radio to another channel and drop it mid-form); joining reboots;
//   - with something saved and no phone connected for PORTAL_IDLE_US: reboot.
//     With nothing saved it stays open.
class NetworkSupervisor {
 public:
  enum class Action : uint8_t { None, ConnectStation, AbandonStation, StartPortal, Reboot };

  struct Inputs {
    int64_t nowUs;
    bool stationConnected;
    unsigned portalClients;  // Phones on the setup access point.
    bool bootButtonPressed;
  };

  static constexpr int64_t SEC_US = 1000 * 1000;
  static constexpr int64_t ATTEMPT_TIMEOUT_US = 15 * SEC_US;
  static constexpr int64_t FIRST_BACKOFF_US = 2 * SEC_US;
  static constexpr int64_t MAX_BACKOFF_US = 60 * SEC_US;
  static constexpr int64_t PORTAL_AFTER_US = 180 * SEC_US;
  static constexpr int64_t PORTAL_RETRY_US = 30 * SEC_US;
  static constexpr int64_t PORTAL_IDLE_US = 600 * SEC_US;
  static constexpr int64_t BUTTON_HOLD_US = 5 * SEC_US;

  explicit NetworkSupervisor(bool hasSavedWifi) : hasSavedWifi_(hasSavedWifi) {}

 private:
  Action startPortal(int64_t nowUs) {
    inPortal_ = true;
    attempting_ = false;
    lastClientUs_ = nowUs;
    nextAttemptUs_ = nowUs + PORTAL_RETRY_US;
    return Action::StartPortal;
  }

  void waitBeforeNextAttempt(int64_t nowUs) {
    nextAttemptUs_ = nowUs + backoffUs_;
    backoffUs_ = backoffUs_ * 2 > MAX_BACKOFF_US ? MAX_BACKOFF_US : backoffUs_ * 2;
  }

  Action startAttempt(int64_t nowUs) {
    attempting_ = true;
    attemptStartedUs_ = nowUs;
    return Action::ConnectStation;
  }

  // Tracks how long BOOT has been held down.
  bool buttonHeld(const Inputs& in) {
    if (!in.bootButtonPressed) {
      buttonDownSinceUs_ = -1;
      return false;
    }
    if (buttonDownSinceUs_ < 0) {
      buttonDownSinceUs_ = in.nowUs;
    }
    return in.nowUs - buttonDownSinceUs_ >= BUTTON_HOLD_US;
  }

  Action updateStation(const Inputs& in) {
    if (!hasSavedWifi_ || buttonHeld(in)) {
      return startPortal(in.nowUs);
    }
    if (in.stationConnected) {
      joined_ = true;
      wasConnected_ = true;
      attempting_ = false;
      backoffUs_ = FIRST_BACKOFF_US;
      return Action::None;
    }
    if (wasConnected_) {  // Just dropped: wait, then reconnect.
      wasConnected_ = false;
      waitBeforeNextAttempt(in.nowUs);
      return Action::None;
    }
    if (!joined_ && in.nowUs >= PORTAL_AFTER_US) {
      return startPortal(in.nowUs);
    }
    if (attempting_) {
      if (in.nowUs - attemptStartedUs_ < ATTEMPT_TIMEOUT_US) {
        return Action::None;
      }
      attempting_ = false;
      waitBeforeNextAttempt(in.nowUs);
      return Action::AbandonStation;
    }
    return in.nowUs >= nextAttemptUs_ ? startAttempt(in.nowUs) : Action::None;
  }

  Action updatePortal(const Inputs& in) {
    if (in.stationConnected) {
      return Action::Reboot;
    }
    if (in.portalClients > 0) {
      // A phone is connected: no attempt until 30 s after it leaves.
      lastClientUs_ = in.nowUs;
      nextAttemptUs_ = in.nowUs + PORTAL_RETRY_US;
      if (attempting_) {
        attempting_ = false;
        return Action::AbandonStation;
      }
      return Action::None;
    }
    if (!hasSavedWifi_) {
      return Action::None;
    }
    if (in.nowUs - lastClientUs_ >= PORTAL_IDLE_US) {
      return Action::Reboot;
    }
    if (attempting_) {
      if (in.nowUs - attemptStartedUs_ < ATTEMPT_TIMEOUT_US) {
        return Action::None;
      }
      attempting_ = false;
      nextAttemptUs_ = in.nowUs + PORTAL_RETRY_US;
      return Action::AbandonStation;
    }
    return in.nowUs >= nextAttemptUs_ ? startAttempt(in.nowUs) : Action::None;
  }

 public:
  // Call on every loop pass; carry out the action it returns.
  Action update(const Inputs& in) { return inPortal_ ? updatePortal(in) : updateStation(in); }

  // In setup mode (DESIGN.md §3): every tap closed, no MQTT.
  bool inPortal() const { return inPortal_; }

 private:
  const bool hasSavedWifi_;
  bool inPortal_ = false;
  bool joined_ = false;
  bool wasConnected_ = false;
  bool attempting_ = false;
  int64_t attemptStartedUs_ = 0;
  int64_t nextAttemptUs_ = 0;
  int64_t backoffUs_ = FIRST_BACKOFF_US;
  int64_t lastClientUs_ = 0;
  int64_t buttonDownSinceUs_ = -1;
};
