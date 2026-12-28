#!/usr/bin/env bash
# Takes the page tokens out of a restored copy. Knows a copy by its own number, from the list that restore.sh
# writes on this computer: a database that restore.sh didn't fill can't be on it. See make-safe.sql.
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

[ -n "${PGPASSWORD:-}" ] || ask_connection "المشروع التجريبي، مش الإنتاج"
connect
ID="$(cluster)"
! listed "$SOURCES" "$ID" || die "دي قاعدة اتاخدت منها نسخة: دي الإنتاج. وقفنا، ومفيش حاجة اتغيرت."
listed "$COPIES" "$ID" || die "القاعدة دي مش في قايمة النسخ ($COPIES). restore.sh بس هو اللي بيضيف فيها. مفيش حاجة اتغيرت."
[ "$(awk -v id="$ID" '$1 == id { print $2 }' "$COPIES")" = "$(project)" ] || die "العنوان مش هو اللي اتسجل وقت الاستعادة. مفيش حاجة اتغيرت."
psql -qAt -v copy_id="$ID" -f "$HERE/make-safe.sql"
