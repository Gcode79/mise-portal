#!/usr/bin/env python3
# tests/invite-rpc-concurrent.py
#
# True multi-session concurrency test for public.accept_project_invite
# (migration 022). Ten threads hammer the same invite at once, each
# running the same read-pin -> RPC -> re-read-and-retry loop as
# acceptInvite() in src/lib/invites.js.
#
# Run (as the postgres OS user, from the repo root):
#   su postgres -c "python3 tests/invite-rpc-concurrent.py"
#
# It creates a scratch database, builds a minimal schema, applies
# migrations/022_accept_project_invite.sql, runs the contention test with
# real parallel transactions, asserts the outcome, and drops the database.
# Usage: invite-rpc-concurrent.py [migration-sql-path]

import sys
import threading
import uuid

import psycopg

DB_NAME = "mise_invite_concurrent"
CALLERS = 10
MAX_USES = 5
MAX_ATTEMPTS = 12  # generous: contention rounds converge, then losers see "full"


def main(migration_path):
    admin = psycopg.connect(dbname="postgres", autocommit=True)
    admin.execute(f"DROP DATABASE IF EXISTS {DB_NAME}")
    admin.execute(f"CREATE DATABASE {DB_NAME}")
    admin.close()

    conn = psycopg.connect(dbname=DB_NAME, autocommit=True)
    conn.execute("CREATE EXTENSION IF NOT EXISTS pgcrypto")
    conn.execute("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') "
                 "THEN CREATE ROLE service_role NOLOGIN; END IF; END $$")
    conn.execute("CREATE TABLE projects (id uuid PRIMARY KEY, agency_id uuid)")
    conn.execute("CREATE TABLE users (id uuid PRIMARY KEY)")
    conn.execute(
        """CREATE TABLE project_invites (
               id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
               project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
               token_hash text NOT NULL UNIQUE,
               expires_at timestamptz NOT NULL,
               revoked_at timestamptz,
               max_uses integer NOT NULL DEFAULT 5,
               uses integer NOT NULL DEFAULT 0,
               created_by uuid REFERENCES users (id) ON DELETE SET NULL,
               created_at timestamptz NOT NULL DEFAULT now())"""
    )
    conn.execute(
        """CREATE TABLE project_members (
               project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
               user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
               email text,
               joined_at timestamptz NOT NULL DEFAULT now(),
               PRIMARY KEY (project_id, user_id))"""
    )
    with open(migration_path) as f:
        conn.execute(f.read())

    project_id = uuid.uuid4()
    agency_id = uuid.uuid4()
    conn.execute("INSERT INTO projects (id, agency_id) VALUES (%s, %s)", (project_id, agency_id))
    user_ids = [uuid.uuid4() for _ in range(CALLERS)]
    conn.execute("INSERT INTO users (id) SELECT * FROM UNNEST(%s::uuid[])", (user_ids,))
    invite_id = conn.execute(
        """INSERT INTO project_invites (project_id, token_hash, expires_at, max_uses, uses)
           VALUES (%s, 'hash-concurrent', now() + interval '1 hour', %s, 0) RETURNING id""",
        (project_id, MAX_USES),
    ).fetchone()[0]
    conn.close()

    barrier = threading.Barrier(CALLERS)
    results = {}
    errors = []

    def caller(i):
        c = psycopg.connect(dbname=DB_NAME, autocommit=True)
        uid = user_ids[i]
        try:
            barrier.wait(timeout=30)  # line everyone up for maximum contention
            for _ in range(MAX_ATTEMPTS):
                uses = c.execute(
                    "SELECT uses, max_uses, revoked_at, expires_at FROM project_invites WHERE id = %s",
                    (invite_id,),
                ).fetchone()
                cur_uses, max_uses, revoked_at, expires_at = uses
                try:
                    row = c.execute(
                        "SELECT joined, already_member FROM accept_project_invite(%s,%s,%s,%s,%s)",
                        (invite_id, project_id, uid, f"u{i}@example.com", cur_uses),
                    ).fetchone()
                    results[i] = "joined" if row[0] else "already_member"
                    return
                except psycopg.Error as e:
                    if "invite_not_usable" not in str(e):
                        results[i] = f"unexpected-error: {e}"
                        return
                    # Pin miss or dead row: mirror the JS — re-check usability.
                    if not (revoked_at is None and cur_uses < max_uses):
                        results[i] = "rejected-full"
                        return
                    # else: transient contention, loop and re-pin
            results[i] = "gave-up"
        except Exception as e:  # noqa: BLE001 — report, don't hang the join
            errors.append(f"caller {i}: {e!r}")
            results[i] = "thread-error"
        finally:
            c.close()

    threads = [threading.Thread(target=caller, args=(i,)) for i in range(CALLERS)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=120)

    check = psycopg.connect(dbname=DB_NAME, autocommit=True)
    final_uses = check.execute("SELECT uses FROM project_invites WHERE id = %s", (invite_id,)).fetchone()[0]
    member_count = check.execute(
        "SELECT count(*) FROM project_members WHERE project_id = %s", (project_id,)
    ).fetchone()[0]
    orphan_count = check.execute(
        """SELECT count(*) FROM project_members m
           WHERE m.project_id = %s AND NOT EXISTS
             (SELECT 1 FROM project_invites i WHERE i.id = %s AND i.uses > 0)""",
        (project_id, invite_id),
    ).fetchone()[0]
    check.close()

    joined = sum(1 for r in results.values() if r == "joined")
    rejected = sum(1 for r in results.values() if r == "rejected-full")
    print(f"callers={CALLERS} max_uses={MAX_USES}")
    print(f"joined={joined} rejected-full={rejected} final_uses={final_uses} members={member_count}")
    for i in sorted(results):
        print(f"  caller {i}: {results[i]}")
    for e in errors:
        print(f"  ERROR: {e}")

    failures = []
    if errors:
        failures.append(f"thread errors: {errors}")
    if joined != MAX_USES:
        failures.append(f"joined={joined}, expected exactly {MAX_USES}")
    if rejected != CALLERS - MAX_USES:
        failures.append(f"rejected-full={rejected}, expected {CALLERS - MAX_USES}")
    if final_uses != MAX_USES:
        failures.append(f"final uses={final_uses}, expected {MAX_USES} (capacity overshoot!)")
    if member_count != MAX_USES:
        failures.append(f"member rows={member_count}, expected {MAX_USES}")
    if orphan_count != 0:
        failures.append(f"{orphan_count} orphan member rows (rolled-back inserts leaked!)")

    admin = psycopg.connect(dbname="postgres", autocommit=True)
    admin.execute(f"DROP DATABASE IF EXISTS {DB_NAME}")
    admin.close()

    if failures:
        print("CONCURRENCY TEST FAILED:")
        for f_ in failures:
            print(f"  - {f_}")
        sys.exit(1)
    print("CONCURRENCY TEST PASSED: 10 racers, exactly 5 joined, no overshoot, no orphans")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "migrations/022_accept_project_invite.sql")
