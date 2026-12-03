# Backup status fixtures

Examples of the files `backup/status.sh` writes, in its exact shape (field names, types, order).
Container Health reads these files from `localinfra-backup` to draw its Backups card;
`localinfra-health/test.mjs` checks it against these examples. Change them together with `status.sh`.

| File | What it stands for |
|---|---|
| `postgres-run-ok.json` | `/run/backup-status/postgres.json` after a good run (also `/backups/postgres/last_success.json`) |
| `postgres-run-failed.json` | `/run/backup-status/postgres.json` after a failed run (no set, no files) |
| `postgres-last-success` | `/backups/postgres/last_success`, the healthcheck stamp older images only write |

All three are from runs on 2026-12-03 (finished at 1796281232, 04:00:32 -03:00).
