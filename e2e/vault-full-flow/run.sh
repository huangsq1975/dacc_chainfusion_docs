#!/usr/bin/env bash
# 冷錢包債券完整流程端到端測試：mockserver + digiquick-api main + listener，從開戶跑到贖回。
# 用法見同目錄 README.md。
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORKSPACE="$(cd "$HERE/../../.." && pwd)"

DQ_API_DIR="${DQ_API_DIR:-$WORKSPACE/digiquick-api}"
MOCKSERVER_DIR="${MOCKSERVER_DIR:-$WORKSPACE/mockserver}"
E2E_WORK_DIR="${E2E_WORK_DIR:-${TMPDIR:-/tmp}/dq-e2e-vault-full-flow}"
E2E_DB="${E2E_DB:-digiquick_e2e_full}"
MAIN_PORT="${MAIN_PORT:-4300}"
MOCK_PORT="${MOCK_PORT:-4310}"
NODE16_BIN="${NODE16_BIN:-$(ls -d "$HOME"/.nvm/versions/node/v16.*/bin 2>/dev/null | tail -1)}"
NODE18_BIN="${NODE18_BIN:-$(ls -d "$HOME"/.nvm/versions/node/v18.*/bin 2>/dev/null | tail -1)}"
NO_BUILD=0
KEEP_RUNNING=0
for arg in "$@"; do
  case "$arg" in
    --no-build) NO_BUILD=1 ;;
    --keep-running) KEEP_RUNNING=1 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

