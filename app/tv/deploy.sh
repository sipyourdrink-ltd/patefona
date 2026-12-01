#!/bin/sh
# Deploy Patefona TV playout to the TV origin host (env TV_SSH_HOST). Idempotent.
#   TV_SSH_HOST=user@host app/tv/deploy.sh               code + units + nginx; keeps the live playlist.json
#   TV_SSH_HOST=user@host app/tv/deploy.sh --playlist    also replace /srv/patefona-tv/playlist.json with app/tv/vps2/playlist.json
set -eu
HOST="${TV_SSH_HOST:?set TV_SSH_HOST to the SSH target for the TV origin}"
HERE=$(cd "$(dirname "$0")" && pwd)
ssh "$HOST" install -d -m 755 /srv/patefona-tv/stage
scp -q -r "$HERE"/vps2/bin "$HERE"/vps2/systemd "$HERE"/vps2/nginx "$HERE"/vps2/playlist.json "$HERE"/vps2/install.sh "$HOST":/srv/patefona-tv/stage/
ssh "$HOST" sh /srv/patefona-tv/stage/install.sh "${1:-}"
