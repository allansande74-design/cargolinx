/**
 * LocoNav proxy for the desk.
 *
 * The browser cannot call LocoNav directly: its API answers a preflight but
 * returns no Access-Control-Allow-Origin, so every cross-origin read is blocked
 * by the browser before it arrives. That is LocoNav's design, not a bug, and the
 * fix is a server-side proxy — which also keeps the tenant token off the client.
 *
 * This proxy is deliberately narrow:
 *  - only the two read endpoints the board needs are allowed;
 *  - the path is rebuilt from an allowlist, never concatenated from user input,
 *    so a crafted vehicleId cannot walk out of /integration/api/v1/;
 *  - the token travels in the User-Authentication header and is never echoed
 *    back in a response or an error.
 */

export const PROXY_HOSTS = {
  global: "https://api.a.loconav.com",
  ksa: "https://sa.loconav.com",
  oman: "https://om.loconav.com",
  nepal: "https://np.loconav.com",
};

export const AUTH_HEADER = "User-Authentication";

/** Only these two reads may pass. Anything else is refused. */
export const ALLOWED = {
  vehicles: () => "/integration/api/v1/vehicles",
  location: (vehicleId) =>
    `/integration/api/v1/vehicles/${encodeURIComponent(String(vehicleId).trim())}/location`,
};

/** Vehicle ids are registrations/tokens; reject anything that could alter the path. */
export function safeVehicleId(id) {
  if (id == null) return null;
  const s = String(id).trim();
  if (!s || s.length > 64) return null;
  if (s.includes("/") || s.includes("\\") || s.includes("..") || s.includes("%")) return null;
  if (!/^[A-Za-z0-9 _-]+$/.test(s)) return null;
  return s;
}

/**
 * Build the upstream URL for an allowed read. Returns null when the request is
 * not one we serve, so the caller can answer 404 without touching LocoNav.
 */
export function upstream(kind, { vehicleId = null, region = "global", page = 1, pageSize = 50 } = {}) {
  const host = PROXY_HOSTS[region];
  if (!host) return null;
  if (kind === "vehicles") {
    const u = new URL(host + ALLOWED.vehicles());
    u.searchParams.set("pagination", JSON.stringify({ page: Number(page) || 1, pageSize: Math.min(200, Number(pageSize) || 50) }));
    return u.toString();
  }
  if (kind === "location") {
    const id = safeVehicleId(vehicleId);
    if (!id) return null;
    return host + ALLOWED.location(id);
  }
  return null;
}

/**
 * Perform the proxied read. The token comes from the request header the desk
 * sets, or from the worker's own env for a server-held token.
 */
export async function proxyRead(kind, opts, token, fetchImpl = fetch) {
  const url = upstream(kind, opts);
  if (!url) return { status: 400, body: { error: "unsupported LocoNav read" } };
  if (!token) return { status: 401, body: { error: "no LocoNav token on this request" } };
  let res;
  try {
    res = await fetchImpl(url, { headers: { [AUTH_HEADER]: token, Accept: "application/json" } });
  } catch (err) {
    return { status: 502, body: { error: `LocoNav unreachable: ${String(err.message ?? err).slice(0, 120)}` } };
  }
  if (res.status === 401) return { status: 401, body: { error: "LocoNav rejected the token" } };
  if (res.status === 404) return { status: 404, body: { error: "LocoNav has no such path — confirm with the SPOC" } };
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    return { status: 502, body: { error: `LocoNav ${res.status}`, detail: text.slice(0, 160) } };
  }
  let body;
  try {
    body = await res.json();
  } catch {
    return { status: 502, body: { error: "LocoNav returned a body that is not JSON" } };
  }
  return { status: 200, body };
}

/** Strip anything that looks like a credential before a response leaves. */
export function scrub(value, token) {
  // A short token cannot be safely string-replaced: a one- or two-character
  // token would redact ordinary words ("unsupported" losing a "t"). Real
  // LocoNav tokens are long, so only scrub at a length where a hit is meaningful.
  if (!token || token.length < 8) return value;
  if (typeof value === "string") return value.split(token).join("[redacted]");
  if (Array.isArray(value)) return value.map((v) => scrub(v, token));
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = scrub(v, token);
    return out;
  }
  return value;
}
