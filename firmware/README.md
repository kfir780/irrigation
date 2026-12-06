# Firmware (ESP32)

Placeholder. The PlatformIO project (Arduino framework, C++, esp-mqtt, ArduinoJson)
is added in build step 5 (see `DESIGN.md` §12).

- Built and flashed from a PC; it never runs on the Pi.
- Follows the MQTT contract in `DESIGN.md` §4 (it cannot import `packages/contract`).
- Wi-Fi and MQTT credentials go in `firmware/secrets.h`, which is gitignored.
  A committed `secrets.h.example` will be added with the project.
