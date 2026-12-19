#pragma once

#include <cstddef>
#include <cstring>
#include <string>

// What the setup portal stores in NVS (DESIGN.md §3, Network), and the rules
// for it. Pure, so it is tested on the PC.

// The Pi's hostname. The broker is found by name over mDNS, never by a fixed IP.
constexpr const char* DEFAULT_BROKER_HOST = "home-pi.local";

// 802.11 limits: an SSID is 1 to 32 bytes; a WPA2 passphrase 8 to 63
// characters, or empty for an open network.
constexpr size_t MAX_SSID_LENGTH = 32;
constexpr size_t MIN_WIFI_PASSWORD_LENGTH = 8;
constexpr size_t MAX_WIFI_PASSWORD_LENGTH = 63;
// A hostname (RFC 1123): at most 253 characters. Kept shorter here: the field
// is for names like home-pi.local.
constexpr size_t MAX_BROKER_HOST_LENGTH = 63;

struct NetworkSettings {
  std::string wifiSsid;  // Empty: nothing saved yet.
  std::string wifiPassword;
  std::string brokerHost = DEFAULT_BROKER_HOST;

  bool hasWifi() const { return !wifiSsid.empty(); }
};

namespace network_settings_detail {

inline bool isLabelChar(char c) {
  return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-';
}

}  // namespace network_settings_detail

// A hostname by RFC 1123: dot-separated labels of 1 to 63 letters, digits and
// hyphens, not starting or ending with a hyphen.
inline bool isValidHostname(const std::string& host) {
  using network_settings_detail::isLabelChar;
  if (host.empty() || host.size() > MAX_BROKER_HOST_LENGTH) {
    return false;
  }
  size_t labelStart = 0;
  for (size_t i = 0; i <= host.size(); ++i) {
    if (i == host.size() || host[i] == '.') {
      const size_t length = i - labelStart;
      if (length == 0 || length > 63 || host[labelStart] == '-' || host[i - 1] == '-') {
        return false;
      }
      labelStart = i + 1;
    } else if (!isLabelChar(host[i])) {
      return false;
    }
  }
  return true;
}

// What the setup form sends. An empty password keeps the saved one when the
// network is the same, so changing only the broker host does not need the
// Wi-Fi password again; for another network it means an open network.
struct SetupForm {
  std::string wifiSsid;
  std::string wifiPassword;
  std::string brokerHost;
};

enum class SetupFormError : unsigned char { None, SsidMissing, SsidTooLong, PasswordLength, BrokerHostInvalid };

inline const char* setupFormErrorText(SetupFormError error) {
  switch (error) {
    case SetupFormError::None:
      return "";
    case SetupFormError::SsidMissing:
      return "Enter the Wi-Fi network name.";
    case SetupFormError::SsidTooLong:
      return "The Wi-Fi network name is at most 32 characters.";
    case SetupFormError::PasswordLength:
      return "The Wi-Fi password is 8 to 63 characters (or empty for an open network).";
    case SetupFormError::BrokerHostInvalid:
      return "The broker host must be a hostname, like home-pi.local.";
  }
  return "";
}

// Checks the form against the saved settings and, if it is valid, returns the
// settings to save in `out`.
inline SetupFormError applySetupForm(const SetupForm& form, const NetworkSettings& saved, NetworkSettings& out) {
  if (form.wifiSsid.empty()) {
    return SetupFormError::SsidMissing;
  }
  if (form.wifiSsid.size() > MAX_SSID_LENGTH) {
    return SetupFormError::SsidTooLong;
  }
  const bool keepPassword = form.wifiPassword.empty() && form.wifiSsid == saved.wifiSsid;
  const std::string& password = keepPassword ? saved.wifiPassword : form.wifiPassword;
  if (!password.empty() &&
      (password.size() < MIN_WIFI_PASSWORD_LENGTH || password.size() > MAX_WIFI_PASSWORD_LENGTH)) {
    return SetupFormError::PasswordLength;
  }
  if (!isValidHostname(form.brokerHost)) {
    return SetupFormError::BrokerHostInvalid;
  }
  out.wifiSsid = form.wifiSsid;
  out.wifiPassword = password;
  out.brokerHost = form.brokerHost;
  return SetupFormError::None;
}

// For text placed in the portal's HTML (SSIDs nearby can contain anything).
inline std::string htmlEscape(const std::string& text) {
  std::string out;
  out.reserve(text.size());
  for (const char c : text) {
    switch (c) {
      case '&':
        out += "&amp;";
        break;
      case '<':
        out += "&lt;";
        break;
      case '>':
        out += "&gt;";
        break;
      case '"':
        out += "&quot;";
        break;
      case '\'':
        out += "&#39;";
        break;
      default:
        out += c;
    }
  }
  return out;
}
