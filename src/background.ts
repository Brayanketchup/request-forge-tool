import {
  DEBUGGER_PROTOCOL_VERSION,
  DEFAULT_CONFIG,
  MAX_CAPTURED_ITEMS,
  MAX_EDITABLE_BODY_BYTES,
} from "./config.js";
import { base64ToUtf8, headersToMap, mapToHeaders, utf8ToBase64 } from "./encoding.js";
import { buildFetchPatterns, cleanEndpointInput } from "./matching.js";
import type {
  CapturedItem,
  ExtensionState,
  InterceptionConfig,
  MessageResponse,
  PanelMessage,
} from "./types.js";

const CONFIG_KEY = "interceptionConfig";
const RUNTIME_KEY = "interceptionRuntime";
const ALARM_PREFIX = "request-forge-timeout:";

interface RuntimeSnapshot {
  attachedTab: ExtensionState["attachedTab"];
  items: CapturedItem[];
  lastError?: string;
}

interface FetchPausedEvent {
  requestId: string;
  networkId?: string;
  request: {
    url: string;
    method: string;
    headers?: Record<string, string>;
    postData?: string;
  };
  resourceType?: string;
  responseStatusCode?: number;
  responseStatusText?: string;
  responseHeaders?: Array<{ name: string; value?: string }>;
  responseErrorReason?: string;
}

let state: ExtensionState = {
  attachedTab: null,
  config: { ...DEFAULT_CONFIG },
  items: [],
};

let initializePromise: Promise<void> | undefined;

void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
});

function initialize(): Promise<void> {
  initializePromise ??= restoreState();
  return initializePromise;
}

async function restoreState(): Promise<void> {
  const [local, session] = await Promise.all([
    chrome.storage.local.get(CONFIG_KEY),
    chrome.storage.session.get(RUNTIME_KEY),
  ]);

  const storedConfig = local[CONFIG_KEY] as Partial<InterceptionConfig> | undefined;
  const runtime = session[RUNTIME_KEY] as RuntimeSnapshot | undefined;

  state = {
    attachedTab: runtime?.attachedTab ?? null,
    config: { ...DEFAULT_CONFIG, ...storedConfig },
    items: runtime?.items ?? [],
    ...(runtime?.lastError ? { lastError: runtime.lastError } : {}),
  };

  if (state.attachedTab) {
    const targets = await chrome.debugger.getTargets();
    const stillAttached = targets.some(
      (target) => target.tabId === state.attachedTab?.id && target.attached,
    );
    if (!stillAttached) {
      state.attachedTab = null;
      state.items = state.items.map((item) =>
        item.state === "paused"
          ? { ...item, state: "error", note: "Debugger disconnected while this request was paused." }
          : item,
      );
    }
  }

  for (const item of state.items.filter(({ state: itemState }) => itemState === "paused")) {
    if (item.deadlineAt !== undefined && item.deadlineAt <= Date.now()) {
      void autoContinue(item.id);
    } else if (item.deadlineAt !== undefined) {
      scheduleTimeout(item);
    }
  }

  await persistRuntime();
}

async function persistRuntime(): Promise<void> {
  const snapshot: RuntimeSnapshot = {
    attachedTab: state.attachedTab,
    items: state.items,
    ...(state.lastError ? { lastError: state.lastError } : {}),
  };

  try {
    await chrome.storage.session.set({ [RUNTIME_KEY]: snapshot });
  } catch (error) {
    // Keep the live in-memory state. Large bodies may exceed session storage,
    // so retry with resolved bodies removed while preserving paused requests.
    const compact: RuntimeSnapshot = {
      ...snapshot,
      items: snapshot.items.map((item) =>
        item.state === "paused"
          ? item
          : { ...item, postData: undefined, responseBody: undefined },
      ),
      lastError: `Could not fully persist history: ${errorMessage(error)}`,
    };
    await chrome.storage.session.set({ [RUNTIME_KEY]: compact });
  }
}

function publicState(): ExtensionState {
  return structuredClone(state);
}

function broadcastState(): void {
  void chrome.runtime.sendMessage({ type: "STATE_CHANGED" }).catch(() => {
    // It is normal for no side panel to be listening.
  });
}

