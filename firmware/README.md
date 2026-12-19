# Firmware (ESP32)

PlatformIO project, Arduino framework (Arduino core 3.3.13 through
[pioarduino](https://github.com/pioarduino/platform-espressif32)), C++. It follows the MQTT
contract in `DESIGN.md` §4. It cannot import `packages/contract`.

- It's built and flashed from a PC and never runs on the Pi.
- **For now:** at boot it sets all 8 relay pins to off (fail closed), puts the loop on the task
  watchdog, logs the reset reason to Serial and blinks the built-in LED. Wi-Fi, MQTT and the
  taps come in later tasks.
- **Can't be verified without hardware.** Compiling and the native tests prove neither that no
  relay clicks during boot nor that the relay board really switches off. Those are bench tests
  (`DESIGN.md` §10).

## Layout

| Path                         | What                                                                                                           |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `platformio.ini`             | Environments `esp32` (the board), `esp32-hang-test` (bench and Wokwi only) and `native` (unit tests on the PC) |
| `include/pins.h`             | Relay pins, relay off level and drive mode, status LED                                                         |
| `include/watchdog_config.h`  | Task watchdog timeout and the idle tasks it watches                                                            |
| `src/`                       | `main.cpp` and the ESP32-only code                                                                             |
| `lib/logic/`                 | Logic with no Arduino code, so it's tested on the PC                                                           |
| `test/`                      | Unity tests, run on the PC (`env:native`); `test/stubs/` stands in for ESP-IDF headers                         |
| `secrets.h.example`          | Copy to `secrets.h` (gitignored). Nothing reads it yet                                                         |
| `wokwi.toml`, `diagram.json` | Wokwi simulation: LEDs in place of the relays                                                                  |
| `wokwi-hang-test/`           | Wokwi config for the hang test, with a copy of `diagram.json`                                                  |

## Board and wiring

30-pin ESP32 DevKit (DOIT DevKit V1 style), ESP-WROOM-32 (no PSRAM), CP2102 USB-serial,
micro-USB. PlatformIO board: `esp32dev`.

| Relay channel | Use (planned)  | GPIO | Board label |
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
- **Unverified, check on the bench before connecting valves:** the relay board is assumed
  active-low (input LOW = relay on), so off is HIGH (`RELAY_OFF_LEVEL`). The pins are driven
  push-pull at 3.3V (`RELAY_DRIVE_MODE`). An active-low board whose inputs are pulled up to 5V
  may not switch fully off at 3.3V. Both settings are in `include/pins.h`.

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

CI runs the same build and tests on every PR (job `firmware` in `.github/workflows/ci.yml`).

## Run in Wokwi

1. Build first (`pio run -e esp32`). Wokwi runs `.pio/build/esp32/firmware.bin`.
2. Open `firmware/diagram.json` in VS Code, or press F1 and run **Wokwi: Start Simulator**.

The 8 LEDs stand for the relays. Each one is wired from 3V3 to its pin, like an active-low
relay input, so **an LED that lights means "relay on"**. All 8 must stay dark from boot. The
board's blue LED (D2) blinks once a second, and the Serial log appears in the terminal.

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
- **Rule: nothing in `loop()` may block for more than 2 s.** Known constraints for later tasks:
  - WiFiManager (the setup access point) must run **non-blocking** (its blocking `autoConnect()`
    portal would trip the watchdog).
  - The broker's mDNS lookup takes about 2 s, so it must not block `loop()`.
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

## Notes for later tasks

- **Broker hostname:** the Pi is `home-pi.local` (`DESIGN.md` §3). Broker discovery (mDNS)
  comes in a later task.
- **CI and `secrets.h`:** once code reads `secrets.h`, the CI job must copy it from
  `secrets.h.example` before building, since the real file is never committed.
