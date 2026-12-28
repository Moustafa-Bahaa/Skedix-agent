#!/usr/bin/env bash
# Takes a full, encrypted backup of the database. Only reads from it.
#   ops/backup/backup.sh [folder outside the project]
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

OUT="${1:-$HOME/Skedix-Backups}"
mkdir -p "$OUT"; OUT="$(cd "$OUT" && pwd)"
! git -C "$OUT" rev-parse --is-inside-work-tree >/dev/null 2>&1 || die "$OUT جوه مشروع git. اختار مكان بره."
[ -n "${PGPASSWORD:-}" ] || ask_connection "المصدر"
connect
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT

say "بقرا بصمة القاعدة"
fingerprint "$WORK/before.txt"
say "بنسخ جداولنا"
pg_dump --format=custom --schema=public --no-owner --file="$WORK/public.dump"
say "بنسخ المستخدمين"
pg_dump --format=custom --data-only --table=auth.users --table=auth.identities --no-owner --file="$WORK/auth.dump"
fingerprint "$WORK/fingerprint.txt"
# Written to in between: the files and the fingerprint would not tell the same story.
diff <(grep -v '^info\.' "$WORK/before.txt") <(grep -v '^info\.' "$WORK/fingerprint.txt") >/dev/null || die "القاعدة اتكتب فيها أثناء النسخ. وقف التطبيق والجدولة وجرّب تاني."
rm "$WORK/before.txt"
project > "$WORK/source.txt"
cluster > "$WORK/cluster.txt"
list "$SOURCES" "$(cat "$WORK/cluster.txt")"
pg_restore --list "$WORK/public.dump" > /dev/null && pg_restore --list "$WORK/auth.dump" > /dev/null || die "ملف النسخة مش بيتقري"

NAME="skedix-$(date -u +%Y%m%d-%H%M%S)"
if [ -z "${BACKUP_PASSPHRASE:-}" ]; then
  read -r -s -p "كلمة سر للنسخة (12 حرف على الأقل، واحفظها في مدير كلمات السر): " BACKUP_PASSPHRASE </dev/tty; echo
  read -r -s -p "تاني: " AGAIN </dev/tty; echo
  [ "$BACKUP_PASSPHRASE" = "$AGAIN" ] || die "مش متطابقين"
fi
[ "${#BACKUP_PASSPHRASE}" -ge 12 ] || die "كلمة السر قصيرة"
export BACKUP_PASSPHRASE
tar -C "$WORK" -cf - public.dump auth.dump fingerprint.txt source.txt cluster.txt | openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass env:BACKUP_PASSPHRASE -out "$OUT/$NAME.tar.enc"
# It opens again with the same words, and holds the same bytes.
mkdir "$WORK/check"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:BACKUP_PASSPHRASE -in "$OUT/$NAME.tar.enc" | tar -C "$WORK/check" -xf -
for f in public.dump auth.dump fingerprint.txt source.txt cluster.txt; do cmp -s "$WORK/$f" "$WORK/check/$f" || die "النسخة المشفرة مش مطابقة"; done
sha "$OUT/$NAME.tar.enc" > "$OUT/$NAME.sha256"

grep '^info\.' "$WORK/fingerprint.txt" | sed 's/^info\./  /'
FILES="$(sed -n 's/^info\.storage\.files|//p' "$WORK/fingerprint.txt")"
[ "${FILES:-0}" = 0 ] || echo "⚠ فيه $FILES ملف في Supabase Storage، والنسخة دي مفيهاش الملفات نفسها. انسخهم لوحدهم."
say "اتعملت: $OUT/$NAME.tar.enc"
echo "دي لسه مش نسخة مضمونة لحد ما تتجرب استعادتها: ops/backup/restore.sh"
