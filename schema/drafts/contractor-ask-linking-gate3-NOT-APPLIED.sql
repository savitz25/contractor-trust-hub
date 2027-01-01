-- =============================================================================
-- contractor-ask-linking-gate3-NOT-APPLIED.sql
-- Pre-Linking Gate 3: tombstone-preserving deletion for linked Contractor accounts.
-- STATUS: NOT APPLIED. Contractor draft adapted 2027-01-01 by CoS from the applied Lender Gate 3 draft 08732032. Do not execute against production or any shared database.
-- Requires the identity draft contractor-ask-linking-identity-NOT-APPLIED.sql to be
-- applied first, by an explicit Founder GO. This file does not apply it.
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Refuse to continue unless the specialist-identity foreign key is still RESTRICT.
-- Postgres confdeltype 'r' is ON DELETE RESTRICT. 'c' is CASCADE and is rejected.
DO $gate3_fk_restrict$
DECLARE
  v_action "char";
BEGIN
  SELECT c.confdeltype INTO v_action
  FROM pg_constraint c
  JOIN pg_class rel ON rel.oid = c.conrelid
  JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
  WHERE nsp.nspname = 'public'
    AND rel.relname = 'consumer_identity_links'
    AND c.contype = 'f'
    AND c.conname = 'consumer_identity_links_contractor_user_id_fkey';
  IF v_action IS DISTINCT FROM 'r' THEN
    RAISE EXCEPTION 'identity_fk_restrict_required';
  END IF;
END
$gate3_fk_restrict$;

CREATE TABLE IF NOT EXISTS public.consumer_identity_tombstones (
  ask_sub text NOT NULL,
  ask_sub_key text GENERATED ALWAYS AS (pg_catalog.lower(pg_catalog.btrim(ask_sub))) STORED NOT NULL,
  former_contractor_user_id uuid NOT NULL,
  method text NOT NULL,
  linked_at timestamptz NOT NULL,
  revoked_at timestamptz NOT NULL,
  deleted_at timestamptz NOT NULL,
  session_generation bigint NOT NULL,
  reason text NOT NULL,
  assertion_jtis text[] NOT NULL DEFAULT '{}',
  CONSTRAINT consumer_identity_tombstones_pkey PRIMARY KEY (ask_sub),
  CONSTRAINT consumer_identity_tombstones_ask_sub_key_key UNIQUE (ask_sub_key),
  CONSTRAINT consumer_identity_tombstones_former_user_key UNIQUE (former_contractor_user_id),
  CONSTRAINT consumer_identity_tombstones_method_check CHECK (
    method IN ('verified_ownership', 'new_specialist_account')
  ),
  CONSTRAINT consumer_identity_tombstones_reason_check CHECK (reason = 'account_deleted'),
  CONSTRAINT consumer_identity_tombstones_ask_sub_check CHECK (
    char_length(ask_sub) BETWEEN 1 AND 200
    AND position('@' IN ask_sub) = 0
    AND position(' ' IN ask_sub) = 0
  ),
  CONSTRAINT consumer_identity_tombstones_revoked_check CHECK (revoked_at >= linked_at),
  CONSTRAINT consumer_identity_tombstones_generation_check CHECK (session_generation >= 0)
);

CREATE TABLE IF NOT EXISTS public.consumer_identity_tombstone_assertions (
  jti text NOT NULL,
  jti_key text GENERATED ALWAYS AS (pg_catalog.lower(pg_catalog.btrim(jti))) STORED NOT NULL,
  ask_sub text NOT NULL,
  ask_sub_key text GENERATED ALWAYS AS (pg_catalog.lower(pg_catalog.btrim(ask_sub))) STORED NOT NULL,
  CONSTRAINT consumer_identity_tombstone_assertions_pkey PRIMARY KEY (jti),
  CONSTRAINT consumer_identity_tombstone_assertions_jti_key_key UNIQUE (jti_key),
  CONSTRAINT consumer_identity_tombstone_assertions_ask_sub_fkey
    FOREIGN KEY (ask_sub) REFERENCES public.consumer_identity_tombstones (ask_sub) ON DELETE RESTRICT,
  CONSTRAINT consumer_identity_tombstone_assertions_jti_check CHECK (
    char_length(jti) BETWEEN 1 AND 200
    AND position('@' IN jti) = 0
  )
);

