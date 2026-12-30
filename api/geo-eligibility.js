const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Keep the combined Geocoding + Routes event count at 4,900 per Pacific month.
// The database enforces the same hard maximum atomically across Vercel instances.
const MONTHLY_GOOGLE_EVENT_LIMIT = 4900;
const geocodeCache = new Map();

function json(res, status, body) {
  res.status(status).setHeader("Cache-Control", "no-store").json(body);
}

function geoError(message, reason) {
  const error = new Error(message);
  error.geoReason = reason;
  return error;
}

async function claimGoogleEvent(supabaseUrl, anonKey, memberToken) {
  const response = await fetch(`${supabaseUrl.replace(/\/$/, "")}/rest/v1/rpc/oot_geo_claim_api_budget`, {
    method: "POST",
    headers: { apikey: anonKey, Authorization: `Bearer ${memberToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p_monthly_limit: MONTHLY_GOOGLE_EVENT_LIMIT }),
    signal: AbortSignal.timeout(4500)
  });
  if (!response.ok || await response.json() !== true) throw new Error("Monthly Google API budget exhausted or unavailable");
}

async function geocode(address, apiKey, budget, cacheable = false) {
  const key = address.trim().toLowerCase();
  if (cacheable && geocodeCache.has(key)) return geocodeCache.get(key);
  await claimGoogleEvent(budget.supabaseUrl, budget.anonKey, budget.memberToken);
  const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
  url.searchParams.set("address", address);
  url.searchParams.set("components", "country:US");
  url.searchParams.set("key", apiKey);
  const response = await fetch(url, { signal: AbortSignal.timeout(4500) });
  if (!response.ok) throw geoError("Geocoding request failed", `GEOCODING_HTTP_${response.status}`);
  const result = await response.json();
  const location = result?.status === "OK" ? result.results?.[0]?.geometry?.location : null;
  if (!location || !Number.isFinite(location.lat) || !Number.isFinite(location.lng)) {
    const providerStatus = /^[A-Z_]+$/.test(String(result?.status || "")) ? result.status : "UNKNOWN";
    throw geoError("Address not geocoded", `GEOCODING_${providerStatus}`);
  }
  const coordinates = { lat: location.lat, lng: location.lng };
  if (cacheable) {
    if (geocodeCache.size > 500) geocodeCache.clear();
    geocodeCache.set(key, coordinates);
  }
  return coordinates;
}

async function drivingMiles(origin, destination, apiKey, budget) {
  await claimGoogleEvent(budget.supabaseUrl, budget.anonKey, budget.memberToken);
  const response = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": "routes.distanceMeters"
    },
    body: JSON.stringify({
      origin: { location: { latLng: { latitude: origin.lat, longitude: origin.lng } } },
      destination: { location: { latLng: { latitude: destination.lat, longitude: destination.lng } } },
      travelMode: "DRIVE"
    }),
    signal: AbortSignal.timeout(4500)
  });
  if (!response.ok) throw geoError("Driving route request failed", `ROUTES_HTTP_${response.status}`);
  const result = await response.json();
  const meters = result?.routes?.[0]?.distanceMeters;
  if (!Number.isFinite(meters) || meters < 0) throw geoError("Driving route unavailable", "ROUTES_UNAVAILABLE");
  return meters / 1609.344;
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
  const allowedOrigin = process.env.OOT_PUBLIC_ORIGIN;
  // Keep the configured public site origin and the exact Vercel deployment
  // origin available. VERCEL_URL is supplied per deployment, so Admin Preview
  // works on a Vercel preview URL without opening this endpoint to arbitrary
  // *.vercel.app origins. Local development can set OOT_PUBLIC_ORIGIN.
  const deploymentOrigin = process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "";
  const permittedOrigins = new Set([allowedOrigin, deploymentOrigin].filter(Boolean));
  if (!req.headers.origin || !permittedOrigins.has(req.headers.origin)) {
    return json(res, 403, { error: "Origin not allowed" });
  }
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  const supabaseUrl = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  const memberToken = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!apiKey || !supabaseUrl || !anonKey || !memberToken) return json(res, 503, { error: "Advisory unavailable" });

  const address = req.body?.address;
  const ids = req.body?.barrel_ids;
  if (!address || typeof address.street !== "string" || typeof address.city !== "string" ||
      typeof address.state !== "string" || typeof address.zip !== "string" ||
      address.street.length > 300 || address.city.length > 120 || address.state.length !== 2 ||
      !/^\d{5}(?:-\d{4})?$/.test(address.zip) || !Array.isArray(ids) || ids.length < 1 || ids.length > 8 ||
      ids.some((id) => typeof id !== "string" || !UUID.test(id))) {
    return json(res, 400, { error: "Invalid request" });
  }

  try {
    const candidateResponse = await fetch(`${supabaseUrl.replace(/\/$/, "")}/rest/v1/rpc/oot_geo_candidate_stores`, {
      method: "POST",
      headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_barrel_ids: [...new Set(ids)] }),
      signal: AbortSignal.timeout(4500)
    });
    if (!candidateResponse.ok) throw geoError("Candidate lookup failed", "CANDIDATE_LOOKUP_FAILED");
    const candidates = await candidateResponse.json();
    if (!Array.isArray(candidates) || candidates.length > 8) throw new Error("Invalid candidate response");
    if (!candidates.length) return json(res, 200, { nearest: null });

    const memberAddress = [address.street, address.unit, address.city, address.state, address.zip, "USA"].filter(Boolean).join(", ");
    const budget = { supabaseUrl, anonKey, memberToken };
    // Do not retain member shipping addresses in a warm Vercel instance cache.
    const member = await geocode(memberAddress, apiKey, budget);
    const measured = await Promise.all(candidates.map(async (candidate) => {
      if (typeof candidate.store_name !== "string" || typeof candidate.street_address !== "string" ||
          typeof candidate.city !== "string" || typeof candidate.state !== "string" || typeof candidate.zip_code !== "string") {
        throw new Error("Incomplete candidate address");
      }
      const storeAddress = [candidate.street_address, candidate.suite_unit, candidate.city, candidate.state, candidate.zip_code, "USA"].filter(Boolean).join(", ");
      // Retailer addresses are business locations and may be reused safely.
      const point = await geocode(storeAddress, apiKey, budget, true);
      return { store_name: candidate.store_name, distance_miles: await drivingMiles(member, point, apiKey, budget) };
    }));
    measured.sort((a, b) => a.distance_miles - b.distance_miles);
    const nearest = measured[0];
    return json(res, 200, {
      nearest: {
        store_name: nearest.store_name,
        under_50_miles: nearest.distance_miles < 50,
        distance_miles: nearest.distance_miles < 50
          ? Math.floor(nearest.distance_miles * 10) / 10
          : Math.round(nearest.distance_miles * 10) / 10
      }
    });
  } catch (error) {
    // Do not log the submitted address or provider URL, both of which may contain personal data.
    const reason = /^[A-Z0-9_]+$/.test(String(error?.geoReason || "")) ? error.geoReason : "SERVICE_UNAVAILABLE";
    return json(res, 200, { nearest: null, unavailable: true, reason });
  }
};
