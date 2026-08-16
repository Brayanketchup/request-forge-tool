import { describe, expect, it } from "vitest";
import { buildFetchPatterns, endpointToUrlPatterns, parseEndpointLines } from "./matching.js";
import { DEFAULT_CONFIG } from "./config.js";

describe("endpoint matching", () => {
  it("removes query strings from plain endpoint input", () => {
    expect(parseEndpointLines("https://example.test/account/?mode=edit\n/account/\n# note")).toEqual([
      "https://example.test/account/",
      "/account/",
    ]);
  });

  it("matches a full endpoint with and without query parameters", () => {
    expect(endpointToUrlPatterns("https://example.test/account/?mode=edit")).toEqual([
      "https://example.test/account/",
      "https://example.test/account/\\?*",
    ]);
  });

  it("expands relative paths across hosts", () => {
    expect(endpointToUrlPatterns("/shop.page/")).toEqual([
      "*://*/shop.page/",
      "*://*/shop.page/\\?*",
    ]);
  });

  it("preserves advanced wildcard expressions", () => {
    expect(endpointToUrlPatterns("https://*.example.test/*/account/*")).toEqual([
      "https://*.example.test/*/account/*",
    ]);
  });

  it("creates request and response patterns for both API resource types", () => {
    const patterns = buildFetchPatterns({
      ...DEFAULT_CONFIG,
      endpoints: ["/account/"],
    });
    expect(patterns).toHaveLength(8);
    expect(new Set(patterns.map(({ resourceType }) => resourceType))).toEqual(new Set(["XHR", "Fetch"]));
    expect(new Set(patterns.map(({ requestStage }) => requestStage))).toEqual(new Set(["Request", "Response"]));
  });
});
