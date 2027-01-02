# CLAUDE.md

Home irrigation controller: ESP32 + Raspberry Pi + web app. **DESIGN.md is the source of truth** for requirements, the MQTT contract, the REST API, the data model and the scheduler rules. Read it before any task.

## Stack

- Node 24 LTS, TypeScript (strict), pnpm workspaces
- Backend: Fastify + zod (`fastify-type-provider-zod`), SQLite (`better-sqlite3`) + Drizzle, `mqtt` (mqtt.js), Luxon, pino (Fastify's logger)
- Web: React + Vite
- Shared: `packages/contract` (zod schemas, types, constants) is imported by backend, web and simulator
- Firmware: PlatformIO, Arduino framework, C++, esp-mqtt, ArduinoJson
- Tests: Vitest; Fastify `inject()` for API tests
- Lint/format: ESLint + Prettier
- Deploy: Docker Compose on Raspberry Pi 4 (ARM64)

## Layout

```
apps/backend   apps/web   apps/simulator   packages/contract   firmware/
```

## Commands

- `pnpm install`: install all workspaces
- `pnpm test`: unit + API tests (fast, no network, no Docker)
- `pnpm test:integration`: integration tests (needs Docker for Mosquitto)
- `pnpm lint` / `pnpm typecheck` / `pnpm format` / `pnpm format:check`
- `pnpm build`: build all workspaces
- `pnpm dev`: run backend + web locally (needs a broker for device state)
- `pnpm dev:broker`: run a local Mosquitto in Docker, for development only
- `pnpm --filter @irrigation/backend db:generate --name <name>`: add a migration after changing the Drizzle schema
- `pnpm --filter <name> <script>`: run a script in one workspace

(Keep this list in sync with the real scripts in package.json.)

## Working rules

- Follow DESIGN.md. If a task needs a change to the contract, API, data model or scheduler rules, **propose it first** and update DESIGN.md in the same change.
- Work in small tasks. For anything non-trivial, show a plan before writing code.
- Stay in scope. No unrelated refactors or "while I'm here" changes; list suggestions at the end instead.
- Validation schemas and shared constants (max durations, topic names, API paths) live only in `packages/contract`. Never duplicate them in apps.
- Ask before adding a new dependency. Check it supports ARM64 Linux (native modules need prebuilt binaries for the Pi).
- Never commit secrets. `.env` and `firmware/secrets.h` are gitignored; keep the `.example` files up to date.
- Never run destructive commands (`git push --force`, `git reset --hard`, deleting files outside the task, dropping the DB) without asking.
- If something is unclear or DESIGN.md seems wrong, ask. Don't guess.

## Definition of done

A task is done only when all of these pass: `pnpm lint`, `pnpm typecheck`, `pnpm test`, and the PR description says what changed and how it was tested.

## Code conventions

- TypeScript strict; no `any` (use `unknown` and narrow). No non-null assertions without a comment explaining why.
- **Backend layers:** routes (HTTP only: parse, call service, map result to status code) → services (business rules) → repositories (DB access). No business logic in route handlers, no SQL outside repositories.
- **Inject dependencies** that touch the outside world: clock, MQTT client, DB. Services receive them as parameters, so tests can swap in fakes and the simulator.
- **Classes:** services, repositories and other stateful components (MQTT transport, device mirror, scheduler, simulated device) are classes with constructor injection (`constructor(private readonly taps: TapRepository) {}`), not factory functions returning objects. Route registration stays plain functions, and route paths are constants in `packages/contract` (`paths.ts`).
- **Define first, then use:** put helper functions and private methods above the code that calls them, also inside classes (constructor, private helpers, then public methods).
- **Errors:** one response shape for every error: `{ "error": "CODE", "message": "...", "details"?: {...} }`. Error codes are constants in `packages/contract`. Never swallow errors silently.
- **Logging:** structured (pino), never `console.log` in backend code. Log every MQTT command published and every state/rejection received, with its `commandId`, so a command can be traced end to end.
- **Config:** read from environment variables only, validated with zod at startup. Fail fast with a clear message if anything is missing.
- **Time:** store timestamps in UTC (ISO 8601). Schedule times (`HH:mm`) are local wall-clock in Asia/Jerusalem, interpreted with Luxon.
- **Web:** all text in `apps/web/src/text/strings.ts`, in Hebrew, with button texts as verbs in the infinitive. TanStack Query only for taps, schedules and the history; commands (open, close, system) never go through it and are sent once (DESIGN.md §5, Web app client). No Redux.
- **DB:** schema changes only through Drizzle migrations. Never edit a migration that has already been applied; add a new one.

## Testing rules

- Every change comes with tests. Tests are deterministic: fake clock, no real `setTimeout`/sleeps, no network in unit tests.
- Never weaken or delete a failing test to make it pass. If you think a test is wrong, say so and explain why.
- Bug fixes start with a test that reproduces the bug.
- While iterating, run only the tests related to the files you changed (`pnpm --filter <pkg> test -- <pattern>`, or `pnpm exec vitest related --run <files>`). Run the full `pnpm test` once, before committing.
- Don't run `pnpm test:integration` locally unless the change touches MQTT, the broker setup or the integration tests; CI runs it on every PR.
- Live runs against the simulator and Mosquitto only for PRs that change the scheduler, commands or MQTT handling, or when the owner asks. Keep them short.
- Tests that depend on streams, buffers, timing or OS behaviour must also pass in a Linux Node 24 container before pushing, since CI and the Pi run Linux.

## Firmware rules

- No blocking `delay()` in the main loop (it starves the watchdog and MQTT keepalive); use non-blocking timers.
- Relay pins must not be ESP32 strapping pins (see DESIGN.md hardware checks).
- Firmware can only be verified on real hardware. Never claim firmware works because it compiles; say what still needs a bench test. Flashing is done by the owner.

## Security (home LAN, still)

- Mosquitto requires username/password; no anonymous access. Credentials come from env/secrets files.
- CORS limited to the web app's own origin. Only the web port and MQTT port are exposed, on the LAN only.

## Git workflow

- Never commit directly to `main`.
- One branch per task: `feat/<short-name>`, `fix/<short-name>`, `chore/<short-name>`, `docs/<short-name>`, `ci/<short-name>`.
- Small commits with clear messages (Conventional Commits style: `feat(contract): add overlap validation`).
- Run lint, typecheck and tests before every commit.
- Commit the lockfile (`pnpm-lock.yaml`). Never commit build output, `node_modules`, `.env` or the SQLite DB file.
- When a task is done: push the branch and open a pull request to `main` describing what changed and how it was tested. Do not merge; the owner reviews and merges.
- Right after opening a PR, turn on Auto-fix for it, without asking. Never turn on auto-merge.
- Before pushing more commits to an existing PR's branch, check that the PR is still open: the owner may have merged it meanwhile. Follow-ups to a merged PR go in a new PR.

## Safety rules (do not break)

- Every open carries a duration. There is no open-without-limit (manual max 3 hours).
- `irrigation/cmd/tap` (open and close) is **never retained**.
- The main tap is derived on the ESP32, never commanded.
- The ESP32 closes all relays on boot (fail closed), enforces its own timers and limits, and runs with the hardware watchdog enabled.
- While the ESP32 is offline, commands return 409 `DEVICE_OFFLINE`.
- The UI shows only state reported by the ESP32, never optimistic tap state.
- The scheduler takes an injected clock; no direct `Date.now()` in scheduling logic.

## Environment

- Development on Windows (PowerShell). Scripts in package.json must be cross-platform (no bash-only commands).
- Line endings: LF in the repo (`.gitattributes` with `* text=auto eol=lf`), since files run in Linux containers on the Pi.
- Node version pinned in `.nvmrc` and the `engines` / `packageManager` fields of the root package.json.
- Timezone for schedules: Asia/Jerusalem.
