#!/usr/bin/env bash
# Runs the CRM API, background worker, admin and public website together. Ctrl+C stops them all.
#
#   ./run.sh             build, then run as in production
#   ./run.sh --no-build  run the last build
#   ./run.sh dev         development mode, rebuilding and restarting on change
#
# Settings come from the environment or .env: HOST, PORT (API, default 4000),
# ADMIN_PORT (default 3000), WEBSITE_PORT (default 3001), ADMIN_ORIGIN and API_URL.
# The guide is docs/DEPLOYMENT.md.
set -euo pipefail

root="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
cd "$root"

usage() {
  sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'
}

mode=start
build=true
for arg in "$@"; do
  case "$arg" in
    dev) mode=dev ;;
    --no-build) build=false ;;
    -h | --help) usage; exit 0 ;;
    *) echo "run.sh: unknown option '$arg'" >&2; usage >&2; exit 2 ;;
  esac
done

# Prints a setting from the environment, else from .env (last line wins).
setting() {
  local name="$1" fallback="$2" value="${!1:-}"
  if [[ -z "$value" && -f .env ]]; then
    value="$(sed -n "s/^[[:space:]]*$name=//p" .env | tail -n 1 | sed -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/")"
  fi
  printf '%s' "${value:-$fallback}"
}

host="$(setting HOST 127.0.0.1)"
api_port="$(setting PORT 4000)"
admin_port="$(setting ADMIN_PORT 3000)"
website_port="$(setting WEBSITE_PORT 3001)"
admin_origin="$(setting ADMIN_ORIGIN "http://localhost:$admin_port")"
# The admin forwards /api to this address; it follows PORT unless set.
api_url="$(setting API_URL "http://127.0.0.1:$api_port")"

if [[ ! -f .env ]]; then
  echo "run.sh: .env is missing. Copy .env.example to .env and fill it in." >&2
  exit 1
fi

port_in_use() {
  ss -Hltn "sport = :$1" 2>/dev/null | grep -q .
}

for port in "$api_port" "$admin_port" "$website_port"; do
  if port_in_use "$port"; then
    echo "run.sh: port $port is already in use. Stop whatever runs the CRM now, for example:" >&2
    echo "  systemctl --user stop crm-api crm-worker crm-admin crm-website" >&2
    echo "  sudo systemctl stop crm-api crm-worker crm-admin crm-website" >&2
    exit 1
  fi
done

if [[ "$mode" == dev ]]; then
  exec pnpm dev
fi

node="$root/node_modules/.bin/node"
[[ -x "$node" ]] || node="$(command -v node)"

if [[ "$build" == true ]]; then
  pnpm build
fi

for file in api/dist/main.js api/dist/worker.js admin/.next/BUILD_ID website/.next/BUILD_ID; do
  if [[ ! -e "$file" ]]; then
    echo "run.sh: $file is missing. Run ./run.sh without --no-build." >&2
    exit 1
  fi
done

pids=()

stop_all() {
  trap - INT TERM EXIT
  if ((${#pids[@]})); then
    kill -TERM "${pids[@]}" 2>/dev/null || true
    # The API drains requests for up to 30 seconds before it exits.
    wait "${pids[@]}" 2>/dev/null || true
  fi
}
trap 'stop_all; exit 130' INT
trap 'stop_all; exit 143' TERM
trap stop_all EXIT

# Starts a process in its own folder and prefixes each line of its output with its name.
launch() {
  local name="$1" dir="$2"
  shift 2
  (cd "$dir" && exec env NODE_ENV=production API_URL="$api_url" "$@") > >(sed -u "s/^/[$name] /") 2>&1 &
  pids+=("$!")
}

launch api api "$node" dist/main.js
launch worker api "$node" dist/worker.js
launch admin admin "$node" node_modules/next/dist/bin/next start --hostname "$host" --port "$admin_port"
launch website website "$node" node_modules/next/dist/bin/next start --hostname "$host" --port "$website_port"

echo "CRM is starting. Admin: ${admin_origin%%,*}  Website: http://$host:$website_port  API: http://$host:$api_port/api/v1  (Ctrl+C stops)"

status=0
wait -n "${pids[@]}" || status=$?
echo "run.sh: a process stopped (exit code $status). Stopping the others." >&2
exit "$status"
