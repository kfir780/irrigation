# Firmware (ESP32)

PlatformIO project, Arduino framework (Arduino core 3.3.13 through
[pioarduino](https://github.com/pioarduino/platform-espressif32)), C++. It follows the MQTT
contract in `DESIGN.md` §4. It cannot import `packages/contract`.

- It's built and flashed from a PC and never runs on the Pi.
- **For now:** at boot it sets all 8 relay pins to off (fail closed), puts the loop on the task
  watchdog, logs the reset reason to Serial, joins Wi-Fi (or opens the setup portal) and shows
  the network state on the built-in LED. The tap logic drives the relays, but it starts inactive
  and nothing can activate it until MQTT exists (the next task), so the normal build never opens
  a relay.
- **Can't be verified without hardware.** Compiling and the native tests prove neither that no
  relay clicks during boot nor that the relay board really switches off. Those are bench tests
  (`DESIGN.md` §10).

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
- **Power for the final install:** a 5V supply of at least 2 A for the relay coils. Powering
  the board from the ESP32's VIN was enough for the bench test, not for the install.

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
and its tests (`test/test_protocol`) are ported from `messages.test.ts`. There is no MQTT client
yet (next task): the firmware prints what it would publish to Serial, e.g.
`publish irrigation/state {"bootId":"…",…} (qos 1, retained)`, and announces itself once at boot
as if it had just connected.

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
  truly random only with Wi-Fi on, so the next task makes the identity after Wi-Fi starts.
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
  `secrets.h`). The phone shows the page by itself, or open `http://192.168.4.1/`. Enter the Wi-Fi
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
- **`bootId`** is made after the Wi-Fi radio starts, so `esp_random()` is truly random.
- **`secrets.h`:** copy `secrets.h.example` and fill it in. The build stops if it's missing, and
  `SETUP_AP_PASSWORD` must be 8 to 63 characters. The boot log warns if a value is still
  `change-me`. CI builds with a copy of the example.

**Status LED** (the blue LED, D2), readable without a PC:

| LED                                | Meaning                                     |
| ---------------------------------- | ------------------------------------------- |
| Slow blink (once every 2 s)        | Wi-Fi connected                             |
| Fast blink (2 times a second)      | Not connected to Wi-Fi, or reconnecting     |
| Steady on                          | Setup portal open (join `irrigation-setup`) |
| Very fast blink (5 times a second) | Hang test build only                        |

The mapping is `networkLedPattern()` in `lib/logic/status_led.h`, tested on the PC. MQTT comes
in the next PR, which can add a pattern for "Wi-Fi up, MQTT down".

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
6. `bootId` (in the state line) differs on every boot.

## Notes for later tasks

- **MQTT client (next PR):** swap `SerialPublisher` in `main.cpp` for the client, connect to
  `networkSettings.brokerHost` (esp-mqtt resolves `.local` names with mDNS through lwIP, in its
  own task), subscribe to `COMMAND_TOPICS`, call `announce()` on every connect (not at boot), set
  the Last Will to `buildStatus(false, …)` on `TOPIC_STATUS`, and stop MQTT in setup mode.