async function saveAndBroadcast(): Promise<void> {
  await persistRuntime();
  broadcastState();
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function debuggerTarget(tabId: number): chrome.debugger.Debuggee {
  return { tabId };
}

async function sendCommand(
  tabId: number,
  method: string,
  commandParams?: Record<string, unknown>,
): Promise<unknown> {
  return chrome.debugger.sendCommand(debuggerTarget(tabId), method, commandParams);
}

async function applyInterception(): Promise<void> {
  const tab = state.attachedTab;
  if (!tab) return;

  const patterns = buildFetchPatterns(state.config);
  await sendCommand(tab.id, "Fetch.disable").catch(() => undefined);
  if (patterns.length === 0) {
    return;
  }

  await sendCommand(tab.id, "Network.enable");
  await sendCommand(tab.id, "Fetch.enable", { patterns });
}

async function attachToActiveTab(): Promise<void> {
  if (state.attachedTab) return;

  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.id) throw new Error("No active browser tab is available.");
  if (tab.url?.startsWith("chrome://") || tab.url?.startsWith("chrome-extension://")) {
    throw new Error("Chrome does not allow debugger attachment to this page. Open the development site first.");
  }

  await chrome.debugger.attach(debuggerTarget(tab.id), DEBUGGER_PROTOCOL_VERSION);
  state.attachedTab = { id: tab.id, title: tab.title, url: tab.url };
  state.lastError = undefined;

  try {
    await applyInterception();
  } catch (error) {
    await chrome.debugger.detach(debuggerTarget(tab.id)).catch(() => undefined);
    state.attachedTab = null;
    throw error;
  }
}

async function detach(): Promise<void> {
  const tab = state.attachedTab;
  if (!tab) return;

  await releaseAllPaused("Debugger detached; original traffic was continued.");
  await sendCommand(tab.id, "Fetch.disable").catch(() => undefined);
  state.attachedTab = null;
  await chrome.debugger.detach(debuggerTarget(tab.id)).catch(() => undefined);
}

function itemAlarmName(itemId: string): string {
  return `${ALARM_PREFIX}${encodeURIComponent(itemId)}`;
}

function scheduleTimeout(item: CapturedItem): void {
  if (item.deadlineAt === undefined) return;
  chrome.alarms.create(itemAlarmName(item.id), { when: item.deadlineAt });
}

async function clearTimeoutAlarm(itemId: string): Promise<void> {
  await chrome.alarms.clear(itemAlarmName(itemId));
}

function findPaused(itemId: string): CapturedItem {
  const item = state.items.find(({ id }) => id === itemId);
  if (!item) throw new Error("The paused request is no longer available.");
  if (item.state !== "paused") throw new Error("This request has already been resolved.");
  return item;
}

function addItem(item: CapturedItem): void {
  state.items = [item, ...state.items].slice(0, MAX_CAPTURED_ITEMS);
  scheduleTimeout(item);
}

async function resolveItem(
  item: CapturedItem,
  nextState: CapturedItem["state"],
  note?: string,
): Promise<void> {
  item.state = nextState;
  item.note = note;
  await clearTimeoutAlarm(item.id);
  await saveAndBroadcast();
}

async function continueOriginal(itemId: string): Promise<void> {
  const item = findPaused(itemId);
  await sendCommand(item.tabId, "Fetch.continueRequest", { requestId: item.requestId });
  await resolveItem(item, "continued");
}

async function continueModifiedRequest(
  message: Extract<PanelMessage, { type: "CONTINUE_MODIFIED_REQUEST" }>,
): Promise<void> {
  const item = findPaused(message.itemId);
  if (item.stage !== "request") throw new Error("This is not a request-stage item.");

  const safeHeaders = Object.fromEntries(
    Object.entries(message.headers).filter(
      ([name]) =>
        message.postData === undefined ||
        !["content-length", "content-encoding", "transfer-encoding"].includes(name.toLowerCase()),
    ),
  );

  await sendCommand(item.tabId, "Fetch.continueRequest", {
    requestId: item.requestId,
    url: message.url,
    method: message.method,
    headers: mapToHeaders(safeHeaders),
    ...(message.postData !== undefined ? { postData: utf8ToBase64(message.postData) } : {}),
  });
  await resolveItem(item, "modified", "Modified request sent to the backend.");
}

