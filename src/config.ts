import type { InterceptionConfig } from "./types.js";

export const DEFAULT_CONFIG: InterceptionConfig = {
  enabled: true,
  matchAll: false,
  endpoints: [],
  onlyFetchXhr: true,
  pauseTimeoutMs: 30_000,
};

export const MAX_CAPTURED_ITEMS = 60;
export const MAX_EDITABLE_BODY_BYTES = 1_500_000;
export const DEBUGGER_PROTOCOL_VERSION = "1.3";
