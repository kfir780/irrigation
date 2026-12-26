#pragma once

#include <Preferences.h>
#include <active_flag_store.h>

// The system mode in flash (NVS), key "active" in the "irrigation" namespace.
class NvsActiveStorage : public ActiveFlagStorage {
 public:
  bool load(bool& active) override {
    Preferences prefs;
    if (!prefs.begin(NAMESPACE, true)) {
      return false;  // Never written yet.
    }
    const bool found = prefs.isKey(KEY);
    if (found) {
      active = prefs.getBool(KEY, false);
    }
    prefs.end();
    return found;
  }

  bool save(bool active) override {
    Preferences prefs;
    if (!prefs.begin(NAMESPACE, false)) {
      return false;
    }
    const bool ok = prefs.putBool(KEY, active) == 1;
    prefs.end();
    return ok;
  }

 private:
  static constexpr const char* NAMESPACE = "irrigation";
  static constexpr const char* KEY = "active";
};
