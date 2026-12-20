#!/usr/bin/env bash
set -euo pipefail

# Guarantee Homebrew paths precede system /usr/bin even on direct launchd runs.
# LAWMATE_PATH allows an explicit full PATH override (e.g., isolated test shims).
DEFAULT_PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
if [ -n "${LAWMATE_PATH+x}" ]; then
  export PATH="$LAWMATE_PATH"
elif [ -z "${PATH:-}" ]; then
  export PATH="$DEFAULT_PATH"
else
  export PATH="${DEFAULT_PATH}:${PATH}"
fi
unset DEFAULT_PATH

REPO_DIR="${LAWMATE_DIR:-$HOME/projects/lawmate}"
BRANCH="${LAWMATE_BRANCH:-main}"
LOCK_DIR="${LAWMATE_LOCK_DIR-/tmp/lawmate-autodeploy.lock}"
LOCK_HELD=0

log() {
  local ts
  ts="$(date -u '+%Y-%m-%dT%H:%M:%SZ' 2>/dev/null || printf 'unknown-time')"
  printf '[%s] %s\n' "$ts" "$*"
}

normalize_abs_dir() {
  local p="$1"
  while [[ "$p" == *//* ]]; do
    p="${p//\/\//\/}"
  done
  while [ "$p" != "/" ] && [[ "$p" == */ ]]; do
    p="${p%/}"
  done
  printf '%s' "$p"
}

validate_lock_dir() {
  if [ -z "$LOCK_DIR" ]; then
    log "ERROR: Refusing empty lock directory path."
    return 2
  fi

  case "$LOCK_DIR" in
    /*) ;;
    *)
      log "ERROR: LAWMATE_LOCK_DIR must be an absolute path: '$LOCK_DIR'."
      return 2
      ;;
  esac

  case "$LOCK_DIR" in
    *$'\n'*)
      log "ERROR: Refusing lock directory path containing newline."
      return 2
      ;;
  esac

  LOCK_DIR="$(normalize_abs_dir "$LOCK_DIR")"

  case "${LOCK_DIR}/" in
    */./*|*/../*)
      log "ERROR: Refusing lock directory path containing '.' or '..' segments: '$LOCK_DIR'."
      return 2
      ;;
  esac

  if [ -L "$LOCK_DIR" ]; then
    log "ERROR: Refusing symlink lock directory path: '$LOCK_DIR'."
    return 2
  fi

  local home_norm=""
  if [ -n "${HOME:-}" ]; then
    home_norm="$(normalize_abs_dir "$HOME")"
  fi

  case "$LOCK_DIR" in
    /|/tmp|/var|/var/tmp|/private|/private/tmp|/etc|/usr|/Users|/home)
      log "ERROR: Refusing unsafe lock directory path: '$LOCK_DIR'."
      return 2
      ;;
  esac

  if [ -n "$home_norm" ] && [ "$LOCK_DIR" = "$home_norm" ]; then
    log "ERROR: Refusing HOME as lock directory path: '$LOCK_DIR'."
    return 2
  fi

  if [ "$LOCK_DIR" = "$REPO_DIR" ] || [ "$LOCK_DIR" = "$REPO_DIR/.git" ]; then
    log "ERROR: Refusing repository path as lock directory: '$LOCK_DIR'."
    return 2
  fi

  if [ -e "$LOCK_DIR" ] && [ ! -d "$LOCK_DIR" ]; then
    log "ERROR: Lock path exists and is not a directory: '$LOCK_DIR'."
    return 2
  fi

  return 0
}

remove_lock_contents_and_dir() {
  rm -f -- "$LOCK_DIR/pid" "$LOCK_DIR"/pid.tmp.* 2>/dev/null || true
  rmdir -- "$LOCK_DIR" 2>/dev/null
}

release_lock() {
  if [ "$LOCK_HELD" -eq 1 ]; then
    if [ ! -L "$LOCK_DIR" ]; then
      remove_lock_contents_and_dir || true
    fi
    LOCK_HELD=0
  fi
}

trap 'exit 130' INT
trap 'exit 143' TERM
trap release_lock EXIT

is_lock_dir_stale_age() {
  local found
  found="$(find "$LOCK_DIR" -maxdepth 0 -mmin +1 2>/dev/null || true)"
  [ -n "$found" ]
}

write_pid_atomically() {
  local tmp_pid="$LOCK_DIR/pid.tmp.$$"
  if ! printf '%s\n' "$$" > "$tmp_pid"; then
    rm -f -- "$tmp_pid" 2>/dev/null || true
    return 1
  fi
  if ! mv -f -- "$tmp_pid" "$LOCK_DIR/pid"; then
    rm -f -- "$tmp_pid" 2>/dev/null || true
    return 1
  fi
  return 0
}

acquire_lock() {
  validate_lock_dir || return $?

  if mkdir -- "$LOCK_DIR" 2>/dev/null; then
    LOCK_HELD=1
    if ! write_pid_atomically; then
      log "ERROR: Failed to write PID file in lock directory ($LOCK_DIR)."
      return 2
    fi
    return 0
  fi

  if [ -L "$LOCK_DIR" ] || [ ! -d "$LOCK_DIR" ]; then
    log "ERROR: Lock path is a symlink or non-directory: '$LOCK_DIR'."
    return 2
  fi

  local existing_pid=""
  if [ -f "$LOCK_DIR/pid" ]; then
    existing_pid="$(tr -d '[:space:]' < "$LOCK_DIR/pid" 2>/dev/null || true)"
  fi

  if [ -z "$existing_pid" ]; then
    if ! is_lock_dir_stale_age; then
      log "Lock directory has no PID yet and is still fresh ($LOCK_DIR); skipping."
      return 1
    fi
    log "Removing stale lock directory with missing/empty PID ($LOCK_DIR)."
  elif [[ "$existing_pid" =~ ^[1-9][0-9]{0,8}$ ]]; then
    if kill -0 "$existing_pid" 2>/dev/null; then
      log "Deploy already running (pid=$existing_pid, lock=$LOCK_DIR); skipping."
      return 1
    fi
    log "Removing stale lock directory (pid=$existing_pid, lock=$LOCK_DIR)."
  else
    log "Removing stale lock directory with invalid PID ($LOCK_DIR)."
  fi

  if ! remove_lock_contents_and_dir; then
    log "ERROR: Stale lock directory could not be removed cleanly ($LOCK_DIR); leaving untouched and skipping."
    return 2
  fi

  if mkdir -- "$LOCK_DIR" 2>/dev/null; then
    LOCK_HELD=1
    if ! write_pid_atomically; then
      log "ERROR: Failed to write PID file in lock directory ($LOCK_DIR)."
      return 2
    fi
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

REPO_DIR="$(cd -- "$REPO_DIR" && pwd -P)"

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

PENDING_FILE="$REPO_DIR/.git/lawmate-deploy-pending"
NEED_PULL=0
if [ "$LOCAL_SHA" != "$REMOTE_SHA" ]; then
  NEED_PULL=1
fi

if [ "$NEED_PULL" -eq 0 ] && [ ! -f "$PENDING_FILE" ]; then
  exit 0
fi

CURRENT_BRANCH="$(git symbolic-ref --short -q HEAD 2>/dev/null || true)"
if [ "$CURRENT_BRANCH" != "$BRANCH" ]; then
  log "WARN: Checked-out branch is '${CURRENT_BRANCH:-detached}', expected '$BRANCH'; skipping deploy."
  exit 0
fi

# Persist pending marker in .git/ so failed docker compose rebuilds retry on
# the next 60s tick even after git pull has already advanced HEAD.
printf '%s\n' "$REMOTE_SHA" > "$PENDING_FILE"

if [ "$NEED_PULL" -eq 1 ]; then
  log "Change detected on $BRANCH: ${LOCAL_SHA:0:7} -> ${REMOTE_SHA:0:7}; deploying."
  git pull --ff-only origin "$BRANCH"
else
  log "Retrying pending deploy on $BRANCH at ${LOCAL_SHA:0:7} (target=${REMOTE_SHA:0:7})."
fi

docker compose up -d --build --force-recreate

NEW_SHA="$(git rev-parse HEAD)"
rm -f -- "$PENDING_FILE"
log "Deploy complete on $BRANCH: ${LOCAL_SHA:0:7} -> ${NEW_SHA:0:7}."
