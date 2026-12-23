#!/bin/zsh
# `npm run update-app`: rebuilds Agent canvas, swaps the copy in /Applications and reopens it if it
# was open. Safe to start from a chat the app itself hosts: it detaches at once, so the chat can end
# its turn, and logs to ~/Library/Logs/agent-canvas-update.log.
#
# It never waits silently and never leaves the app closed:
# - It refuses to build from anywhere but dev in the main checkout, while a side branch holds work
#   newer than dev, or while build inputs have uncommitted changes (a session still at work), and
#   names what would be left out (scripts/install-source.ts). It also goes through WORK.txt, where
#   agents note what they left on branches (scripts/workLedger.ts), and refuses while an entry is
#   pending with outstanding or unverifiable work, or marked done but not on dev. `--allow-unmerged` / `--allow-dirty` / `--allow-pending`
#   build anyway.
# - It builds while the app is still open, so a failed build changes nothing.
# - It then says it is waiting (STATE, read by the app every second; electron/appUpdate.ts). The
#   app shows "Update ready · waiting for N sessions" with the sessions, Install now and Cancel,
#   answers "ack" in REPLY, and quits by itself once nothing is busy (or at once on Install now).
#   An older app that never answers is asked to quit the old way.
# - After UPDATE_WAIT_MIN minutes (default 30) of busy sessions the update is put off with a
#   notification; the app was never hidden, so nothing needs bringing back.
# - One run at a time: a run started while another is still going waits for it to end first, so
#   two never install over each other.
# - Once the app has quit, a checkout that moved on while it waited is built again, so the copy
#   installed is the tree as it is now. A failed install or rebuild reopens the old copy.

LOG=~/Library/Logs/agent-canvas-update.log
STATE=~/Library/Logs/agent-canvas-update.state.json
REPLY_FILE=~/Library/Logs/agent-canvas-update.reply
ROOT=${0:A:h:h}

for arg in "$@"; do
  [[ $arg == --allow-unmerged ]] && export AC_ALLOW_UNMERGED=1
  [[ $arg == --allow-dirty ]] && export AC_ALLOW_DIRTY=1
  [[ $arg == --allow-pending ]] && export AC_ALLOW_PENDING=1
done
check_source() { (cd "$ROOT" && node scripts/install-source.ts); }

if [[ -z $AC_UPDATE_DETACHED ]]; then
  # Checked here first, so a refusal shows in the terminal at once.
  check_source || exit 1
  export AC_UPDATE_ID=$(uuidgen)
  AC_UPDATE_DETACHED=1 nohup perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV' zsh "${0:A}" >>"$LOG" 2>&1 </dev/null &
  print "Agent canvas update id: $AC_UPDATE_ID"
  print "Updating Agent canvas in the background; progress in $LOG (the app shows it in the Sessions sidebar)"
  exit 0
fi

APP="/Applications/Agent canvas.app"
BIN="$APP/Contents/MacOS/Agent canvas"
WAIT_SECONDS=$(( ${UPDATE_WAIT_MIN:-30} * 60 ))
# An app that has not answered by then predates the waiting pill: ask it to quit as before.
ACK_SECONDS=${UPDATE_ACK_SECONDS:-15}

say() { print "$(date '+%Y-%m-%d %H:%M:%S') $*"; }
notify() { osascript -e "display notification \"$1\" with title \"Agent canvas update\"" >/dev/null 2>&1; }
# Where the update is, for the app: one JSON line, replaced whole.
target_field=''
id_field=''
if [[ $AC_UPDATE_ID =~ '^[a-fA-F0-9-]{36}$' ]]; then
  id_field=",\"id\":\"$AC_UPDATE_ID\""
