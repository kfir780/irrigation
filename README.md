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

## Install on the Raspberry Pi

The Pi runs Mosquitto and the backend with Docker Compose (DESIGN.md §11). The backend image
comes from GitHub Container Registry, built by CI on every merge to `main`, so nothing is built
on the Pi.

1. **Operating system.** With Raspberry Pi Imager, install **Raspberry Pi OS Lite (64-bit)**. In
   its settings, set the hostname to `home-pi`, create your user, turn on SSH and set the time
   zone to `Asia/Jerusalem`. Phones and the ESP32 then find the Pi as `home-pi.local`.
2. **Network.** Ethernet is preferred. On Wi-Fi, turn off power saving, a known cause of random
   disconnects (the connection's name is shown by `nmcli connection show`):

   ```sh
   sudo nmcli connection modify "<connection name>" 802-11-wireless.powersave 2
   sudo nmcli connection up "<connection name>"
   iw dev wlan0 get power_save    # Power save: off
   ```

3. **Clock.** The backend runs schedules only once `systemd-timesyncd` has synced the clock and
   created `/run/systemd/timesync/synchronized` (DESIGN.md §7). Check both before the first start:

   ```sh
   timedatectl                                   # System clock synchronized: yes
   ls /run/systemd/timesync/synchronized
   ```

   If the file is missing, fix this first (`systemctl status systemd-timesyncd`). Otherwise the
   backend starts but never runs a schedule: it waits safely, without watering, and repeats a
   `waiting for the clock to be synced` warning in its log every 10 minutes.

4. **Docker.** Install Docker Engine with the Compose plugin as described in Docker's own guide
   for Debian, then let your user run it and log in again:

   ```sh
   sudo usermod -aG docker "$USER"
   ```

5. **Files and settings.**

   ```sh
   git clone https://github.com/kfir780/irrigation.git ~/irrigation
   cd ~/irrigation
   cp .env.example .env
   chmod 600 .env
   mkdir backups
   ```

   In `.env`, fill in the "Raspberry Pi" section: `MQTT_BACKEND_PASSWORD` and
   `MQTT_ESP32_PASSWORD` (for example from `openssl rand -hex 24`). The ESP32 gets the
   `MQTT_ESP32_*` username and password in `firmware/secrets.h`. The rest of `.env` is for
   development and is not used here.

   The backend runs as uid 1000 and writes the backups to `backups/`. If `id -u` does not print
   1000, run `sudo chown 1000:1000 backups`.

6. **Start.**

   ```sh
   docker compose pull
   docker compose up -d
   docker compose ps                     # backend: (healthy)
   curl http://localhost/health          # "broker":"connected","clockSynced":true
   ```

   Then open <http://home-pi.local> on a phone on the home network. A new database starts
   with the system off. Both containers start again by themselves after a reboot.

7. **Daily backup.** A systemd timer backs up the database at 03:30 every night, to `backups/`
   (the newest 14 are kept):

   ```sh
   sed "s|@DIR@|$PWD|" deploy/systemd/irrigation-backup.service \
     | sudo tee /etc/systemd/system/irrigation-backup.service > /dev/null
   sudo cp deploy/systemd/irrigation-backup.timer /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now irrigation-backup.timer
   sudo systemctl start irrigation-backup.service    # one backup now, to check
   ls backups
   ```

## Update the Pi

```sh
cd ~/irrigation
git pull                  # compose file, Mosquitto config, backup units
docker compose pull       # the latest image from main
docker compose up -d
docker image prune -f     # remove the old image
```

If `git pull` changed a file in `deploy/systemd/`, install it again (step 7).

- **Go back to an earlier build:** every image is also tagged `sha-<commit>` (7 characters).
  Set `IMAGE_TAG=sha-1234abc` in `.env` and run `docker compose up -d`. Remove the line to follow
  `latest` again.
- **Logs:** `docker compose logs -f backend` (or `mosquitto`).
- **Restore a backup** (this replaces the current database):

  ```sh
  docker compose stop backend
  docker compose run --rm --no-deps backend sh -c \
    'rm -f /data/irrigation.db-wal /data/irrigation.db-shm && cp /backups/<backup file> /data/irrigation.db'
  docker compose start backend
  ```

## Use the app away from home, and install it on a phone

[Tailscale](https://tailscale.com) connects the phones to the Pi over a private network, also away
from home, and gives the app the HTTPS address that installing it needs.

> **Never use `tailscale funnel`.** It puts the app on the public internet, and the app has no
> login: anyone could open the taps. `tailscale serve` is for your own devices only.

1. **Install Tailscale on the Pi** as described in
   [its guide for Linux](https://tailscale.com/docs/install/linux), then connect it to your account:

   ```sh
   sudo tailscale up
   ```

2. **Keep the Pi connected.** In the Tailscale admin console, under Machines, choose **Disable key
   expiry** for the Pi. Otherwise it drops out of the network after some months.
3. **Turn on HTTPS.** In the admin console, under DNS, turn on **MagicDNS** and **HTTPS
   Certificates**. The Pi's Tailscale name then appears in a public list of certificates. That does
   not let anyone in.
4. **Serve the app.** It stays on after a reboot:

   ```sh
   sudo tailscale serve --bg 80
   tailscale serve status          # https://<pi-name>.<tailnet>.ts.net (tailnet only)
   ```

5. **On each phone,** install the Tailscale app, sign in and turn it on. Then open the address from
   step 4 (not `http://home-pi.local`) and install the app:
   - **Android (Chrome):** menu ⋮ → **Install app** (or **Add to Home screen** → **Install**).
   - **iPhone (Safari):** Share → **Add to Home Screen**.

The installed app needs Tailscale to be on, also at home. If it is off, the phone shows its own
error page: turn Tailscale on and open the app again. New versions arrive by themselves after the Pi
is updated.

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
