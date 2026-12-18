#!/bin/sh
# Starts the broker on the Raspberry Pi with two users from .env, each allowed only its own
# topics (DESIGN.md §4, §11):
#   - the backend sends commands and reads what the ESP32 reports;
#   - the ESP32 reads commands and reports. It can never send a command, so a leaked ESP32
#     password cannot open a tap.
set -eu

: "${MQTT_BACKEND_USERNAME:?set it in .env}"
: "${MQTT_BACKEND_PASSWORD:?set it in .env}"
: "${MQTT_ESP32_USERNAME:?set it in .env}"
: "${MQTT_ESP32_PASSWORD:?set it in .env}"
if [ "$MQTT_BACKEND_USERNAME" = "$MQTT_ESP32_USERNAME" ]; then
  echo "MQTT_BACKEND_USERNAME and MQTT_ESP32_USERNAME must be different" >&2
  exit 1
fi

umask 077
rm -f /mosquitto/passwords
mosquitto_passwd -b -c /mosquitto/passwords "$MQTT_BACKEND_USERNAME" "$MQTT_BACKEND_PASSWORD"
mosquitto_passwd -b /mosquitto/passwords "$MQTT_ESP32_USERNAME" "$MQTT_ESP32_PASSWORD"

# "read" also allows subscribing; "write" covers the ESP32's Last Will on irrigation/status.
cat > /mosquitto/acl <<ACL
user $MQTT_BACKEND_USERNAME
topic write irrigation/cmd/tap
topic write irrigation/cmd/active
topic write irrigation/cmd/report
topic read irrigation/state
topic read irrigation/status
topic read irrigation/event/rejected

user $MQTT_ESP32_USERNAME
topic read irrigation/cmd/tap
topic read irrigation/cmd/active
topic read irrigation/cmd/report
topic write irrigation/state
topic write irrigation/status
topic write irrigation/event/rejected
ACL

chown mosquitto:mosquitto /mosquitto/passwords /mosquitto/acl
exec mosquitto -c /mosquitto/config/mosquitto.conf
