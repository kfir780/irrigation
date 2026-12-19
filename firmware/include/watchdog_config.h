#pragma once

#include <cstdint>

// Task watchdog (DESIGN.md §3): if loop() stops running, the chip resets and
// boots fail closed. Set in our own code, so an Arduino core update cannot
// change it (core 3.3.13 starts it with 5 s and panic on).
//
// 5 s: a hang waters at most about 6 s longer (timeout plus reboot), and it is
// over twice the longest call loop() may make. Rule: nothing in loop() blocks
// for more than 2 s (see README, Watchdog).
constexpr uint32_t WATCHDOG_TIMEOUT_MS = 5000;

// Idle tasks the watchdog also watches: CPU 0 only (Wi-Fi runs there later).
// Never CPU 1: loop() runs there and never blocks, so CPU 1's idle task never
// runs and the watchdog would fire all the time.
constexpr uint32_t WATCHDOG_IDLE_CORE_MASK = 1U << 0;
