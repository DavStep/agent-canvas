#!/bin/zsh
# `npm run update-app`: rebuilds Agent canvas, swaps the copy in /Applications and reopens it if it
# was open. Safe to start from a chat the app itself hosts: it detaches at once, so the chat can end
# its turn, and logs to ~/Library/Logs/agent-canvas-update.log.
#
# It never leaves the app closed. It builds while the app is still open, so a failed build changes
# nothing. A normal quit waits for busy sessions (electron/quit.ts) with the window hidden; if they
# are still busy after UPDATE_WAIT_MIN minutes (default 30) the update is put off and the app is
# brought back as it was. A failed install reopens the old copy.
#
# It refuses to build from anywhere but main in the main checkout, or while a side branch holds
# work newer than main (scripts/install-source.ts), and names what would be left out.
# `npm run update-app -- --allow-unmerged` installs anyway.

LOG=~/Library/Logs/agent-canvas-update.log
ROOT=${0:A:h:h}

for arg in "$@"; do [[ $arg == --allow-unmerged ]] && export AC_ALLOW_UNMERGED=1; done
check_source() { (cd "$ROOT" && node --import tsx scripts/install-source.ts); }

if [[ -z $AC_UPDATE_DETACHED ]]; then
  # Checked here first, so a refusal shows in the terminal at once.
  check_source || exit 1
  AC_UPDATE_DETACHED=1 nohup perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV' zsh "${0:A}" >>"$LOG" 2>&1 </dev/null &
  print "Updating Agent canvas in the background; progress in $LOG"
  exit 0
fi

APP="/Applications/Agent canvas.app"
BIN="$APP/Contents/MacOS/Agent canvas"
WAIT_SECONDS=$(( ${UPDATE_WAIT_MIN:-30} * 60 ))

say() { print "$(date '+%Y-%m-%d %H:%M:%S') $*"; }
notify() { osascript -e "display notification \"$1\" with title \"Agent canvas update\"" >/dev/null 2>&1; }
# pgrep skips its own ancestors, and a chat hosted by the app has the app as one, so match ps exactly.
running() { ps -axo command= | grep -qxF "$BIN"; }

say "=== update start"
cd "$ROOT" || { say "no checkout at $ROOT"; exit 1; }

if ! check_source; then
  say "refused: the build would leave work out (see above); nothing changed"
  notify "Update refused: finished work is not on main yet. See ~/Library/Logs/agent-canvas-update.log."
  exit 1
fi

if ! npm run package; then
  say "build failed; the app was left as it was"
  notify "The build failed, so nothing changed. See ~/Library/Logs/agent-canvas-update.log."
  exit 1
fi

was_running=0
if running; then
  was_running=1
  say "asking Agent canvas to quit (it waits for busy sessions)"
  osascript -e 'quit app "Agent canvas"'
  for (( i = 0; i < WAIT_SECONDS; i++ )); do running || break; sleep 1; done
  if running; then
    say "sessions still busy after $(( WAIT_SECONDS / 60 )) min; update put off, app brought back"
    open -a "$APP"
    notify "Sessions were still busy, so the update was put off. Run npm run update-app again later."
    exit 1
  fi
fi

if printf 'y\n' | npm run install-app -- --no-build; then
  say "installed"
else
  say "install failed"
  notify "Installing failed. See ~/Library/Logs/agent-canvas-update.log."
fi

if (( was_running )); then
  open -a "$APP"
  say "reopened"
fi
say "=== update done"
