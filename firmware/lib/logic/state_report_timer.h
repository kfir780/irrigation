#pragma once

#include <cstdint>

#include "contract_constants.h"

// When the state is due again without a change (DESIGN.md §3): every
// STATE_REPORT_INTERVAL_SEC while any tap is open, every
// STATE_HEARTBEAT_INTERVAL_SEC while all are closed, both counted from the last
// state published, whatever caused it. Pure: the caller passes the time.
class StateReportTimer {
 public:
  // Every publish of the state, also after a change or a cmd/report.
  void markPublished(int64_t nowUs) { lastPublishedUs_ = nowUs; }

  bool isDue(int64_t nowUs, bool anyOpen) const {
    const int64_t intervalSec = anyOpen ? STATE_REPORT_INTERVAL_SEC : STATE_HEARTBEAT_INTERVAL_SEC;
    return nowUs - lastPublishedUs_ >= intervalSec * 1000 * 1000;
  }

 private:
  // Like the simulator, counted from boot until the first publish.
  int64_t lastPublishedUs_ = 0;
};