ALTER TABLE public.consumer_identity_tombstones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consumer_identity_tombstones FORCE ROW LEVEL SECURITY;
ALTER TABLE public.consumer_identity_tombstone_assertions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consumer_identity_tombstone_assertions FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.consumer_identity_tombstones FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.consumer_identity_tombstone_assertions FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.mth_refuse_tombstoned_assertion()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $gate3_refuse_assertion$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.consumer_identity_tombstones existing
    WHERE existing.ask_sub_key = pg_catalog.lower(pg_catalog.btrim(NEW.ask_sub))
       OR EXISTS (
         SELECT 1
         FROM pg_catalog.unnest(existing.assertion_jtis) AS stored(jti)
         WHERE pg_catalog.lower(pg_catalog.btrim(stored.jti)) = pg_catalog.lower(pg_catalog.btrim(NEW.jti))
       )
  ) OR EXISTS (
    SELECT 1 FROM public.consumer_identity_tombstone_assertions existing
    WHERE existing.jti_key = pg_catalog.lower(pg_catalog.btrim(NEW.jti))
  ) THEN
    RAISE EXCEPTION 'identity_replay_refused';
  END IF;
  RETURN NEW;
END
$gate3_refuse_assertion$;

REVOKE ALL ON FUNCTION public.mth_refuse_tombstoned_assertion() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS consumed_assertions_refuse_tombstone ON public.consumed_assertions;
CREATE TRIGGER consumed_assertions_refuse_tombstone
  BEFORE INSERT OR UPDATE ON public.consumed_assertions
  FOR EACH ROW
  EXECUTE FUNCTION public.mth_refuse_tombstoned_assertion();

CREATE OR REPLACE FUNCTION public.mth_refuse_tombstoned_relink()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $gate3_refuse_relink$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.consumer_identity_tombstones existing
    WHERE existing.ask_sub_key = pg_catalog.lower(pg_catalog.btrim(NEW.ask_sub))
  ) THEN
    RAISE EXCEPTION 'LINK_REVOKED';
  END IF;
  RETURN NEW;
END
$gate3_refuse_relink$;

REVOKE ALL ON FUNCTION public.mth_refuse_tombstoned_relink() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS consumer_identity_links_refuse_tombstone ON public.consumer_identity_links;
CREATE TRIGGER consumer_identity_links_refuse_tombstone
  BEFORE INSERT OR UPDATE ON public.consumer_identity_links
  FOR EACH ROW
  EXECUTE FUNCTION public.mth_refuse_tombstoned_relink();

-- Same helper as the identity draft, plus a tombstone refusal. ON DELETE RESTRICT
-- on consumer_identity_links is unchanged.
-- G3-6. Identity draft already creates mth_internal. This block does not grant
-- authenticated or anon any privilege on auth.users or on this helper.
CREATE SCHEMA IF NOT EXISTS mth_internal;
REVOKE ALL ON SCHEMA mth_internal FROM PUBLIC;
GRANT USAGE ON SCHEMA mth_internal TO service_role;

