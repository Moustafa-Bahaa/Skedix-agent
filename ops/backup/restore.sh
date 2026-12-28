#!/usr/bin/env bash
# Restores a backup into an EMPTY, separate Supabase project, and compares it with what was backed up.
#   ops/backup/restore.sh ~/Skedix-Backups/skedix-....tar.enc
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

FILE="${1:-}"; [ -f "$FILE" ] || die "اكتب مسار ملف النسخة"
SUM="${FILE%.tar.enc}.sha256"
[ -f "$SUM" ] && [ "$(cat "$SUM")" = "$(sha "$FILE")" ] || die "الملف مش مطابق لبصمته"
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
[ -n "${BACKUP_PASSPHRASE:-}" ] || { read -r -s -p "كلمة سر النسخة: " BACKUP_PASSPHRASE </dev/tty; echo; }
export BACKUP_PASSPHRASE
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:BACKUP_PASSPHRASE -in "$FILE" 2>/dev/null | tar -C "$WORK" -xf - 2>/dev/null || die "كلمة السر غلط، أو الملف تالف"

[ -n "${PGPASSWORD:-}" ] || ask_connection "المشروع المنفصل، مش الإنتاج"
connect
# Two locks on the door: not where the backup came from, and nothing there yet.
[ "$(project)" != "$(cat "$WORK/source.txt")" ] || die "دي نفس القاعدة اللي النسخة اتاخدت منها. الاستعادة على مشروع منفصل بس."
ID="$(cluster)"; FROM="$(cat "$WORK/cluster.txt" 2>/dev/null || true)" # not in a backup from before 28 December 2026
[ "$ID" != "$FROM" ] && ! listed "$SOURCES" "$ID" || die "دي القاعدة اللي بتتاخد منها النسخ، حتى لو العنوان مختلف. الاستعادة على مشروع منفصل بس."
[ "$(psql -qAt -c "select (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r','p','v','m')) + (select count(*) from auth.users)")" = 0 ] || die "المشروع ده مش فاضي. الاستعادة على مشروع جديد بس."

# The schema itself and Supabase's own default grants are there already, and aren't ours to change.
pg_restore --list "$WORK/public.dump" | grep -vE ' (SCHEMA - public|COMMENT - SCHEMA public|ACL - SCHEMA public|DEFAULT ACL) ' > "$WORK/list.txt"
grep -E ' DEFAULT ACL public DEFAULT PRIVILEGES FOR [A-Z]+ postgres$' <(pg_restore --list "$WORK/public.dump") > "$WORK/defaults.txt" || true
# A new project hands out rights on every new table and function by itself. Off while restoring, so
# that each gets exactly the rights in the backup; then back to how they were in the source.
defaults() { psql -q -v ON_ERROR_STOP=1 -c "alter default privileges in schema public $1 on tables $2 anon, authenticated, service_role; alter default privileges in schema public $1 on functions $2 anon, authenticated, service_role; alter default privileges in schema public $1 on sequences $2 anon, authenticated, service_role"; }
say "بستعيد المستخدمين، وبعدهم جداولنا"
defaults "revoke all" from
pg_restore --data-only --no-owner --single-transaction --exit-on-error --dbname="$PGDATABASE" "$WORK/auth.dump"
pg_restore --no-owner --use-list="$WORK/list.txt" --single-transaction --exit-on-error --dbname="$PGDATABASE" "$WORK/public.dump"
[ ! -s "$WORK/defaults.txt" ] || pg_restore --use-list="$WORK/defaults.txt" --exit-on-error --dbname="$PGDATABASE" "$WORK/public.dump"

fingerprint "$WORK/restored.txt"
if diff <(grep -v '^info\.' "$WORK/fingerprint.txt") <(grep -v '^info\.' "$WORK/restored.txt") > "$WORK/diff.txt"; then
  echo "✓ مطابقة: $(grep -vc '^info\.' "$WORK/restored.txt") فحص"
  grep -E '^(tables|columns|indexes|constraints|functions|triggers|rls|auth|rows\.(conversations|messages|drafts|channels|workspaces))' "$WORK/restored.txt" | cut -d'|' -f1,2 | sed 's/^/  /'
else
  cat "$WORK/diff.txt"; die "الاستعادة مش مطابقة (< النسخة، > المستعاد)"
fi
# From here on it is known as a copy: in itself, by its own number, and on this computer. make-safe.sh asks for both.
psql -q -v ON_ERROR_STOP=1 -v id="$ID" -v from="$FROM" <<'SQL'
create schema skedix_copy;
revoke all on schema skedix_copy from public;
create table skedix_copy.identity (copy_id text not null, source_id text, restored_at timestamptz not null default now());
insert into skedix_copy.identity (copy_id, source_id) values (:'id', nullif(:'from', ''));
SQL
list "$COPIES" "$ID $(project)"
echo "دلوقتي، وقبل ما تشغّل التطبيق عليها: ops/backup/make-safe.sh"
