#!/usr/bin/env bash
set -euo pipefail

# Load .env if present
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
if [ -f "$PROJECT_DIR/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  source "$PROJECT_DIR/.env"
  set +a
fi

: "${DATABASE_URL:?DATABASE_URL must be set in environment or .env}"
BACKUP_DIR="${BACKUP_DIR:-$PROJECT_DIR/backups}"
BACKUP_KEEP_DAYS="${BACKUP_KEEP_DAYS:-30}"

mkdir -p "$BACKUP_DIR"

TIMESTAMP="$(TZ=Asia/Kathmandu date +%Y-%m-%d_%H-%M-%S)"
OUT_FILE="$BACKUP_DIR/aaila_station_${TIMESTAMP}.sql.gz"

# Strip Prisma-specific ?schema=... query param so pg_dump accepts the URL
CLEAN_DB_URL="${DATABASE_URL%%\?*}"

if command -v pg_dump >/dev/null 2>&1; then
  pg_dump "$CLEAN_DB_URL" | gzip > "$OUT_FILE"
elif command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' | grep -qE '^aaila-station-db$|^aaila-postgres$'; then
  CONTAINER="$(docker ps --format '{{.Names}}' | grep -E '^aaila-station-db$|^aaila-postgres$' | head -n1)"
  docker exec "$CONTAINER" pg_dump -U "${POSTGRES_USER:-aaila}" "${POSTGRES_DB:-aaila_station}" | gzip > "$OUT_FILE"
else
  echo "Error: pg_dump not found and no running aaila PostgreSQL container detected." >&2
  exit 1
fi

# Delete backups older than BACKUP_KEEP_DAYS
find "$BACKUP_DIR" -name 'aaila_station_*.sql.gz' -type f -mtime +"$BACKUP_KEEP_DAYS" -delete

echo "Backup saved: $OUT_FILE"