async function failRequest(itemId: string): Promise<void> {
  const item = findPaused(itemId);
  if (item.stage !== "request") throw new Error("Only a request-stage item can be cancelled.");
  await sendCommand(item.tabId, "Fetch.failRequest", {
    requestId: item.requestId,
    errorReason: "Aborted",
  });
  await resolveItem(item, "failed", "Request cancelled before reaching the backend.");
}

async function fulfillResponse(
  message: Extract<PanelMessage, { type: "FULFILL_RESPONSE" }>,
): Promise<void> {
  const item = findPaused(message.itemId);
  if (item.stage !== "response") throw new Error("This is not a response-stage item.");
  if (!Number.isInteger(message.status) || message.status < 100 || message.status > 599) {
    throw new Error("Response status must be an integer from 100 through 599.");
  }

  const safeHeaders = Object.fromEntries(
    Object.entries(message.headers).filter(
      ([name]) =>
        !["content-length", "content-encoding", "transfer-encoding"].includes(name.toLowerCase()),
    ),
  );

  await sendCommand(item.tabId, "Fetch.fulfillRequest", {
    requestId: item.requestId,
    responseCode: message.status,
    responseHeaders: mapToHeaders(safeHeaders),
    body: utf8ToBase64(message.body),
  });
  await resolveItem(item, "modified", "Modified response delivered to the frontend.");
}

async function autoContinue(itemId: string): Promise<void> {
  await initialize();
  let item: CapturedItem;
  try {
    item = findPaused(itemId);
  } catch {
    return;
  }

  try {
    await sendCommand(item.tabId, "Fetch.continueRequest", { requestId: item.requestId });
    await resolveItem(item, "timed-out", "Automatically continued after the safety timeout.");
  } catch (error) {
    await resolveItem(item, "error", `Auto-continue failed: ${errorMessage(error)}`);
  }
}

async function releaseAllPaused(note: string): Promise<void> {
  const pausedItems = state.items.filter(({ state: itemState }) => itemState === "paused");
  await Promise.all(
    pausedItems.map(async (item) => {
      await sendCommand(item.tabId, "Fetch.continueRequest", { requestId: item.requestId }).catch(
        () => undefined,
      );
      item.state = "continued";
      item.note = note;
      await clearTimeoutAlarm(item.id);
    }),
  );
}

async function updateConfig(config: InterceptionConfig): Promise<void> {
  const normalized: InterceptionConfig = {
    ...config,
    endpoints: [...new Set(config.endpoints.map(cleanEndpointInput).filter(Boolean))],
    pauseTimeoutMs:
      config.pauseTimeoutMs === 0
        ? 0
        : Math.min(600_000, Math.max(30_000, config.pauseTimeoutMs)),
  };

  if (state.attachedTab) {
    await releaseAllPaused("Interception settings changed; original traffic was continued.");
  }

  state.config = normalized;
  await chrome.storage.local.set({ [CONFIG_KEY]: normalized });
  await applyInterception();
}

