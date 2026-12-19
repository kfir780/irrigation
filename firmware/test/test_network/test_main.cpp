// Native tests for the network rules (lib/logic/network_settings.h,
// network_supervisor.h), the status LED (status_led.h), the slowest-pass log
// (slowest_pass.h) and TapController::closeAllTaps(). Run with
// `pio test -e native`.

#include <network_settings.h>
#include <network_supervisor.h>
#include <slowest_pass.h>
#include <status_led.h>
#include <tap_controller.h>
#include <unity.h>

#include <string>

namespace {

using Action = NetworkSupervisor::Action;
constexpr int64_t SEC = NetworkSupervisor::SEC_US;

// settings

void test_accepts_hostnames() {
  TEST_ASSERT_TRUE(isValidHostname("home-pi.local"));
  TEST_ASSERT_TRUE(isValidHostname("Desktop-7.local"));
  TEST_ASSERT_TRUE(isValidHostname("pi"));
  TEST_ASSERT_TRUE(isValidHostname(std::string(63, 'a')));
}

void test_rejects_what_is_not_a_hostname() {
  const char* invalid[] = {"",           "home pi.local", "-pi.local", "pi-.local", "home..local", ".local",
                           "pi.local.",  "mqtt://pi",     "pi:1883",   "pi_1.local", "ä.local"};
  for (const char* host : invalid) {
    TEST_ASSERT_FALSE_MESSAGE(isValidHostname(host), host);
  }
  TEST_ASSERT_FALSE(isValidHostname(std::string(64, 'a')));
}

void test_the_default_broker_host_is_the_pi() {
  TEST_ASSERT_EQUAL_STRING("home-pi.local", NetworkSettings().brokerHost.c_str());
  TEST_ASSERT_FALSE(NetworkSettings().hasWifi());
}

void test_applies_a_valid_form() {
  NetworkSettings out;
  TEST_ASSERT_TRUE(applySetupForm({"home", "password1", "home-pi.local"}, NetworkSettings(), out) ==
                   SetupFormError::None);
  TEST_ASSERT_EQUAL_STRING("home", out.wifiSsid.c_str());
  TEST_ASSERT_EQUAL_STRING("password1", out.wifiPassword.c_str());
  TEST_ASSERT_TRUE(out.hasWifi());
}

void test_an_empty_password_keeps_the_saved_one_for_the_same_network() {
  const NetworkSettings saved{"home", "password1", "home-pi.local"};
  NetworkSettings out;
  TEST_ASSERT_TRUE(applySetupForm({"home", "", "other.local"}, saved, out) == SetupFormError::None);
  TEST_ASSERT_EQUAL_STRING("password1", out.wifiPassword.c_str());
  TEST_ASSERT_EQUAL_STRING("other.local", out.brokerHost.c_str());

  // Another network: an empty password means an open network.
  TEST_ASSERT_TRUE(applySetupForm({"cafe", "", "home-pi.local"}, saved, out) == SetupFormError::None);
  TEST_ASSERT_EQUAL_STRING("", out.wifiPassword.c_str());
}

void test_rejects_invalid_forms_and_changes_nothing() {
  NetworkSettings out{"unchanged", "unchanged", "unchanged"};
  const NetworkSettings saved;
  TEST_ASSERT_TRUE(applySetupForm({"", "password1", "h"}, saved, out) == SetupFormError::SsidMissing);
  TEST_ASSERT_TRUE(applySetupForm({std::string(33, 's'), "password1", "h"}, saved, out) ==
                   SetupFormError::SsidTooLong);
  TEST_ASSERT_TRUE(applySetupForm({"home", "short", "h"}, saved, out) == SetupFormError::PasswordLength);
  TEST_ASSERT_TRUE(applySetupForm({"home", std::string(64, 'p'), "h"}, saved, out) ==
                   SetupFormError::PasswordLength);
  TEST_ASSERT_TRUE(applySetupForm({"home", "password1", "bad host"}, saved, out) ==
                   SetupFormError::BrokerHostInvalid);
  TEST_ASSERT_EQUAL_STRING("unchanged", out.wifiSsid.c_str());
  TEST_ASSERT_TRUE(setupFormErrorText(SetupFormError::BrokerHostInvalid)[0] != '\0');
}

void test_escapes_html() {
  TEST_ASSERT_EQUAL_STRING("&lt;b&gt; &amp; &quot;x&quot; &#39;y&#39;", htmlEscape("<b> & \"x\" 'y'").c_str());
}

// supervisor

NetworkSupervisor::Inputs at(int64_t sec, bool connected = false, unsigned clients = 0, bool button = false) {
  return {sec * SEC, connected, clients, button};
}

void test_opens_the_portal_at_once_when_nothing_is_saved() {
  NetworkSupervisor supervisor(false);
  TEST_ASSERT_TRUE(supervisor.update(at(0)) == Action::StartPortal);
  TEST_ASSERT_TRUE(supervisor.inPortal());
  // It stays open: no retries, no timeout.
  TEST_ASSERT_TRUE(supervisor.update(at(5000)) == Action::None);
}

void test_joins_the_saved_network_and_backs_off_between_attempts() {
  NetworkSupervisor supervisor(true);
  TEST_ASSERT_TRUE(supervisor.update(at(0)) == Action::ConnectStation);
  TEST_ASSERT_TRUE(supervisor.update(at(14)) == Action::None);
  TEST_ASSERT_TRUE(supervisor.update(at(15)) == Action::AbandonStation);  // Waits 2 s.
  TEST_ASSERT_TRUE(supervisor.update(at(16)) == Action::None);
  TEST_ASSERT_TRUE(supervisor.update(at(17)) == Action::ConnectStation);
  TEST_ASSERT_TRUE(supervisor.update(at(32)) == Action::AbandonStation);  // Waits 4 s.
  TEST_ASSERT_TRUE(supervisor.update(at(35)) == Action::None);
  TEST_ASSERT_TRUE(supervisor.update(at(36)) == Action::ConnectStation);
  TEST_ASSERT_TRUE(supervisor.update(at(40, true)) == Action::None);
  TEST_ASSERT_FALSE(supervisor.inPortal());
}

void test_the_backoff_stops_growing_at_60_seconds() {
  NetworkSupervisor supervisor(true);
  supervisor.update(at(0));
  // After a drop: waits 2, 4, 8, 16, 32, 60, 60 s between attempts 15 s long.
  // Joined before, so the portal never opens.
  supervisor.update(at(1, true));
  int64_t now = 2;
  supervisor.update(at(now));  // Dropped: waits 2 s.
  int64_t expectedWait = 2;
  for (int i = 0; i < 8; ++i) {
    TEST_ASSERT_TRUE(supervisor.update(at(now + expectedWait - 1)) == Action::None);
    now += expectedWait;
    TEST_ASSERT_TRUE(supervisor.update(at(now)) == Action::ConnectStation);
    now += 15;
    TEST_ASSERT_TRUE(supervisor.update(at(now)) == Action::AbandonStation);
    expectedWait = expectedWait * 2 > 60 ? 60 : expectedWait * 2;
  }
  TEST_ASSERT_EQUAL_INT64(60, expectedWait);
  TEST_ASSERT_FALSE(supervisor.inPortal());  // Joined once in this boot: never the portal.
}

void test_opens_the_portal_when_the_saved_network_is_not_joined_within_3_minutes() {
  NetworkSupervisor supervisor(true);
  supervisor.update(at(0));
  TEST_ASSERT_TRUE(supervisor.update(at(179)) != Action::StartPortal);
  TEST_ASSERT_TRUE(supervisor.update(at(180)) == Action::StartPortal);
}

void test_a_drop_after_joining_only_reconnects() {
  NetworkSupervisor supervisor(true);
  supervisor.update(at(0));
  supervisor.update(at(5, true));
  TEST_ASSERT_TRUE(supervisor.update(at(1000)) == Action::None);  // Dropped: waits 2 s.
  TEST_ASSERT_TRUE(supervisor.update(at(1002)) == Action::ConnectStation);
  TEST_ASSERT_TRUE(supervisor.update(at(1017)) == Action::AbandonStation);
  TEST_ASSERT_FALSE(supervisor.inPortal());
}

void test_holding_boot_for_5_seconds_opens_the_portal() {
  NetworkSupervisor supervisor(true);
  supervisor.update(at(0));
  supervisor.update(at(1, true));
  supervisor.update(at(10, true, 0, true));
  TEST_ASSERT_TRUE(supervisor.update(at(14, true, 0, true)) == Action::None);
  supervisor.update(at(15, true, 0, false));  // Released: starts over.
  supervisor.update(at(16, true, 0, true));
  TEST_ASSERT_TRUE(supervisor.update(at(20, true, 0, true)) == Action::None);
  TEST_ASSERT_TRUE(supervisor.update(at(21, true, 0, true)) == Action::StartPortal);
}

NetworkSupervisor portalAfterTimeout() {
  NetworkSupervisor supervisor(true);
  supervisor.update(at(0));
  supervisor.update(at(180));
  return supervisor;
}

void test_in_the_portal_retries_the_saved_network_every_30_seconds_and_reboots_once_joined() {
  NetworkSupervisor supervisor = portalAfterTimeout();
  TEST_ASSERT_TRUE(supervisor.update(at(209)) == Action::None);
  TEST_ASSERT_TRUE(supervisor.update(at(210)) == Action::ConnectStation);
  TEST_ASSERT_TRUE(supervisor.update(at(225)) == Action::AbandonStation);
  TEST_ASSERT_TRUE(supervisor.update(at(254)) == Action::None);
  TEST_ASSERT_TRUE(supervisor.update(at(255)) == Action::ConnectStation);
  TEST_ASSERT_TRUE(supervisor.update(at(260, true)) == Action::Reboot);
}

void test_in_the_portal_pauses_retries_while_a_phone_is_connected() {
  NetworkSupervisor supervisor = portalAfterTimeout();
  TEST_ASSERT_TRUE(supervisor.update(at(210)) == Action::ConnectStation);
  TEST_ASSERT_TRUE(supervisor.update(at(211, false, 1)) == Action::AbandonStation);
  TEST_ASSERT_TRUE(supervisor.update(at(400, false, 1)) == Action::None);
  TEST_ASSERT_TRUE(supervisor.update(at(1000, false, 1)) == Action::None);  // No timeout either.
  // The phone left after 1000 s: the next retry 30 s later.
  TEST_ASSERT_TRUE(supervisor.update(at(1029)) == Action::None);
  TEST_ASSERT_TRUE(supervisor.update(at(1030)) == Action::ConnectStation);
}

void test_in_the_portal_reboots_after_10_minutes_without_a_phone() {
  NetworkSupervisor supervisor = portalAfterTimeout();
  supervisor.update(at(300, false, 1));  // Last seen a phone at 300 s.
  for (int64_t sec = 301; sec < 900; ++sec) {
    TEST_ASSERT_TRUE(supervisor.update(at(sec)) != Action::Reboot);
  }
  TEST_ASSERT_TRUE(supervisor.update(at(900)) == Action::Reboot);
}

// taps

void test_close_all_taps_closes_every_tap_and_keeps_the_mode() {
  struct FakeTime : TimeSource {
    int64_t nowUs() const override { return 0; }
  } time;
  TapController taps(time, COMMAND_MAX_DURATION_SEC, true);
  TEST_ASSERT_FALSE(taps.closeAllTaps());
  taps.open(1, 60);
  taps.open(6, 60);
  TEST_ASSERT_TRUE(taps.closeAllTaps());
  TEST_ASSERT_FALSE(taps.anyOpen());
  TEST_ASSERT_TRUE(taps.active());
}

// status LED

class ManualTime : public TimeSource {
 public:
  int64_t nowUs() const override { return now; }
  int64_t now = 0;
};

void test_led_pattern_follows_the_network() {
  TEST_ASSERT_TRUE(networkLedPattern(false, true, true) == LedPattern::SlowBlink);
  TEST_ASSERT_TRUE(networkLedPattern(false, true, false) == LedPattern::DoubleFlash);
  TEST_ASSERT_TRUE(networkLedPattern(false, false, false) == LedPattern::FastBlink);
  TEST_ASSERT_TRUE(networkLedPattern(true, false, false) == LedPattern::On);
  TEST_ASSERT_TRUE(networkLedPattern(true, true, false) == LedPattern::On);  // Joined: about to reboot.
}

void test_led_double_flashes_every_2_seconds() {
  ManualTime time;
  StatusLed led(time);
  TEST_ASSERT_TRUE(led.update(LedPattern::DoubleFlash));
  TEST_ASSERT_TRUE(led.isOn());  // First flash at once.
  const int64_t ms = 1000;
  const struct {
    int64_t atMs;
    bool on;
  } changes[] = {{150, false}, {300, true}, {450, false}, {2000, true}, {2150, false}, {2300, true}, {2450, false}};
  for (const auto& change : changes) {
    time.now = change.atMs * ms - 1;
    TEST_ASSERT_FALSE(led.update(LedPattern::DoubleFlash));
    time.now = change.atMs * ms;
    TEST_ASSERT_TRUE(led.update(LedPattern::DoubleFlash));
    TEST_ASSERT_EQUAL(change.on, led.isOn());
  }
}

// Counts the level changes of a pattern over `durationUs`, in 10 ms steps.
int togglesOver(StatusLed& led, ManualTime& time, LedPattern pattern, int64_t durationUs) {
  int toggles = 0;
  const int64_t end = time.now + durationUs;
  for (; time.now < end; time.now += 10 * 1000) {
    toggles += led.update(pattern) ? 1 : 0;
  }
  return toggles;
}

void test_led_blinks_slowly_fast_or_stays_on() {
  ManualTime time;
  StatusLed led(time);
  // Slow: starts off, toggles every second: 1 (start) + 4 in 4.5 s.
  TEST_ASSERT_EQUAL_INT(5, togglesOver(led, time, LedPattern::SlowBlink, 4500 * 1000));
  // Fast: written at the switch, then every 250 ms: 1 + 8 in 2.1 s.
  TEST_ASSERT_EQUAL_INT(9, togglesOver(led, time, LedPattern::FastBlink, 2100 * 1000));
  // On: written once, on, then never again.
  TEST_ASSERT_EQUAL_INT(1, togglesOver(led, time, LedPattern::On, 10 * 1000 * 1000));
  TEST_ASSERT_TRUE(led.isOn());
}

void test_led_switches_pattern_at_once() {
  ManualTime time;
  StatusLed led(time);
  TEST_ASSERT_TRUE(led.update(LedPattern::On));
  TEST_ASSERT_TRUE(led.isOn());
  time.now += 10;
  TEST_ASSERT_TRUE(led.update(LedPattern::SlowBlink));  // Off at once, to start blinking.
  TEST_ASSERT_FALSE(led.isOn());
  time.now += StatusLed::SLOW_HALF_PERIOD_US;
  TEST_ASSERT_TRUE(led.update(LedPattern::SlowBlink));
  TEST_ASSERT_TRUE(led.isOn());
  TEST_ASSERT_FALSE(led.update(LedPattern::SlowBlink));
}

// slowest pass

void test_reports_the_slowest_pass_once_a_minute() {
  SlowestPass slowest(0);
  slowest.record(0, 3000);
  slowest.record(10, 1500010);
  slowest.record(2000000, 2000500);
  int64_t reported = -1;
  TEST_ASSERT_FALSE(slowest.report(59999999, reported));
  TEST_ASSERT_TRUE(slowest.report(60000000, reported));
  TEST_ASSERT_EQUAL_INT64(1500000, reported);
  // A new period starts from the report.
  slowest.record(60000000, 60000200);
  TEST_ASSERT_FALSE(slowest.report(119999999, reported));
  TEST_ASSERT_TRUE(slowest.report(120000000, reported));
  TEST_ASSERT_EQUAL_INT64(200, reported);
}

}  // namespace

