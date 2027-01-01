import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const createSql = readFileSync(
  new URL("../../schema/drafts/create-my-contractor-workspaces-NOT-APPLIED.sql", import.meta.url),
  "utf8",
);
const generationSql = readFileSync(
  new URL(
    "../../schema/drafts/my-contractor-workspace-deletion-generation-v1-NOT-APPLIED.sql",
    import.meta.url,
  ),
  "utf8",
);

test("workspace draft forces RLS, denies anon, and keeps owner-only reads", () => {
  assert.match(createSql, /NOT APPLIED/);
  assert.match(createSql, /jhjztnisugdsuliriajp/);
  assert.match(createSql, /FORCE ROW LEVEL SECURITY/);
  assert.match(createSql, /REVOKE ALL ON TABLE public.my_contractor_workspaces FROM PUBLIC, anon, authenticated, service_role/);
  assert.match(createSql, /\(SELECT auth\.uid\(\)\) = user_id/);
  assert.doesNotMatch(createSql, /GRANT .* TO anon/);
});

test("workspace writes go through SECURITY DEFINER functions with a pinned search_path", () => {
  assert.match(generationSql, /REVOKE INSERT, UPDATE, DELETE ON TABLE public.my_contractor_workspaces FROM authenticated, anon/);
  assert.match(generationSql, /CREATE OR REPLACE FUNCTION public.contractor_save_workspace/);
  assert.match(generationSql, /CREATE OR REPLACE FUNCTION public.contractor_delete_workspace/);
  assert.match(generationSql, /CREATE OR REPLACE FUNCTION public.contractor_recreate_workspace/);
  assert.match(generationSql, /SECURITY DEFINER/);
  assert.equal((generationSql.match(/SET search_path = ''/g) ?? []).length, 3);
  assert.match(generationSql, /GRANT EXECUTE ON FUNCTION public.contractor_save_workspace\(jsonb, bigint\) TO authenticated/);
});
