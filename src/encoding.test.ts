import { describe, expect, it } from "vitest";
import { base64ToUtf8, headersToMap, mapToHeaders, utf8ToBase64 } from "./encoding.js";

describe("CDP encoding helpers", () => {
  it("round-trips Unicode text through base64", () => {
    const body = JSON.stringify({ label: "Café uniform 👕" });
    expect(base64ToUtf8(utf8ToBase64(body))).toBe(body);
  });

  it("converts CDP header arrays to the shared map", () => {
    expect(
      headersToMap([
        { name: "Content-Type", value: "application/json" },
        { name: "X-Test", value: "yes" },
      ]),
    ).toEqual({ "Content-Type": "application/json", "X-Test": "yes" });
  });

  it("can omit a stale content length", () => {
    expect(mapToHeaders({ "Content-Length": "2", "Content-Type": "text/plain" }, true)).toEqual([
      { name: "Content-Type", value: "text/plain" },
    ]);
  });
});
