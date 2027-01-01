-- NOT APPLIED. Requires Founder GO.
-- Target: Contractor Trust Hub production, Supabase jhjztnisugdsuliriajp.
-- Adapted by CoS 2027-01-01 from the Lender workspace draft. Base: care-trust-hub main (see REPORT.md).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $create_contractor_workspace$
BEGIN
  IF to_regclass('public.my_contractor_workspaces') IS NOT NULL THEN
    RAISE EXCEPTION 'public.my_contractor_workspaces already exists; no changes made';
  END IF;

  CREATE TABLE public.my_contractor_workspaces (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    payload jsonb NOT NULL DEFAULT '{}'::jsonb,
    client_updated_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    created_at timestamptz NOT NULL DEFAULT now()
  );

  CREATE INDEX idx_my_contractor_workspaces_client_updated
    ON public.my_contractor_workspaces (client_updated_at DESC);

  ALTER TABLE public.my_contractor_workspaces ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.my_contractor_workspaces FORCE ROW LEVEL SECURITY;

  REVOKE ALL ON TABLE public.my_contractor_workspaces FROM PUBLIC, anon, authenticated, service_role;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.my_contractor_workspaces TO authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.my_contractor_workspaces TO service_role;

  IF to_regprocedure('mth_internal.mth_session_is_active()') IS NOT NULL THEN
    CREATE POLICY my_contractor_workspaces_owner_active
      ON public.my_contractor_workspaces
      FOR ALL TO authenticated
      USING ((SELECT auth.uid()) = user_id AND (SELECT mth_internal.mth_session_is_active()))
      WITH CHECK ((SELECT auth.uid()) = user_id AND (SELECT mth_internal.mth_session_is_active()));
  ELSIF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'mth_internal')
     OR to_regclass('public.consumer_identity_links') IS NOT NULL THEN
    RAISE EXCEPTION 'Linking state exists without the expected session check; no changes made';
  ELSE
    CREATE POLICY "Users manage own my_contractor workspace"
      ON public.my_contractor_workspaces
      FOR ALL TO authenticated
      USING ((SELECT auth.uid()) = user_id)
      WITH CHECK ((SELECT auth.uid()) = user_id);
  END IF;

  IF NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid = 'public.my_contractor_workspaces'::regclass)
     OR has_table_privilege('anon', 'public.my_contractor_workspaces', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     OR has_table_privilege('authenticated', 'public.my_contractor_workspaces', 'TRUNCATE,REFERENCES,TRIGGER')
     OR (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'my_contractor_workspaces') <> 1 THEN
    RAISE EXCEPTION 'Workspace security verification failed';
  END IF;
END
$create_contractor_workspace$;

NOTIFY pgrst, 'reload schema';
COMMIT;
