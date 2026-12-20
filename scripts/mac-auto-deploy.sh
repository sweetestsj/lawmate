#!/usr/bin/env bash
set -euo pipefail

# Guarantee Homebrew and standard system paths are available under launchd while
# preserving caller-prepended entries (e.g., custom overrides or test shims).
# LAWMATE_PATH allows an explicit full PATH override (useful for isolated tests).
DEFAULT_PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
if [ -n "${LAWMATE_PATH+x}" ]; then
  export PATH="$LAWMATE_PATH"
elif [ -z "${PATH:-}" ]; then
  export PATH="$DEFAULT_PATH"
else
  for _path_dir in /opt/homebrew/bin /usr/local/bin /usr/bin /bin /usr/sbin /sbin; do
    case ":${PATH}:" in
      *":${_path_dir}:"*) ;;
      *) PATH="${PATH}:${_path_dir}" ;;
    esac
  done
  export PATH
  unset _path_dir
fi
unset DEFAULT_PATH

REPO_DIR="${LAWMATE_DIR:-$HOME/projects/lawmate}"
BRANCH="${LAWMATE_BRANCH:-main}"
LOCK_DIR="${LAWMATE_LOCK_DIR:-/tmp/lawmate-autodeploy.lock}"
LOCK_HELD=0

log() {
  local ts
  ts="$(date -u '+%Y-%m-%dT%H:%M:%SZ' 2>/dev/null || printf 'unknown-time')"
  printf '[%s] %s\n' "$ts" "$*"
}

release_lock() {
  if [ "$LOCK_HELD" -eq 1 ]; then
    rm -rf -- "$LOCK_DIR"
    LOCK_HELD=0
  fi
}

trap 'exit 130' INT
trap 'exit 143' TERM
trap release_lock EXIT

acquire_lock() {
  if [ -z "$LOCK_DIR" ] || [ "$LOCK_DIR" = "/" ]; then
    log "ERROR: Refusing unsafe lock directory path: '$LOCK_DIR'."
    return 2
  fi

  if [ -e "$LOCK_DIR" ] && [ ! -d "$LOCK_DIR" ]; then
    log "ERROR: Lock path exists and is not a directory: '$LOCK_DIR'."
    return 2
  fi

  if mkdir -- "$LOCK_DIR" 2>/dev/null; then
    printf '%s\n' "$$" > "$LOCK_DIR/pid"
    LOCK_HELD=1
    return 0
  fi

  local existing_pid=""
  if [ -f "$LOCK_DIR/pid" ]; then
    existing_pid="$(tr -d '[:space:]' < "$LOCK_DIR/pid" 2>/dev/null || true)"
  fi

  if [[ "$existing_pid" =~ ^[0-9]+$ ]] && [ "$existing_pid" -gt 0 ] && kill -0 "$existing_pid" 2>/dev/null; then
    log "Deploy already running (pid=$existing_pid, lock=$LOCK_DIR); skipping."
    return 1
  fi

  log "Removing stale lock directory (pid=${existing_pid:-unknown}, lock=$LOCK_DIR)."
  rm -rf -- "$LOCK_DIR"

  if mkdir -- "$LOCK_DIR" 2>/dev/null; then
    printf '%s\n' "$$" > "$LOCK_DIR/pid"
    LOCK_HELD=1
    return 0
  fi

  log "Another deploy acquired lock concurrently (lock=$LOCK_DIR); skipping."
  return 1
}

if [ -z "$BRANCH" ] || [[ "$BRANCH" == -* ]]; then
  log "ERROR: Invalid branch name: '$BRANCH'."
  exit 1
fi

if [ ! -d "$REPO_DIR" ]; then
  log "Repository directory does not exist ($REPO_DIR); skipping."
  exit 0
fi

if [ ! -d "$REPO_DIR/.git" ]; then
  log "Directory is not a git repository ($REPO_DIR); skipping."
  exit 0
fi

if ! command -v git >/dev/null 2>&1; then
  log "git binary not found in PATH; skipping."
  exit 0
fi

if ! command -v docker >/dev/null 2>&1; then
  log "docker binary not found in PATH; skipping."
  exit 0
fi

lock_status=0
acquire_lock || lock_status=$?
if [ "$lock_status" -eq 1 ]; then
  exit 0
elif [ "$lock_status" -ne 0 ]; then
  exit "$lock_status"
fi

if ! docker info >/dev/null 2>&1; then
  log "Docker daemon not ready (e.g., Colima still starting); skipping."
  exit 0
fi

cd -- "$REPO_DIR"

if ! git fetch origin "$BRANCH" --quiet; then
  log "WARN: git fetch origin $BRANCH failed; will retry on next run."
  exit 0
fi

if ! LOCAL_SHA="$(git rev-parse HEAD)"; then
  log "WARN: Unable to resolve local HEAD in $REPO_DIR; skipping."
  exit 0
fi

if ! REMOTE_SHA="$(git rev-parse "origin/$BRANCH")"; then
  log "WARN: Unable to resolve origin/$BRANCH in $REPO_DIR; skipping."
  exit 0
fi

if [ "$LOCAL_SHA" = "$REMOTE_SHA" ]; then
  exit 0
fi

log "Change detected on $BRANCH: ${LOCAL_SHA:0:7} -> ${REMOTE_SHA:0:7}; deploying."

git pull --ff-only origin "$BRANCH"
docker compose up -d --build --force-recreate

NEW_SHA="$(git rev-parse HEAD)"
log "Deploy complete on $BRANCH: ${LOCAL_SHA:0:7} -> ${NEW_SHA:0:7}."
