#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# dev.sh — Our Intel local development orchestrator
#
#   ./dev.sh start       Start infra (docker) + API + web + admin + workers
#   ./dev.sh stop        Gracefully stop app services (docker stays up)
#   ./dev.sh stop --all  Also stop the docker infra (db, redis, minio, mailpit)
#   ./dev.sh restart     Stop, then start
#   ./dev.sh status      Show what's running + URLs
#   ./dev.sh logs [svc]  Tail service logs (api|web|admin|media|incident|all)
#   ./dev.sh ios         Boot iPhone simulator + run the Flutter app on it
#   ./dev.sh android     Boot Android emulator + run the Flutter app on it
#   ./dev.sh apk         Build an installable Android APK (debug by default)
#   ./dev.sh apk --release   Release-signed-with-debug-keys APK
#   ./dev.sh open        Open web app + admin + mailpit in the browser
#
# State lives in .dev-run/ (pids + logs). Safe to re-run anything.
# ─────────────────────────────────────────────────────────────────────────────
set -u
cd "$(dirname "$0")"
ROOT="$PWD"
RUN="$ROOT/.dev-run"
LOGS="$RUN/logs"
PIDS="$RUN/pids"
mkdir -p "$LOGS" "$PIDS"

API_PORT=3001
WEB_PORT=3000
ADMIN_PORT=3100

# macOS lacks `tput` colors in some terminals — guard everything.
c() { tput setaf "$1" 2>/dev/null || true; }
reset() { tput sgr0 2>/dev/null || true; }
say()  { printf '%s%s%s\n' "$(c 6)" "$*" "$(reset)"; }
ok()   { printf '%s✔ %s%s\n' "$(c 2)" "$*" "$(reset)"; }
warn() { printf '%s! %s%s\n' "$(c 3)" "$*" "$(reset)"; }
err()  { printf '%s✘ %s%s\n' "$(c 1)" "$*" "$(reset)" >&2; }

# service name → npm workspace dev script + port (0 = headless worker)
svc_script() {
  case "$1" in
    api)       echo "dev:api" ;;
    web)       echo "dev:web" ;;
    admin)     echo "dev:admin" ;;
    media)     echo "dev:media-worker" ;;
    incident)  echo "dev:incident-processor" ;;
  esac
}
svc_port() {
  case "$1" in
    api) echo $API_PORT ;; web) echo $WEB_PORT ;; admin) echo $ADMIN_PORT ;;
    media) echo 3020 ;; incident) echo 3021 ;; *) echo 0 ;;
  esac
}
SERVICES="api web admin media incident"

# ── helpers ──────────────────────────────────────────────────────────────────
port_pid() { lsof -nP -tiTCP:"$1" -sTCP:LISTEN 2>/dev/null | head -1; }

alive() { # pidfile alive?
  [ -f "$PIDS/$1.pid" ] && kill -0 "$(cat "$PIDS/$1.pid")" 2>/dev/null
}

spawn() { # spawn <svc> — detached process group so the whole tree dies together
  local svc="$1" script log pid
  script="$(svc_script "$svc")"; log="$LOGS/$svc.log"
  : >"$log"
  set -m                       # job control: each & gets its own pgid = pid
  nohup npm run "$script" >>"$log" 2>&1 &
  pid=$!
  set +m
  echo "$pid" >"$PIDS/$svc.pid"
  ok "$svc started (pid $pid) — log: .dev-run/logs/$svc.log"
}

kill_tree() { # kill_tree <pgid> — TERM, wait, KILL
  local pg="$1" i
  kill -TERM -- "-$pg" 2>/dev/null || kill -TERM "$pg" 2>/dev/null || return 0
  for i in $(seq 1 40); do
    kill -0 "$pg" 2>/dev/null || { wait "$pg" 2>/dev/null; return 0; }
    sleep 0.25
  done
  kill -KILL -- "-$pg" 2>/dev/null || kill -KILL "$pg" 2>/dev/null
}

stop_svc() {
  local svc="$1" pid
  if alive "$svc"; then
    pid="$(cat "$PIDS/$svc.pid")"
    kill_tree "$pid"
    ok "$svc stopped"
  fi
  rm -f "$PIDS/$svc.pid"
  # sweep any stragglers holding our port (stale dev servers from before)
  local port; port="$(svc_port "$svc")"
  if [ "$port" != 0 ]; then
    local lp; lp="$(port_pid "$port")"
    if [ -n "$lp" ]; then kill -TERM "$lp" 2>/dev/null; sleep 0.5; kill -KILL "$lp" 2>/dev/null; ok "$svc: freed port $port"; fi
  fi
}

wait_http() { # wait_http <url> <name> <tries>
  local url="$1" name="$2" i
  for i in $(seq 1 "${3:-60}"); do
    curl -sf -o /dev/null "$url" && { ok "$name ready — $url"; return 0; }
    sleep 1
  done
  warn "$name not responding yet — check .dev-run/logs/"
  return 1
}

docker_up() {
  if docker ps --format '{{.Names}}' 2>/dev/null | grep -q our-intel-db; then
    ok "infra already up (db, redis, minio, mailpit)"
  else
    say "starting docker infra…"
    npm run docker:up >/dev/null 2>&1 || docker compose --env-file .env -f infrastructure/docker/docker-compose.yml up -d
  fi
  # wait for postgres
  for _ in $(seq 1 30); do
    docker exec our-intel-db pg_isready -U our_intel >/dev/null 2>&1 && break
    sleep 1
  done
}

