#!/bin/sh
set -e

PUID=${PUID:-1000}
PGID=${PGID:-1000}

echo "[fankarr] Exécution en tant que UID=${PUID} GID=${PGID}"

DATA_DIR=${DATA_DIR:-/config}

# Attribuer le dossier de configuration à PUID:PGID
mkdir -p "$DATA_DIR"
chown -R "$PUID:$PGID" "$DATA_DIR"

exec gosu "$PUID:$PGID" node dist/server/index.js