#pragma once

#include <contract_constants.h>
#include <device_identity.h>
#include <state_report_timer.h>
#include <tap_controller.h>
#include <time_source.h>

#include <cstddef>
#include <cstdio>

#include "payloads.h"

// Sends a payload on a topic. Until the MQTT client exists, the firmware
// prints it to Serial; tests record it.
class Publisher {
 public:
  virtual ~Publisher() = default;
  virtual void publish(const TopicSpec& spec, const char* payload) = 0;
};

// One log line. Never silent: every ignored message is logged.
class Logger {
 public:
  virtual ~Logger() = default;
  virtual void log(const char* line) = 0;
};

// The topics the device subscribes to.
constexpr TopicSpec COMMAND_TOPICS[] = {TOPIC_CMD_TAP, TOPIC_CMD_ACTIVE, TOPIC_CMD_REPORT};

// Turns MQTT messages into tap commands, and changes into MQTT messages
// (DESIGN.md §3, §4). Mirrors DeviceMessages in apps/simulator/src/messages.ts.
class DeviceProtocol {
 public:
  DeviceProtocol(TapController& taps, const TimeSource& time, const DeviceIdentity& identity, Publisher& publisher,
                 Logger& logger)
      : taps_(taps), time_(time), identity_(identity), publisher_(publisher), logger_(logger) {}

 private:
  // How much of an ignored payload goes into the log.
  static constexpr size_t LOGGED_PAYLOAD_LENGTH = 120;

  void publishState() {
    if (!buildState(taps_, identity_, out_, sizeof(out_))) {
      logger_.log("state does not fit the payload buffer; not published");
      return;
    }
    reportTimer_.markPublished(time_.nowUs());
    publisher_.publish(TOPIC_STATE, out_);
  }

  void publishRejection(const char* commandId, RejectionReason reason) {
    if (!buildRejection(commandId, reason, out_, sizeof(out_))) {
      logger_.log("rejection does not fit the payload buffer; not published");
      return;
    }
    publisher_.publish(TOPIC_EVENT_REJECTED, out_);
  }

  void logIgnored(const char* topic, const char* payload, size_t length) {
    const size_t shown = length < LOGGED_PAYLOAD_LENGTH ? length : LOGGED_PAYLOAD_LENGTH;
    char line[64 + LOGGED_PAYLOAD_LENGTH + 64];
    std::snprintf(line, sizeof(line), "ignored invalid message on %s (%u bytes): %.*s%s", topic,
                  static_cast<unsigned>(length), static_cast<int>(shown), payload, shown < length ? "..." : "");
    logger_.log(line);
  }

  void logReceived(const char* topic, const char* outcome) {
    char line[128];
    std::snprintf(line, sizeof(line), "command received on %s: %s", topic, outcome);
    logger_.log(line);
  }

  void handleResult(const char* topic, const ParsedCommand& command, CommandResult result) {
    switch (result.outcome) {
      case CommandResult::Outcome::Changed:
        logReceived(topic, "changed");
        publishState();
        return;
      case CommandResult::Outcome::Unchanged:
        logReceived(topic, "unchanged");
        return;
      case CommandResult::Outcome::Rejected: {
        char outcome[48];
        std::snprintf(outcome, sizeof(outcome), "rejected %s", rejectionReasonName(result.reason));
        logReceived(topic, outcome);
        publishRejection(command.commandId, result.reason);
        return;
      }
    }
  }

 public:
  // State, then status online. Call once subscribed (and on cmd/report). The
  // backend must not depend on the order of the two (DESIGN.md §4).
  void announce() {
    publishState();
    if (buildStatus(true, out_, sizeof(out_))) {
      publisher_.publish(TOPIC_STATUS, out_);
    }
  }

  // A message on any topic. Invalid ones are logged and ignored, never
  // answered (DESIGN.md §4).
  void receive(const char* topic, const char* payload, size_t length) {
    const ParsedCommand command = parseCommand(topic, payload, length);
    switch (command.kind) {
      case ParsedCommand::Kind::Invalid:
        logIgnored(topic, payload, length);
        return;
      case ParsedCommand::Kind::Open:
        handleResult(topic, command, taps_.open(command.tapId, command.durationSec));
        return;
      case ParsedCommand::Kind::Close:
        handleResult(topic, command, taps_.close(command.tapId));
        return;
      case ParsedCommand::Kind::Active:
        handleResult(topic, command, taps_.setActive(command.active));
        return;
      case ParsedCommand::Kind::Report:
        logReceived(topic, "report");
        announce();
        return;
    }
  }

  // Call from loop(): closes the taps whose time is up, and publishes the
  // state when one closed or when it is due (every 30 s while a tap is open,
  // every 60 s otherwise, from the last state published). True if a tap closed.
  bool tick() {
    if (taps_.tick()) {
      logger_.log("time is up, tap closed");
      publishState();
      return true;
    }
    if (reportTimer_.isDue(time_.nowUs(), taps_.anyOpen())) {
      publishState();
    }
    return false;
  }

 private:
  TapController& taps_;
  const TimeSource& time_;
  const DeviceIdentity& identity_;
  Publisher& publisher_;
  Logger& logger_;
  StateReportTimer reportTimer_;
  char out_[MAX_PAYLOAD_LENGTH] = {};
};
