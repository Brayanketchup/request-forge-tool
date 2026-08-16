import { describe, expect, it } from "vitest";
import { getFormActionLabel } from "./request-data.js";
import type { CapturedItem } from "./types.js";

function request(postData: string, contentType = "application/x-www-form-urlencoded"): CapturedItem {
  return {
    id: "item",
    requestId: "request",
    tabId: 1,
    stage: "request",
    state: "paused",
    createdAt: 1,
    url: "https://example.test/action/",
    method: "POST",
    requestHeaders: { "Content-Type": contentType },
    postData,
  };
}

describe("form action labels", () => {
  it("shows do_action when present", () => {
    expect(getFormActionLabel(request("nav=main&do_action=loadMenu"))).toBe(
      "do_action=loadMenu",
    );
  });

  it("falls back to do", () => {
    expect(getFormActionLabel(request("do=search&term=yellow"))).toBe("do=search");
  });

  it("prefers do_action and ignores non-form bodies", () => {
    expect(getFormActionLabel(request("do=old&do_action=new"))).toBe("do_action=new");
    expect(getFormActionLabel(request('{"do_action":"new"}', "application/json"))).toBeUndefined();
  });
});
