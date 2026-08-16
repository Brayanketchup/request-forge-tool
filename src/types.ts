export type HeaderMap = Record<string, string>;

export type InterceptionStage = "request" | "response";
export type ItemState = "paused" | "continued" | "modified" | "failed" | "timed-out" | "error";

export interface InterceptionConfig {
  enabled: boolean;
  matchAll: boolean;
  endpoints: string[];
  onlyFetchXhr: boolean;
  pauseTimeoutMs: number;
}

export interface CapturedItem {
  id: string;
  requestId: string;
  flowId?: string;
  tabId: number;
  stage: InterceptionStage;
  state: ItemState;
  createdAt: number;
  deadlineAt?: number;
  url: string;
  method: string;
  resourceType?: string;
  requestHeaders: HeaderMap;
  postData?: string;
  responseStatus?: number;
  responseStatusText?: string;
  responseHeaders?: HeaderMap;
  responseBody?: string;
  responseBodyBase64Encoded?: boolean;
  note?: string;
}

export interface AttachedTab {
  id: number;
  title?: string;
  url?: string;
}

export interface ExtensionState {
  attachedTab: AttachedTab | null;
  config: InterceptionConfig;
  items: CapturedItem[];
  lastError?: string;
}

export interface HeaderEntry {
  name: string;
  value: string;
}

export type PanelMessage =
  | { type: "GET_STATE" }
  | { type: "ATTACH" }
  | { type: "DETACH" }
  | { type: "UPDATE_CONFIG"; config: InterceptionConfig }
  | { type: "CONTINUE_ORIGINAL"; itemId: string }
  | {
      type: "CONTINUE_MODIFIED_REQUEST";
      itemId: string;
      url: string;
      method: string;
      headers: HeaderMap;
      postData?: string;
    }
  | { type: "FAIL_REQUEST"; itemId: string }
  | {
      type: "FULFILL_RESPONSE";
      itemId: string;
      status: number;
      headers: HeaderMap;
      body: string;
    }
  | { type: "CLEAR_RESOLVED" };

export interface MessageResponse {
  ok: boolean;
  state: ExtensionState;
  error?: string;
}

export interface StateChangedMessage {
  type: "STATE_CHANGED";
}
