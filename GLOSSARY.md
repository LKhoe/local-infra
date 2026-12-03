# Glossary

The words this repo's code and docs use for its own concepts. Architecture reviews name modules
after these.

**Project**: an app with its own isolated share of every shared service: its own Postgres role and
database, Redis ACL user and key prefix, S3 bucket and key, LLM key and metrics key, named after it
(`my_recipes` for roles and keys, `my-recipes` for containers, images and buckets). Created by
`scripts/new-project.sh`. On Container Health, a project is also one Docker Compose project.

**Resource**: one of the shared services a project can use (Postgres, Redis, S3, LLM, metrics, the
tunnel). A container uses a resource when it joins the resource's `localinfra_<service>` network.

**Provider**: the container that serves a resource (`localinfra-postgres` for Postgres, ...).

**Container Health**: the umbrelOS app in `localinfra-health/`: home-screen widgets and a status
page for the containers you run yourself (not the ones umbrelOS manages).

**App manifest**: an app's `localinfra.json`, next to its `package.json` in the image: the
integrations it has (sign-in providers, Alexa skill, outside APIs) for the Container Health page.
Written by the app, read and checked by `localinfra-health/src/manifest.mjs`.

**Backup status**: the JSON `backup/status.sh` writes after each backup run
(`/run/backup-status/<job>.json`, and `last_success.json` for a good one). Container Health reads
it to draw the Backups card; `backup/fixtures/` holds examples of it.

**Backup job**: one kind of nightly backup (`postgres`, `homeassistant`, `garage`), each with its
own folder of daily and monthly sets on the external drive.

**Drive marker**: the file (`.localinfra-backup-target`, `.localinfra-s3-target`) that proves a
path is really the external drive; containers refuse to write without it.
