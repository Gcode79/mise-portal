-- 022_accept_project_invite.sql
--
-- STATUS: NOT APPLIED — needs Joshua's explicit approval (remote DB write).
-- Do not apply until the zero-gap gate is met.
--
-- Atomic invite acceptance: claim a use AND insert the project_members row
-- in ONE PostgreSQL transaction.
--
-- Why this exists. acceptInvite() in src/lib/invites.js used to (1) claim a
-- use with a guarded UPDATE, (2) upsert the membership row, and (3) on
-- membership failure, release the claim with a guarded decrement. That is
-- compensation, not atomicity: a worker crash/OOM/deploy between (1) and
-- (2) left `uses` incremented with no member row and no release — a burned
-- use. At max_uses the legitimate invitee was then permanently locked out
-- with "This invite link is no longer valid" despite never joining, and no
-- reconciliation sweep existed to heal it.
--
-- This function does the idempotent member insert and the guarded capacity
-- claim in a single transaction. A crash at any point rolls back BOTH, so
-- there is no window in which a use is burned without its member row.
--
-- Ordering note: the member insert runs FIRST. If the capacity claim then
-- fails (pin miss, expiry, revocation, or genuinely exhausted), the whole
-- transaction — including the member row — rolls back. A member row without
-- a burned use would be harmless, but rolling back keeps the accounting
-- exact: nobody joins on a dead or full invite.
--
-- Contention: the claim pins uses to the caller's read value
-- (p_claimed_uses) and re-checks revoked_at/expiry/capacity inside the
-- transaction, so concurrent accepts can never overshoot max_uses. A pin
-- miss raises 'invite_not_usable'; the JS caller re-reads and retries once
-- before reporting the link invalid.
--
-- Idempotency: re-accepting as an existing member is a no-op returning
-- (false, true) and burns no capacity — enforced both by the JS pre-check
-- (fast path) and by ON CONFLICT DO NOTHING inside the transaction (race
-- path). INSERT ... ON CONFLICT DO NOTHING leaves FOUND=false on conflict
-- (documented PostgreSQL behavior), so the race branch is reliable.
--
-- Security: SECURITY DEFINER with a locked search_path, EXECUTE granted
-- only to service_role — the same convention as the 007 invoice RPCs and
-- the deny-all RLS tables (server code only, never anon/authenticated).

-- Accept an invite atomically.
-- Returns one row: (joined, already_member).
--   (true, false)   -> joined; one use burned.
--   (false, true)   -> already a member; nothing burned.
-- Raises 'invite_not_usable' when the claim cannot be taken (pin miss,
-- expired, revoked, or at capacity) — the caller maps this to the friendly
-- "link is no longer valid" message, retrying once on a pin miss.
create or replace function public.accept_project_invite(
	p_invite_id uuid,
	p_project_id uuid,
	p_user_id uuid,
	p_email text,
	p_claimed_uses integer
)
returns table (joined boolean, already_member boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
	v_dummy uuid;
begin
	-- 1. Idempotent member insert first: burns no capacity on its own.
	insert into public.project_members (project_id, user_id, email)
	values (p_project_id, p_user_id, p_email)
	on conflict (project_id, user_id) do nothing
	returning project_id into v_dummy;
	if not found then
		-- Already a member (won the race with a concurrent join, or the
		-- JS pre-check was bypassed): no-op, burn nothing.
		return query select false, true;
		return;
	end if;

	-- 2. Guarded capacity claim, same transaction. Pins uses to the
	-- caller's read value and re-checks revoked/expiry/capacity, so
	-- concurrent accepts cannot overshoot max_uses.
	update public.project_invites
	   set uses = uses + 1
	 where id = p_invite_id
	   and project_id = p_project_id
	   and uses = p_claimed_uses
	   and revoked_at is null
	   and (expires_at is null or expires_at > now())
	   and uses < max_uses;
	if not found then
		raise exception 'invite_not_usable';
	end if;

	return query select true, false;
end;
$$;

revoke all on function public.accept_project_invite(uuid, uuid, uuid, text, integer) from public;
grant execute on function public.accept_project_invite(uuid, uuid, uuid, text, integer) to service_role;
