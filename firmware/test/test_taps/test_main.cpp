// Native tests for the tap logic (lib/logic/tap_controller.h, tap_channels.h).
// Ported from apps/simulator/src/device.test.ts, which tests the same behaviour
// (DESIGN.md §3, §4) in TypeScript. Run with `pio test -e native`.

#include <contract_constants.h>
#include <tap_channels.h>
#include <tap_controller.h>
#include <unity.h>

namespace {

class FakeTimeSource : public TimeSource {
 public:
  int64_t nowUs() const override { return now_; }
  void advanceUs(int64_t us) { now_ += us; }
  void advanceSec(int64_t sec) { now_ += sec * 1000 * 1000; }

 private:
  int64_t now_ = 5LL * 1000 * 1000;
};

constexpr int64_t MS = 1000;

FakeTimeSource* fakeTime = nullptr;
TapController* taps = nullptr;

// Every test starts with a fresh clock and an active controller, like the
// simulator's beforeEach.
void setUpController(uint32_t maxDurationSec = COMMAND_MAX_DURATION_SEC) {
  delete taps;
  delete fakeTime;
  fakeTime = new FakeTimeSource();
  taps = new TapController(*fakeTime, maxDurationSec, true);
}

void assertChanged(CommandResult result) { TEST_ASSERT_TRUE(result.outcome == CommandResult::Outcome::Changed); }

void assertUnchanged(CommandResult result) {
  TEST_ASSERT_TRUE(result.outcome == CommandResult::Outcome::Unchanged);
}

void assertRejected(CommandResult result, const char* reason) {
  TEST_ASSERT_TRUE(result.outcome == CommandResult::Outcome::Rejected);
  TEST_ASSERT_EQUAL_STRING(reason, rejectionReasonName(result.reason));
}

// Bit n-1 set when tap n is open, so a test can compare all taps at once.
unsigned openTaps() {
  unsigned mask = 0;
  for (int32_t tapId = 1; tapId <= ZONE_TAP_COUNT; ++tapId) {
    if (taps->isOpen(tapId)) {
      mask |= 1U << (tapId - 1);
    }
  }
  return mask;
}

constexpr unsigned tap(int32_t tapId) { return 1U << (tapId - 1); }

// boot

void test_starts_with_every_tap_closed() {
  TEST_ASSERT_EQUAL_UINT(0, openTaps());
  TEST_ASSERT_FALSE(taps->anyOpen());
  TEST_ASSERT_FALSE(taps->mainOpen());
  for (int32_t tapId = 1; tapId <= ZONE_TAP_COUNT; ++tapId) {
    TEST_ASSERT_EQUAL_UINT32(0, taps->remainingSec(tapId));
  }
}

void test_is_inactive_if_it_never_received_the_active_flag() {
  const TapController fresh(*fakeTime);
  TEST_ASSERT_FALSE(fresh.active());
  TEST_ASSERT_FALSE(fresh.anyOpen());
}

// open

void test_open_opens_only_the_given_tap_with_its_remaining_time() {
  assertChanged(taps->open(3, 90));
  TEST_ASSERT_EQUAL_UINT(tap(3), openTaps());
  TEST_ASSERT_EQUAL_UINT32(90, taps->remainingSec(3));
}

void test_open_replaces_the_remaining_time_with_a_longer_one() {
  taps->open(1, 60);
  fakeTime->advanceSec(10);
  assertChanged(taps->open(1, 100));
  TEST_ASSERT_EQUAL_UINT32(100, taps->remainingSec(1));
}

void test_open_replaces_the_remaining_time_with_a_shorter_one() {
  taps->open(1, 60);
  fakeTime->advanceSec(10);
  assertChanged(taps->open(1, 20));
  TEST_ASSERT_EQUAL_UINT32(20, taps->remainingSec(1));
}

void test_open_rejects_an_unknown_tap() {
  assertRejected(taps->open(7, 60), "UNKNOWN_TAP");
  assertRejected(taps->open(0, 60), "UNKNOWN_TAP");
  assertRejected(taps->open(-1, 60), "UNKNOWN_TAP");
  TEST_ASSERT_EQUAL_UINT(0, openTaps());
}

// Tap 7 would be the main tap: it is derived, never commanded.
void test_the_main_tap_cannot_be_commanded() {
  assertRejected(taps->open(7, 60), "UNKNOWN_TAP");
  assertRejected(taps->close(7), "UNKNOWN_TAP");
  TEST_ASSERT_FALSE(taps->mainOpen());
}

void test_open_accepts_the_max_duration_and_rejects_one_second_more() {
  assertRejected(taps->open(1, COMMAND_MAX_DURATION_SEC + 1), "DURATION_TOO_LONG");
  TEST_ASSERT_EQUAL_UINT(0, openTaps());
  assertChanged(taps->open(1, COMMAND_MAX_DURATION_SEC));
}

void test_open_can_have_a_lower_max_than_the_contract() {
  setUpController(60);
  assertRejected(taps->open(1, 61), "DURATION_TOO_LONG");
  TEST_ASSERT_EQUAL_UINT(0, openTaps());
  assertChanged(taps->open(1, 60));
}

void test_open_keeps_the_running_timer_when_a_new_open_is_rejected() {
  taps->open(1, 60);
  taps->open(1, COMMAND_MAX_DURATION_SEC + 1);
  TEST_ASSERT_EQUAL_UINT32(60, taps->remainingSec(1));
}

void test_open_rejects_while_inactive() {
  taps->setActive(false);
  assertRejected(taps->open(1, 60), "SYSTEM_INACTIVE");
  TEST_ASSERT_EQUAL_UINT(0, openTaps());
}

// DESIGN.md §4: unknown tap, then duration, then inactive.
void test_open_reports_one_reason_in_order() {
  assertRejected(taps->open(7, COMMAND_MAX_DURATION_SEC + 1), "UNKNOWN_TAP");
  taps->setActive(false);
  assertRejected(taps->open(7, 60), "UNKNOWN_TAP");
  assertRejected(taps->open(1, COMMAND_MAX_DURATION_SEC + 1), "DURATION_TOO_LONG");
}

// The contract never sends 0 (min 1). Like the simulator, the tap opens and
// the next tick closes it.
void test_open_with_zero_seconds_closes_at_the_next_tick() {
  assertChanged(taps->open(1, 0));
  TEST_ASSERT_EQUAL_UINT32(0, taps->remainingSec(1));
  TEST_ASSERT_TRUE(taps->tick());
  TEST_ASSERT_EQUAL_UINT(0, openTaps());
}

// timers

void test_closes_a_tap_when_its_time_is_up_not_before() {
  taps->open(1, 60);
  fakeTime->advanceUs(59999 * MS);
  TEST_ASSERT_FALSE(taps->tick());
  TEST_ASSERT_TRUE(taps->isOpen(1));
  TEST_ASSERT_EQUAL_UINT32(1, taps->remainingSec(1));
  fakeTime->advanceUs(1 * MS);
  TEST_ASSERT_TRUE(taps->tick());
  TEST_ASSERT_FALSE(taps->isOpen(1));
  TEST_ASSERT_EQUAL_UINT32(0, taps->remainingSec(1));
  TEST_ASSERT_FALSE(taps->tick());
}

void test_times_each_tap_on_its_own() {
  taps->open(1, 30);
  taps->open(2, 60);
  fakeTime->advanceSec(30);
  TEST_ASSERT_TRUE(taps->tick());
  TEST_ASSERT_EQUAL_UINT(tap(2), openTaps());
  TEST_ASSERT_EQUAL_UINT32(30, taps->remainingSec(2));
}

void test_closes_several_taps_in_one_late_tick() {
  taps->open(1, 30);
  taps->open(2, 60);
  taps->open(3, 600);
  fakeTime->advanceSec(90);
  TEST_ASSERT_TRUE(taps->isOpen(1));
  TEST_ASSERT_EQUAL_UINT32(0, taps->remainingSec(1));
  TEST_ASSERT_TRUE(taps->tick());
  TEST_ASSERT_EQUAL_UINT(tap(3), openTaps());
}

void test_rounds_the_remaining_time_up() {
  taps->open(1, 60);
  fakeTime->advanceUs(500 * MS);
  TEST_ASSERT_EQUAL_UINT32(60, taps->remainingSec(1));
  fakeTime->advanceUs(1);
  TEST_ASSERT_EQUAL_UINT32(60, taps->remainingSec(1));
  fakeTime->advanceUs(499999);
  TEST_ASSERT_EQUAL_UINT32(59, taps->remainingSec(1));
}

// Past millis()'s 32-bit wrap (about 49.7 days): the 64-bit clock keeps going.
void test_keeps_timing_after_49_days() {
  fakeTime->advanceSec(50LL * 24 * 60 * 60);
  taps->open(1, COMMAND_MAX_DURATION_SEC);
  fakeTime->advanceSec(COMMAND_MAX_DURATION_SEC - 1);
  TEST_ASSERT_FALSE(taps->tick());
  TEST_ASSERT_EQUAL_UINT32(1, taps->remainingSec(1));
  fakeTime->advanceSec(1);
  TEST_ASSERT_TRUE(taps->tick());
}

// close

void test_close_closes_only_the_given_tap() {
  taps->open(1, 60);
  taps->open(2, 60);
  assertChanged(taps->close(1));
  TEST_ASSERT_EQUAL_UINT(tap(2), openTaps());
}

void test_close_does_nothing_when_the_tap_is_already_closed() { assertUnchanged(taps->close(1)); }

void test_close_rejects_an_unknown_tap() {
  assertRejected(taps->close(7), "UNKNOWN_TAP");
  assertRejected(taps->close(0), "UNKNOWN_TAP");
}

void test_close_is_never_rejected_for_being_inactive() {
  taps->setActive(false);
  assertUnchanged(taps->close(1));
}

// active

void test_closes_every_tap_when_it_goes_inactive_and_does_not_reopen_them() {
  taps->open(1, 60);
  taps->open(2, 60);
  assertChanged(taps->setActive(false));
  TEST_ASSERT_FALSE(taps->active());
  TEST_ASSERT_EQUAL_UINT(0, openTaps());
  assertChanged(taps->setActive(true));
  TEST_ASSERT_EQUAL_UINT(0, openTaps());
}

void test_keeps_taps_open_when_the_same_mode_arrives_again() {
  taps->open(1, 60);
  assertUnchanged(taps->setActive(true));
  TEST_ASSERT_EQUAL_UINT(tap(1), openTaps());
}

void test_a_closed_tap_does_not_reopen_when_time_passes() {
  taps->open(1, 60);
  taps->setActive(false);
  taps->setActive(true);
  fakeTime->advanceSec(10);
  TEST_ASSERT_FALSE(taps->tick());
  TEST_ASSERT_EQUAL_UINT(0, openTaps());
}

// main tap

void test_main_is_open_while_at_least_one_zone_tap_is_open() {
  taps->open(1, 30);
  taps->open(2, 60);
  TEST_ASSERT_TRUE(taps->mainOpen());
  taps->close(2);
  TEST_ASSERT_TRUE(taps->mainOpen());
  fakeTime->advanceSec(30);
  taps->tick();
  TEST_ASSERT_FALSE(taps->mainOpen());
}

void test_main_closes_when_the_system_goes_inactive() {
  taps->open(1, 60);
  taps->setActive(false);
  TEST_ASSERT_FALSE(taps->mainOpen());
}

// relay channels

void test_channels_are_all_off_at_boot() {
  const RelayChannels on = relayChannels(*taps);
  for (size_t channel = 0; channel < RELAY_CHANNEL_COUNT; ++channel) {
    TEST_ASSERT_FALSE(on[channel]);
  }
}

void test_each_tap_drives_its_own_channel_and_the_main_drives_ch7() {
  for (int32_t tapId = 1; tapId <= ZONE_TAP_COUNT; ++tapId) {
    setUpController();
    taps->open(tapId, 60);
    const RelayChannels on = relayChannels(*taps);
    for (size_t channel = 0; channel < RELAY_CHANNEL_COUNT; ++channel) {
      // Tap n on CH n (index n-1), the main on CH7 (index 6), nothing else.
      const bool expected = channel == static_cast<size_t>(tapId - 1) || channel == 6;
      TEST_ASSERT_EQUAL_MESSAGE(expected, on[channel], "wrong channel");
    }
  }
}

void test_ch8_is_never_on() {
  for (int32_t tapId = 1; tapId <= ZONE_TAP_COUNT; ++tapId) {
    taps->open(tapId, 60);
  }
  const RelayChannels on = relayChannels(*taps);
  for (size_t channel = 0; channel < 7; ++channel) {
    TEST_ASSERT_TRUE(on[channel]);
  }
  TEST_ASSERT_FALSE(on[7]);
}

void test_channels_follow_a_timer_and_going_inactive() {
  taps->open(1, 30);
  taps->open(2, 60);
  fakeTime->advanceSec(30);
  taps->tick();
  RelayChannels on = relayChannels(*taps);
  TEST_ASSERT_FALSE(on[0]);
  TEST_ASSERT_TRUE(on[1]);
  TEST_ASSERT_TRUE(on[MAIN_TAP_CHANNEL]);

  taps->setActive(false);
  on = relayChannels(*taps);
  for (size_t channel = 0; channel < RELAY_CHANNEL_COUNT; ++channel) {
    TEST_ASSERT_FALSE(on[channel]);
  }
}

void test_the_mapping_uses_six_distinct_channels_apart_from_the_main() {
  for (int32_t i = 0; i < ZONE_TAP_COUNT; ++i) {
    TEST_ASSERT_TRUE(ZONE_TAP_CHANNEL[i] < RELAY_CHANNEL_COUNT);
    TEST_ASSERT_TRUE(ZONE_TAP_CHANNEL[i] != MAIN_TAP_CHANNEL);
    for (int32_t j = i + 1; j < ZONE_TAP_COUNT; ++j) {
      TEST_ASSERT_TRUE(ZONE_TAP_CHANNEL[i] != ZONE_TAP_CHANNEL[j]);
    }
  }
}

}  // namespace

