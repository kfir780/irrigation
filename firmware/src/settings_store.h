#pragma once

#include <Preferences.h>
#include <network_settings.h>

// The network settings in flash (NVS), namespace "irrigation" (DESIGN.md §3).
// The Wi-Fi password is stored as entered: NVS is not encrypted on this board.
class SettingsStore {
 public:
  // Defaults (nothing saved, broker home-pi.local) when nothing is stored yet.
  NetworkSettings load() const {
    NetworkSettings settings;
    Preferences prefs;
    if (!prefs.begin(NAMESPACE, true)) {
      return settings;  // Never written yet.
    }
    settings.wifiSsid = prefs.getString(KEY_SSID, "").c_str();
    settings.wifiPassword = prefs.getString(KEY_PASSWORD, "").c_str();
    settings.brokerHost = prefs.getString(KEY_BROKER_HOST, DEFAULT_BROKER_HOST).c_str();
    prefs.end();
    return settings;
  }

  // False if anything could not be written.
  bool save(const NetworkSettings& settings) const {
    Preferences prefs;
    if (!prefs.begin(NAMESPACE, false)) {
      return false;
    }
    // putString returns the bytes written: 0 on failure, also for "".
    const bool ok = prefs.putString(KEY_SSID, settings.wifiSsid.c_str()) == settings.wifiSsid.size() &&
                    prefs.putString(KEY_PASSWORD, settings.wifiPassword.c_str()) == settings.wifiPassword.size() &&
                    prefs.putString(KEY_BROKER_HOST, settings.brokerHost.c_str()) == settings.brokerHost.size();
    prefs.end();
    return ok;
  }

 private:
  static constexpr const char* NAMESPACE = "irrigation";
  static constexpr const char* KEY_SSID = "wifi_ssid";
  static constexpr const char* KEY_PASSWORD = "wifi_pass";
  static constexpr const char* KEY_BROKER_HOST = "broker_host";
};
