# Home Irrigation Controller: Design

Replaces an old 5-tap irrigation computer with a system that controls all 7 taps (6 zones + 1 main) from a phone or PC on the home network.

## 1. Hardware

| Part                       | Role                                                                                      |
| -------------------------- | ----------------------------------------------------------------------------------------- |
| 24V **AC** supply          | Powers the valve solenoids (existing)                                                     |
| ESP32                      | Device controller next to the relays                                                      |
| 8-channel relay board      | ESP32 pins drive relay coils; relay contacts switch 24VAC to each valve (7 channels used) |
| Raspberry Pi 4 (2 or 4 GB) | Server: MQTT broker, backend, DB, web app                                                 |

Valves are standard (non-latching) 24VAC solenoids, normally closed. **Confirmed** (26 December 2026).
Wiring from the house to the valves already exists.

### Hardware safety checks (before wiring)

- Valves are **normally closed**: no 24VAC on the solenoid means no water. Wire each valve through the relay's **NO** (normally open) contact, so a de-energized relay means a closed valve.
- **Active-low relay boards:** many boards switch the relay ON when the input is LOW. If the ESP32 dies while the board still has power, a pin at 0V would open a valve. Verify the board's behavior, and power it so that "ESP32 dead" always means "relays off" (e.g. board and ESP32 lose power together, or wiring where no signal = relay off).
- **Boot-time pins:** do not drive relays from ESP32 strapping pins that toggle during boot (e.g. GPIO 0, 2, 12, 15); a relay on one of them can click on at every reboot.
- The **main valve is a second barrier**: a single stuck (welded) zone relay cannot flood once all zones close, because the main closes behind it.

## 2. Requirements (v1)

### Taps

- 6 zone taps + 1 main tap.
- The **main tap is derived, never commanded**: open ⇔ system active AND at least one zone tap is open. It is not exposed in the app.
- Any number of zone taps may be open at once.

### Schedules

- Per tap: days of week, start time, duration. A tap may have several schedules.
- Schedules may cross midnight (e.g. Sat 23:50 for 20 min).
- **No overlaps** between schedules of the same tap. Rejected in the UI and validated in the backend.
- Overlap check includes **all** schedules, enabled and disabled, so re-enabling never fails.
- A schedule can be enabled/disabled without deleting it.
- Schedule duration is a whole number of minutes, at least 1 minute.
- Max schedule duration: 3 hours, the constant `SCHEDULE_MAX_DURATION_SEC` in `packages/contract` (may be raised later).

### Manual control

