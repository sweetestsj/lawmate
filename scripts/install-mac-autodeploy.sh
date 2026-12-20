#!/usr/bin/env bash
set -euo pipefail

LABEL="com.lawmate.autodeploy"
REPO_DIR="${LAWMATE_DIR:-$HOME/projects/lawmate}"
LAUNCH_AGENTS_DIR="${LAWMATE_LAUNCH_AGENTS_DIR:-$HOME/Library/LaunchAgents}"
LOGS_DIR="${LAWMATE_LOGS_DIR:-$HOME/Library/Logs}"
PLIST_PATH="$LAUNCH_AGENTS_DIR/$LABEL.plist"
LOG_PATH="$LOGS_DIR/lawmate-autodeploy.log"
DEPLOY_SCRIPT="$REPO_DIR/scripts/mac-auto-deploy.sh"
LAUNCHD_PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

usage() {
  cat <<EOF
Usage: $(basename "$0") [--uninstall] [-h|--help]

Installs or removes the macOS LaunchAgent ($LABEL) that polls origin/main
every 60 seconds and rebuilds/recreates the Lawmate Docker Compose web service.

Environment overrides:
  LAWMATE_DIR                Repository path (default: \$HOME/projects/lawmate)
  LAWMATE_LAUNCH_AGENTS_DIR  LaunchAgents dir (default: \$HOME/Library/LaunchAgents)
  LAWMATE_LOGS_DIR           Logs dir (default: \$HOME/Library/Logs)
EOF
}

xml_escape() {
  local s="$1" out="" i ch
  for ((i = 0; i < ${#s}; i++)); do
    ch="${s:i:1}"
    case "$ch" in
      '&') out="${out}&amp;" ;;
      '<') out="${out}&lt;" ;;
      '>') out="${out}&gt;" ;;
      '"') out="${out}&quot;" ;;
      "'") out="${out}&apos;" ;;
      *) out="${out}${ch}" ;;
    esac
  done
  printf '%s' "$out"
}

UNINSTALL=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --uninstall)
      UNINSTALL=1
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      printf 'Error: Unknown option: %s\n\n' "$1" >&2
      usage >&2
      exit 1
      ;;
  esac
  shift
done

GUI_DOMAIN="gui/$(id -u)"

if [ "$UNINSTALL" -eq 1 ]; then
  if command -v launchctl >/dev/null 2>&1; then
    launchctl bootout "$GUI_DOMAIN" "$PLIST_PATH" 2>/dev/null || true
  fi
  rm -f -- "$PLIST_PATH"
  printf 'Uninstalled %s (%s).\n' "$LABEL" "$PLIST_PATH"
  exit 0
fi

if [ ! -f "$DEPLOY_SCRIPT" ]; then
  printf 'Error: Deploy script not found at %s\n' "$DEPLOY_SCRIPT" >&2
  exit 1
fi

if ! command -v launchctl >/dev/null 2>&1; then
  printf 'Error: launchctl not found in PATH. This installer targets macOS.\n' >&2
  exit 1
fi

chmod +x "$DEPLOY_SCRIPT"
mkdir -p -- "$LAUNCH_AGENTS_DIR" "$LOGS_DIR"

ESCAPED_LABEL="$(xml_escape "$LABEL")"
ESCAPED_DEPLOY_SCRIPT="$(xml_escape "$DEPLOY_SCRIPT")"
ESCAPED_REPO_DIR="$(xml_escape "$REPO_DIR")"
ESCAPED_LAUNCHD_PATH="$(xml_escape "$LAUNCHD_PATH")"
ESCAPED_LOG_PATH="$(xml_escape "$LOG_PATH")"

TMP_PLIST="$(mktemp "$LAUNCH_AGENTS_DIR/.${LABEL}.XXXXXX")"
cleanup_tmp() {
  rm -f -- "$TMP_PLIST"
}
trap cleanup_tmp EXIT

cat > "$TMP_PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${ESCAPED_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>${ESCAPED_DEPLOY_SCRIPT}</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${ESCAPED_REPO_DIR}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${ESCAPED_LAUNCHD_PATH}</string>
    <key>LAWMATE_DIR</key>
    <string>${ESCAPED_REPO_DIR}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>StartInterval</key>
  <integer>60</integer>
  <key>StandardOutPath</key>
  <string>${ESCAPED_LOG_PATH}</string>
  <key>StandardErrorPath</key>
  <string>${ESCAPED_LOG_PATH}</string>
</dict>
</plist>
EOF

mv -f -- "$TMP_PLIST" "$PLIST_PATH"
trap - EXIT

launchctl bootout "$GUI_DOMAIN" "$PLIST_PATH" 2>/dev/null || true
launchctl bootstrap "$GUI_DOMAIN" "$PLIST_PATH"

cat <<EOF
Installed $LABEL LaunchAgent.
  Plist:     $PLIST_PATH
  Repo:      $REPO_DIR
  Logs:      $LOG_PATH
  Tail logs: tail -f "$LOG_PATH"
  Uninstall: "$0" --uninstall
EOF
