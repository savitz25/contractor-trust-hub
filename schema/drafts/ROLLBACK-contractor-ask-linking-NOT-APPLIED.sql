-- =============================================================================
-- ROLLBACK-contractor-ask-linking-NOT-APPLIED.sql
-- Undo script for contractor-ask-linking-identity-NOT-APPLIED.sql and
-- contractor-ask-linking-gate3-NOT-APPLIED.sql.
-- STATUS: NOT APPLIED. Do not execute against production or any shared database.
--
-- HARD GUARD: this script is one explicit transaction. BEGIN starts it and
-- COMMIT ends it. The DO block aborts that transaction when any
-- consumer_identity_links, consumed_assertions, consumer_identity_tombstones,
-- or consumer_identity_tombstone_assertions row exists, including revoked links
-- and account-deletion tombstones. A RAISE EXCEPTION aborts the transaction
-- even when psql is not using ON_ERROR_STOP. Statements after the guard,
-- including DROP statements if they are uncommented, then fail until the
-- transaction ends, and COMMIT rolls the aborted transaction back.
-- Do not remove the BEGIN, the DO block, or the COMMIT.
-- Do not change consumer_identity_links(contractor_user_id) from ON DELETE RESTRICT
-- to ON DELETE CASCADE. A tombstone is not live link state that this script may
-- discard. Application counterpart: assertIdentityUndoAllowed in
-- the hub linking identity-undo-guard.ts.
--
-- The DROP statements below stay commented. They sit inside the transaction so
-- an uncommented DROP still cannot commit after the guard raises.
-- public.network_auth_handoffs is not required. If present, this script only
-- undoes FORCE RLS from the identity draft; it does not GRANT privileges back.
-- =============================================================================

-- First executable statement. Holds every later statement in one transaction.
BEGIN;

DO $identity_undo_guard$
DECLARE
  v_live bigint := 0;
  v_count bigint;
  v_rel text;
BEGIN
  FOREACH v_rel IN ARRAY ARRAY[
    'public.consumer_identity_links',
    'public.consumed_assertions',
    'public.consumer_identity_tombstones',
    'public.consumer_identity_tombstone_assertions'
  ]
  LOOP
    BEGIN
      EXECUTE format('SELECT count(*) FROM %s', v_rel) INTO v_count;
      v_live := v_live + coalesce(v_count, 0);
    EXCEPTION
      WHEN undefined_table THEN
        NULL;
    END;
  END LOOP;
  IF v_live > 0 THEN
    RAISE EXCEPTION 'identity_undo_aborted: live linked or revoked rows exist';
  END IF;
END
$identity_undo_guard$;

DO $rollback_network_auth_handoffs$
BEGIN
  IF to_regclass('public.network_auth_handoffs') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.network_auth_handoffs NO FORCE ROW LEVEL SECURITY';
  ELSE
    RAISE NOTICE 'public.network_auth_handoffs absent; skip FORCE RLS rollback';
  END IF;
END
$rollback_network_auth_handoffs$;

DO $rollback_my_contractor_workspaces_policy$
BEGIN
  IF to_regclass('public.my_contractor_workspaces') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS my_contractor_workspaces_owner_active ON public.my_contractor_workspaces';
    EXECUTE 'DROP POLICY IF EXISTS "Users manage own my_contractor workspace" ON public.my_contractor_workspaces';
    EXECUTE 'CREATE POLICY "Users manage own my_contractor workspace" ON public.my_contractor_workspaces FOR ALL TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id)';
  END IF;
END
$rollback_my_contractor_workspaces_policy$;

-- DROP TABLE IF EXISTS public.consumer_identity_tombstone_assertions;
-- DROP TABLE IF EXISTS public.consumed_assertions;
-- DROP TABLE IF EXISTS public.consumer_identity_tombstones;
-- DROP TABLE IF EXISTS public.consumer_identity_links;
-- DROP TABLE IF EXISTS public.mth_provision_leases;

COMMIT;
