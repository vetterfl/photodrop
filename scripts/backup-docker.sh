#!/usr/bin/env bash
# Back up the photodrop Docker data volume (photos + SQLite + Signal account) to
# a destination directory — e.g. a mounted USB drive during the party.
#
# The dockerized deploy keeps all state in a named volume (default
# "photodrop_photodrop-data"), NOT in <repo>/data, so the plain scripts/backup.sh
# does not apply. This snapshots the volume via a throwaway container (no rsync,
# no sudo, works even though the volume dir is root-owned) into timestamped
# .tgz archives, keeping the newest N. Append-only: never deletes the source.
#
# Usage:
#   scripts/backup-docker.sh <dest-dir> [interval_sec] [keep_n]
#     interval_sec  0 = one snapshot and exit; >0 = loop every N sec (default 300)
#     keep_n        how many snapshots to retain in <dest-dir> (default 24)
#   VOLUME=<name>   override the volume name (default photodrop_photodrop-data)
#
# Restore (daemon stopped):
#   docker run --rm -v photodrop_photodrop-data:/data -v "$PWD":/in alpine \
#     sh -c 'rm -rf /data/* && tar xzf /in/<snapshot>.tgz -C /data'
#
# Consistency: db.sqlite + -wal + -shm are archived together, so a snapshot taken
# while the daemon writes is crash-consistent — SQLite replays the WAL on restore.
set -euo pipefail

DEST="${1:?usage: backup-docker.sh <dest-dir> [interval_sec] [keep_n]}"
INTERVAL="${2:-300}"
KEEP="${3:-24}"
VOLUME="${VOLUME:-photodrop_photodrop-data}"

command -v docker >/dev/null || { echo "!! docker not found"; exit 1; }
docker volume inspect "$VOLUME" >/dev/null 2>&1 || { echo "!! volume '$VOLUME' not found"; exit 1; }
mkdir -p "$DEST"
DEST="$(cd "$DEST" && pwd)"   # absolute, for the container mount

snapshot() {
  local ts file
  ts="$(date +%Y%m%d-%H%M%S)"
  file="photodrop-data-${ts}.tgz"
  # :ro source so a snapshot can never mutate live data.
  docker run --rm -v "$VOLUME":/data:ro -v "$DEST":/out alpine \
    tar czf "/out/$file" -C /data .
  echo "[$(date '+%H:%M:%S')] wrote $DEST/$file ($(du -h "$DEST/$file" | cut -f1))"
  # Prune: keep the newest $KEEP, delete older ones.
  ls -1t "$DEST"/photodrop-data-*.tgz 2>/dev/null | tail -n +$((KEEP + 1)) | while read -r old; do
    rm -f -- "$old" && echo "  pruned $(basename "$old")"
  done
}

if [ "$INTERVAL" -eq 0 ]; then
  snapshot
  exit 0
fi

echo "Backing up volume '$VOLUME' -> $DEST every ${INTERVAL}s, keeping $KEEP (Ctrl-C to stop)."
while true; do
  snapshot
  sleep "$INTERVAL"
done
