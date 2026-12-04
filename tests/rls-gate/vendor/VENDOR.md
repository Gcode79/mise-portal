# Vendored test tooling — provenance

## supabase_test_helpers (this directory)

- `supabase_test_helpers--0.0.6.sql`, `supabase_test_helpers.control`
- Source: the adopted reference clone of
  https://github.com/usebasejump/supabase-test-helpers at commit
  `d90a51f197d49f0a2af155462669cf1dc0218534` (the wave-1 adopted
  toolbox copy). License: MIT (see the clone's LICENSE.md).
- The SQL file is byte-identical to the clone's. One packaging repair
  was made to the control file only: upstream ships
  `default_version = 0.0.5` unquoted, which PostgreSQL's extension
  parser rejects (`syntax error ... near token ".5"`); the vendored
  copy quotes it (`'0.0.5'`). The harness installs version 0.0.6
  explicitly (`CREATE EXTENSION ... VERSION '0.0.6'`).
- The helpers are pure SQL (no module_pathname), so the harness can
  copy these two files into the database's extension directory —
  including inside the disposable CI container — and create the
  extension there. They exist only inside the gate database.

## pgTAP (not vendored)

pgTAP 1.3.2 is **not** vendored: its extension links a C library
(`module_pathname = '$libdir/pgtap'`), so SQL files alone cannot
install it. The harness uses the packaged build instead — Debian /
Ubuntu package `postgresql-16-pgtap` (1.3.2) on the database host, or
installed into the disposable `postgres:16` container from the PGDG
repository in `--docker` mode.
