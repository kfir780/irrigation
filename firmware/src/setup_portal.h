#pragma once

#include <Arduino.h>
#include <DNSServer.h>
#include <WebServer.h>
#include <WiFi.h>
#include <network_settings.h>

#include <atomic>
#include <string>
#include <vector>

#include "settings_store.h"

// The password-protected setup access point with a captive portal (DESIGN.md
// §3): a form for the Wi-Fi network and the broker host, saved to NVS.
//
// The web server runs in its own task, not in loop(): the core's WebServer can
// wait up to 5 s for a slow phone (HTTP_MAX_DATA_WAIT, HTTP_MAX_POST_WAIT), and
// loop() must never block for more than 2 s (README, Watchdog). The watchdog
// does not watch this task. It only reads the form and writes NVS; loop()
// reboots once saved() is true. The DNS server answers every name with the
// portal's address from AsyncUDP's own task.
class SetupPortal {
 public:
  static constexpr const char* AP_NAME = "irrigation-setup";

  explicit SetupPortal(const SettingsStore& store) : store_(store) {}

 private:
  static constexpr uint32_t TASK_STACK = 8192;
  static constexpr UBaseType_t TASK_PRIORITY = 1;

  std::string page(const std::string& error) const {
    std::string html =
        "<!DOCTYPE html><html><head><meta charset=\"utf-8\">"
        "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
        "<title>Irrigation setup</title>"
        "<style>body{font-family:sans-serif;max-width:28em;margin:1em auto;padding:0 1em}"
        "label{display:block;margin-top:1em}input{width:100%;padding:.4em;box-sizing:border-box}"
        "button{margin-top:1.5em;padding:.6em 1.2em}.error{color:#b00}</style></head><body>"
        "<h1>Irrigation setup</h1>";
    if (!error.empty()) {
      html += "<p class=\"error\">" + htmlEscape(error) + "</p>";
    }
    html += "<form method=\"post\" action=\"/save\">";
    html += "<label>Wi-Fi network<input name=\"ssid\" list=\"networks\" maxlength=\"32\" required value=\"" +
            htmlEscape(saved_.wifiSsid) + "\"></label><datalist id=\"networks\">";
    for (const std::string& ssid : networks_) {
      html += "<option value=\"" + htmlEscape(ssid) + "\">";
    }
    html += "</datalist>";
    html +=
        "<label>Wi-Fi password<input name=\"pass\" type=\"password\" maxlength=\"63\""
        " placeholder=\"Empty: keep the saved one\"></label>";
    html += "<label>Broker host<input name=\"host\" maxlength=\"63\" required value=\"" +
            htmlEscape(saved_.brokerHost) + "\"></label>";
    html += "<button type=\"submit\">Save and restart</button></form></body></html>";
    return html;
  }

  void handleRoot() { server_.send(200, "text/html", page("").c_str()); }

  void handleSave() {
    const SetupForm form{server_.arg("ssid").c_str(), server_.arg("pass").c_str(), server_.arg("host").c_str()};
    NetworkSettings next;
    const SetupFormError error = applySetupForm(form, saved_, next);
    if (error != SetupFormError::None) {
      server_.send(400, "text/html", page(setupFormErrorText(error)).c_str());
      return;
    }
    if (!store_.save(next)) {
      server_.send(500, "text/html", page("Could not save the settings. Try again.").c_str());
      return;
    }
    server_.send(200, "text/html",
                 "<!DOCTYPE html><html><head><meta charset=\"utf-8\"></head><body>"
                 "<h1>Saved</h1><p>The controller restarts and joins the network.</p></body></html>");
    saved_ = next;
    savedFlag_ = true;
  }

  // Phones open a check URL when they join; any unknown path gets the form.
  void handleOther() {
    server_.sendHeader("Location", String("http://") + WiFi.softAPIP().toString() + "/");
    server_.send(302, "text/plain", "");
  }

  void scanNetworks() {
    const int16_t count = WiFi.scanNetworks();
    for (int16_t i = 0; i < count; ++i) {
      const std::string ssid = WiFi.SSID(i).c_str();
      bool known = ssid.empty();
      for (const std::string& seen : networks_) {
        known = known || seen == ssid;
      }
      if (!known) {
        networks_.push_back(ssid);
      }
    }
    WiFi.scanDelete();
  }

  static void run(void* self) {
    SetupPortal& portal = *static_cast<SetupPortal*>(self);
    portal.scanNetworks();  // Blocks this task only, a few seconds.
    portal.server_.on("/", HTTP_GET, [&portal]() { portal.handleRoot(); });
    portal.server_.on("/save", HTTP_POST, [&portal]() { portal.handleSave(); });
    portal.server_.onNotFound([&portal]() { portal.handleOther(); });
    portal.server_.begin();
    while (true) {
      portal.server_.handleClient();
      vTaskDelay(pdMS_TO_TICKS(5));
    }
  }

 public:
  // Opens the access point and starts the portal. Called once from loop();
  // only a reboot ends setup mode. False if the access point did not start.
  bool start(const NetworkSettings& saved, const char* apPassword) {
    saved_ = saved;
    if (!WiFi.mode(WIFI_AP_STA) || !WiFi.softAP(AP_NAME, apPassword)) {
      return false;
    }
    dns_.start(53, "*", WiFi.softAPIP());
    return xTaskCreate(run, "setup_portal", TASK_STACK, this, TASK_PRIORITY, nullptr) == pdPASS;
  }

  // New settings were written to NVS: time to reboot.
  bool saved() const { return savedFlag_; }

  // Phones connected to the setup access point.
  unsigned clients() const { return WiFi.softAPgetStationNum(); }

 private:
  const SettingsStore& store_;
  NetworkSettings saved_;
  std::vector<std::string> networks_;
  WebServer server_{80};
  DNSServer dns_;
  std::atomic<bool> savedFlag_{false};
};
