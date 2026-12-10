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

To run the simulator (a fake ESP32), set the `MQTT_*` values in `.env`, start an MQTT broker,
and run `pnpm --filter @irrigation/simulator dev`.

## Scripts

| Command                 | What it does                                   |
| ----------------------- | ---------------------------------------------- |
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