CREATE OR REPLACE FUNCTION mth_internal.auth_user_exists(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, auth
AS $gate3_auth_user_exists$
  SELECT EXISTS (
    SELECT 1
    FROM auth.users AS u
    WHERE u.id = p_user_id
      AND u.deleted_at IS NULL
  );
$gate3_auth_user_exists$;

REVOKE ALL ON FUNCTION mth_internal.auth_user_exists(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION mth_internal.auth_user_exists(uuid) TO service_role;

-- Boolean only. Does not return a user id and does not write a link.
CREATE OR REPLACE FUNCTION mth_internal.auth_email_exists(p_email text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, auth
AS $gate4_auth_email_exists$
  SELECT CASE
    WHEN p_email IS NULL OR pg_catalog.length(pg_catalog.btrim(p_email)) = 0 THEN false
    ELSE EXISTS (
      SELECT 1
      FROM auth.users AS u
      WHERE u.deleted_at IS NULL
        AND u.email IS NOT NULL
        AND pg_catalog.lower(pg_catalog.btrim(u.email)) = pg_catalog.lower(pg_catalog.btrim(p_email))
    )
  END;
$gate4_auth_email_exists$;

REVOKE ALL ON FUNCTION mth_internal.auth_email_exists(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION mth_internal.auth_email_exists(text) TO service_role;

-- service_role RPC. mth_internal stays off the PostgREST schema list.
CREATE OR REPLACE FUNCTION public.mth_auth_email_exists(p_email text)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $gate4_auth_email_exists_public$
  SELECT mth_internal.auth_email_exists(p_email);
$gate4_auth_email_exists_public$;

REVOKE ALL ON FUNCTION public.mth_auth_email_exists(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mth_auth_email_exists(text) TO service_role;

CREATE OR REPLACE FUNCTION public.mth_link_new_specialist_account(
  p_ask_sub text,
  p_contractor_user_id uuid,
  p_now timestamptz
) RETURNS uuid
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $gate3_link$
DECLARE
  v_canonical uuid;
BEGIN
  IF p_contractor_user_id IS NULL THEN
    RAISE EXCEPTION 'contractor_user_missing';
  END IF;
  IF NOT mth_internal.auth_user_exists(p_contractor_user_id) THEN
    RAISE EXCEPTION 'contractor_user_not_found';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.consumer_identity_tombstones tombstone
    WHERE tombstone.ask_sub_key = pg_catalog.lower(pg_catalog.btrim(p_ask_sub))
  ) THEN
    RAISE EXCEPTION 'LINK_REVOKED';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.consumer_identity_links existing
    WHERE pg_catalog.lower(pg_catalog.btrim(existing.ask_sub)) = pg_catalog.lower(pg_catalog.btrim(p_ask_sub))
      AND existing.revoked_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'LINK_REVOKED';
  END IF;
  BEGIN
    INSERT INTO public.consumer_identity_links (
      ask_sub, contractor_user_id, method, linked_at, session_generation
    ) VALUES (
      p_ask_sub, p_contractor_user_id, 'new_specialist_account', p_now, 0
    )
    ON CONFLICT (ask_sub) DO NOTHING;
  EXCEPTION
    WHEN foreign_key_violation THEN
      RAISE EXCEPTION 'contractor_user_not_found'
        USING ERRCODE = '23503';
    WHEN unique_violation THEN
      RAISE EXCEPTION 'contractor_user_already_linked'
        USING ERRCODE = '23505';
  END;
  SELECT existing.contractor_user_id INTO v_canonical
  FROM public.consumer_identity_links existing
  WHERE existing.ask_sub = p_ask_sub;
  RETURN v_canonical;
END
$gate3_link$;

REVOKE ALL ON FUNCTION public.mth_link_new_specialist_account(text, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mth_link_new_specialist_account(text, uuid, timestamptz) TO service_role;

-- One transaction: prove RESTRICT, copy the link and jtis, delete assertions, delete the link.
-- Does not delete auth.users. The application calls auth.admin.deleteUser only after this returns.
CREATE OR REPLACE FUNCTION public.mth_tombstone_linked_identity(
  p_contractor_user_id uuid,
  p_now timestamptz
) RETURNS text
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $gate3_tombstone$
DECLARE
  v_action "char";
  v_ask_sub text;
  v_method text;
  v_linked_at timestamptz;
  v_revoked_at timestamptz;
  v_generation bigint;
  v_jtis text[];
  v_former uuid;
  v_stored_ask text;
BEGIN
  IF p_contractor_user_id IS NULL OR p_now IS NULL THEN
    RAISE EXCEPTION 'identity_link_delete_failed';
  END IF;
  SELECT c.confdeltype INTO v_action
  FROM pg_constraint c
  JOIN pg_class rel ON rel.oid = c.conrelid
  JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
  WHERE nsp.nspname = 'public'
    AND rel.relname = 'consumer_identity_links'
    AND c.contype = 'f'
    AND c.conname = 'consumer_identity_links_contractor_user_id_fkey';
  IF v_action IS DISTINCT FROM 'r' THEN
    RAISE EXCEPTION 'identity_fk_restrict_required';
  END IF;

  SELECT link.ask_sub, link.method, link.linked_at, link.revoked_at, link.session_generation
  INTO v_ask_sub, v_method, v_linked_at, v_revoked_at, v_generation
  FROM public.consumer_identity_links link
  WHERE link.contractor_user_id = p_contractor_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT coalesce(array_agg(assertion.jti ORDER BY assertion.jti), '{}'::text[])
  INTO v_jtis
  FROM public.consumed_assertions assertion
  WHERE pg_catalog.lower(pg_catalog.btrim(assertion.ask_sub)) = pg_catalog.lower(pg_catalog.btrim(v_ask_sub));

  SELECT tombstone.ask_sub, tombstone.former_contractor_user_id INTO v_stored_ask, v_former
  FROM public.consumer_identity_tombstones tombstone
  WHERE tombstone.ask_sub_key = pg_catalog.lower(pg_catalog.btrim(v_ask_sub))
  FOR UPDATE;
  IF FOUND AND v_former IS DISTINCT FROM p_contractor_user_id THEN
    RAISE EXCEPTION 'identity_tombstone_conflict';
  END IF;
  IF NOT FOUND THEN
    INSERT INTO public.consumer_identity_tombstones (
      ask_sub, former_contractor_user_id, method, linked_at, revoked_at, deleted_at,
      session_generation, reason, assertion_jtis
    ) VALUES (
      v_ask_sub, p_contractor_user_id, v_method, v_linked_at, coalesce(v_revoked_at, p_now), p_now,
      v_generation, 'account_deleted', v_jtis
    );
    v_stored_ask := v_ask_sub;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.consumer_identity_tombstone_assertions copied
    JOIN public.consumed_assertions assertion
      ON copied.jti_key = pg_catalog.lower(pg_catalog.btrim(assertion.jti))
    WHERE pg_catalog.lower(pg_catalog.btrim(assertion.ask_sub)) = pg_catalog.lower(pg_catalog.btrim(v_ask_sub))
      AND pg_catalog.lower(pg_catalog.btrim(copied.ask_sub)) IS DISTINCT FROM pg_catalog.lower(pg_catalog.btrim(v_ask_sub))
  ) THEN
    RAISE EXCEPTION 'identity_tombstone_conflict';
  END IF;

  INSERT INTO public.consumer_identity_tombstone_assertions (jti, ask_sub)
  SELECT assertion.jti, v_stored_ask
  FROM public.consumed_assertions assertion
  WHERE pg_catalog.lower(pg_catalog.btrim(assertion.ask_sub)) = pg_catalog.lower(pg_catalog.btrim(v_ask_sub))
    AND NOT EXISTS (
      SELECT 1
      FROM public.consumer_identity_tombstone_assertions existing
      WHERE existing.jti_key = pg_catalog.lower(pg_catalog.btrim(assertion.jti))
        AND pg_catalog.lower(pg_catalog.btrim(existing.ask_sub)) = pg_catalog.lower(pg_catalog.btrim(v_ask_sub))
    );

  DELETE FROM public.consumed_assertions
  WHERE pg_catalog.lower(pg_catalog.btrim(ask_sub)) = pg_catalog.lower(pg_catalog.btrim(v_ask_sub));
  DELETE FROM public.consumer_identity_links WHERE contractor_user_id = p_contractor_user_id;
  RETURN v_ask_sub;
END
$gate3_tombstone$;

REVOKE ALL ON FUNCTION public.mth_tombstone_linked_identity(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mth_tombstone_linked_identity(uuid, timestamptz) TO service_role;

COMMIT;
