-- Rollback for schema/migrations/022_contractor_profile_enrichment_osha_states.sql.
-- Offline artifact. Do not apply this file from a deploy or from this patch.

ALTER TABLE contractor_profile_enrichment
  DROP COLUMN IF EXISTS osha_states;
