#!/bin/sh
# Applies every migration in order to a throwaway local Postgres 16 (stub of the live schema), then runs smoke.sql
# inside a rolled-back transaction. Never touches the live project.
# Usage: tests/sql/integration/run.sh <stub dir with stubs.sql, base_tables.sql, pre.sql> [port]
set -e
HERE=$(cd "$(dirname "$0")" && pwd); MIG="$HERE/../../../supabase/migrations"; STUB=${1:?stub dir}; PORT=${2:-55450}
BIN=/usr/lib/postgresql/16/bin; D=/tmp/cc-int-db
su postgres -c "$BIN/pg_ctl -D $D/data stop -m fast" >/dev/null 2>&1 || true
rm -rf $D && mkdir -p $D && chown postgres $D
su postgres -c "$BIN/initdb -D $D/data -A trust -U postgres >/dev/null && $BIN/pg_ctl -D $D/data -o '-p $PORT -k $D' -l $D/log start >/dev/null"
trap "su postgres -c \"$BIN/pg_ctl -D $D/data stop -m fast >/dev/null\" || true" EXIT
sleep 2
P="psql -h $D -p $PORT -U postgres -v ON_ERROR_STOP=1 -q"
$P -c "create database t" >/dev/null
for f in "$STUB/stubs.sql" "$STUB/base_tables.sql" "$STUB/pre.sql"; do $P -d t -f "$f" >/dev/null; done
for f in $(ls "$MIG"/*.sql | sort); do $P -d t -f "$f" >/dev/null 2>&1 || { echo "FAILED $(basename $f)"; $P -d t -f "$f" 2>&1 | grep ERROR | head -3; exit 1; }; done
echo "all migrations apply in order"
( echo "begin;"; cat "$HERE/../support.sql"; echo "rollback;" ) | $P -d t -At >/dev/null && echo "ok support: limits, ladder, privacy, log"
( echo "begin;"; cat "$HERE/smoke.sql"; echo "rollback;" ) | $P -d t -At
# Nightly job names must differ (each migration schedules its own job).
n=$(grep -ho "cron.schedule('[a-z-]*'" "$MIG"/*.sql | sort | uniq -d | wc -l); [ "$n" -eq 0 ] && echo "ok nightly job names are distinct" || { echo "FAIL duplicate cron job names"; exit 1; }
