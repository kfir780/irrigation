// Native unit tests (Unity) for lib/logic. Run with `pio test -e native`.

#include <blinker.h>
#include <hang_test_trigger.h>
#include <relay_pin_rules.h>
#include <reset_reason.h>
#include <unity.h>

namespace {

class FakeTimeSource : public TimeSource {
 public:
  int64_t nowUs() const override { return now_; }
  void advanceUs(int64_t us) { now_ += us; }

 private:
  int64_t now_ = 0;
};

constexpr int64_t HALF_PERIOD_US = 500 * 1000;

void test_blinker_starts_off_and_waits_a_half_period() {
  FakeTimeSource time;
  Blinker blinker(time, HALF_PERIOD_US);
  blinker.start();

  time.advanceUs(HALF_PERIOD_US - 1);
  TEST_ASSERT_FALSE(blinker.update());
  TEST_ASSERT_FALSE(blinker.isOn());

  time.advanceUs(1);
  TEST_ASSERT_TRUE(blinker.update());
  TEST_ASSERT_TRUE(blinker.isOn());
}

void test_blinker_toggles_every_half_period() {
  FakeTimeSource time;
  Blinker blinker(time, HALF_PERIOD_US);
  blinker.start();

  for (int i = 1; i <= 4; ++i) {
    time.advanceUs(HALF_PERIOD_US);
    TEST_ASSERT_TRUE(blinker.update());
    TEST_ASSERT_EQUAL(i % 2 == 1, blinker.isOn());
    TEST_ASSERT_FALSE(blinker.update());
  }
}

void test_blinker_toggles_once_after_a_stall() {
  FakeTimeSource time;
  Blinker blinker(time, HALF_PERIOD_US);
  blinker.start();

  time.advanceUs(10 * HALF_PERIOD_US);
  TEST_ASSERT_TRUE(blinker.update());
  TEST_ASSERT_FALSE(blinker.update());

  time.advanceUs(HALF_PERIOD_US - 1);
  TEST_ASSERT_FALSE(blinker.update());
}

// Past millis()'s 32-bit wrap (about 49.7 days): the 64-bit clock keeps going.
void test_blinker_keeps_working_after_49_days() {
  FakeTimeSource time;
  time.advanceUs(50LL * 24 * 60 * 60 * 1000 * 1000);
  Blinker blinker(time, HALF_PERIOD_US);
  blinker.start();

  time.advanceUs(HALF_PERIOD_US);
  TEST_ASSERT_TRUE(blinker.update());
  TEST_ASSERT_TRUE(blinker.isOn());
}

void test_relay_pin_rules_reject_strapping_flash_serial_and_input_pins() {
  const int forbidden[] = {0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 34, 35, 36, 39};
  for (const int pin : forbidden) {
    TEST_ASSERT_FALSE_MESSAGE(isAllowedRelayPin(pin), "pin should not be allowed");
  }
}

void test_relay_pin_rules_accept_the_board_pins() {
  const int pins[] = {16, 17, 18, 19, 23, 25, 26, 27};
  TEST_ASSERT_TRUE(allAllowedRelayPins(pins));
  TEST_ASSERT_TRUE(allDistinct(pins));

  const int withDuplicate[] = {16, 17, 16};
  TEST_ASSERT_FALSE(allDistinct(withDuplicate));
  const int withStrapping[] = {16, 2};
  TEST_ASSERT_FALSE(allAllowedRelayPins(withStrapping));
}

void test_reset_reason_names_power_on_software_and_brownout() {
  TEST_ASSERT_EQUAL_STRING("POWER_ON", resetReasonName(ESP_RST_POWERON));
  TEST_ASSERT_EQUAL_STRING("SOFTWARE", resetReasonName(ESP_RST_SW));
  TEST_ASSERT_EQUAL_STRING("BROWNOUT", resetReasonName(ESP_RST_BROWNOUT));
}

void test_reset_reason_names_every_watchdog_watchdog() {
  TEST_ASSERT_EQUAL_STRING("WATCHDOG", resetReasonName(ESP_RST_INT_WDT));
  TEST_ASSERT_EQUAL_STRING("WATCHDOG", resetReasonName(ESP_RST_TASK_WDT));
  TEST_ASSERT_EQUAL_STRING("WATCHDOG", resetReasonName(ESP_RST_WDT));
}

void test_reset_reason_names_everything_else_other() {
  const esp_reset_reason_t others[] = {
      ESP_RST_UNKNOWN, ESP_RST_EXT,  ESP_RST_PANIC, ESP_RST_DEEPSLEEP,  ESP_RST_SDIO,
      ESP_RST_USB,     ESP_RST_JTAG, ESP_RST_EFUSE, ESP_RST_PWR_GLITCH, ESP_RST_CPU_LOCKUP,
  };
  for (const esp_reset_reason_t reason : others) {
    TEST_ASSERT_EQUAL_STRING("OTHER", resetReasonName(reason));
  }
  // A value ESP-IDF might add later.
  TEST_ASSERT_EQUAL_STRING("OTHER", resetReasonName(static_cast<esp_reset_reason_t>(99)));
}

void test_hang_test_turns_ch8_on_then_hangs() {
  TEST_ASSERT_TRUE(hangTestStep(0) == HangTestStep::Running);
  TEST_ASSERT_TRUE(hangTestStep(HANG_TEST_RELAY_ON_AT_US - 1) == HangTestStep::Running);
  TEST_ASSERT_TRUE(hangTestStep(HANG_TEST_RELAY_ON_AT_US) == HangTestStep::RelayOn);
  TEST_ASSERT_TRUE(hangTestStep(HANG_TEST_HANG_AT_US - 1) == HangTestStep::RelayOn);
  TEST_ASSERT_TRUE(hangTestStep(HANG_TEST_HANG_AT_US) == HangTestStep::Hang);
  // CH8 is on for 5 s before the hang.
  TEST_ASSERT_EQUAL_INT64(5LL * 1000 * 1000, HANG_TEST_HANG_AT_US - HANG_TEST_RELAY_ON_AT_US);
}

}  // namespace

void setUp() {}
void tearDown() {}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_blinker_starts_off_and_waits_a_half_period);
  RUN_TEST(test_blinker_toggles_every_half_period);
  RUN_TEST(test_blinker_toggles_once_after_a_stall);
  RUN_TEST(test_blinker_keeps_working_after_49_days);
  RUN_TEST(test_relay_pin_rules_reject_strapping_flash_serial_and_input_pins);
  RUN_TEST(test_relay_pin_rules_accept_the_board_pins);
  RUN_TEST(test_reset_reason_names_power_on_software_and_brownout);
  RUN_TEST(test_reset_reason_names_every_watchdog_watchdog);
  RUN_TEST(test_reset_reason_names_everything_else_other);
  RUN_TEST(test_hang_test_turns_ch8_on_then_hangs);
  return UNITY_END();
}
