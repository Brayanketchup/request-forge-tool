import type { InterceptionConfig } from "./types.js";

const SUPPORTED_PROTOCOL_PATTERN = /^[a-z][a-z\d+.-]*:\/\//i;

export function cleanEndpointInput(value: string): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith("#")) return "";

  // A plain endpoint is query-agnostic. Keep '?' when it is intentionally
  // used as a CDP single-character wildcard alongside other wildcards.
  if (!trimmed.includes("*")) {
    return trimmed.split("?", 1)[0]?.replace(/#.*$/, "") ?? "";
  }

  return trimmed;
}

export function parseEndpointLines(value: string): string[] {
  return [...new Set(value.split(/\r?\n/).map(cleanEndpointInput).filter(Boolean))];
}

export function endpointToUrlPatterns(endpoint: string): string[] {
  const cleaned = cleanEndpointInput(endpoint);
  if (!cleaned) return [];

  if (cleaned.includes("*") || cleaned.includes("?")) {
    return [cleaned];
  }

  let base = cleaned;
  if (base.startsWith("/")) {
    base = `*://*${base}`;
  } else if (!SUPPORTED_PROTOCOL_PATTERN.test(base)) {
    base = `*://${base}`;
  }

  // CDP treats '?' as a wildcard, so an endpoint with no wildcard is emitted
  // as both an exact URL and a literal-query form.
  return [base, `${base}\\?*`];
}

export interface FetchPattern {
  urlPattern: string;
  resourceType?: "XHR" | "Fetch";
  requestStage: "Request" | "Response";
}

export function buildFetchPatterns(config: InterceptionConfig): FetchPattern[] {
  if (!config.enabled) return [];

  const urlPatterns = config.matchAll
    ? ["*"]
    : [...new Set(config.endpoints.flatMap(endpointToUrlPatterns))];

  const resourceTypes = config.onlyFetchXhr ? (["XHR", "Fetch"] as const) : ([undefined] as const);

  return urlPatterns.flatMap((urlPattern) =>
    resourceTypes.flatMap((resourceType) =>
      (["Request", "Response"] as const).map((requestStage) => ({
        urlPattern,
        ...(resourceType ? { resourceType } : {}),
        requestStage,
      })),
    ),
  );
}
