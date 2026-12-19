#pragma once

#include <driver/gpio.h>
#include <relay_pin_rules.h>

// Board: 30-pin ESP32 DevKit (DOIT DevKit V1 style), ESP-WROOM-32.
// Relay board: generic 8-channel optocoupler module (SRD-05VDC-SL-C relays,
// PC817 optocouplers, JD-VCC jumper fitted). All 8 are set to off at boot, the
// unused one too.
// This is the channel-to-GPIO table. Which tap is on which channel is set only
// in lib/logic/tap_channels.h (DESIGN.md §6): taps 1 to 6 on CH1 to CH6, the
// main tap on CH7, CH8 unused.
//
//                CH1          CH2          CH3          CH4          CH5          CH6          CH7          CH8 (unused)
// Board label:   RX2          TX2          D18          D19          D23          D25          D26          D27
constexpr gpio_num_t RELAY_PINS[] = {GPIO_NUM_16, GPIO_NUM_17, GPIO_NUM_18, GPIO_NUM_19,
                                     GPIO_NUM_23, GPIO_NUM_25, GPIO_NUM_26, GPIO_NUM_27};
constexpr size_t RELAY_COUNT = sizeof(RELAY_PINS) / sizeof(RELAY_PINS[0]);

static_assert(RELAY_COUNT == 8, "the relay board has 8 channels; every one is set to off at boot");
static_assert(allAllowedRelayPins(RELAY_PINS), "a relay pin is a strapping, flash, Serial, JTAG or input-only pin");
static_assert(allDistinct(RELAY_PINS), "two relays share a pin");

// Level that turns a relay OFF. VERIFIED on the bench (board powered from the
// ESP32's VIN): the board is active-low, IN at GND turns the relay on, so HIGH
// is off. A floating IN is off too, so an unpowered or resetting ESP32 leaves
// every relay off.
constexpr uint32_t RELAY_OFF_LEVEL = 1;

// How the relay pins are driven. VERIFIED on the bench: 3.3V on IN keeps the
// relay fully off, so push-pull is right.
//   GPIO_MODE_OUTPUT     push-pull: drives 3.3V for HIGH.
//   GPIO_MODE_OUTPUT_OD  open drain: HIGH lets the board's pull-up raise the line.
//                        Not used: ESP32 pins are not 5V tolerant.
constexpr gpio_mode_t RELAY_DRIVE_MODE = GPIO_MODE_OUTPUT;

// The board's built-in blue LED (labeled D2). A strapping pin: fine for an LED,
// never for a relay. Confirm in Wokwi and on the board.
constexpr uint8_t STATUS_LED_PIN = 2;