async function capturePausedRequest(tabId: number, event: FetchPausedEvent): Promise<void> {
  const isResponse =
    event.responseStatusCode !== undefined || event.responseErrorReason !== undefined;
  const stage = isResponse ? "response" : "request";
  const createdAt = Date.now();
  const item: CapturedItem = {
    id: `${event.requestId}:${stage}:${createdAt}`,
    requestId: event.requestId,
    flowId: event.networkId ?? event.requestId,
    tabId,
    stage,
    state: "paused",
    createdAt,
    ...(state.config.pauseTimeoutMs > 0
      ? { deadlineAt: createdAt + state.config.pauseTimeoutMs }
      : {}),
    url: event.request.url,
    method: event.request.method,
    resourceType: event.resourceType,
    requestHeaders: headersToMap(event.request.headers),
    postData: event.request.postData,
    responseStatus: event.responseStatusCode,
    responseStatusText: event.responseStatusText,
    responseHeaders: headersToMap(event.responseHeaders),
  };

  if (isResponse && event.responseErrorReason) {
    item.note = `Network response error: ${event.responseErrorReason}`;
  }

  if (isResponse && event.responseStatusCode !== 204 && event.responseStatusCode !== 304) {
    try {
      const bodyResult = (await sendCommand(tabId, "Fetch.getResponseBody", {
        requestId: event.requestId,
      })) as { body: string; base64Encoded: boolean };
      const displayBody = bodyResult.base64Encoded ? base64ToUtf8(bodyResult.body) : bodyResult.body;
      const size = new TextEncoder().encode(displayBody).byteLength;
      if (size > MAX_EDITABLE_BODY_BYTES) {
        item.note = `Body is larger than ${Math.round(MAX_EDITABLE_BODY_BYTES / 1_000_000)} MB and was not opened for editing.`;
        item.responseBody = "";
      } else {
        item.responseBody = displayBody;
        item.responseBodyBase64Encoded = bodyResult.base64Encoded;
      }
    } catch (error) {
      item.responseBody = "";
      item.note = `Response body unavailable: ${errorMessage(error)}`;
    }
  }

  addItem(item);
  await saveAndBroadcast();
}

chrome.debugger.onEvent.addListener((source, method, params) => {
  if (method !== "Fetch.requestPaused" || source.tabId === undefined) return;
  void (async () => {
    await initialize();
    if (state.attachedTab?.id !== source.tabId) {
      await sendCommand(source.tabId!, "Fetch.continueRequest", {
        requestId: (params as FetchPausedEvent).requestId,
      }).catch(() => undefined);
      return;
    }
    await capturePausedRequest(source.tabId!, params as FetchPausedEvent);
  })().catch(async (error) => {
    state.lastError = `Could not capture paused traffic: ${errorMessage(error)}`;
    await saveAndBroadcast();
  });
});

chrome.debugger.onDetach.addListener((source, reason) => {
  if (source.tabId === undefined) return;
  void (async () => {
    await initialize();
    if (state.attachedTab?.id !== source.tabId) return;
    state.attachedTab = null;
    state.lastError = `Debugger detached: ${reason}`;
    state.items = state.items.map((item) =>
      item.state === "paused" ? { ...item, state: "error", note: "Debugger detached." } : item,
    );
    await saveAndBroadcast();
  })();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (!alarm.name.startsWith(ALARM_PREFIX)) return;
  const itemId = decodeURIComponent(alarm.name.slice(ALARM_PREFIX.length));
  void autoContinue(itemId);
});

async function handleMessage(message: PanelMessage): Promise<MessageResponse> {
  await initialize();

  try {
    if (message.type !== "GET_STATE") state.lastError = undefined;
    switch (message.type) {
      case "GET_STATE":
        break;
      case "ATTACH":
        await attachToActiveTab();
        await saveAndBroadcast();
        break;
      case "DETACH":
        await detach();
        await saveAndBroadcast();
        break;
      case "UPDATE_CONFIG":
        await updateConfig(message.config);
        await saveAndBroadcast();
        break;
      case "CONTINUE_ORIGINAL":
        await continueOriginal(message.itemId);
        break;
      case "CONTINUE_MODIFIED_REQUEST":
        await continueModifiedRequest(message);
        break;
      case "FAIL_REQUEST":
        await failRequest(message.itemId);
        break;
      case "FULFILL_RESPONSE":
        await fulfillResponse(message);
        break;
      case "CLEAR_RESOLVED":
        state.items = state.items.filter(({ state: itemState }) => itemState === "paused");
        await saveAndBroadcast();
        break;
    }

    return { ok: true, state: publicState() };
  } catch (error) {
    const messageText = errorMessage(error);
    state.lastError = messageText;
    await saveAndBroadcast();
    return { ok: false, state: publicState(), error: messageText };
  }
}

chrome.runtime.onMessage.addListener((message: PanelMessage | { type: "STATE_CHANGED" }, _sender, sendResponse) => {
  if (message.type === "STATE_CHANGED") return false;
  void handleMessage(message).then(sendResponse);
  return true;
});

void initialize();
