#!/bin/bash
# Sets up a box to run the app and keep it up to date. See device/README.md.
# Safe to run again, for example after a change to the .service files.
#
# Usage: install.sh [folder of the old installation, to copy .env from]
set -euo pipefail

OLD_DIR="${1:-}"
ROOT=/opt/vaerhona
REPO_URL="${VAERHONA_REPO_URL:-https://github.com/hakonkrogh/vaerhona.git}"

fail() {
  echo "Stopped: $1" >&2
  exit 1
}

[ "$(id -u)" -ne 0 ] || fail "run this as the normal user of the box, not as root."
sudo -n true 2>/dev/null || fail "this user must be able to use sudo without a password."
for tool in git node npm tar; do
  command -v "$tool" >/dev/null || fail "$tool is not installed."
done
# The real path, since a version manager can put node behind a link that only
# exists in this shell.
NODE="$(node -p process.execPath)"
[ "$(node -p 'parseInt(process.versions.node)')" -ge 18 ] ||
  fail "Node 18 or newer is needed. This box has $(node -v)."
if [ -n "$OLD_DIR" ] && [ ! -f "$OLD_DIR/.env" ]; then
  fail "there is no .env in $OLD_DIR."
fi

echo "Downloading and installing. The old app keeps running meanwhile."
sudo systemctl stop vaerhona-updater.timer vaerhona-updater.service 2>/dev/null || true
sudo mkdir -p "$ROOT"
sudo chown "$(id -un):$(id -gn)" "$ROOT"
mkdir -p "$ROOT/releases" "$ROOT/shared" "$ROOT/updater"

# An .env that is already there has the newest box id.
if [ -n "$OLD_DIR" ] && [ ! -f "$ROOT/shared/.env" ]; then
  cp "$OLD_DIR/.env" "$ROOT/shared/.env"
fi
if [ -n "${UPDATE_CHANNEL:-}" ]; then
  touch "$ROOT/shared/.env"
  sed -i '/^UPDATE_CHANNEL=/d' "$ROOT/shared/.env"
  # The file may not end with a line break.
  printf '\nUPDATE_CHANNEL=%s\n' "$UPDATE_CHANNEL" >>"$ROOT/shared/.env"
fi

if [ ! -d "$ROOT/repo.git" ]; then
  git init --quiet --bare "$ROOT/repo.git"
  git --git-dir "$ROOT/repo.git" remote add origin "$REPO_URL"
fi
git --git-dir "$ROOT/repo.git" remote set-url origin "$REPO_URL"

# The updater comes from the same branch as the app.
CHANNEL="$(sed -n 's/^UPDATE_CHANNEL=//p' "$ROOT/shared/.env" 2>/dev/null || true)"
BRANCH="box-${CHANNEL:-stable}"
git --git-dir "$ROOT/repo.git" fetch --quiet --depth=1 --no-tags origin "+refs/heads/$BRANCH:refs/heads/$BRANCH"
show() {
  git --git-dir "$ROOT/repo.git" show "refs/heads/$BRANCH:device/updater/$1"
}
show updater.js >"$ROOT/updater/updater.js"
echo '{ "type": "module" }' >"$ROOT/updater/package.json"
node "$ROOT/updater/updater.js" install

for unit in vaerhona.service vaerhona-updater.service vaerhona-updater.timer; do
  show "$unit" |
    sed -e "s|@USER@|$(id -un)|" -e "s|@NODE@|$NODE|" \
      -e "s|@PATH@|$(dirname "$NODE"):/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin|" |
    sudo tee "/etc/systemd/system/$unit" >/dev/null
done
sudo systemctl daemon-reload

# Two apps cannot share the camera and Bluetooth. Older boxes start the app
# with PM2.
PM2_UNIT="pm2-$(id -un).service"
if systemctl cat "$PM2_UNIT" >/dev/null 2>&1; then
  echo "Disabling PM2 ($PM2_UNIT)"
  sudo systemctl disable --now "$PM2_UNIT"
fi
if command -v pm2 >/dev/null; then
  pm2 kill >/dev/null || true
fi

sudo systemctl enable --quiet vaerhona.service vaerhona-updater.timer
sudo systemctl restart vaerhona.service vaerhona-updater.timer
echo "Done. Follow the app with: journalctl -fu vaerhona"