fi
state() {
  local note=${2//\\/\\\\}; note=${note//\"/\\\"}
  print -r -- "{\"phase\":\"$1\",\"pid\":$$,\"at\":$(( $(date +%s) * 1000 ))$id_field$target_field${2:+,\"note\":\"$note\"}}" > "$STATE.tmp" && mv -f "$STATE.tmp" "$STATE"
}
# pgrep skips its own ancestors, and a chat hosted by the app has the app as one, so match ps exactly.
running() { ps -axo command= | grep -qxF "$BIN"; }
# Include a second edit to the same dirty file while waiting for the app to quit.
tree() { (cd "$ROOT" && node scripts/build-fingerprint.ts); }

# Other update runs still going (their own subshells, children of this one, left out).
others() { ps -axo pid=,ppid=,command= | awk -v me=$$ '$1 != me && $2 != me && $0 ~ /zsh .*scripts\/update-app\.sh$/ { print $1 }'; }

say "=== update start"
cd "$ROOT" || { say "no checkout at $ROOT"; exit 1; }
if [[ -n $(others) ]]; then
  say "another update is still going (pid $(others | tr '\n' ' ')); this one starts once it ends"
  for (( i = 0; i < WAIT_SECONDS + 600; i++ )); do [[ -z $(others) ]] && break; sleep 1; done
  if [[ -n $(others) ]]; then
    say "the other update never ended; nothing done"
    notify "Another update was still going, so this one did nothing. See ~/Library/Logs/agent-canvas-update.log."
    exit 1
  fi
fi
rm -f "$REPLY_FILE"

if ! check_source; then
  say "refused: the build would leave work out or take work in progress (see above); nothing changed"
  state refused "Not built: work is unmerged, uncommitted, or pending in WORK.txt. See ~/Library/Logs/agent-canvas-update.log."
  notify "Update refused: work is unmerged, uncommitted, or pending in WORK.txt. See ~/Library/Logs/agent-canvas-update.log."
  exit 1
fi

state building
built=$(tree) || { state failed "Could not read the build inputs. Nothing changed."; exit 1; }
if ! npm run package; then
  say "build failed; the app was left as it was"
  state failed "The build failed, so nothing changed."
  notify "The build failed, so nothing changed. See ~/Library/Logs/agent-canvas-update.log."
  exit 1
fi

if candidate=$(node scripts/update-target.ts); then
  target_field=",\"target\":$candidate"
else
  say "Could not record the staged archive. Installation will need separate verification."
fi
was_running=0
asked=0
if running; then
  was_running=1
  state waiting
  say "built; waiting for Agent canvas to finish its busy sessions (it quits by itself; Install now and Cancel are in the Sessions sidebar)"
  acked=0
  for (( i = 0; i < WAIT_SECONDS; i++ )); do
    running || break
    reply=$(cat "$REPLY_FILE" 2>/dev/null)
    if [[ $reply == cancel* ]]; then
      say "cancelled in the app; nothing installed"
      state cancelled
      exit 1
    fi
    [[ $reply == ack* ]] && acked=1
    if (( ! acked && ! asked && i >= ACK_SECONDS )); then
      asked=1
      say "no answer from the app (an older copy): asking it to quit, which waits for busy sessions"
      osascript -e 'quit app "Agent canvas"'
    fi
    sleep 1
  done
  if running; then
    say "sessions still busy after $(( WAIT_SECONDS / 60 )) min; update put off"
    state put-off "Sessions were still busy after $(( WAIT_SECONDS / 60 )) min, so the update was put off."
    # An older copy hid itself while it waited to quit: bring it back.
    (( asked )) && open -a "$APP"
    notify "Sessions were still busy after $(( WAIT_SECONDS / 60 )) min, so the update was put off. It is offered again in the Sessions sidebar."
    exit 1
  fi
fi

state installing
# The checkout may have moved on while the app finished its sessions: build again, so the copy
# installed is the tree as it is now.
if ! current=$(tree); then
  state failed "Could not recheck the build inputs. Nothing changed."
  (( was_running )) && open -a "$APP"
  exit 1
fi
if [[ $current != $built ]]; then
  say "the checkout changed while waiting; building again"
  if ! check_source || ! npm run package || ! rebuilt=$(tree) || [[ $rebuilt != $current ]]; then
    say "the rebuild failed or was refused; the old copy stays"
    state failed "The checkout changed while waiting and could not be built again, so nothing changed."
    notify "The update could not be built again, so nothing changed. See ~/Library/Logs/agent-canvas-update.log."
    (( was_running )) && open -a "$APP"
    exit 1
  fi
fi

if printf 'y\n' | npm run install-app -- --no-build; then
  say "installed"
  state done
else
  say "install failed"
  state failed "Installing failed; the old copy was reopened."
  notify "Installing failed. See ~/Library/Logs/agent-canvas-update.log."
fi

if (( was_running )); then
  open -a "$APP"
  say "reopened"
fi
say "=== update done"
