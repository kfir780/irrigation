# Firmware (ESP32)

PlatformIO project, Arduino framework (Arduino core 3.3.13 through
[pioarduino](https://github.com/pioarduino/platform-espressif32)), C++. It follows the MQTT
contract in `DESIGN.md` §4. It cannot import `packages/contract`.

- It's built and flashed from a PC and never runs on the Pi.
- **What it does:** at boot it sets all 8 relay pins to off (fail closed), puts the loop on the
  task watchdog, logs the reset reason to Serial, loads the system mode from flash, joins Wi-Fi
  (or opens the setup portal), connects to the broker and shows the network state on the
  built-in LED. Taps open only on MQTT commands from the Pi, and close on their own timers.
- **Can't be verified without hardware.** Compiling and the native tests prove neither that no
  relay clicks during boot nor that the relay board really switches off. Those are bench tests
  (`DESIGN.md` §10).
- **Bench test passed on 26 December 2026** (`DESIGN.md` §10, build step 6) on the real board with
  the relay board, no valves. Repeat it after changing the pins, the boot order, the watchdog or
  the relay board:
  - each tap 1 to 6, opened from the app, switches its own relay plus CH7 (main);
  - pulling the power with a relay on drops it;
  - 5 reboots with the EN button: no relay clicks;
  - hang test build: CH8 on, watchdog reset, all relays off.

## Layout

| Path                         | What                                                                                                                                       |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `platformio.ini`             | Environments `esp32` (the board), `esp32-hang-test` and `esp32-serial-commands` (bench and Wokwi only) and `native` (unit tests on the PC) |
| `include/pins.h`             | Relay pins, relay off level and drive mode, status LED                                                                                     |
| `include/watchdog_config.h`  | Task watchdog timeout and the idle tasks it watches                                                                                        |
| `src/`                       | `main.cpp` and the ESP32-only code                                                                                                         |
| `lib/logic/`                 | Logic with no Arduino code, so it's tested on the PC: tap logic, tap-to-channel mapping, contract constants                                |
| `lib/protocol/`              | The MQTT protocol layer (parsing commands, building payloads), also tested on the PC; uses ArduinoJson                                     |
| `test/`                      | Unity tests, run on the PC (`env:native`); `test/stubs/` stands in for ESP-IDF headers                                                     |
| `secrets.h.example`          | Copy to `secrets.h` (gitignored) and fill it in: the build stops without it                                                                |
| `wokwi.toml`, `diagram.json` | Wokwi simulation: LEDs in place of the relays                                                                                              |
| `wokwi-hang-test/`           | Wokwi config for the hang test, with a copy of `diagram.json`                                                                              |
| `wokwi-serial-commands/`     | Wokwi config for the serial command build, with a copy of `diagram.json`                                                                   |

## Board and wiring

30-pin ESP32 DevKit (DOIT DevKit V1 style), ESP-WROOM-32 (no PSRAM), CP2102 USB-serial,
micro-USB. PlatformIO board: `esp32dev`.

| Relay channel | Use            | GPIO | Board label |
| ------------- | -------------- | ---- | ----------- |
| CH1           | Tap 1          | 16   | RX2         |
| CH2           | Tap 2          | 17   | TX2         |
| CH3           | Tap 3          | 18   | D18         |
| CH4           | Tap 4          | 19   | D19         |
| CH5           | Tap 5          | 23   | D23         |
| CH6           | Tap 6          | 25   | D25         |
| CH7           | Main tap       | 26   | D26         |
| CH8           | Unused (off)   | 27   | D27         |
| Status LED    | Built-in, blue | 2    | D2          |

- GPIO 16 and 17 are labeled **RX2 and TX2** on this board. They're the second UART's default
  pins, which the firmware doesn't use, so they are plain outputs here.
- No relay is on a strapping pin (0, 2, 5, 12, 15), a flash pin (6 to 11), Serial (1, 3), JTAG
  (13, 14) or an input-only pin (34 to 39). A `static_assert` in `include/pins.h` refuses to
  build if one is.
- **Relay board, verified on the bench:** a generic 8-channel optocoupler module
  (SRD-05VDC-SL-C relays, PC817 optocouplers, JD-VCC jumper fitted), powered from the ESP32's
  VIN. It's active-low: IN at GND turns the relay on, so off is HIGH (`RELAY_OFF_LEVEL`). 3.3V
  on IN keeps the relay fully off, so the pins are driven push-pull (`RELAY_DRIVE_MODE`). A
  floating IN is off, so an unpowered or resetting ESP32 leaves every relay off. Both settings
  are in `include/pins.h`.
- **Router for the final install: set 2.4 GHz to 802.11b+g+n (not ax), and APSD Off.** On the
  home router (Partner Sagemcom F@st 5670), the ESP32's link degrades over hours with ax, and it
  can't connect to the broker with APSD on. Check both again after a router reset, firmware
  update or replacement. See Troubleshooting below.
- **Power for the final install:** a good 5V 2A USB charger into the ESP32, with the relay board
  on the ESP32's VIN, as on the bench. Use a short, thick USB cable: a long, thin one drops the
  voltage.
  - Enough when watering **one tap at a time**: 2 relays on (the tap plus main, about 150 mA)
    plus the ESP32.
  - The software doesn't limit how many taps are open (`DESIGN.md` §2). All 6 plus main is 7
    relays, about 525 mA, and all of it goes through the ESP32 board's USB input and VIN. That
    hasn't been tested: before opening many taps together, test it on the bench or give the relay
    board its own 5V supply.

## Setup on Windows (once)

1. Turn on Windows long paths. The Arduino core 3.x libraries have file paths longer than 260
   characters, and without this the first build fails with `WindowsLongPathError`. In
   PowerShell **as administrator**:

   ```powershell
   New-ItemProperty -Path "HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem" -Name LongPathsEnabled -Value 1 -PropertyType DWORD -Force
   ```

   Then restart VS Code (or sign out and back in).

2. Install [VS Code](https://code.visualstudio.com/) and its **PlatformIO IDE** extension. This
   installs PlatformIO Core (CI pins 6.2.0). The first build downloads the pinned pioarduino
   platform and toolchain.
3. Install GCC for the native tests (WinLibs, MinGW-w64):

   ```powershell
   winget install --id BrechtSanders.WinLibs.POSIX.UCRT -e
   ```

   Open a new terminal afterwards, then check with `gcc --version`.

4. For Wokwi: install the **Wokwi Simulator** extension in VS Code. Press F1, run
   **Wokwi: Request a New License** and follow the browser steps (free).
5. Optional: `copy secrets.h.example secrets.h` and fill it in. Nothing reads it yet.

The commands below run in `firmware/`. Use the PlatformIO terminal in VS Code (PlatformIO
sidebar > Miscellaneous > New Terminal) or PowerShell, not Git Bash: ESP-IDF's tools refuse
MSYS/MinGW shells. Outside the PlatformIO terminal, `pio` is
`$env:USERPROFILE\.platformio\penv\Scripts\pio.exe`.

## Build

```powershell
pio run -e esp32
```

## Run the tests

They run on the PC, with no board needed:

```powershell
pio test -e native
```

Run it from `firmware/` in the full repo: `test/test_golden` reads
`../packages/contract/golden/mqtt/`. CI runs the same build and tests on every PR (job `firmware` in `.github/workflows/ci.yml`).

## Run in Wokwi

1. Build first (`pio run -e esp32`). Wokwi runs `.pio/build/esp32/firmware.bin`.
2. Open `firmware/diagram.json` in VS Code, or press F1 and run **Wokwi: Start Simulator**.

The 8 LEDs stand for the relays. Each one is wired from 3V3 to its pin, like an active-low
relay input, so **an LED that lights means "relay on"**. All 8 must stay dark from boot. The
board's blue LED (D2) shows the network state (see Status LED below), and the Serial log
appears in the terminal.
The firmware ends lines with `\n` only, so every `diagram.json` copy sets
`"serialMonitor": { "display": "terminal", "convertEol": true }`: Wokwi turns each `\n` into
`\r\n`, and lines no longer start where the previous one ended (`convertEol` works only in the
`terminal` display).

## Flash over USB

1. Connect the board with a micro-USB **data** cable. Windows usually installs the CP2102
   driver by itself. If no COM port appears in Device Manager, install the Silicon Labs
   **CP210x VCP** driver.
2. Upload, then watch the Serial log:

   ```powershell
   pio run -e esp32 -t upload
   ```

   ```powershell
   pio device monitor
   ```

   If the upload stops at `Connecting...`, hold the board's **BOOT** button until it starts
   writing. Leave the monitor with Ctrl+C.

## Watchdog

The ESP-IDF task watchdog watches the loop task (`DESIGN.md` §3). If `loop()` isn't called
again within **5 s** (`WATCHDOG_TIMEOUT_MS`), the chip panics and reboots, and boots fail closed.
The boot log then says `reset reason WATCHDOG`.

- **Boot order:** relays off first, then the watchdog, then Serial and the log.
- `loop()` feeds the watchdog once, at its start, and nowhere else.
- It also watches CPU 0's idle task, but never CPU 1's: `loop()` runs on CPU 1 and never
  blocks, so CPU 1's idle task never runs.
- **Rule: nothing in `loop()` may block for more than 2 s.** How the network keeps it:
  - The setup portal is the firmware's own, not WiFiManager (which blocks for seconds when a
    form is saved), and its web server runs in its own task.
  - The broker's mDNS lookup (about 2 s) runs in the MQTT client's task, never in `loop()`.
- **Expected, to confirm on the bench: GPIO levels are kept through a watchdog reset.** ESP-IDF's
  panic restart (`esp_restart_noos()`) resets the CPUs and some peripherals but not the GPIOs.
  So a relay that was on would stay on for about a second, until `setup()` sets every relay off
  again. A relay that was off would stay off and not click.

### Hang test (bench and Wokwi only, never with valves connected)

`env:esp32-hang-test` is the same firmware plus a forced hang. The hang code is compiled only
with `-DIRRIGATION_HANG_TEST=1`, which only that environment sets, so the normal `esp32` build
doesn't contain it. It prints `*** HANG TEST BUILD: NOT FOR USE WITH VALVES ***` at boot and
blinks the blue LED fast (5 times a second). Then:

| Uptime | What happens                                                        |
| ------ | ------------------------------------------------------------------- |
| 15 s   | `HANG TEST: CH8 on`. CH8 (no valve on it) turns on                  |
| 20 s   | `HANG TEST: freezing loop now`. The loop stops feeding the watchdog |
| ~25 s  | The task watchdog fires and the chip reboots                        |
| After  | `reset reason WATCHDOG`, all relays off, and the cycle starts again |

It keeps rebooting about every 25 s, so the same build also covers the bench test "reboot
repeatedly, no relay clicks".

**In Wokwi:**

1. `pio run -e esp32-hang-test`
2. F1 > **Wokwi: Select Config File** > `firmware/wokwi-hang-test/wokwi.toml`, then F1 >
   **Wokwi: Start Simulator**. Select `firmware/wokwi.toml` again for the normal build.
3. Check: CH8's LED lights at 15 s, the watchdog message and a reboot follow about 5 s after the
   "freezing" line, the next boot says `reset reason WATCHDOG`, CH8 is dark again, and CH1 to
   CH7 stay dark the whole time.

If Wokwi doesn't reset the chip or reports another reason, that part is checked on the bench
only. If Wokwi can't find the firmware through the `../` path, set `firmware` and `elf` in
`firmware/wokwi.toml` to `.pio/build/esp32-hang-test/...` for the run instead.

**On the bench** (relay board connected, no valves): `pio run -e esp32-hang-test -t upload`,
then `pio device monitor`. Check that CH8 clicks on at 15 s and drops after the watchdog reset,
that CH1 to CH7 never click across several reboots, and that the log says
`reset reason WATCHDOG`. **Flash the normal build again afterwards:** `pio run -e esp32 -t upload`.

## Tap logic

`lib/logic/tap_controller.h` is the ESP32's tap behaviour (`DESIGN.md` §3, §4), pure C++ and
tested on the PC. It mirrors `SimulatedDevice` in `apps/simulator/src/device.ts`, and its tests
are ported from `device.test.ts`.

- `open(tap, sec)` sets the remaining time (replace, also when already open). `close(tap)` is
  idempotent. Going inactive closes every tap at once. A timer that ends closes its tap.
- Rejections, in this order: `UNKNOWN_TAP`, `DURATION_TOO_LONG`, `SYSTEM_INACTIVE`. Close is
  never rejected for being inactive.
- The main tap is derived: open only while active and at least one zone tap is open. Tap id 7
  is `UNKNOWN_TAP`, so it can't be commanded.
- `remainingSec` is rounded up. Time comes from the injected 64-bit `TimeSource`.
- It starts inactive with every tap closed. Each call says whether the state changed.
- **Mapping, only in `lib/logic/tap_channels.h`:** taps 1 to 6 on CH1 to CH6, main on CH7, CH8
  always off. `loop()` writes every relay from it on every pass, after commands and timers, so
  the outputs always follow the logic. Every state change is logged as one line, e.g.
  `state: active, open 1 (57 s), main open`.

**Constants shared with `packages/contract`:** the firmware can't import the contract, so
`lib/logic/contract_constants.h` keeps a copy (`COMMAND_MAX_DURATION_SEC`, the state report
intervals, the topics with their QoS and retain flag, the rejection reason names).
`packages/contract/src/firmware-sync.test.ts` (in `pnpm test` and CI) fails if a number there
differs from `packages/contract/src/constants.ts`, if a topic differs from `TOPICS`, or if the
rejection or reset reason names differ from the contract's schemas. Write numbers there as plain
literals with the contract's exact names, and topics as `TOPIC_` plus the `TOPICS` key in upper
snake case.

## MQTT protocol

`lib/protocol/device_protocol.h` turns MQTT messages into tap commands and changes into MQTT
messages (`DESIGN.md` §3, §4). It mirrors `DeviceMessages` in `apps/simulator/src/messages.ts`,
and its tests (`test/test_protocol`) are ported from `messages.test.ts`. Every publish is also
logged, e.g. `publish irrigation/state {"bootId":"…",…} (qos 1, retained)`; see MQTT client
below.

- **What it publishes:** the state after every change (and only then: an unchanged command
  publishes nothing), only `event/rejected` for a rejected command, the state then
  `{"online":true}` for `cmd/report`. While no command comes, the state every 30 s while a tap
  is open and every 60 s while all are closed, counted from the last state published
  (`lib/logic/state_report_timer.h`).
- **Invalid commands are logged and ignored, never answered** (`DESIGN.md` §4): not strict
  JSON, a missing or wrongly typed field, a `commandId` that isn't a UUID, tap below 1,
  `durationSec` below 1 (0 included), an unknown action or topic, over 512 bytes. The log line is
  `ignored invalid message on <topic> (<n> bytes): <first 120 bytes>`. Unknown fields are
  ignored.
- **Identity** (`lib/logic/device_identity.h`): `bootId` is 8 hex digits from `esp_random()`,
  `uptimeSec` whole seconds since boot, `resetReason` from the reset reason. `esp_random()` is
  truly random only with Wi-Fi on, so the identity is made after Wi-Fi starts.
- **JSON:** ArduinoJson 7.4.3 (pinned in `platformio.ini`). A strict JSON check runs first,
  because ArduinoJson alone also accepts single quotes, unquoted keys and comments, which the
  backend's `JSON.parse()` refuses.

**Golden examples shared with `packages/contract`:** `packages/contract/golden/mqtt/` holds
example commands (`commands.json`: is it valid for the contract, and what does the firmware do)
and the payloads the device publishes (`device.json`, byte for byte). The contract tests them
against its zod schemas (`packages/contract/src/golden.test.ts`, in `pnpm test`), and
`test/test_golden` checks the firmware against the same files. Add a case there when a rule
changes; a new device payload also needs a setup with the same name in `test/test_golden`.

### Serial commands (Wokwi and bench only, never with valves connected)

`env:esp32-serial-commands` is the same firmware plus lines typed in the serial terminal, to
drive the firmware as if over MQTT before the MQTT client exists. The command code is compiled only with
`-DIRRIGATION_SERIAL_COMMANDS=1`, which only that environment sets, so the normal build
doesn't contain it. It prints `*** SERIAL COMMAND BUILD: NOT FOR USE WITH VALVES ***` at boot.

**A raw MQTT message:** the topic (full, or starting at `cmd/`), a space, then the payload,
exactly as the device would receive it, e.g.

```text
cmd/tap {"commandId":"3f2b8a52-6c1d-4e0f-9a7b-5d4c3b2a1f00","action":"open","tapId":1,"durationSec":10}
```

The `commandId` must be a UUID, like the backend sends. Up to 600 characters per line.

**Shortcuts**, each sent as the MQTT message it stands for, with a generated UUID:

| Shortcut           | MQTT message it sends                           |
| ------------------ | ----------------------------------------------- |
| `active on`        | `cmd/active`, `active: true` (starts inactive)  |
| `active off`       | `cmd/active`, `active: false`: closes every tap |
| `open <tap> <sec>` | `cmd/tap`, open tap 1 to 6 for that many s      |
| `close <tap>`      | `cmd/tap`, close                                |
| `report`           | `cmd/report`                                    |
| `state`            | none: prints the state                          |
| `help`             | none: lists the commands                        |

Each line prints what was received (`receive <topic> <json>` for a shortcut), then every
`publish <topic> <json> (qos, retained)` it causes or the `ignored invalid message` log line,
then the state.

**In Wokwi:**

1. `pio run -e esp32-serial-commands`
2. F1 > **Wokwi: Select Config File** > `firmware/wokwi-serial-commands/wokwi.toml`, then F1 >
   **Wokwi: Start Simulator**. Type in the serial terminal.
3. Try: `open 1 10` (publishes `event/rejected` with `SYSTEM_INACTIVE`), `active on`,
   `open 1 10` (CH1 and CH7 light, a state publish, and both go dark after 10 s with another),
   `open 2 60` then `active off` (all dark at once), `open 7 10` (`UNKNOWN_TAP`),
   `open 1 10801` (`DURATION_TOO_LONG`), `open 1 0` (ignored), `report`, then the raw message
   above and one with `"commandId":"a1"` (ignored). With no input, a state publish every 60 s
   (every 30 s while a tap is open).

**On the bench** (relay board connected, no valves): `pio run -e esp32-serial-commands -t upload`,
then `pio device monitor` and the same commands. **Flash the normal build again afterwards:**
`pio run -e esp32 -t upload`.

## Wi-Fi and setup portal

Wi-Fi details and the broker host are kept in flash (NVS, namespace `irrigation`), entered through
the setup portal (`DESIGN.md` §3, Network). The rules are in `lib/logic/network_supervisor.h` and
`lib/logic/network_settings.h`, tested on the PC; `src/setup_portal.h` and `runNetwork()` in
`src/main.cpp` carry them out.

- **Setup portal:** join the Wi-Fi `irrigation-setup` (password `SETUP_AP_PASSWORD` in
  `secrets.h`). The phone shows the page by itself, or open `http://192.168.4.1/`. **Tip:** if
  the page doesn't open, turn off mobile data and type the full address `http://192.168.4.1` in
  the browser (some phones keep using mobile data on a Wi-Fi without internet). Enter the Wi-Fi
  network, its password and the broker host (default `home-pi.local`), then **Save and restart**.
  An empty password keeps the saved one for the same network, so changing only the broker host
  needs no password.
- **When it opens:** at boot with no Wi-Fi saved; at boot when the saved network isn't joined
  within 3 min; or by holding **BOOT** for 5 s at any time. Never after joining once in this
  boot: a drop only reconnects, waiting 2, 4, 8 … 60 s between attempts.
- **In setup mode** every tap is closed and stays closed. The saved network is retried every 30 s
  unless a phone is on the access point. It ends only with a reboot: after saving, after joining
  the saved network, or after 10 min without a phone.
- **Never blocks `loop()`:** `WiFi.begin()` only starts joining, and the portal's web server runs
  in its own task (the core's `WebServer` can wait up to 5 s for a slow phone). The serial log
  prints the slowest `loop()` pass every minute (`loop: slowest pass N ms`): it must stay well
  under 2 s.
- **Power save is off** (`keepWifiAwake()` in `src/main.cpp`): the core turns modem sleep on by
  default, which can delay or lose traffic to the board, and a mains-powered board has nothing to
  save. It is set again before every join and after the portal changes the Wi-Fi mode. The boot
  log says `wifi: power save off`, and a `WARNING` if the driver reports anything else.
- **The router's 2.4 GHz APSD must be Off.** Turning power save off does not replace this. Tested
  on a Partner Sagemcom F@st 5670 with APSD on and `wifi: power save off` in the log: the board
  joins and resolves `home-pi.local`, but MQTT fails, first with a TCP connect timeout, then with
  TCP connected but no CONNACK. With APSD off it connects. The exact cause isn't known.
- **The router's 2.4 GHz mode must be 802.11b+g+n, not 802.11ax.** On the same router, the
  link with ax got worse over hours. Long bench runs:

  | 2.4 GHz mode | Run  | MQTT reconnects | Ping from the Pi to the ESP32 |
  | ------------ | ---- | --------------- | ----------------------------- |
  | 802.11ax     | 18 h | 456             | 77% loss, about 1 s           |
  | 802.11b+g+n  | 21 h | 0               | 0% loss, about 11 ms          |

- **`bootId`** is made after the Wi-Fi radio starts, so `esp_random()` is truly random.
- **`secrets.h`:** copy `secrets.h.example` and fill it in. The build stops if it's missing, and
  `SETUP_AP_PASSWORD` must be 8 to 63 characters. The boot log warns if a value is still
  `change-me`. CI builds with a copy of the example.

**Status LED** (the blue LED, D2), readable without a PC:

| LED                                | Meaning                                     |
| ---------------------------------- | ------------------------------------------- |
| Slow blink (once every 2 s)        | Wi-Fi and MQTT connected: all good          |
| Double flash every 2 s             | Wi-Fi connected, MQTT not (broker down)     |
| Fast blink (2 times a second)      | Not connected to Wi-Fi, or reconnecting     |
| Steady on                          | Setup portal open (join `irrigation-setup`) |
| Very fast blink (5 times a second) | Hang test build only                        |

The mapping is `networkLedPattern()` in `lib/logic/status_led.h`, tested on the PC.

**On the bench** (no valves connected), with `pio device monitor`:

1. First boot: `setup mode: join Wi-Fi "irrigation-setup"`. Join it with a phone, check the page
   opens by itself, save your Wi-Fi and `home-pi.local`. It restarts and logs `wifi: joined`.
2. Turn the router off and on: `wifi: disconnected`, then attempts with growing waits, then
   `wifi: joined` again, and no portal.
3. Boot with the router off: after 3 min the portal opens. With a phone connected, no `joining`
   lines; without one, an attempt every 30 s. Turn the router on: it restarts and joins.
4. Hold BOOT for 5 s: the portal opens. Save only a new broker host (password empty).
5. The `loop: slowest pass` lines stay well under 2000 ms through all of the above, including
   while saving in the portal.
6. `bootId` (in the published state) differs on every boot.
7. With the router's 2.4 GHz on 802.11b+g+n and APSD **Off**, reboot: the log shows
   `wifi: power save off`, ping from the PC and the Pi works, and MQTT connects. Then open the
   portal, save, let it restart, and check the same again.

## MQTT client

`src/mqtt_link.h` connects to the broker (`DESIGN.md` §4) with esp-mqtt, which is part of the
core: the broker host from the setup portal (default `home-pi.local`, resolved with mDNS on every
connect), port 1883, user and password from `secrets.h`, clean session, client ID
`irrigation-esp32`, keepalive 30 s, Last Will `{"online":false}` on `irrigation/status`
(retained).

- **`MqttLink` is the only code that calls esp-mqtt, in its own task.** Every esp-mqtt call can
  wait for the client's lock, which esp-mqtt holds through a whole connect attempt (seconds).
  `loop()` only uses a FreeRTOS queue each way, which never waits:
  - in: `Connected`, `Disconnected` and received messages (up to 512 bytes; a longer one
    reaches the protocol as too long, and is logged and ignored). `loop()` reads at most 4 a
    pass, calls `announce()` on every `Connected`, and is the only code that touches the
    protocol and the tap controller;
  - out: what the protocol publishes, while connected only. Nothing is kept for later.
- **Nothing old after a reconnect:** every connection gets a new client, and a lost one is
  stopped and destroyed, which empties its outbox (esp-mqtt would otherwise resend unacknowledged
  messages after reconnecting, even with a clean session). Each publish also carries its
  connection's number, and one made for an earlier connection is dropped
  (`mqtt: dropped N messages made for an earlier connection`).
- **Reconnects:** only while Wi-Fi is joined and not in setup mode, after 2 s, doubling up to
  30 s after each failed attempt, back to 2 s once connected
  (`lib/logic/mqtt_reconnect_policy.h`).
- **Active flag:** kept in flash (NVS key `active`), loaded at boot (inactive if never set) and
  written only when a command changes it. The retained `cmd/active` corrects it on connect.
- **Heap:** the slowest-pass line every minute also shows the free heap, the largest free block
  and the lowest free heap since boot. They must stay stable while clients come and go.

**On the bench against the Pi** (no valves connected), with `pio device monitor`:

1. In `secrets.h`, set **both** `MQTT_USERNAME` (`esp32`, as `MQTT_ESP32_USERNAME` in the Pi's
   `.env`) and `MQTT_PASSWORD` (`MQTT_ESP32_PASSWORD` from the Pi's `.env`). Flash:
   `pio run -e esp32 -t upload`.
2. The log shows `mqtt: connecting to home-pi.local:1883`, `mqtt: connected to home-pi.local`,
   then a `publish irrigation/state` and `publish irrigation/status` line. The LED blinks slowly.
   The web app shows the device online with its state.
3. Activate the system in the web app. Reboot the ESP32: the log shows
   `active flag from flash: active`.
4. Open a tap from the web app: the relay clicks and closes by itself when its time is up. The
   log prints the state line after every MQTT message and when a tap's time is up:
   `state: active, open 1 (60 s), main open`, then `state: active, no tap open`.
5. With a tap open, stop the broker on the Pi (`docker compose stop mosquitto`): the LED
   double-flashes, the tap still closes on time, and the log shows reconnect attempts with growing
   waits. Start it again (`docker compose start mosquitto`): it reconnects and publishes a fresh
   state, and nothing older (at most a `dropped N messages` line).
6. Power the ESP32 off: the web app shows it offline within about 45 s (Last Will) and at the
   latest after 190 s.
7. **Several hours of reconnects:** on the Pi, stop and start the broker repeatedly (e.g.
   `while true; do docker compose stop mosquitto; sleep 60; docker compose start mosquitto;
sleep 120; done`). The `heap free`, `largest block` and `lowest` numbers must stay stable, not
   shrink hour after hour; the `slowest pass` stays well under 2000 ms.

## Troubleshooting

### The ESP32 is offline, or keeps going offline

**Symptoms** of a router setting problem (Wi-Fi and setup portal, above):

- **APSD on:** the board joins Wi-Fi but MQTT never connects. The LED keeps double-flashing.
- **802.11ax:** it works at first, then gets worse over hours: many MQTT reconnects, and lost and
  slow pings from the Pi to the ESP32, while the Pi reaches the router fine. Expect the app to
  show the device going offline and back, and the LED to switch between slow blink and double
  flash.

**First check the router's 2.4 GHz settings: mode 802.11b+g+n (not ax), APSD Off.** A router reset,
firmware update or replacement can change them back.

Then measure the link, on the Pi:

1. **Count the connections since a fixed time**, in the folder with `docker-compose.yml`. Use a
   time (the Pi's local time) after the last change or reboot:

   ```bash
   docker compose logs --since 2026-12-28T08:00:00 mosquitto | grep -c "New client connected.* as irrigation-esp32 "
   ```

   Run it again hours later with the **same** time: the number must not grow. Every reboot of the
   ESP32 or the broker adds one. The log is rotated and is lost when the container is recreated,
   so very old connections may be missing.

2. **Ping the ESP32, then the router**, to see which link is bad. The ESP32's address is in its
   boot log (`wifi: joined …, address …`) and in the router's device list:

   ```bash
   ping -c 100 <ESP32 address>
   ping -c 100 <router address>
   ```

   Good: 0% loss and about 11 ms to the ESP32. Loss or round trips near 1 s to the ESP32 while the
   router answers well mean that the ESP32's Wi-Fi link is the problem, not the Pi or the broker.

**If the count grows but the ping is good**, look for `session taken over` in the same log. It
means a new connection used the client ID `irrigation-esp32` while the old one was still open. Many
of them, from two different addresses, mean that two boards are running this firmware. A few from
one address can be the board itself, reconnecting before the broker noticed the old connection was
gone.
