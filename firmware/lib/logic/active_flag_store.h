#pragma once

// The system mode (active) in flash, so a reboot keeps it (DESIGN.md §3). A
// device that never received it starts inactive; the retained cmd/active
// corrects it once MQTT connects. Written only when it changes, to spare the
// flash. Pure: the storage is injected.
class ActiveFlagStorage {
 public:
  virtual ~ActiveFlagStorage() = default;
  // False if nothing is stored yet.
  virtual bool load(bool& active) = 0;
  virtual bool save(bool active) = 0;
};

class ActiveFlagStore {
 public:
  explicit ActiveFlagStore(ActiveFlagStorage& storage) : storage_(storage) {}

  // At boot: the stored mode, or inactive if never stored.
  bool load() {
    bool active = false;
    stored_ = storage_.load(active) ? active : false;
    known_ = true;
    return stored_;
  }

  // After every command: writes only a change. False if the write failed (it
  // is tried again on the next call).
  bool update(bool active) {
    if (known_ && active == stored_) {
      return true;
    }
    if (!storage_.save(active)) {
      return false;
    }
    stored_ = active;
    known_ = true;
    return true;
  }

 private:
  ActiveFlagStorage& storage_;
  bool stored_ = false;
  bool known_ = false;
};
