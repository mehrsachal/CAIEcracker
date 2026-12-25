#!/bin/sh
# Runs the engine migrations (A01 to A05) against a throwaway local Postgres 16 with a stub of the live schema,
# then exercises every student and admin function. Needs postgres binaries; never touches the live project.
# Usage: tests/sql/engine/run.sh   (as root; uses /tmp/pgengine-test and port 55439)
set -e
HERE=$(cd "$(dirname "$0")" && pwd); MIG="$HERE/../../../supabase/migrations"
BIN=/usr/lib/postgresql/16/bin; D=/tmp/pgengine-test
rm -rf $D && mkdir -p $D && chown postgres $D
su postgres -c "$BIN/initdb -D $D/data -A trust -U postgres >/dev/null && $BIN/pg_ctl -D $D/data -o '-p 55439 -k $D' -l $D/log start >/dev/null"
trap "su postgres -c \"$BIN/pg_ctl -D $D/data stop -m fast >/dev/null\" || true" EXIT
sleep 2
P="psql -h $D -p 55439 -U postgres -v ON_ERROR_STOP=1 -q"
$P -c "create database t" >/dev/null
$P -d t -f "$HERE/stub.sql" >/dev/null
for f in "$MIG"/20261226_A0*.sql; do $P -d t -f "$f" >/dev/null 2>&1 || { echo "FAILED $f"; $P -d t -f "$f" 2>&1 | grep ERROR; exit 1; }; done
for f in "$MIG"/20261226_A0*.sql; do $P -d t -f "$f" >/dev/null 2>&1 || { echo "RERUN FAILED $f"; exit 1; }; done
echo "migrations apply twice"
$P -d t -f "$HERE/seed.sql" >/dev/null
$P -d t -At -f "$HERE/checks.sql"
