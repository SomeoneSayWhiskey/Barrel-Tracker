-- PROD_Feature 005 — restricted geo-eligibility store candidates
-- Owner-run only. This script creates a public RPC that returns active, open
-- release retailer candidates and their location fields, but never stock counts.
-- The existing private.oot_retailer_availability(uuid) remains the authority for
-- per-store remaining inventory, including reservations and commitments.

BEGIN;

CREATE OR REPLACE FUNCTION public.oot_geo_candidate_stores(p_barrel_ids uuid[])
RETURNS TABLE (
  store_name text,
  street_address text,
  suite_unit text,
  city text,
  state text,
  zip_code text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  -- Accept only a bounded list of unique, non-null barrel IDs. Invalid input
  -- returns no candidates, allowing the caller to fail open without a warning.
  IF p_barrel_ids IS NULL
     OR cardinality(p_barrel_ids) < 1
     OR cardinality(p_barrel_ids) > 8
     OR array_position(p_barrel_ids, NULL::uuid) IS NOT NULL
     OR cardinality(p_barrel_ids) <> (
          SELECT count(DISTINCT requested.barrel_id)::integer
          FROM unnest(p_barrel_ids) AS requested(barrel_id)
        )
  THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT DISTINCT
    r.name::text,
    d.street_address::text,
    d.suite_unit::text,
    d.city::text,
    d.state::text,
    d.zip_code::text
  FROM public.retailers AS r
  JOIN public.retailer_contact_details AS d
    ON d.retailer_id = r.id
  WHERE r.is_active IS TRUE
    AND NULLIF(btrim(d.street_address), '') IS NOT NULL
    AND NULLIF(btrim(d.city), '') IS NOT NULL
    AND NULLIF(btrim(d.state), '') IS NOT NULL
    AND NULLIF(btrim(d.zip_code), '') IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM unnest(p_barrel_ids) AS requested(barrel_id)
      JOIN public.barrels AS b
        ON b.id = requested.barrel_id
       AND b.status = 'active'
       AND b.oot_window_open <= statement_timestamp()
       AND b.oot_window_close > statement_timestamp()
      CROSS JOIN LATERAL private.oot_retailer_availability(b.id) AS remaining
      WHERE remaining.retailer_id = r.id
        AND remaining.available > 0
    )
  ORDER BY r.name::text
  LIMIT 8;
END;
$function$;

REVOKE ALL ON FUNCTION public.oot_geo_candidate_stores(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.oot_geo_candidate_stores(uuid[]) TO anon, authenticated;

COMMENT ON FUNCTION public.oot_geo_candidate_stores(uuid[])
IS 'PROD_Feature 005: returns only active retailer identities and address fields for currently open selected barrels where private.oot_retailer_availability reports positive remaining stock; never returns stock counts.';

-- Shared hard monthly API budget for the Vercel endpoint.
-- The Node endpoint passes 4900. The database independently clamps every
-- caller to 4900 and atomically claims one event before each Google request.
-- Month boundaries use Pacific time to align with Google's monthly free caps.
CREATE TABLE IF NOT EXISTS private.oot_geo_api_monthly_usage (
  month_start date PRIMARY KEY,
  event_count integer NOT NULL DEFAULT 0
    CHECK (event_count >= 0 AND event_count <= 4900),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE private.oot_geo_api_monthly_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.oot_geo_api_monthly_usage FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.oot_geo_claim_api_budget(p_monthly_limit integer)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_month_start date := date_trunc(
    'month', statement_timestamp() AT TIME ZONE 'America/Los_Angeles'
  )::date;
  v_limit integer := 4900;
  v_event_count integer;
BEGIN
  -- Only an authenticated member session can consume the shared budget.
  IF auth.uid() IS NULL OR p_monthly_limit IS DISTINCT FROM 4900 THEN
    RETURN false;
  END IF;

  INSERT INTO private.oot_geo_api_monthly_usage AS current_usage (
    month_start, event_count, updated_at
  ) VALUES (
    v_month_start, 1, clock_timestamp()
  )
  ON CONFLICT (month_start) DO UPDATE
    SET event_count = current_usage.event_count + 1,
        updated_at = clock_timestamp()
    WHERE current_usage.event_count < v_limit
  RETURNING event_count INTO v_event_count;

  RETURN v_event_count IS NOT NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.oot_geo_claim_api_budget(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.oot_geo_claim_api_budget(integer) TO authenticated;

COMMENT ON FUNCTION public.oot_geo_claim_api_budget(integer)
IS 'PROD_Feature 005: atomically claims one of at most 4900 combined monthly Google Geocoding and Routes API events for a verified member request; uses America/Los_Angeles month boundaries.';

COMMIT;

-- Owner-run read-only postflight after the migration, if desired:
-- SELECT
--   to_regprocedure('public.oot_geo_candidate_stores(uuid[])') IS NOT NULL AS function_exists,
--   has_function_privilege('anon', 'public.oot_geo_candidate_stores(uuid[])', 'EXECUTE') AS anon_can_execute,
--   has_function_privilege('authenticated', 'public.oot_geo_candidate_stores(uuid[])', 'EXECUTE') AS authenticated_can_execute;
-- SELECT
--   to_regprocedure('public.oot_geo_claim_api_budget(integer)') IS NOT NULL AS budget_function_exists,
--   has_function_privilege('authenticated', 'public.oot_geo_claim_api_budget(integer)', 'EXECUTE') AS authenticated_can_claim,
--   has_function_privilege('anon', 'public.oot_geo_claim_api_budget(integer)', 'EXECUTE') AS anon_cannot_claim;
