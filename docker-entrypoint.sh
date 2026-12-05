#!/bin/sh
set -e

# shortcut: migrations run with the app's own database user, so that user needs DDL rights.
# Split into a deploy step with a migrations-only user when the managed database allows it (11.9).
if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  echo "applying migrations"
  npm run migrate -w @brewmez/api
fi

exec "$@"
