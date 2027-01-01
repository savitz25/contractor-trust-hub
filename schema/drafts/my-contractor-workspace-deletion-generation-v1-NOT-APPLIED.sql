-- NOT APPLIED. Requires Founder GO.
-- Target: Contractor Trust Hub production, Supabase jhjztnisugdsuliriajp.
-- Separate from create-my-contractor-workspaces-NOT-APPLIED.sql.
-- Database enforcement: authenticated and anon cannot write the table directly.
-- Writes go only through SECURITY DEFINER RPCs.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $deletion_generation_v1$
BEGIN
  IF to_regclass('public.my_contractor_workspaces') IS NULL THEN
    RAISE EXCEPTION 'public.my_contractor_workspaces is missing; no changes made';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'my_contractor_workspaces'
      AND column_name = 'deletion_generation'
  ) THEN
    RAISE EXCEPTION 'deletion_generation already exists; no changes made';
  END IF;

  ALTER TABLE public.my_contractor_workspaces
    ADD COLUMN deletion_generation bigint NOT NULL DEFAULT 0,
    ADD COLUMN deleted_at timestamptz;

  REVOKE INSERT, UPDATE, DELETE ON TABLE public.my_contractor_workspaces FROM authenticated, anon;
END
$deletion_generation_v1$;

CREATE OR REPLACE FUNCTION public.contractor_save_workspace(
  p_payload jsonb,
  p_expected_generation bigint
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  uid uuid := auth.uid();
  written public.my_contractor_workspaces%ROWTYPE;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'payload rejected';
  END IF;
  IF COALESCE((p_payload ->> 'deleted')::boolean, false) THEN
    RAISE EXCEPTION 'payload rejected';
  END IF;

  INSERT INTO public.my_contractor_workspaces (
    user_id, payload, client_updated_at, updated_at, deletion_generation, deleted_at
  ) VALUES (
    uid, p_payload, now(), now(), 0, NULL
  )
  ON CONFLICT (user_id) DO UPDATE
    SET payload = EXCLUDED.payload,
        client_updated_at = now(),
        updated_at = now()
    WHERE public.my_contractor_workspaces.user_id = uid
      AND public.my_contractor_workspaces.deletion_generation = p_expected_generation
      AND public.my_contractor_workspaces.deleted_at IS NULL
  RETURNING * INTO written;

  IF written.user_id IS NULL THEN
    SELECT * INTO written
    FROM public.my_contractor_workspaces
    WHERE public.my_contractor_workspaces.user_id = uid;
    RETURN jsonb_build_object(
      'accepted', false,
      'deletion_generation', written.deletion_generation,
      'deleted_at', written.deleted_at
    );
  END IF;

  RETURN jsonb_build_object(
    'accepted', true,
    'deletion_generation', written.deletion_generation,
    'deleted_at', written.deleted_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.contractor_delete_workspace()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  uid uuid := auth.uid();
  written public.my_contractor_workspaces%ROWTYPE;
  stamp timestamptz := now();
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  INSERT INTO public.my_contractor_workspaces (
    user_id, payload, client_updated_at, updated_at, deletion_generation, deleted_at
  ) VALUES (
    uid, '{}'::jsonb, stamp, stamp, 1, stamp
  )
  ON CONFLICT (user_id) DO UPDATE
    SET deletion_generation = public.my_contractor_workspaces.deletion_generation + 1,
        deleted_at = stamp,
        payload = '{}'::jsonb,
        client_updated_at = stamp,
        updated_at = stamp
    WHERE public.my_contractor_workspaces.user_id = uid
  RETURNING * INTO written;

  RETURN jsonb_build_object(
    'accepted', true,
    'deletion_generation', written.deletion_generation,
    'deleted_at', written.deleted_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.contractor_recreate_workspace(
  p_payload jsonb,
  p_expected_generation bigint
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  uid uuid := auth.uid();
  written public.my_contractor_workspaces%ROWTYPE;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'payload rejected';
  END IF;
  IF COALESCE((p_payload ->> 'deleted')::boolean, false) THEN
    RAISE EXCEPTION 'payload rejected';
  END IF;

  UPDATE public.my_contractor_workspaces
    SET payload = p_payload,
        deleted_at = NULL,
        client_updated_at = now(),
        updated_at = now()
    WHERE public.my_contractor_workspaces.user_id = uid
      AND public.my_contractor_workspaces.deletion_generation = p_expected_generation
      AND public.my_contractor_workspaces.deleted_at IS NOT NULL
  RETURNING * INTO written;

  IF written.user_id IS NULL THEN
    SELECT * INTO written
    FROM public.my_contractor_workspaces
    WHERE public.my_contractor_workspaces.user_id = uid;
    RETURN jsonb_build_object(
      'accepted', false,
      'deletion_generation', written.deletion_generation,
      'deleted_at', written.deleted_at
    );
  END IF;

  RETURN jsonb_build_object(
    'accepted', true,
    'deletion_generation', written.deletion_generation,
    'deleted_at', written.deleted_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.contractor_save_workspace(jsonb, bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.contractor_delete_workspace() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.contractor_recreate_workspace(jsonb, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contractor_save_workspace(jsonb, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.contractor_delete_workspace() TO authenticated;
GRANT EXECUTE ON FUNCTION public.contractor_recreate_workspace(jsonb, bigint) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
