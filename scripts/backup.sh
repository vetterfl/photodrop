#!/usr/bin/env bash
# Periodically copy the photo data to a backup location (e.g. a mounted USB drive).
# Append-only (no --delete): protects against accidental loss of the source.
# Usage: scripts/backup.sh <dest-dir> [interval_seconds]   (default interval 300)
#
# NOTE: this backs up <repo>/data — for the LOCAL/dev run only. The dockerized
# deploy keeps state in a named volume, not <repo>/data; use backup-docker.sh there.
set -euo pipefail

DEST="${1:?usage: backup.sh <dest-dir> [interval_seconds]}"
INTERVAL="${2:-300}"
SRC="$(cd "$(dirname "$0")/.." && pwd)/data"

mkdir -p "$DEST"
echo "Backing up $SRC -> $DEST every ${INTERVAL}s (Ctrl-C to stop)."
while true; do
  rsync -a "$SRC/" "$DEST/"
  echo "[$(date '+%H:%M:%S')] synced"
  sleep "$INTERVAL"
done