cmd_start() {
  say "▶ Starting Our Intel…"
  docker_up
  for svc in $SERVICES; do
    if alive "$svc"; then ok "$svc already running"; continue; fi
    port="$(svc_port "$svc")"
    if [ "$port" != 0 ] && [ -n "$(port_pid "$port")" ]; then
      warn "$svc: port $port already in use — adopting existing process"
      continue
    fi
    spawn "$svc"
  done
  sleep 2
  wait_http "http://localhost:$API_PORT/api/v1/health" "API"
  wait_http "http://localhost:$WEB_PORT" "Web" 30 || true
  cmd_status
}

cmd_stop() {
  say "■ Stopping app services…"
  for svc in $SERVICES; do stop_svc "$svc"; done
  if [ "${1:-}" = "--all" ]; then
    say "stopping docker infra…"
    npm run docker:down >/dev/null 2>&1
    ok "infra down"
  else
    say "infra left running (./dev.sh stop --all to include docker)"
  fi
  ok "stopped."
}

cmd_status() {
  say "── Our Intel ──────────────────────────────────"
  for svc in $SERVICES; do
    port="$(svc_port "$svc")"
    if alive "$svc"; then
      st="running (pid $(cat "$PIDS/$svc.pid"))"
    elif [ "$port" != 0 ] && [ -n "$(port_pid "$port")" ]; then
      st="running (external pid $(port_pid "$port"))"
    else
      st="stopped"
    fi
    url=""; [ "$port" != 0 ] && url="  http://localhost:$port"
    printf '  %-10s %-28s%s\n' "$svc" "$st" "$url"
  done
  printf '  %-10s %s\n' "infra" "$(docker ps --format '{{.Names}}' 2>/dev/null | grep our-intel | tr '\n' ' ')"
  say "────────────────────────────────────────────────"
  echo "  web     http://localhost:$WEB_PORT      admin  http://localhost:$ADMIN_PORT"
  echo "  api     http://localhost:$API_PORT/api  mailpit http://localhost:8025"
  echo "  minio   http://localhost:9001           db     localhost:5433"
}

cmd_logs() {
  case "${1:-all}" in
    all)  tail -f "$LOGS"/*.log ;;
    *)    tail -f "$LOGS/$1.log" ;;
  esac
}

ensure_stack() {
  if ! curl -sf -o /dev/null "http://localhost:$API_PORT/api/v1/health"; then
    say "API not up — starting the stack first…"
    cmd_start
  fi
}

cmd_ios() {
  ensure_stack
  local udid
  udid="$(xcrun simctl list devices available | grep -m1 'iPhone' | grep -o '([0-9A-F-]*)' | tr -d '()')"
  [ -z "$udid" ] && { err "no iPhone simulator found — create one in Xcode"; exit 1; }
  say "booting iPhone simulator $udid…"
  xcrun simctl boot "$udid" 2>/dev/null || true
  open -a Simulator
  xcrun simctl bootstatus "$udid" -b
  say "launching app — iOS sims reach the host via localhost"
  cd "$ROOT/apps/mobile"
  flutter run -d "$udid" --dart-define=API_BASE=http://localhost:$API_PORT/api
}

cmd_android() {
  ensure_stack
  local avd
  avd="${1:-$(emulator -list-avds 2>/dev/null | head -1)}"
  [ -z "$avd" ] && { err "no Android AVD — create one in Android Studio"; exit 1; }
  if ! adb devices | grep -q 'emulator-'; then
    say "booting emulator $avd…"
    nohup emulator -avd "$avd" >"$LOGS/emulator.log" 2>&1 &
    for _ in $(seq 1 90); do
      adb shell getprop sys.boot_completed 2>/dev/null | grep -q 1 && break
      sleep 2
    done
  fi
  local dev; dev="$(adb devices | awk '/emulator-/{print $1; exit}')"
  [ -z "$dev" ] && { err "emulator did not come up — see .dev-run/logs/emulator.log"; exit 1; }
  ok "emulator ready: $dev (10.0.2.2 → host API is the built-in default)"
  cd "$ROOT/apps/mobile"
  flutter run -d "$dev"
}

cmd_apk() {
  local mode="debug" out
  [ "${1:-}" = "--release" ] && mode="release"
  say "building APK ($mode)…"
  cd "$ROOT/apps/mobile"
  flutter build apk "--$mode" || { err "build failed"; exit 1; }
  out="$ROOT/apps/mobile/build/app/outputs/flutter-apk/app-$mode.apk"
  ok "APK: apps/mobile/build/app/outputs/flutter-apk/app-$mode.apk"
  ls -lh "$out" | awk '{print "  size:", $5}'
  echo "  install:  adb install -r $out"
}

cmd_open() {
  open "http://localhost:$WEB_PORT" "http://localhost:$ADMIN_PORT" "http://localhost:8025" 2>/dev/null \
    || echo "open http://localhost:$WEB_PORT"
}

case "${1:-help}" in
  start)   cmd_start ;;
  stop)    cmd_stop "${2:-}" ;;
  restart) cmd_stop; cmd_start ;;
  status)  cmd_status ;;
  logs)    cmd_logs "${2:-}" ;;
  ios)     cmd_ios ;;
  android) cmd_android "${2:-}" ;;
  apk)     cmd_apk "${2:-}" ;;
  open)    cmd_open ;;
  *) sed -n '2,22p' "$0" ;;
esac
