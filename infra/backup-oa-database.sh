#!/usr/bin/env bash
set -euo pipefail
umask 077
root=/home/xinke-oa/backups/database
mkdir -p "$root"
exec 9>/run/lock/xinke-oa-backup.lock
flock -n 9 || exit 0
stamp=$(date -u +%Y%m%dT%H%M%SZ)
target="$root/$stamp"
mkdir "$target"
trap 'echo "OA backup failed; incomplete directory retained: $target" >&2' ERR
sql() { mariadb --batch --skip-column-names "$@"; }
before=$(sql xinke_oa -e 'SELECT SHA2(payload,256) FROM app_state WHERE id=1')
mariadb-dump --single-transaction --quick --routines --events --triggers --hex-blob xinke_oa | gzip > "$target/database.sql.gz"
tar -czf "$target/uploads.tar.gz" -C /home/xinke-oa/current uploads
after=$(sql xinke_oa -e 'SELECT SHA2(payload,256) FROM app_state WHERE id=1')
if [[ "$before" != "$after" ]]; then
  echo 'Business data changed during backup; retry while idle.' >&2
  exit 1
fi
gzip -t "$target/database.sql.gz"
tar -tzf "$target/uploads.tar.gz" >/dev/null
printf '%s\n' "$before" > "$target/state-fingerprint.tsv"
(cd "$target" && sha256sum database.sql.gz uploads.tar.gz state-fingerprint.tsv > SHA256SUMS)
touch "$target/COMPLETE"
# Only expire completed snapshots inside this dedicated backup directory.
find "$root" -mindepth 2 -maxdepth 2 -name COMPLETE -type f -mtime +14 -print0 |
while IFS= read -r -d '' marker; do
  folder=$(dirname "$marker")
  [[ "$folder" =~ ^/home/xinke-oa/backups/database/[0-9]{8}T[0-9]{6}Z$ ]] && rm -rf -- "$folder"
done
echo "Backup complete: $target"
