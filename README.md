# Irrigation

Home irrigation controller for 6 zone taps and a main tap: an ESP32 drives the relays,
a Raspberry Pi runs the backend (API, scheduler, MQTT broker, SQLite), and a React web app
controls everything from a phone or PC on the home network.

See [DESIGN.md](DESIGN.md) for requirements and architecture, and [CLAUDE.md](CLAUDE.md)
for working rules.

## Layout

```
apps/backend       API, scheduler, MQTT, SSE (Fastify)
apps/web           React app (Vite)
apps/simulator     fake ESP32 speaking the MQTT contract
packages/contract  shared zod schemas, types and constants
firmware/          ESP32 code (PlatformIO), built and flashed from a PC
```

## Requirements

- Node 24 (see `.nvmrc`; e.g. `fnm use`)
- pnpm 12 (`corepack enable` picks the version from `packageManager`)

## Install and run

```sh
pnpm install
cp .env.example .env      # then fill in values
pnpm dev                  # backend + web in watch mode
```

The web app is then at <http://localhost:5173>, on this computer only. To see taps in it, also run
the broker and the simulator (next section).

## Run the broker, backend and simulator together

The simulator is a fake ESP32, so no hardware is needed. You need Docker (on Windows, Docker
Desktop must be running). Set `MQTT_USERNAME` and `MQTT_PASSWORD` in `.env` to any values; all
three use them. Then use one terminal for each, in this order:

```sh
pnpm dev:broker                             # Mosquitto, on this computer only
pnpm --filter @irrigation/backend dev       # or `pnpm dev`, to run the web app too
pnpm --filter @irrigation/simulator dev
```

A new database starts with the system off, so turn it on in the web app before opening a tap.

The backend logs `MQTT connected`, then `device status received` with `"online":true`. Stop the
simulator (Ctrl+C) and it logs `"online":false`. Both reconnect by themselves if the broker
restarts.

If you change the username or password, restart all three. `docker compose -f
docker-compose.dev.yml down -v` removes the stopped broker container.

## Scripts

| Command                 | What it does                                   |
| ----------------------- | ---------------------------------------------- |
| `pnpm dev:broker`       | local Mosquitto in Docker, for development     |
| `pnpm test`             | unit + API tests (fast, no network, no Docker) |
| `pnpm test:integration` | integration tests (needs Docker for Mosquitto) |
| `pnpm lint`             | ESLint                                         |
| `pnpm typecheck`        | `tsc --noEmit` in every workspace              |
| `pnpm format`           | Prettier (write)                               |
| `pnpm format:check`     | Prettier (check only, no writes)               |
| `pnpm build`            | build all workspaces (contract first)          |

After changing the Drizzle schema, add a migration with
`pnpm --filter @irrigation/backend db:generate --name <name>`. The backend applies pending
migrations at startup.

Workspaces import `@irrigation/contract` through its `source` export condition, so dev and
tests use its TypeScript sources directly; production builds use its compiled `dist`.
