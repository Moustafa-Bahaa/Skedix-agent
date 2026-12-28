# Shared by backup.sh and restore.sh. Nothing secret is written to a file or shown, or passed where other programs can see it.
set -euo pipefail
umask 077
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
die() { echo "✗ $*" >&2; exit 1; }
say() { echo "• $*"; }

for tool in psql pg_dump pg_restore openssl tar; do command -v "$tool" >/dev/null || die "$tool مش موجود. على الماك: brew install libpq && export PATH=\"\$(brew --prefix libpq)/bin:\$PATH\""; done
MAJOR="$(pg_dump --version | sed -E 's/[^0-9]*([0-9]+).*/\1/')"
[ "$MAJOR" -ge 17 ] || die "pg_dump إصدار $MAJOR. القاعدة إصدار 17، فمحتاج 17 أو أحدث."
sha() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }

# Asks where to connect: Supabase > Connect > Session pooler. The password isn't shown, and stays in this process.
ask_connection() {
  read -r -p "Host ($1): " PGHOST </dev/tty
  read -r -p "User ($1، زي postgres.xxxx): " PGUSER </dev/tty
  read -r -s -p "Password ($1): " PGPASSWORD </dev/tty; echo
}
connect() {
  export PGHOST PGUSER PGPASSWORD PGPORT="${PGPORT:-5432}" PGDATABASE="${PGDATABASE:-postgres}" PGSSLMODE="${PGSSLMODE:-require}" PGCONNECT_TIMEOUT=20 PSQLRC=/dev/null
  [ "$PGPORT" != 6543 ] || die "البورت 6543 مينفعش للنسخ. استخدم Session pooler على 5432."
  psql -qAt -c "select 1" >/dev/null || die "مقدرتش أتصل بالقاعدة."
}
# Which project this is, to never mix up the source and the copy.
project() { echo "$PGUSER@$PGHOST:$PGPORT/$PGDATABASE" | openssl dgst -sha256 | sed 's/.*= *//' ; }
# The database's own number. Every Postgres cluster has one; it stays the same whatever address or password leads to it,
# and is not in a dump.
cluster() { psql -qAt -c "select system_identifier from pg_control_system()"; }
# Kept outside the project: the numbers of the databases backups were taken from, and of the copies restore.sh made.
LISTS="${SKEDIX_LISTS:-$HOME/.skedix}"; SOURCES="$LISTS/sources"; COPIES="$LISTS/copies"
listed() { [ -f "$1" ] && [ -n "$2" ] && cut -d' ' -f1 "$1" | grep -qxF "$2"; }
list() { mkdir -p "$LISTS"; listed "$1" "${2%% *}" || echo "$2" >> "$1"; }
fingerprint() { psql -q -f "$HERE/fingerprint.sql" > "$1"; }
