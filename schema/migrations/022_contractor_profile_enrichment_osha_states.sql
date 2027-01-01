-- CON-OSHA-002-PUBLICATION-ALLOWLIST-R2
-- Offline artifact. Do not apply this file from a deploy or from this patch.
-- An operator applies it before the reader that selects osha_states is promoted.
-- Existing rows receive an empty osha_states array, so a cached osha signal is
-- refused until an authorized refresh records the states that produced it.
--
-- Rollback: schema/rollback/022_contractor_profile_enrichment_osha_states.sql

ALTER TABLE contractor_profile_enrichment
  ADD COLUMN IF NOT EXISTS osha_states TEXT[] NOT NULL DEFAULT ARRAY[]::text[];

COMMENT ON COLUMN contractor_profile_enrichment.osha_states IS
  'OSHA states that produced the osha enrichment signal at refresh time. Profile robots and the sitemap intersect this list with the code allow-list and CON_OSHA_PROFILE_STATES. An empty list refuses the osha signal.';
