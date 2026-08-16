import { getContentType } from "../encoding.js";
import { parseEndpointLines } from "../matching.js";
import { getFormActionLabel } from "../request-data.js";
import type {
  CapturedItem,
  ExtensionState,
  HeaderMap,
  MessageResponse,
  PanelMessage,
  StateChangedMessage,
} from "../types.js";

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing UI element: ${id}`);
  return element as T;
}

const connectionBadge = byId<HTMLSpanElement>("connection-badge");
const globalError = byId<HTMLElement>("global-error");
const tabTitle = byId<HTMLElement>("tab-title");
const tabUrl = byId<HTMLElement>("tab-url");
const attachButton = byId<HTMLButtonElement>("attach-button");
const detachButton = byId<HTMLButtonElement>("detach-button");
const enabledInput = byId<HTMLInputElement>("enabled-input");
const matchAllInput = byId<HTMLInputElement>("match-all-input");
const fetchXhrInput = byId<HTMLInputElement>("fetch-xhr-input");
const endpointsInput = byId<HTMLTextAreaElement>("endpoints-input");
const timeoutInput = byId<HTMLSelectElement>("timeout-input");
const applyButton = byId<HTMLButtonElement>("apply-button");
const filterSummary = byId<HTMLElement>("filter-summary");
const clearButton = byId<HTMLButtonElement>("clear-button");
const emptyState = byId<HTMLElement>("empty-state");
const trafficGroups = byId<HTMLElement>("traffic-groups");
const requestList = byId<HTMLElement>("request-list");
const responseList = byId<HTMLElement>("response-list");
const requestCount = byId<HTMLElement>("request-count");
const responseCount = byId<HTMLElement>("response-count");
const detailSection = byId<HTMLElement>("detail-section");
const detailStage = byId<HTMLElement>("detail-stage");
const detailTitle = byId<HTMLElement>("detail-title");
const detailContent = byId<HTMLElement>("detail-content");
const closeDetailButton = byId<HTMLButtonElement>("close-detail-button");
const toast = byId<HTMLElement>("toast");

let extensionState: ExtensionState | undefined;
let selectedItemId: string | undefined;
let toastTimer: number | undefined;
let settingsInitialized = false;

function makeElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: { className?: string; text?: string; type?: HTMLButtonElement["type"] } = {},
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (options.className) element.className = options.className;
  if (options.text !== undefined) element.textContent = options.text;
  if (options.type && element instanceof HTMLButtonElement) element.type = options.type;
  return element;
}

async function send(message: PanelMessage): Promise<ExtensionState> {
  const response = (await chrome.runtime.sendMessage(message)) as MessageResponse;
  if (!response.ok) throw new Error(response.error ?? "The extension could not complete that action.");
  return response.state;
}

async function perform(message: PanelMessage, successMessage?: string): Promise<void> {
  setBusy(true);
  try {
    extensionState = await send(message);
    render();
    if (successMessage) showToast(successMessage);
  } catch (error) {
    showToast(error instanceof Error ? error.message : String(error), true);
  } finally {
    setBusy(false);
  }
}

function setBusy(busy: boolean): void {
  applyButton.disabled = busy;
  if (busy) {
    attachButton.disabled = true;
    detachButton.disabled = true;
  } else {
    const attached = Boolean(extensionState?.attachedTab);
    attachButton.disabled = attached;
    detachButton.disabled = !attached;
  }
}

function showToast(message: string, isError = false): void {
  window.clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.toggle("error", isError);
  toast.hidden = false;
  toastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, 4_500);
}

function updateSettings(): void {
  if (!extensionState || (settingsInitialized && document.activeElement === endpointsInput)) return;
  const { config } = extensionState;
  enabledInput.checked = config.enabled;
  matchAllInput.checked = config.matchAll;
  fetchXhrInput.checked = config.onlyFetchXhr;
  endpointsInput.value = config.endpoints.join("\n");
  endpointsInput.disabled = config.matchAll;
  timeoutInput.value = String(config.pauseTimeoutMs);
  settingsInitialized = true;
}

function endpointLabel(): string {
  if (!extensionState?.config.enabled) return "Disabled";
  if (extensionState.config.matchAll) return "All requests";
  const count = extensionState.config.endpoints.length;
  return count === 0 ? "No endpoints" : `${count} endpoint${count === 1 ? "" : "s"}`;
}

function render(): void {
  if (!extensionState) return;
  const attached = extensionState.attachedTab;
  globalError.hidden = !extensionState.lastError;
  globalError.textContent = extensionState.lastError ?? "";
  connectionBadge.textContent = attached ? "Attached" : "Detached";
  connectionBadge.className = `badge ${attached ? "badge-on" : "badge-off"}`;
  tabTitle.textContent = attached?.title || (attached ? `Tab ${attached.id}` : "No tab attached");
  tabUrl.textContent = attached?.url || "Open the site you want to test.";
  attachButton.disabled = Boolean(attached);
  detachButton.disabled = !attached;
  filterSummary.textContent = endpointLabel();
  updateSettings();
  renderTraffic();
  renderDetails();
}

function shortUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    return `${url.pathname}${url.search}`;
  } catch {
    return rawUrl;
  }
}

function renderTraffic(): void {
  if (!extensionState) return;
  requestList.replaceChildren();
  responseList.replaceChildren();
  emptyState.hidden = extensionState.items.length > 0;
  trafficGroups.hidden = extensionState.items.length === 0;
  clearButton.disabled = !extensionState.items.some(({ state }) => state !== "paused");

  const requests = extensionState.items.filter(({ stage }) => stage === "request");
  const responses = extensionState.items.filter(({ stage }) => stage === "response");
  requestCount.textContent = String(requests.length);
  responseCount.textContent = String(responses.length);

  for (const item of extensionState.items) {
    const row = makeElement("div", {
      className: `traffic-item${selectedItemId === item.id ? " selected" : ""}`,
    });
    const openButton = makeElement("button", {
      className: "traffic-open",
      type: "button",
    });
    const method = makeElement("span", { className: "method-pill", text: item.method });
    const copy = makeElement("span", { className: "traffic-copy" });
    const titleRow = makeElement("span", { className: "traffic-title-row" });
    const primary = makeElement("strong", { text: shortUrl(item.url) });
    titleRow.append(primary);
    const actionLabel = getFormActionLabel(item);
    if (actionLabel) {
      titleRow.append(makeElement("span", { className: "form-action-pill", text: actionLabel }));
    }
    const secondaryText =
      item.stage === "response"
        ? `${item.responseStatus ? `${item.responseStatus} · ` : ""}Flow ${flowLabel(item)}`
        : `${item.postData !== undefined ? "Body · " : ""}Flow ${flowLabel(item)}`;
    const secondary = makeElement("span", { text: secondaryText });
    copy.append(titleRow, secondary);
    openButton.append(method, copy);
    openButton.setAttribute("aria-label", `Open ${item.stage} ${item.method} ${shortUrl(item.url)}`);
    openButton.addEventListener("click", () => {
      selectedItemId = item.id;
      render();
      detailSection.scrollIntoView({ behavior: "smooth", block: "start" });
    });

    const itemSide = makeElement("span", { className: "item-side" });
    const statePill = makeElement("span", {
      className: `state-pill state-${item.state}`,
      text: item.state === "paused" ? remainingTime(item) : item.state,
    });
    itemSide.append(statePill);
    if (item.state === "paused") {
      const quickContinue = makeElement("button", {
        className: "quick-action",
        text: "Continue",
        type: "button",
      });
      quickContinue.setAttribute("aria-label", `Continue original ${item.stage}`);
      quickContinue.addEventListener("click", () => {
        quickContinue.disabled = true;
        void perform(
          { type: "CONTINUE_ORIGINAL", itemId: item.id },
          `Original ${item.stage} continued.`,
        );
      });
      itemSide.append(quickContinue);
    }

    row.append(openButton, itemSide);
    (item.stage === "request" ? requestList : responseList).append(row);
  }
}

function flowKey(item: CapturedItem): string {
  return item.flowId ?? item.requestId;
}

function flowLabel(item: CapturedItem): string {
  const value = flowKey(item);
  return value.length > 10 ? value.slice(-8) : value;
}

function remainingTime(item: CapturedItem): string {
  if (item.deadlineAt === undefined) return "manual";
  const seconds = Math.max(0, Math.ceil((item.deadlineAt - Date.now()) / 1_000));
  return `${seconds}s`;
}

function formatJsonIfPossible(value: string, contentType: string): string {
  if (!contentType.includes("json") || !value.trim()) return value;
  try {
    return JSON.stringify(JSON.parse(value), null, 2);
  } catch {
    return value;
  }
}

interface KeyValueEditor {
  element: HTMLElement;
  values(): Array<[string, string]>;
}

function createKeyValueEditor(entries: Array<[string, string]>, labels: [string, string]): KeyValueEditor {
  const wrapper = makeElement("div", { className: "key-value-list" });
  const rows = makeElement("div", { className: "key-value-list" });
  wrapper.append(rows);

  const addRow = (name = "", value = ""): void => {
    const row = makeElement("div", { className: "key-value-row" });
    const nameInput = makeElement("input", { className: "text-input" }) as HTMLInputElement;
    const valueInput = makeElement("input", { className: "text-input" }) as HTMLInputElement;
    nameInput.value = name;
    nameInput.placeholder = labels[0];
    valueInput.value = value;
    valueInput.placeholder = labels[1];
    const remove = makeElement("button", { className: "remove-row", text: "×", type: "button" });
    remove.setAttribute("aria-label", "Remove row");
    remove.addEventListener("click", () => row.remove());
    row.append(nameInput, valueInput, remove);
    rows.append(row);
  };

  entries.forEach(([name, value]) => addRow(name, value));
  if (entries.length === 0) addRow();

  const add = makeElement("button", { className: "add-row", text: "+ Add row", type: "button" });
  add.addEventListener("click", () => addRow());
  wrapper.append(add);

  return {
    element: wrapper,
    values: () =>
      [...rows.querySelectorAll<HTMLElement>(".key-value-row")]
        .map((row) => {
          const inputs = row.querySelectorAll<HTMLInputElement>("input");
          return [inputs[0]?.value.trim() ?? "", inputs[1]?.value ?? ""] as [string, string];
        })
        .filter(([name]) => Boolean(name)),
  };
}

function entriesToHeaderMap(entries: Array<[string, string]>): HeaderMap {
  return Object.fromEntries(entries);
}

function fieldGroup(label: string, control: HTMLElement): HTMLElement {
  const group = makeElement("div", { className: "field-group" });
  group.append(makeElement("span", { className: "field-label", text: label }), control);
  return group;
}

function collapsibleEditor(label: string, count: number, control: HTMLElement): HTMLElement {
  const details = makeElement("details", { className: "editor-disclosure" }) as HTMLDetailsElement;
  const summary = makeElement("summary", { className: "editor-disclosure-summary" });
  summary.append(
    makeElement("span", { text: label }),
    makeElement("span", { className: "count-badge", text: String(count) }),
  );
  const content = makeElement("div", { className: "editor-disclosure-content" });
  content.append(control);
  details.append(summary, content);
  return details;
}

function createFlowReference(item: CapturedItem): HTMLElement {
  const reference = makeElement("div", { className: "flow-reference" });
  reference.append(makeElement("span", { text: `Flow ${flowLabel(item)}` }));
  const related = extensionState?.items.find(
    (candidate) => candidate.stage !== item.stage && flowKey(candidate) === flowKey(item),
  );
  if (related) {
    const link = makeElement("button", {
      className: "flow-link",
      text: `Open ${related.stage}`,
      type: "button",
    });
    link.addEventListener("click", () => {
      selectedItemId = related.id;
      render();
      detailSection.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    reference.append(link);
  }
  return reference;
}

function renderDetails(): void {
  const item = extensionState?.items.find(({ id }) => id === selectedItemId);
  if (!item) {
    selectedItemId = undefined;
    detailSection.hidden = true;
    return;
  }

  detailSection.hidden = false;
  detailStage.textContent = item.stage;
  detailTitle.textContent = `${item.method} ${shortUrl(item.url)}`;
  detailContent.replaceChildren();

  if (item.state !== "paused") {
    const resolved = makeElement("div", { className: "resolved-message" });
    resolved.append(
      makeElement("strong", { text: `This ${item.stage} was ${item.state}.` }),
      makeElement("span", { text: item.note || "No further action is available." }),
    );
    detailContent.append(createFlowReference(item), resolved);
    return;
  }

  if (item.stage === "request") renderRequestEditor(item);
  else renderResponseEditor(item);
}

function renderRequestEditor(item: CapturedItem): void {
  const form = makeElement("div", { className: "detail-form" });
  form.append(createFlowReference(item));
  if (item.note) form.append(makeElement("p", { className: "detail-note", text: item.note }));

  const methodInput = makeElement("input", { className: "text-input" }) as HTMLInputElement;
  methodInput.value = item.method;
  const urlInput = makeElement("input", { className: "text-input" }) as HTMLInputElement;
  urlInput.value = item.url;
  const methodUrl = makeElement("div", { className: "field-row" });
  methodUrl.append(methodInput, urlInput);
  form.append(fieldGroup("Method and URL", methodUrl));

  const headerEditor = createKeyValueEditor(Object.entries(item.requestHeaders), ["Header", "Value"]);

  const contentType = getContentType(item.requestHeaders);
  let readBody: () => string | undefined;
  if (item.postData === undefined) {
    const noBody = makeElement("p", { className: "field-help", text: "This request has no body." });
    form.append(fieldGroup("Body", noBody));
    readBody = () => undefined;
  } else if (contentType.includes("application/x-www-form-urlencoded")) {
    const formEntries = [...new URLSearchParams(item.postData).entries()];
    const formEditor = createKeyValueEditor(formEntries, ["Variable", "Value"]);
    form.append(fieldGroup("Form variables", formEditor.element));
    readBody = () => {
      const params = new URLSearchParams();
      formEditor.values().forEach(([name, value]) => params.append(name, value));
      return params.toString();
    };
  } else {
    const bodyInput = makeElement("textarea", { className: "code-input" }) as HTMLTextAreaElement;
    bodyInput.rows = 12;
    bodyInput.spellcheck = false;
    bodyInput.value = formatJsonIfPossible(item.postData, contentType);
    form.append(fieldGroup(contentType.includes("json") ? "JSON body" : "Request body", bodyInput));
    readBody = () => bodyInput.value;
  }

  form.append(
    collapsibleEditor(
      "Request headers",
      Object.keys(item.requestHeaders).length,
      headerEditor.element,
    ),
  );

  const validation = makeElement("p", { className: "validation-message" });
  validation.hidden = true;
  form.append(validation);

  const actions = makeElement("div", { className: "detail-actions" });
  const original = makeElement("button", { className: "button button-secondary", text: "Continue original", type: "button" });
  const modified = makeElement("button", { className: "button button-primary", text: "Send modified", type: "button" });
  const cancel = makeElement("button", { className: "button button-danger", text: "Cancel request", type: "button" });

  original.addEventListener("click", () => void perform({ type: "CONTINUE_ORIGINAL", itemId: item.id }, "Original request continued."));
  modified.addEventListener("click", () => {
    const body = readBody();
    const currentHeaders = entriesToHeaderMap(headerEditor.values());
    const currentContentType = getContentType(currentHeaders);
    if (currentContentType.includes("json") && body?.trim()) {
      try {
        JSON.parse(body);
      } catch (error) {
        validation.textContent = `Invalid JSON: ${error instanceof Error ? error.message : String(error)}`;
        validation.hidden = false;
        return;
      }
    }
    validation.hidden = true;
    void perform(
      {
        type: "CONTINUE_MODIFIED_REQUEST",
        itemId: item.id,
        url: urlInput.value.trim(),
        method: methodInput.value.trim().toUpperCase(),
        headers: currentHeaders,
        ...(body !== undefined ? { postData: body } : {}),
      },
      "Modified request sent.",
    );
  });
  cancel.addEventListener("click", () => void perform({ type: "FAIL_REQUEST", itemId: item.id }, "Request cancelled."));
  actions.append(original, modified, cancel);
  form.append(actions);
  detailContent.append(form);
}

function renderResponseEditor(item: CapturedItem): void {
  const form = makeElement("div", { className: "detail-form" });
  form.append(createFlowReference(item));
  if (item.note) form.append(makeElement("p", { className: "detail-note", text: item.note }));

  const statusInput = makeElement("input", { className: "text-input" }) as HTMLInputElement;
  statusInput.type = "number";
  statusInput.min = "100";
  statusInput.max = "599";
  statusInput.value = String(item.responseStatus ?? 200);
  form.append(fieldGroup("HTTP status", statusInput));

  const headerEditor = createKeyValueEditor(Object.entries(item.responseHeaders ?? {}), ["Header", "Value"]);
  form.append(fieldGroup("Response headers", headerEditor.element));

  const responseContentType = getContentType(item.responseHeaders);
  const bodyInput = makeElement("textarea", { className: "code-input" }) as HTMLTextAreaElement;
  bodyInput.rows = 14;
  bodyInput.spellcheck = false;
  bodyInput.value = formatJsonIfPossible(item.responseBody ?? "", responseContentType);
  form.append(fieldGroup(responseContentType.includes("json") ? "JSON body" : "Response body", bodyInput));

  const validation = makeElement("p", { className: "validation-message" });
  validation.hidden = true;
  form.append(validation);

  const actions = makeElement("div", { className: "detail-actions" });
  const original = makeElement("button", { className: "button button-secondary", text: "Continue original", type: "button" });
  const modified = makeElement("button", { className: "button button-primary", text: "Send override", type: "button" });
  original.addEventListener("click", () => void perform({ type: "CONTINUE_ORIGINAL", itemId: item.id }, "Original response delivered."));
  modified.addEventListener("click", () => {
    const status = Number(statusInput.value);
    if (!Number.isInteger(status) || status < 100 || status > 599) {
      validation.textContent = "Status must be an integer from 100 through 599.";
      validation.hidden = false;
      return;
    }
    validation.hidden = true;
    void perform(
      {
        type: "FULFILL_RESPONSE",
        itemId: item.id,
        status,
        headers: entriesToHeaderMap(headerEditor.values()),
        body: bodyInput.value,
      },
      "Modified response delivered.",
    );
  });
  actions.append(original, modified);
  form.append(actions);
  detailContent.append(form);
}

attachButton.addEventListener("click", () => void perform({ type: "ATTACH" }, "Debugger attached."));
detachButton.addEventListener("click", () => void perform({ type: "DETACH" }, "Debugger detached."));
applyButton.addEventListener("click", () => {
  if (!extensionState) return;
  void perform(
    {
      type: "UPDATE_CONFIG",
      config: {
        enabled: enabledInput.checked,
        matchAll: matchAllInput.checked,
        endpoints: parseEndpointLines(endpointsInput.value),
        onlyFetchXhr: fetchXhrInput.checked,
        pauseTimeoutMs: Number(timeoutInput.value),
      },
    },
    "Interception settings applied.",
  );
});
matchAllInput.addEventListener("change", () => {
  endpointsInput.disabled = matchAllInput.checked;
});
clearButton.addEventListener("click", () => void perform({ type: "CLEAR_RESOLVED" }));
closeDetailButton.addEventListener("click", () => {
  selectedItemId = undefined;
  render();
});

chrome.runtime.onMessage.addListener((message: StateChangedMessage) => {
  if (message.type !== "STATE_CHANGED") return;
  void send({ type: "GET_STATE" })
    .then((newState) => {
      extensionState = newState;
      render();
    })
    .catch((error) => showToast(error instanceof Error ? error.message : String(error), true));
});

window.setInterval(() => {
  if (extensionState?.items.some(({ state }) => state === "paused")) renderTraffic();
}, 1_000);

void send({ type: "GET_STATE" })
  .then((newState) => {
    extensionState = newState;
    render();
  })
  .catch((error) => showToast(error instanceof Error ? error.message : String(error), true));
