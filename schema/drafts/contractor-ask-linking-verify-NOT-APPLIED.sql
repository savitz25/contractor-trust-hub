-- =============================================================================
-- contractor-ask-linking-verify-NOT-APPLIED.sql
-- Read-only verification for Contractor Ask linking identity + Gate 3 drafts.
-- STATUS: NOT APPLIED (read-only SELECTs only). Do not execute against production or any hosted database.
-- Does not write. Does not apply the identity or Gate 3 drafts.
-- =============================================================================

SELECT
  c.conname,
  c.confdeltype
FROM pg_constraint c
JOIN pg_class rel ON rel.oid = c.conrelid
JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
WHERE nsp.nspname = 'public'
  AND rel.relname = 'consumer_identity_links'
  AND c.contype = 'f'
  AND c.conname = 'consumer_identity_links_contractor_user_id_fkey';

SELECT to_regprocedure('public.mth_session_is_active()') AS public_session_helper;
SELECT to_regprocedure('mth_internal.mth_session_is_active()') AS internal_session_helper;
SELECT to_regprocedure('public.mth_tombstone_linked_identity(uuid, timestamptz)') AS tombstone_rpc;
SELECT to_regprocedure('public.mth_auth_email_exists(text)') AS email_exists_rpc;
SELECT to_regprocedure('public.mth_link_new_specialist_account(text, uuid, timestamptz)') AS link_rpc;
SELECT to_regprocedure('public.mth_revoke_contractor_sessions(uuid)') AS revoke_sessions_rpc;

SELECT
  pol.polname,
  cls.relname
FROM pg_policy pol
JOIN pg_class cls ON cls.oid = pol.polrelid
JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
WHERE nsp.nspname = 'public'
  AND cls.relname IN (
    'my_contractor_workspaces',
    'network_auth_handoffs'
  )
ORDER BY cls.relname, pol.polname;

SELECT
  table_name,
  grantee,
  privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name IN (
    'consumer_identity_links',
    'consumed_assertions',
    'mth_provision_leases',
    'consumer_identity_tombstones',
    'consumer_identity_tombstone_assertions',
    'my_contractor_workspaces',
    'network_auth_handoffs'
  )
  AND grantee IN ('anon', 'authenticated', 'PUBLIC')
ORDER BY table_name, grantee, privilege_type;
