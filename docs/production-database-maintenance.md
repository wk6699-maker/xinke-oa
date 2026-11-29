# OA Database Maintenance

Applied on 2026-11-17 to the OA host only. No application tables or business
records were migrated, deleted, or rewritten. MariaDB was not restarted.

## Backup

- Service: `xinke-oa-database-backup.service`
- Timer: `xinke-oa-database-backup.timer`, daily at 03:45 server time plus up to five minutes jitter.
- Script: `/usr/local/sbin/xinke-oa-database-backup`
- Destination: `/home/xinke-oa/backups/database/<UTC timestamp>/`
- Contents: transactional MariaDB dump, uploads archive, payload fingerprint and checksums.
- Permissions: root only. Completed backups older than 14 days expire.
- Failed backups remain incomplete for diagnosis; inspect and remove them manually when resolved.
- Failed runs retry after one minute, up to three starts within ten minutes.

The script compares payload hashes before and after backup, not version numbers:
the application may increment its version without changing payload content.
This guards against ordinary concurrent content changes but is not a transactional
snapshot spanning both SQL and filesystem attachments. Avoid editing attachments
during backup. Same-host copies do not protect against loss of the server.

First verified snapshot: `20261117T081335Z`. Restored into a temporary database,
checked with `CHECK TABLE`, compared payload SHA-256, and dropped the temporary
database. Archive checksums and archive readability passed. Actual application
attachment opening after restore was not tested.

## Monitoring

- Configuration: `/etc/mysql/mariadb.conf.d/70-xinke-oa-monitoring.cnf`
- Slow query threshold: one second for new connections.
- Log: `/var/lib/mariadb/xinke-oa-slow.log`
- Rotation: `/etc/logrotate.d/xinke-oa-slow`, daily or at 20 MB when logrotate runs,
  seven rotations. Uses copytruncate, which can lose a small amount of log data.
- Existing pooled connections inherit the threshold when reconnected; no forced
  application or database restart was performed.
- Verified logging with a controlled 1.05-second sleep query.

## Deferred

Binary logging remains disabled because enabling it requires a MariaDB restart.
Schedule a maintenance window before enabling it and testing point-in-time recovery.
Off-host backups and periodic full application restore drills remain necessary.
No table splitting, history purging, or buffer pool resizing was performed.
