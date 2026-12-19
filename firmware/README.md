# Firmware (ESP32)

PlatformIO project, Arduino framework (Arduino core 3.3.13 through
[pioarduino](https://github.com/pioarduino/platform-espressif32)), C++. It follows the MQTT
contract in `DESIGN.md` §4. It cannot import `packages/contract`.

- It's built and flashed from a PC and never runs on the Pi.
- **Skeleton only, for now:** at boot it sets all 8 relay pins to off (fail closed), logs to
  Serial and blinks the built-in LED. Wi-Fi, MQTT, the watchdog and the taps come in later
  tasks.
- **Can't be verified without hardware.** Compiling and the native tests prove neither that no
  relay clicks during boot nor that the relay board really switches off. Those are bench tests
  (`DESIGN.md` §10).

## Layout

| Path                         | What                                                                 |
| ---------------------------- | -------------------------------------------------------------------- |
| `platformio.ini`             | Environments `esp32` (the board) and `native` (unit tests on the PC) |
| `include/pins.h`             | Relay pins, relay off level and drive mode, status LED               |
| `src/`                       | `main.cpp` and the ESP32-only code                                   |
| `lib/logic/`                 | Logic with no Arduino or ESP-IDF code, so it's tested on the PC      |
| `test/`                      | Unity tests, run on the PC (`env:native`)                            |
| `secrets.h.example`          | Copy to `secrets.h` (gitignored). Nothing reads it yet               |
| `wokwi.toml`, `diagram.json` | Wokwi simulation: LEDs in place of the relays                        |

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

## Notes for later tasks

- **Broker hostname:** the Pi is `home-pi.local`, not `irrigation.local` as `DESIGN.md` says.
  Broker discovery (mDNS) comes in a later task. The docs are fixed in a separate PR.
- **CI and `secrets.h`:** once code reads `secrets.h`, the CI job must copy it from
  `secrets.h.example` before building, since the real file is never committed.