die() { echo "error: $*" >&2; exit 1; }
[ -d "$DQ_API_DIR" ] || die "digiquick-api not found at $DQ_API_DIR (set DQ_API_DIR)"
[ -d "$MOCKSERVER_DIR" ] || die "mockserver not found at $MOCKSERVER_DIR (set MOCKSERVER_DIR)"
[ -x "$NODE16_BIN/node" ] || die "Node 16 not found (set NODE16_BIN to its bin directory)"
[ -x "$NODE18_BIN/node" ] || die "Node 18 not found (set NODE18_BIN to its bin directory)"
[ -f "$DQ_API_DIR/.env.main.local" ] || die "$DQ_API_DIR/.env.main.local is missing (see the digiquick-api README)"
[ -f "$MOCKSERVER_DIR/keys/dq-public.pem" ] || die "mockserver keys are missing ($MOCKSERVER_DIR/keys)"
[[ "$E2E_DB" =~ ^digiquick_e2e_[a-z0-9_]+$ && ${#E2E_DB} -le 63 ]] \
  || die "E2E_DB must start with digiquick_e2e_, use lowercase ASCII letters, digits or underscores, and be at most 63 characters"
readonly DQ_API_DIR MOCKSERVER_DIR E2E_WORK_DIR E2E_DB MAIN_PORT MOCK_PORT NODE16_BIN NODE18_BIN

mkdir -p "$E2E_WORK_DIR/build" "$E2E_WORK_DIR/logs" "$E2E_WORK_DIR/disk"
PIDS=()

stop_all() {
  for pid in "${PIDS[@]:-}"; do [ -n "$pid" ] && kill "$pid" 2>/dev/null || true; done
}
# always clean up on failure; --keep-running only turns it off once the flow has run (end of script)
trap stop_all EXIT

for port in "$MAIN_PORT" "$MOCK_PORT"; do
  if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then die "port $port is in use"; fi
done

# --------------------------------------------------------------------------- build
if [ "$NO_BUILD" = 0 ] || [ ! -f "$E2E_WORK_DIR/build/main.js" ] || [ ! -f "$E2E_WORK_DIR/build/listener.js" ]; then
  echo "== building digiquick-api (main, listener) at $(git -C "$DQ_API_DIR" rev-parse --abbrev-ref HEAD) $(git -C "$DQ_API_DIR" rev-parse --short HEAD)"
  had_dist=0; [ -e "$DQ_API_DIR/dist" ] && had_dist=1
  (
    cd "$DQ_API_DIR"
    export PATH="$NODE16_BIN:$PATH"
    yarn -s build main > "$E2E_WORK_DIR/logs/build-main.log" 2>&1
    cp dist/apps/main/main.js "$E2E_WORK_DIR/build/main.js"
    yarn -s build listener > "$E2E_WORK_DIR/logs/build-listener.log" 2>&1
    cp dist/apps/listener/main.js "$E2E_WORK_DIR/build/listener.js"
  ) || die "build failed; see $E2E_WORK_DIR/logs/build-*.log"
  # yarn build empties dist/; remove it again if it was not there before
  [ "$had_dist" = 1 ] || rm -rf "$DQ_API_DIR/dist"
fi

# --------------------------------------------------------------------------- environment
# .env.main.local first, then the overrides below (the file has no say over them)
# parsed with dotenv like the app does (any variable name; values are not run as shell code)
env_exports="$(NODE_PATH="$DQ_API_DIR/node_modules" "$NODE16_BIN/node" "$HERE/read-env.js" "$DQ_API_DIR/.env.main.local")" \
  || die "could not read $DQ_API_DIR/.env.main.local"
eval "$env_exports"
case "${DATABASE_HOST:-}" in
  127.0.0.1|::1|localhost) ;;
  *) die "database recreation requires a loopback DATABASE_HOST" ;;
esac
[ "$E2E_DB" != "${DATABASE_NAME:-}" ] || die "E2E_DB must differ from DATABASE_NAME in .env.main.local"
set -a
NODE_ENV=development
DATABASE_NAME="$E2E_DB"
LOCAL_DISK_DIR_PATH="$(mktemp -d "$E2E_WORK_DIR/disk/run.XXXXXX")"
API_SERVER_BASE_URL="http://localhost:$MAIN_PORT"
INIT_SUPER_ADMIN_EMAIL=super@e2e.test
# no real mail, price lookups or pinning (mail goes to logs/mail.jsonl through no-mail.js)
MAILGUN_API_KEY=e2e-disabled
NOREPLY_EMAIL_DOMAIN=e2e.invalid
COINMARKETCAP_API_KEY=e2e-disabled
PINATA_API_KEY=e2e-disabled
PINATA_SECRET_API_KEY=e2e-disabled
ETHERSCAN_API_KEY="${ETHERSCAN_API_KEY:-e2e-disabled}"
UPDATE_ASSET_TRANSACTION_FEES_CRON_TIME="0 0 0 1 1 *"
UPDATE_ASSET_DIGITIZATION_FEES_CRON_TIME="0 0 0 1 1 *"
REGISTER_RECONCILE_CRON_TIME="0 0 0 1 1 *"
# listener crons that move the flow on (offering schedule, maturity, vault polling)
VAULT_RECONCILE_CRON_TIME="*/5 * * * * *"
AEGIS_VAULT_API_BASE_URL="http://127.0.0.1:$MOCK_PORT"
AEGIS_VAULT_API_KEY=ak_e2e_full
AEGIS_VAULT_PRIVATE_KEY_PEM="$(cat "$MOCKSERVER_DIR/keys/dq-private.pem")"
AEGIS_VAULT_WEBHOOK_SECRET=e2e-webhook-secret-0123456789
AEGIS_VAULT_NETWORK=CONFLUX_TESTNET
AEGIS_VAULT_RATE_LIMIT_PER_MIN=120
export DQ_API_DIR E2E_WORK_DIR MAIN_PORT MOCK_PORT
set +a

# --------------------------------------------------------------------------- fresh state
rm -f "$E2E_WORK_DIR/state.json" "$E2E_WORK_DIR/logs/mail.jsonl"
echo "== recreating database $E2E_DB"
NODE_PATH="$DQ_API_DIR/node_modules" "$NODE16_BIN/node" -e '
  const { Client } = require("pg");
  (async () => {
    const c = new Client({ host: process.env.DATABASE_HOST, port: +process.env.DATABASE_PORT,
      user: process.env.DATABASE_USER, password: process.env.DATABASE_PASSWORD, database: "postgres" });
    await c.connect();
    await c.query(`DROP DATABASE IF EXISTS "${process.env.DATABASE_NAME}"`);
    await c.query(`CREATE DATABASE "${process.env.DATABASE_NAME}"`);
    await c.end();
  })().catch((e) => { console.error(e.message); process.exit(1); });'

# --------------------------------------------------------------------------- start
echo "== starting mockserver :$MOCK_PORT"
(
  cd "$MOCKSERVER_DIR"
  HOST=127.0.0.1 PORT="$MOCK_PORT" MOCK_API_KEY="$AEGIS_VAULT_API_KEY" \
  MOCK_PUBLIC_KEY_FILE="$MOCKSERVER_DIR/keys/dq-public.pem" \
  MOCK_WEBHOOK_URL="http://127.0.0.1:$MAIN_PORT/aegis-vault/webhook" \
  MOCK_WEBHOOK_SECRET="$AEGIS_VAULT_WEBHOOK_SECRET" \
  MOCK_STEP_MS=200 MOCK_RATE_LIMIT_PER_MIN=5000 MOCK_KYT_REQUIRED_NETWORKS= \
  exec "$NODE18_BIN/node" src/server.js
) > "$E2E_WORK_DIR/logs/mock.log" 2>&1 &
PIDS+=($!)

cd "$DQ_API_DIR"   # main and listener resolve paths from here
export NODE_PATH="$DQ_API_DIR/node_modules"
echo "== starting main :$MAIN_PORT (runs the migrations)"
PORT="$MAIN_PORT" "$NODE16_BIN/node" -r "$HERE/no-mail.js" "$E2E_WORK_DIR/build/main.js" \
  > "$E2E_WORK_DIR/logs/main.log" 2>&1 &
PIDS+=($!)
for _ in $(seq 1 120); do
  curl -sf "http://localhost:$MAIN_PORT/health" > /dev/null && break
  kill -0 "${PIDS[1]}" 2>/dev/null || die "main exited; see $E2E_WORK_DIR/logs/main.log"
  sleep 2
done
curl -sf "http://localhost:$MAIN_PORT/health" > /dev/null || die "main did not start"

echo "== starting listener"
"$NODE16_BIN/node" -r "$HERE/no-mail.js" "$E2E_WORK_DIR/build/listener.js" \
  > "$E2E_WORK_DIR/logs/listener.log" 2>&1 &
PIDS+=($!)
sleep 3
kill -0 "${PIDS[2]}" 2>/dev/null || die "listener exited; see $E2E_WORK_DIR/logs/listener.log"

# --------------------------------------------------------------------------- flow
echo "== running the flow"
set +e
"$NODE16_BIN/node" "$HERE/flow.js" 2>&1 | tee "$E2E_WORK_DIR/logs/flow.log"
status=${PIPESTATUS[0]}
set -e
echo "logs: $E2E_WORK_DIR/logs"
if [ "$KEEP_RUNNING" = 1 ]; then
  trap - EXIT
  echo "servers left running (pids ${PIDS[*]}); stop them with: kill ${PIDS[*]}"
fi
exit "$status"