void setUp() {}
void tearDown() {}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_accepts_hostnames);
  RUN_TEST(test_rejects_what_is_not_a_hostname);
  RUN_TEST(test_the_default_broker_host_is_the_pi);
  RUN_TEST(test_applies_a_valid_form);
  RUN_TEST(test_an_empty_password_keeps_the_saved_one_for_the_same_network);
  RUN_TEST(test_rejects_invalid_forms_and_changes_nothing);
  RUN_TEST(test_escapes_html);
  RUN_TEST(test_opens_the_portal_at_once_when_nothing_is_saved);
  RUN_TEST(test_joins_the_saved_network_and_backs_off_between_attempts);
  RUN_TEST(test_the_backoff_stops_growing_at_60_seconds);
  RUN_TEST(test_opens_the_portal_when_the_saved_network_is_not_joined_within_3_minutes);
  RUN_TEST(test_a_drop_after_joining_only_reconnects);
  RUN_TEST(test_holding_boot_for_5_seconds_opens_the_portal);
  RUN_TEST(test_in_the_portal_retries_the_saved_network_every_30_seconds_and_reboots_once_joined);
  RUN_TEST(test_in_the_portal_pauses_retries_while_a_phone_is_connected);
  RUN_TEST(test_in_the_portal_reboots_after_10_minutes_without_a_phone);
  RUN_TEST(test_close_all_taps_closes_every_tap_and_keeps_the_mode);
  RUN_TEST(test_led_pattern_follows_the_network);
  RUN_TEST(test_led_double_flashes_every_2_seconds);
  RUN_TEST(test_led_blinks_slowly_fast_or_stays_on);
  RUN_TEST(test_led_switches_pattern_at_once);
  RUN_TEST(test_reports_the_slowest_pass_once_a_minute);
  return UNITY_END();
}
