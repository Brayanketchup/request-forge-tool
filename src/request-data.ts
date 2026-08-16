import { getContentType } from "./encoding.js";
import type { CapturedItem } from "./types.js";

export function getFormActionLabel(item: CapturedItem): string | undefined {
  if (item.stage !== "request" || !item.postData) return undefined;
  if (!getContentType(item.requestHeaders).includes("application/x-www-form-urlencoded")) {
    return undefined;
  }

  const params = new URLSearchParams(item.postData);
  const name = params.has("do_action") ? "do_action" : params.has("do") ? "do" : undefined;
  if (!name) return undefined;

  const rawValue = params.get(name) ?? "";
  const value = rawValue.length > 34 ? `${rawValue.slice(0, 31)}…` : rawValue;
  return `${name}=${value}`;
}