void setUp() { setUpController(); }

void tearDown() {}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_starts_with_every_tap_closed);
  RUN_TEST(test_is_inactive_if_it_never_received_the_active_flag);
  RUN_TEST(test_open_opens_only_the_given_tap_with_its_remaining_time);
  RUN_TEST(test_open_replaces_the_remaining_time_with_a_longer_one);
  RUN_TEST(test_open_replaces_the_remaining_time_with_a_shorter_one);
  RUN_TEST(test_open_rejects_an_unknown_tap);
  RUN_TEST(test_the_main_tap_cannot_be_commanded);
  RUN_TEST(test_open_accepts_the_max_duration_and_rejects_one_second_more);
  RUN_TEST(test_open_can_have_a_lower_max_than_the_contract);
  RUN_TEST(test_open_keeps_the_running_timer_when_a_new_open_is_rejected);
  RUN_TEST(test_open_rejects_while_inactive);
  RUN_TEST(test_open_reports_one_reason_in_order);
  RUN_TEST(test_open_with_zero_seconds_closes_at_the_next_tick);
  RUN_TEST(test_closes_a_tap_when_its_time_is_up_not_before);
  RUN_TEST(test_times_each_tap_on_its_own);
  RUN_TEST(test_closes_several_taps_in_one_late_tick);
  RUN_TEST(test_rounds_the_remaining_time_up);
  RUN_TEST(test_keeps_timing_after_49_days);
  RUN_TEST(test_close_closes_only_the_given_tap);
  RUN_TEST(test_close_does_nothing_when_the_tap_is_already_closed);
  RUN_TEST(test_close_rejects_an_unknown_tap);
  RUN_TEST(test_close_is_never_rejected_for_being_inactive);
  RUN_TEST(test_closes_every_tap_when_it_goes_inactive_and_does_not_reopen_them);
  RUN_TEST(test_keeps_taps_open_when_the_same_mode_arrives_again);
  RUN_TEST(test_a_closed_tap_does_not_reopen_when_time_passes);
  RUN_TEST(test_main_is_open_while_at_least_one_zone_tap_is_open);
  RUN_TEST(test_main_closes_when_the_system_goes_inactive);
  RUN_TEST(test_channels_are_all_off_at_boot);
  RUN_TEST(test_each_tap_drives_its_own_channel_and_the_main_drives_ch7);
  RUN_TEST(test_ch8_is_never_on);
  RUN_TEST(test_channels_follow_a_timer_and_going_inactive);
  RUN_TEST(test_the_mapping_uses_six_distinct_channels_apart_from_the_main);
  return UNITY_END();
}