- Open a tap manually with a chosen duration, **max 3 hours**. There is no open-without-limit.
- Close a tap manually at any time.
- Closing a tap during a scheduled run cancels that run; the next occurrence runs normally.
- Manual open is **rejected** while the tap is running from a schedule. Whether it is comes from the event log (the tap's latest `opened` event), not from memory, so it still holds after a backend restart.
- If a tap is open manually and its schedule starts, the tap's end time becomes whichever is later.
- The UI shows no Open button on a tap that is already open (only Close). If a manual open still reaches the backend for a manually open tap, it **only extends**: the end time becomes whichever is later, never shorter. This also counts opens that were sent but that the ESP32 has not answered yet, so two opens close together never shorten each other. Commands sent before an ESP32 restart are lost and no longer count.

### System active / inactive

- Setting the system inactive closes all taps immediately and blocks both schedules and manual opens until it is active again.
- Schedules that fall during inactive time are skipped (logged), not run later.

### Missed runs

- A schedule missed for any reason is skipped, not run late. Exception: if the window is still in progress (Pi restart, ESP32 reconnect), the remaining part of the window runs. See §7.

### Access

- Home network only. No authentication: all household members are trusted.
- Remote access: **Tailscale** on the Pi and on each phone. `tailscale serve` gives the app an HTTPS address that only the household's own devices can reach. Never `tailscale funnel`, which would put it on the public internet: the app has no login. See the README.
- The app can be installed on a phone from the HTTPS address (§5, Web app client).

### Web app

- **Hebrew, right-to-left**, from the start. One language: all text is in one file (`apps/web/src/text/strings.ts`), so another could be added later.
- Designed for a phone first and for non-technical users: plain words, large touch targets, and no state shown by color alone.
- Button texts are verbs in the infinitive ("להשקות", "לעצור", "לשמור"). Times are always 24-hour, also where they are chosen, and always in Asia/Jerusalem.
- Three screens:
  - **Main page:** the system switch in the header (turning off asks first), and a card per tap: name and rename, state and end time, next run, water or stop, link to its schedules.
  - **A tap's page:** its schedules: create, edit, enable or disable, delete.
  - **History** (icon in the header, next to the system switch): what happened on each day, newest first: when each tap was open and why it opened and closed, and which scheduled runs did not happen and why. Also when there was no contact with the ESP32 (never "the ESP32 is broken": a problem on the Pi's side looks the same), its restarts, and the number of short drops, per hour when opened. Older days are loaded with a button. Shows the taps' current names.
    - **Filter by tap:** only the days on which that tap has something. Offline periods and restarts stay on those days, since they often explain why it did not run; short drops are hidden. Back to all taps when the screen is left.
- How the app gets its data and sends commands: §5, Web app client.

## 3. Architecture

```
[Phone / PC browser]
        │  REST (commands, CRUD) + SSE (live state)
        ▼
[Raspberry Pi 4]  (Docker Compose)
  ├─ backend (Node/TS, Fastify): API, scheduler, state mirror, history, serves web app
  ├─ SQLite (file on a mounted volume)
  └─ Mosquitto (MQTT broker)
        │  MQTT over home Wi-Fi
        ▼
[ESP32] ──► 8-ch relay ──► 24VAC ──► 6 zone valves + main valve
```

### Responsibilities

**ESP32 (firmware)**: the safety layer.

- Drives relays and derives the main tap.
- Runs a timer per open tap and closes it itself when the time is up. Needs no wall clock: all timers are relative.
- **Fail closed**: all relays closed on boot.
- **Hardware watchdog enabled**: if the firmware freezes, the chip resets itself and boots fail-closed. A frozen loop would otherwise leave a tap open forever, since its timer would never fire.
- Rejects opens while inactive, durations over the max, unknown taps.
- **Firmware duration limit:** must be at least the larger of the manual max and the schedule max (`MANUAL_MAX_DURATION_SEC`, `SCHEDULE_MAX_DURATION_SEC` in `packages/contract`). If either is raised, the firmware limit must be updated too.
- Keeps the active flag in flash (NVS) and also receives it as a retained MQTT message. A device that never received it starts **inactive**.
- Publishes full state after every change, whatever the cause, and also:
  - **every 30 seconds while any tap is open** (`STATE_REPORT_INTERVAL_SEC` in `packages/contract`), counted from the last state it published;
  - **every 60 seconds while all taps are closed** (`STATE_HEARTBEAT_INTERVAL_SEC`), also counted from the last state it published. This is its heartbeat: the backend marks it offline when it stops (§4, Liveness);
  - **immediately when asked** with `cmd/report`.
- Says in every state which boot it is in, why it booted and how long ago (see §4).
- **Network:**
  - Finds the broker by hostname over mDNS, never by a fixed IP: `home-pi.local` by default, editable in the setup portal and stored in flash (NVS). It is resolved again on every connect.
  - Wi-Fi credentials are stored in flash (NVS), not compiled in. They are entered through a **password-protected setup access point** (`irrigation-setup`, password in `secrets.h`) with a captive portal: a small page of the firmware's own (Wi-Fi network, password, broker host).
  - **When the portal opens:** at boot when no Wi-Fi is saved; at boot when the saved network is not joined within 3 minutes (a router still booting after a power cut gets that long); and when the BOOT button is held for 5 seconds. Never after the saved network has been joined once in this boot: a drop only means reconnecting, with a growing wait between attempts (2 s up to 60 s).
  - **Setup mode:** every tap is closed, no MQTT, **all relays stay closed**. The saved network is retried every 30 seconds, but not while a phone is connected to the setup access point (joining can move the radio to another channel and drop the phone mid-form). Setup mode ends only with a reboot: after saving, after joining the saved network, or after 10 minutes without a phone (when a network is saved).
  - **Wi-Fi power save (modem sleep) is always off**, in setup mode too. The board is mains powered, so it has nothing to save, and modem sleep can delay or lose traffic to it. This does **not** make it work with the router's APSD on: see the next point.
  - **The router's 2.4 GHz APSD must be Off** (§11). With it on, the ESP32 joins Wi-Fi but MQTT does not connect, even with power save off. Seen on the home router, a Partner Sagemcom F@st 5670; the exact cause is not known.
  - **The router's 2.4 GHz mode must be 802.11b+g+n, not 802.11ax** (§11). On the same router with ax, the link got worse over hours: 456 MQTT reconnects in 18 hours, and 77% loss and about 1 s round trips on a ping from the Pi. With b+g+n: no reconnects and no loss (about 11 ms) over 21 hours.
  - **Wi-Fi drops while a tap is open:** the tap keeps its timer and closes on time; nothing in the firmware waits for the network.
  - While it cannot reach the network, nothing waters (no schedules run without the Pi). This is safe, but must be visible: the app shows the device as offline (`online: false`) and commands return `DEVICE_OFFLINE` (§5).

**Backend (Pi)**:

- Source of truth for schedules, settings and history.
- Runs the scheduler (wall clock, timezone Asia/Jerusalem).
- Mirrors device state from MQTT and pushes it to browsers over SSE.
- Validates every command before sending it (the ESP32 check is the second line of defense).

**Web app**: React, served by the backend. One responsive app for phone and PC, which can be installed on a phone.

## 4. MQTT contract

All payloads are JSON. Every command carries a `commandId` generated by the backend.

### Pi → ESP32

| Topic                   | Payload                                                                                                     | QoS | Retained |
| ----------------------- | ----------------------------------------------------------------------------------------------------------- | --- | -------- |
| `irrigation/cmd/tap`    | `{ "commandId", "action": "open", "tapId", "durationSec" }` / `{ "commandId", "action": "close", "tapId" }` | 1   | **No**   |
| `irrigation/cmd/active` | `{ "commandId", "active": bool }`                                                                           | 1   | **Yes**  |
| `irrigation/cmd/report` | `{ "commandId" }`                                                                                           | 1   | No       |

- Open and close share **one topic**, because MQTT only guarantees the order of messages within a topic: an open followed by a close must not arrive swapped. `durationSec` is required for `open`.
- `open` sets the tap's remaining time to `durationSec` (replace). The backend only sends it when the result is correct (e.g. extending, never shortening a running schedule).
- `cmd/tap` must **never be retained**: the broker would replay the last open on every ESP32 reconnect and open a tap by itself.
- The ESP32 connects with a **clean session**, so the broker does not queue commands while it is offline. Otherwise an old `open` could arrive after a reconnect and start watering hours late.
- **ESP32 connection:** client ID `irrigation-esp32`, keepalive 30 s (so the broker publishes the Last Will about 45 s after the ESP32 disappears), Last Will `{ "online": false }` on `irrigation/status` (QoS 1, retained). It reconnects with a growing wait (2 s up to 30 s) and only while Wi-Fi is joined and it is not in setup mode.
- **Nothing old is sent after a reconnect:** the ESP32 publishes nothing while disconnected, and every connection uses a new MQTT client, so unacknowledged messages from the last connection are dropped, not resent (a stale `state` could otherwise arrive as fresh). On every connect it publishes a fresh `state` and `status` (as for `cmd/report`).
- `cmd/active` is retained because it is a desired mode, not an action; a rebooted ESP32 gets it immediately.
- The backend re-publishes `cmd/active` (retained) from the `system` row on **every broker connect**, so a broker that lost its retained messages is corrected. (Mosquitto also runs with persistence enabled.)
- `cmd/report` asks the ESP32 to publish its status and state now. It changes nothing and is never rejected. The backend sends it on **every broker connect**, after `cmd/active`: the retained state it receives then has an outdated `remainingSec` and `uptimeSec`, so it needs a fresh one. Every `cmd/report` is also a liveness check (see Liveness below).
- **Invalid commands are logged and ignored, never answered.** That covers text that is not strict JSON, a missing or wrongly typed field, a `commandId` that is not a UUID, a `tapId` below 1, `durationSec` below 1 (`0` included), an unknown action or topic, and a payload over 512 bytes. No rejection reason fits them, and the `commandId` may be missing. Unknown fields are ignored. A valid command the device cannot carry out is rejected (ESP32 → Pi): an unknown tap, or a `durationSec` over the max (which the backend never sends).

### ESP32 → Pi

| Topic                       | Payload                                                                                                | QoS | Retained |
| --------------------------- | ------------------------------------------------------------------------------------------------------ | --- | -------- |
| `irrigation/state`          | `{ "bootId", "uptimeSec", "resetReason", "active", "taps": [ { "tapId", "open", "remainingSec"? } ] }` | 1   | Yes      |
| `irrigation/status`         | `{ "online": true }` / `{ "online": false }` (false = Last Will)                                       | 1   | Yes      |
| `irrigation/event/rejected` | `{ "commandId", "reason" }`                                                                            | 1   | No       |

- `state` always lists **every** tap (full state, not deltas). Published after every change (command, timeout, boot), every 30 seconds while any tap is open, every 60 seconds otherwise, and in reply to `cmd/report`.
- `status` is a JSON object like every other payload, so the online message can carry more fields later (e.g. `firmwareVersion`). Receivers ignore unknown fields.
- **Order:** MQTT only guarantees the order of messages within one topic. Nothing may depend on whether `status` or `state` arrives first, so `state` carries everything needed to understand it, including the boot.
- `bootId` is random, 8 hex digits, made once per boot (`esp_random()`, after Wi-Fi has started, since it is only truly random with the radio on). It stays the same when the ESP32 only reconnects, so a changed `bootId` means a restart.
- `resetReason` is why the ESP32 last booted, from `esp_reset_reason()`: `POWER_ON`, `WATCHDOG` (any of the watchdogs), `BROWNOUT` (supply voltage too low), `SOFTWARE` (`esp_restart()`), or `OTHER` (everything else, e.g. a crash).
- `uptimeSec` is the whole seconds since that boot. The firmware must use `esp_timer_get_time()` (64-bit), not `millis()`, which starts again at 0 after 49 days.
- Rejection reasons: `SYSTEM_INACTIVE`, `DURATION_TOO_LONG`, `UNKNOWN_TAP`. If several apply, the ESP32 reports one, checked in this order: unknown tap, duration, inactive.
- `remainingSec` is rounded **up** to whole seconds, so the backend never thinks that a tap closes earlier than it does.
- **Rule:** retain what describes current or desired truth; never retain actions or events.
- Duplicates (QoS 1) are safe: close is idempotent, a repeated open just resets the same timer.

### Liveness

`irrigation/status` alone is not enough: if the ESP32 goes silent without the broker publishing its Last Will (the broker restarted while the ESP32 was away, or the firmware hangs while its network stays up), the retained `{ "online": true }` would stay forever. So the backend counts the ESP32 as **online only if `status` says online and a fresh state arrived recently enough**:

- "Fresh" means a `state` with the MQTT retain flag off. The backend subscribes with MQTT 3.1.1, where the broker sets the flag only on stored messages it sends because of a new subscription (in MQTT 5 that needs retain-as-published off). A retained state proves nothing about now.
- The backend keeps one deadline, "a fresh state is expected by then", as a timer, so clock jumps do not affect it:
  - every `cmd/report` moves it to at most **10 seconds** from now (`REPORT_TIMEOUT_SEC` in `packages/contract`);
  - every fresh state moves it to **190 seconds** from now (`DEVICE_SILENCE_TIMEOUT_SEC`: 3 missed heartbeats plus 10 seconds).
- When the deadline passes, the ESP32 is **offline**, whatever the retained `status` says, and the backend forgets its end times. The next fresh state makes it online again (if `status` says online).
- Losing the broker stops the deadline; the ESP32 is offline then anyway.

### Connection history

The backend saves in `events` (§6) when the ESP32 goes offline, comes back and restarts. It must never save a disconnect that did not happen, so these rules are stricter than what the app shows live:

- **It watches only while it is connected to Mosquitto and the clock is synced (§7).** Losing Mosquitto or restarting the backend is never saved as a disconnect of the ESP32.
- **An `offline` is saved after 5 seconds, with the time it was first noticed.** When Mosquitto stops, it first sends the ESP32's Last Will, and only then does the backend lose Mosquitto. So losing Mosquitto within the 5 seconds cancels it. Nothing else does, except stopping the backend.
- **A fast reconnect is saved too.** If the ESP32 connects again before the Last Will timeout (about 45 s, see above), Mosquitto sends the old connection's Last Will at that moment, so offline and online arrive almost together. Both are saved when the 5 seconds are over.
- **After every connect to Mosquitto, the ESP32 gets 90 seconds** to be heard, since it may wait 30 s before its next attempt. Only then is it saved as offline.
- **An offline period ends only with both an online `status` and a fresh state.** Some connections drop before the online message arrives, so offline can come twice in a row: that is one period, with one `offline` event and its first time. The same holds across a backend restart.
- If it came back while the backend was not watching, the time it is saved with is only the latest possible one (`NOT_WATCHED`).
- **A restart** is saved when a fresh state has another `bootId` than the last saved restart, also if all taps were closed or the backend was down. Of several restarts while the backend was down, only the last is known.
- **Limits:** if the Pi itself loses the network, it looks the same as a lost ESP32. An ESP32 that says goodbye properly (an MQTT disconnect) causes no Last Will, so a short drop like that is missed.

## 5. REST API

| Method | Path                         | Body                                  | Responses                     |
| ------ | ---------------------------- | ------------------------------------- | ----------------------------- |
| GET    | `/taps`                      |                                       | 200 taps (id, name)           |
| PATCH  | `/taps/{id}`                 | `{ name }`                            | 200 tap / 400 / 404           |
| GET    | `/schedules`                 |                                       | 200 all schedules             |
| POST   | `/taps/{id}/schedules`       | days, startTime, durationSec, enabled | 201 / 400 / 404 / 409 overlap |
| PUT    | `/taps/{id}/schedules/{sid}` | same                                  | 200 / 400 / 404 / 409         |
| PATCH  | `/taps/{id}/schedules/{sid}` | `{ enabled }`                         | 200 / 404 / 409               |
| DELETE | `/taps/{id}/schedules/{sid}` |                                       | 204 / 404 / 409               |
| POST   | `/taps/{id}/open`            | `{ durationSec }`                     | 202 / 400 / 404 / 409         |
| POST   | `/taps/{id}/close`           |                                       | 202 / 404                     |
| PUT    | `/system`                    | `{ active }`                          | 202                           |
| GET    | `/events`                    |                                       | SSE stream                    |
| GET    | `/health`                    |                                       | 200 health                    |
| GET    | `/history?before=`           |                                       | 200 history / 400             |

- Commands return **202 Accepted** with body `{ "commandId" }`: the real result arrives through SSE once the ESP32 reports state. The UI uses `commandId` to match a later `command-rejected` event to its command.
- **400**: invalid input (e.g. duration over max). **404**: the tap or schedule in the path does not exist. **409**: valid input that conflicts with current state (system inactive, tap running from a schedule, schedule overlap).
- While the ESP32 is offline (§4, Liveness), open, close and `PUT /system` return **409 `DEVICE_OFFLINE`** immediately, instead of 202 for a command nobody will receive. Schedules can still be changed.
- An open for a tap that is already open returns **409 `TAP_STATE_UNKNOWN`** while the ESP32 is online but the tap's time left is unknown (right after a broker connect, see SSE below, or after a clock jump, §7), since it could shorten the run. A fresh state normally arrives at once, so the UI says "updating state, try again in a moment".
- While the Pi's clock is not synced (§7), creating, editing, enabling, disabling and deleting a schedule return **409 `CLOCK_NOT_SYNCED`**, since `updated_at` would be wrong. Reading schedules and manual control keep working.
- Every error has the shape `{ "error": "CODE", "message": "...", "details"?: {...} }`; error codes are constants in `packages/contract`.
- Overlap errors say what they collide with:
  `{ "error": "SCHEDULE_OVERLAP", "message": "...", "details": { "conflictsWith": { "id", "days", "startTime", "durationSec" } } }`
- Every schedule in a response has `nextRunAt`: its next start in UTC, leaving out a day on which it already ran. It is null for a disabled schedule and while the clock is not synced. It does not look at the system mode: while the system is inactive, that run would be skipped.
- A schedule's routes check that it belongs to the tap in the path.
- `GET /health` is for the container's health check and for checking the Pi by hand: `{ "status": "ok", "broker": "connected" | "disconnected", "clockSynced" }`. It is 200 whenever the backend answers. The broker connection and the clock are information only: restarting the backend would fix neither, and the ESP32 being offline is not a backend problem.
- `PATCH /taps/{id}` renames a tap. Names are trimmed, 1 to 50 characters. An unknown tap is 404 `UNKNOWN_TAP`, here and on every other `/taps/{id}` route.

### History (`GET /history`)

- Answers `{ days: [ { date, items, shortDrops } ], nextBefore }`: at most **7 days** (`HISTORY_PAGE_DAYS`), newest first, only days on which something happened.
- `before` (`YYYY-MM-DD`, optional) asks for the days before that day; without it, up to and including today. `nextBefore` is the `before` of the next request, or null if there is nothing older. It jumps over empty periods, so a page is only empty if there is nothing at all. Days are at home (Asia/Jerusalem).
- **Order:** by time, newest first. Events are not always saved in the order of their times: a restart is saved with its boot time, and an `offline` 5 s late (§4). So items are sorted and put into days by `at`, and `id` only decides between equal times.
- Every item has `kind`, `id` (of the event it starts with) and `at`:
  - `run`: `{ tapId, openedBy, extendedAt, closedAt, closedBy }`. One item from open to close, on the day it started. `extendedAt` lists when schedules started while the tap was already open; it did not always stay open longer because of it. `closedAt` and `closedBy` are null while it is open.
  - `skipped`: `{ tapId, reason }`, on the day it was **planned** for, with the planned start as `at`. `at` is null, and the item last in its day, for events from before `scheduled_at` existed. `reason` is a skip reason (§7), or `RESTARTED` if the ESP32 restarted.
  - `rejected`: `{ tapId, requestedBy, reason }`.
  - `offline`: `{ until, untilExact }`, for offline periods of **5 minutes or more** (`SHORT_DROP_MAX_SEC`), or that still last (`until` is null). `untilExact` is false for `NOT_WATCHED`: it came back then or earlier.
  - `restarted`: `{ reason }`, the `resetReason`.
- `shortDrops`: `{ count, byHour: [ { hour, count } ] }`, the offline periods shorter than 5 minutes. They are only counted, so a day with hundreds of them stays small. A short drop caused by a restart of the ESP32 is not counted, since the restart is shown.
- **Which event closes a run** is taken from the order in which they were saved, not from `at`: after a power cut the Pi's clock can be behind until it is synced, and a close then seems to come before its open. Its `closedAt` is then null, with `closedBy` set.

### SSE (`GET /events`)

- First event on connect is a full snapshot, so there is no separate initial fetch for state.
- `event: state`: full state on every change: `{ online, active, clockSynced, taps: [ { tapId, name, open, source?, endsAt? } ] }`. The backend turns `remainingSec` into `endsAt`. A **retained** state was published at an unknown earlier moment, so after every broker connect, open taps have no `endsAt` until a fresh state arrives (normally at once, in reply to `cmd/report`).
- `clockSynced` is false while the backend waits for the right time (§7), so the UI can show it.
- A `state` event is also sent when a tap is renamed, when the clock gets synced, and on every report from the ESP32, even if nothing changed.
- Until the ESP32 has reported its state, `taps` is empty (whether they are open is unknown) and `active` is the saved mode from the `system` row.
- `event: command-rejected`: `{ commandId, tapId?, reason }`, so the UI can show why a command failed.
- `event: history-changed`, `data: {}`: something was added to `events` (§6), so the history has a new answer. Sent only after it is in the DB, never if saving failed, and once for everything that is saved together (e.g. a week of skipped runs).
- `event: ping`, `data: {}`: sent on every stream every 30 s (`SSE_PING_INTERVAL_SEC` in `packages/contract`). It is an event and not a comment, because browsers do not show comments to the page, and it has data because they drop events without it.
- **Dead connection:** the UI reconnects after 75 s without any event (`SSE_SILENCE_TIMEOUT_SEC`: 2 missed pings plus 15 s). Every event counts, not only pings.
- The UI never changes tap state on click; it only shows what the ESP32 reported (it may show "Opening..." in between).

### Web app client

- **One origin:** the app calls the API with paths like `/taps` on its own origin, so the backend needs no CORS. In development, Vite passes these paths on to the backend.
- **Screens are in the URL's hash** (`#/taps/3`), because real paths like `/taps` belong to the API. So the backend only has to serve `index.html` at `/` and the asset files, with no fallback for other paths.
- **Serving the build:** the backend serves the folder in `WEB_DIST_DIR` (set in the Docker image; unset in development, where Vite serves the app). `index.html` is sent with `Cache-Control: no-cache`, so a phone always gets the latest build, and so are the manifest and the icons; the hashed files in `/assets/` are cached for a year (`immutable`). Every other path keeps the JSON 404. Nothing compresses or buffers responses, so the SSE stream reaches the browser as it is sent.
- **Installed on a phone (PWA):** a manifest and icons in `apps/web/public`, and **no service worker**. Neither Android (Chrome) nor the iPhone needs one to install an app, and without it nothing can show an old version, answer from a cache or send a command later. The price: when the app is opened while the server can't be reached, the phone shows the browser's own error page. The manifest and `index.html` repeat the names and the color of the app; a test compares them.
- **Nothing from the API is cached:** every answer, errors and SSE included, has `Cache-Control: no-store`. Only the web app's own files have another value.
- **Returning to the app always opens a new SSE stream**, also if the old one was heard a moment ago: meanwhile the phone may have changed networks. Until the new stream's first state, the app says that it is reconnecting. While the app stays on screen, a connection that dies silently is noticed after 75 s (see SSE above).
- **A new version arrives by itself:** each time the connection is live again, the app asks the server for `index.html` and compares the name of its script, which has a hash of the content. If it is another one, the app also loads that script and then reloads, on the same screen. Only right after the server's answer, and only once for each build; if anything fails, it stays as it is. It waits while the app is hidden, a dialog is open, an edit is being saved, or a command has no result yet or has a failure on screen, and then asks the server again.
- **Live state** (tap open or closed, end times, names, system mode) comes only from SSE and is kept in a reducer.
- **Commands** (open, close, system on or off) are sent once, outside TanStack Query, and never tried again: it could hold one back while the phone is offline and send it later, and a tap must not open at another time than asked. If the ESP32 does not report the change within 15 s after the 202, the app says that it was not confirmed. While the connection is lost, the app does not say that a command may have failed: it may have missed that it worked. The next state decides.
- **Taps and schedules** are loaded with TanStack Query:
  - A list younger than 60 s is not loaded again when the screen changes.
  - Both lists are loaded again when the user returns to the app and when SSE reconnects. Schedules also when a tap opens or closes, when the clock gets synced, and when a next run starts.
  - An edit is sent once, and the list then takes the backend's answer, without loading again. After a failed edit the list is loaded again, since the edit may still have arrived.
  - Nothing waits for internet: the backend is on the home network.
- **The history** is also loaded with TanStack Query, from the newest page each time its screen is opened. It is loaded again on `history-changed`, and when SSE reconnects or the user returns to the app, since that message may have been missed: always back to the oldest day on screen, so the older days and the scroll position stay. Changes that come while it loads cause one more load at the end, not one each. No other screen reacts to `history-changed`.
- **An offline period reaches the history about 5 seconds after the banner**, since the backend waits before it saves it (§4). While it lasts, a short drop has its own line too; once it ends within 5 minutes, it is only counted.

## 6. Data model (SQLite)

```
taps        id, name
schedules   id, tap_id, days (SUN..SAT), start_time (HH:mm), duration_sec, enabled,
            created_at, updated_at
system      active                       (single row; desired mode)
events      id, tap_id?,
            type (opened|closed|skipped|rejected|offline|online|restarted),
            source (schedule|manual|timeout|system|boot|device),
            schedule_id?, occurrence_date?, reason?, boot_id?, command_id?,
            scheduled_at?, at
```

- Main tap is not in `taps`; only the firmware knows it.
- The `tapId` → relay channel mapping lives only in the firmware config, not in the DB.
- The first migration seeds 6 taps, ids 1 to 6, named "Tap 1" to "Tap 6"; rename them with `PATCH /taps/{id}`.
- The first migration also inserts the `system` row as **inactive**: a new installation opens nothing until someone activates it. Later restarts keep the saved value.
- `events.schedule_id` is not a foreign key, so history survives deleting a schedule. Schedule ids are never reused.
- Partial unique index on `(schedule_id, occurrence_date)` where `type IN ('opened', 'skipped')`: the DB guarantees one run per occurrence. Other events of a scheduled run (e.g. `closed`) may carry the same keys.
- `opened` and `closed` are logged from what the ESP32 reports, by comparing each fresh state with the tap's last `opened` or `closed` event. So a tap that closed while the backend was down is logged at the next report. A retained state is not used, since it can be old.
- `opened` is `schedule`, with its `schedule_id` and `occurrence_date`, if the ESP32 answered an open sent by the scheduler; otherwise `manual`. When a schedule extends a tap that is already open, it also gets an `opened` event once the ESP32 reports the new end time; from then on the tap runs from that schedule.
- Why a tap closed, the first that applies:
  - `boot`: the state has another `bootId` than the `opened` event, so the ESP32 restarted while the tap was open. `reason` is the `resetReason`. Exception: if the tap's end time is known and the boot (now minus `uptimeSec`) came after it, the timer had already ended: `timeout`.
  - `manual`: a close command was sent in the last 30 seconds and not answered yet. Kept in memory only.
  - `system`: the ESP32 reports that it is inactive.
  - `timeout`: none of these, so its timer ended.
- `offline`, `online` and `restarted` are about the ESP32 itself (§4, Connection history). They have source `device` and no tap:
  - `offline`: `reason` is `CONNECTION_LOST` (Last Will), `SILENT` (no fresh state in time, §4 Liveness) or `NOT_FOUND` (not heard within 90 s after connecting to Mosquitto). `at` is when it was noticed: for a lost connection up to about 45 s late, for silence up to about 3 minutes.
  - `online`: ends the last `offline`. `boot_id` is its boot then. `reason` is `NOT_WATCHED` if the exact time is not known, otherwise null.
  - `restarted`: `boot_id` is the new boot and `reason` its `resetReason`. `at` is the time of the boot (now minus `uptimeSec`). The first boot the backend ever sees is saved too.
- `boot_id` is set on `opened` events: the `bootId` of the ESP32 when the tap opened. It is saved, so a restart is also found if the backend was down, and whatever the Pi's clock says after a power cut.
- A `closed` event carries the `schedule_id` and `occurrence_date` of the open it ends.
- `rejected` is logged with the tap and reason if the command was sent in the last 30 seconds; other rejections are only in the backend's log output.
- `command_id` is the `commandId` of the command that caused the event, so an event can be traced to its command (and to a `command-rejected` SSE event):
  - `opened`: the open command the ESP32 answered, manual or from a schedule. Null if no sent open matches (e.g. the tap was found open after the backend was down).
  - `closed`: the close command, when the source is `manual`. Null for `timeout`, `boot` and `system` (`cmd/active` is not tracked per tap).
  - `rejected`: the rejected command.
  - `skipped`: null; no command was sent.
- `scheduled_at` is set on `skipped` events: when the run should have started (UTC). `at` is when it was logged, which can be days later, e.g. after the Pi was off. Null on events saved before this column existed (January 2027).
- `events` has an index on `at`, for reading the history by time, and on `tap_id`, so that a tap's latest event is found fast among many other events.

### Overlap validation

- Convert each occurrence to minutes since start of week: `[day * 1440 + start, + duration)`. A week is 10,080 minutes.
- A range that runs past 10,080 (Saturday into Sunday) is split into two ranges.
- Two schedules of the same tap overlap if any of their ranges intersect.

## 7. Scheduler

**Occurrence key:** `(scheduleId, localDate)`. A schedule runs at most once a day.

**Tick** every 15 s, on startup, when the clock gets synced, and after every message about the ESP32's state or status (same code path, no special recovery logic):

```
if the clock is not synced → stop
for each enabled schedule:
  for each window that ended in the last 7 days, and the window that contains now:
    if it did not start after the schedule's updated_at → ignore it
    if an opened, skipped or rejected event exists for (scheduleId, localDate) → already handled
    if its open was sent and is not answered yet (30 s) → wait
    if the window is over → log skipped(OFFLINE or NOT_RUNNING)
    if system inactive → log skipped(INACTIVE)
    if ESP32 offline, or no fresh state from it, or it reports inactive → wait for a next tick
    if the ESP32 restarted after the open was sent → log skipped (source boot)
    if tap already open until the window end or later → log opened, leave it
    else → publish open(tapId, remainingSec)
```

- **`opened` is logged when the ESP32 confirms it**, not when it is sent (§6). A lost open is sent again after 30 s, for the rest of the window.
- "Already handled" is the only check needed: a manual close, a finished run, or a restart mid-window all leave an `opened` event, so the occurrence is never reopened. An open that the ESP32 rejects is not tried again.
- **Changes:** a window only counts if it starts after `updated_at`, so creating, editing or enabling a schedule during its window does not start it. Editing, disabling or deleting a schedule does not stop a run; close the tap for that. A schedule that already ran today and is moved to a later time runs from its next day.
- **ESP32 restart:** a run is not continued after it, also if the restart came before the open was confirmed: opening the valve may have caused it (voltage drop), and trying again could repeat that forever. The `skipped` event then has source `boot` and the `resetReason`.
- **Skip reasons:** `INACTIVE`; `OFFLINE`: the backend was running during the window, but could not get the tap opened; `NOT_RUNNING`: the backend was down or waiting for its clock.
- Pi restart mid-window: if the run was not logged yet, the tap opens for the remaining time once the ESP32 has sent a fresh state.
- A tick is skipped while the previous one is still running. An error in one schedule does not stop the others.
- **Daylight saving:** occurrences are keyed by local date, so the repeated hour in October (01:00 to 02:00) runs once, the **first** time. Nonexistent times in March (02:00 to 03:00) are shifted one hour later by the timezone library (Luxon): 02:30 runs at 03:30. A run always lasts its full duration in real time, also when the clock changes during it.
- **Clock sync:** the Pi has no RTC, so after a power cut its clock is wrong until NTP corrects it. Until then the scheduler does not tick.
  - The sign is the file `/run/systemd/timesync/synchronized`, which `systemd-timesyncd` makes when it has synced the clock. `/run` is emptied on boot, so the file is never left from before a power cut.
  - `CLOCK_SYNC_FILE` (required) is the path of that file, checked at startup and then every 5 s. `none` trusts the clock, for development only. On the Pi, `docker-compose.yml` sets the path itself (not `.env`) and mounts only the folder `/run/systemd/timesync`, read-only.
  - Once synced, it counts as synced until the backend restarts: the clock stays good enough without internet, and if `systemd-timesyncd` restarts, its folder is made again and the container no longer sees it.
- **Clock jumps:** when the clock is set to another time (normally at the sync), every `endsAt` from before is wrong, and an open could make a run shorter or longer. So before every use of an `endsAt`, on every message from the ESP32, and every second, the backend compares the clock with a monotonic clock, which only counts the time that passes. After a jump (more than 0.25 s), each reported `endsAt` is unknown until a fresh state arrives, which the backend asks for at once. Until then, an open for a tap that is already open returns 409 `TAP_STATE_UNKNOWN` (§5). For opens that the ESP32 has not answered yet, the backend moves the end time along with the clock.
- The scheduler takes an **injected clock** so all of the above is unit-testable.

## 8. Tech stack

| Area       | Choice                                                                                                                      |
| ---------- | --------------------------------------------------------------------------------------------------------------------------- |
| Runtime    | Node 24 LTS, TypeScript, pnpm workspaces                                                                                    |
| Backend    | Fastify + `fastify-type-provider-zod`                                                                                       |
| Validation | zod, shared in `packages/contract`                                                                                          |
| DB         | SQLite (`better-sqlite3`) + Drizzle (queries, migrations)                                                                   |
| MQTT       | Mosquitto broker, `mqtt` (mqtt.js) client                                                                                   |
| Time       | Luxon                                                                                                                       |
| Web        | React + Vite, MUI (RTL setup), TanStack Query for taps, schedules and history; live state from SSE in a reducer; a PWA (§5) |
| Firmware   | PlatformIO, Arduino framework, C++, **esp-mqtt** (QoS 1 publish; PubSubClient can only publish at QoS 0), ArduinoJson       |
| Tests      | Vitest; Fastify `inject()` for API tests                                                                                    |
| Deploy     | Docker Compose on Raspberry Pi OS 64-bit                                                                                    |
| CI         | GitHub Actions: tests + ARM64 image build                                                                                   |

## 9. Repo structure

```
irrigation/
├─ apps/backend       API, scheduler, MQTT, SSE
├─ apps/web           React app
├─ apps/simulator     fake ESP32 speaking the MQTT contract
├─ packages/contract  zod schemas + types for MQTT payloads and API bodies, shared constants (max durations, API paths)
├─ firmware/          ESP32 code (built and flashed from a PC, never runs on the Pi)
├─ docker-compose.yml
├─ docker-compose.dev.yml  local Mosquitto for development (same image version as the Pi)
├─ DESIGN.md
└─ CLAUDE.md
```

- Secrets (MQTT credentials, the setup access point password) are never committed: `.env` and `firmware/secrets.h` are gitignored, with committed `.example` files. The ESP32's Wi-Fi credentials are not in the repo at all: they are entered through the setup access point and kept in NVS (§3).
- The firmware cannot import the TS contract; it follows §4 of this document.

## 10. Testing

- **Unit:** overlap validation (midnight crossing, week wrap), scheduler with an injected clock (restart mid-window, manual close then restart, inactive, offline, DST nights).
- **API:** Fastify `inject()` for validation and status codes.
- **Integration:** backend + real Mosquitto (Docker) + simulator: open → state → SSE, rejections, ESP32 offline (Last Will → `DEVICE_OFFLINE`; a silent ESP32 with a retained `online` → `DEVICE_OFFLINE`), the connection history (Last Will, fast reconnect, Mosquitto restart, backend restart, silent ESP32), a live state counts as fresh and the retained one on subscribe does not.
  - Uses `testcontainers` (a dev dependency only) to start `eclipse-mosquitto:2.1.4-alpine`, the same image as the dev broker and the Pi. Runs only with `pnpm test:integration`, never with `pnpm test`; needs Docker.
- **Bench (hardware):** pull the ESP32's power with a relay on → relay drops; force a firmware hang → watchdog resets → all relays closed; reboot repeatedly → no relay clicks during boot. **Passed on 26 December 2026** on the real ESP32 and relay board, without valves:
  - Each tap 1 to 6, opened from the app, switches its own relay plus CH7 (main).
  - Pulling the power with a relay on drops it.
  - 5 reboots with the EN button: no relay clicks.
  - Forced hang (`esp32-hang-test` build): CH8 on, watchdog reset, all relays off.

## 11. Operations

- **Daily backup** of the SQLite database, kept **on the Pi** in `backups/` next to `docker-compose.yml` (owner decision: no copy off the Pi in version 1). A systemd timer on the Pi (`deploy/systemd/irrigation-backup.timer`, `Persistent=true`, so a run missed while the Pi was off happens at the next boot) runs `node dist/backup.js` in the backend container. It uses SQLite's online backup, not a plain file copy: in WAL mode recent changes may still be in the `-wal` file. Each backup is one file (`irrigation-<UTC time>.db`, switched out of WAL mode), passes `integrity_check`, and is written under another name until it is complete. The newest 14 are kept.
- Pi power supply: use a solid 5V/3A adapter; undervoltage causes random reboots.
- Pi network: **Ethernet preferred**, Wi-Fi supported. With Wi-Fi, deployment disables Wi-Fi power saving on the Pi (a known cause of random disconnects).
- **Router (Partner Sagemcom F@st 5670): 2.4 GHz must be 802.11b+g+n (not ax), with APSD Off**, or the ESP32 loses its connection to the broker or never gets one (§3). Check both again after a router reset, firmware update or replacement. How to check the link: `firmware/README.md`, Troubleshooting.
- The Pi is reached by hostname over mDNS (e.g. `home-pi.local`), never a fixed IP: the ESP32 finds the broker this way, and browsers open the web app this way.
- Before cutover: label the old computer's wiring and keep it as a fallback; check each valve's manual override.

### Deploy (`docker-compose.yml`)

- Two containers, both `restart: unless-stopped`, with Docker log rotation (`json-file`, `max-size: 10m`, `max-file: 3`), since the Pi runs from an SD card and unbounded logs would fill and wear it.
- **mosquitto:** `eclipse-mosquitto:2.1.4-alpine`, the same image as development and tests. Persistence on (`persistence true`, saved every 5 minutes and on a clean stop) on a named volume, so retained messages survive a broker restart. Port 1883 on the home network, for the ESP32.
- **MQTT users:** no anonymous access, and two users from `.env`, each allowed only its own topics (ACL file):
  - the backend writes `cmd/tap`, `cmd/active`, `cmd/report` and reads `state`, `status`, `event/rejected`;
  - the ESP32 does the opposite. It can never send a command, so a password read out of the ESP32's flash cannot open a tap.
- **backend:** the image from GitHub Container Registry (`ghcr.io/kfir780/irrigation-backend`), built from the `Dockerfile` (Node 24, runs as a non-root user). It serves the API and the built web app on port 80 (`http://home-pi.local`), keeps SQLite on a named volume, and has a Docker health check on `GET /health` (§5).
- **Clock:** the backend gets the folder `/run/systemd/timesync` read-only and waits for the file `synchronized` in it (§7). It gets the folder, not the file: the file does not exist until the clock is synced, and Docker would create a directory in its place.
- The image is public, so no secret may be in it: `.dockerignore` sends Docker only what the build needs and never `.env`, `.env.*`, `secrets.h`, data or backup folders, or database files. CI checks the built image for such files and for a non-root user (`docker/check-image.sh`).
- The web app needs only static files (§5, Web app client). The SSE stream must not be buffered or compressed on its way to the browser: nothing between the backend and the browser does either.
- `better-sqlite3` 13 has prebuilt binaries for ARM64 Linux, glibc and Alpine, inside its npm package. It needs no compiler and no install script, so the image is built without emulation. Check this again when it is updated.

## 12. Build order

1. Repo skeleton, `CLAUDE.md`
2. `packages/contract`: schemas, overlap validation + tests
3. Backend + simulator (no hardware needed)
4. Web app
5. ESP32 firmware
6. Bench test (relays, LEDs or multimeter instead of valves)
7. Install on real valves, run alongside close monitoring

**Status (December 2026):** steps 1 to 6 are done. The bench test (step 6, §10) passed on 26 December 2026 with the real ESP32 and relay board, controlled from the app through the Pi, without valves. The valves are confirmed as 24VAC, non-latching and normally closed (§13). Next is step 7, the install on real valves.

## 13. Open items / later

- ~~Confirm valves are non-latching and normally closed.~~ **Confirmed (26 December 2026):** 24VAC, non-latching, normally closed. Wired through the relay's NO contact (§1), a relay that is off means a closed valve.
- ~~Check whether the relay board is active-low, and how it is powered relative to the ESP32.~~ **Verified on the bench:** a generic 8-channel optocoupler module (SRD-05VDC-SL-C relays, PC817, JD-VCC jumper fitted), powered from the ESP32's VIN. It is active-low (IN at GND turns the relay on); 3.3V on IN keeps it fully off, and a floating IN is off, so a dead ESP32 means relays off. The firmware's off level and push-pull drive match (`firmware/include/pins.h`). **Power for the install:** a good 5V 2A USB charger into the ESP32, with the relay board on its VIN, through a short, thick cable. That is enough when watering one tap at a time: 2 relays on (the tap plus main, about 150 mA) plus the ESP32. The software does not limit how many taps are open (§2); see `firmware/README.md` before opening many together.
- Final max schedule duration.
- **RTC module (not in version 1):** after a power cut without internet, schedules wait until the internet is back (§7). An RTC module (e.g. DS3231) would fix that, but the backend would also have to accept it as a sign: `/sys/class/rtc/rtc0/hctosys` is 1 if the RTC set the clock at boot.
- Later: OTA firmware updates, syncing schedules to the ESP32 so it can water without the Pi.
