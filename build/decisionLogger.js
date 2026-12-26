"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
var decisionLogger_exports = {};
__export(decisionLogger_exports, {
  clearDecisionLog: () => clearDecisionLog,
  getDecisionLog: () => getDecisionLog,
  initDecisionLog: () => initDecisionLog,
  isSimulationMode: () => isSimulationMode,
  recordDecision: () => recordDecision
});
module.exports = __toCommonJS(decisionLogger_exports);
var import_logger = require("./logger");
var import_stateMapping = require("./stateMapping");
const DEDUPE_WINDOW_MS = 6e4;
const MAX_DEDUPE_ENTRIES = 200;
const DEFAULT_DECISION_WRITE_TIMEOUT_MS = 3e3;
const DEFAULT_MAX_DECISION_ENTRIES = 100;
const DEFAULT_DECISION_RETENTION_HOURS = 48;
const MIN_DECISION_ENTRIES = 10;
const MAX_ALLOWED_DECISION_ENTRIES = 500;
const VALID_RULES = /* @__PURE__ */ new Set([
  "PV",
  "CycleOpt",
  "HUP",
  "ZIP",
  "IdleDefaults",
  "Action",
  "Modbus",
  "TCP",
  "System"
]);
const VALID_OUTCOMES = /* @__PURE__ */ new Set(["applied", "simulated", "blocked", "skipped", "error"]);
const VALID_CHANNELS = /* @__PURE__ */ new Set(["tcp", "modbus", "relay", "simulation", "none"]);
const decisionStates = /* @__PURE__ */ new WeakMap();
const closedAdapters = /* @__PURE__ */ new WeakSet();
function parseOptionalInt(val) {
  if (val === void 0 || val === null) {
    return null;
  }
  if (typeof val === "number") {
    return Number.isFinite(val) ? Math.round(val) : null;
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (trimmed === "") {
      return null;
    }
    const parsed = Number(trimmed.replace(",", "."));
    return Number.isFinite(parsed) ? Math.round(parsed) : null;
  }
  return null;
}
function getDecisionLogLimits(adapter) {
  const cfg = adapter.config;
  const rawMax = parseOptionalInt(cfg.decision_log_max_entries);
  const maxEntries = rawMax !== null ? Math.min(MAX_ALLOWED_DECISION_ENTRIES, Math.max(MIN_DECISION_ENTRIES, rawMax)) : DEFAULT_MAX_DECISION_ENTRIES;
  const rawHours = parseOptionalInt(cfg.decision_log_retention_hours);
  const retentionHours = rawHours !== null ? Math.min(720, Math.max(0, rawHours)) : DEFAULT_DECISION_RETENTION_HOURS;
  return { maxEntries, retentionMs: retentionHours * 3600 * 1e3 };
}
function pruneDecisionEntries(entries, maxEntries, retentionMs, now) {
  const cutoff = retentionMs > 0 ? now - retentionMs : 0;
  const filtered = cutoff > 0 ? entries.filter((item) => item.ts >= cutoff) : entries;
  return filtered.slice(0, maxEntries);
}
function sanitizePrimitiveValue(val) {
  if (val === null) {
    return null;
  }
  if (typeof val === "string" || typeof val === "boolean") {
    return val;
  }
  if (typeof val === "number") {
    return Number.isFinite(val) ? val : null;
  }
  return void 0;
}
function cloneMetrics(metrics) {
  if (!metrics || typeof metrics !== "object" || Array.isArray(metrics)) {
    return void 0;
  }
  const copy = {};
  let hasEntries = false;
  for (const [key, rawVal] of Object.entries(metrics)) {
    const sanitized = sanitizePrimitiveValue(rawVal);
    if (sanitized !== void 0) {
      copy[key] = sanitized;
      hasEntries = true;
    }
  }
  return hasEntries ? copy : void 0;
}
function cloneDecisionEntry(entry) {
  const clonedMetrics = cloneMetrics(entry.metrics);
  return {
    ts: entry.ts,
    rule: entry.rule,
    outcome: entry.outcome,
    ...entry.eventKind !== void 0 ? { eventKind: entry.eventKind } : {},
    summary: entry.summary,
    ...entry.source !== void 0 ? { source: entry.source } : {},
    ...entry.target !== void 0 ? { target: entry.target } : {},
    ...entry.requestedValue !== void 0 ? { requestedValue: entry.requestedValue } : {},
    ...entry.confirmedValue !== void 0 ? { confirmedValue: entry.confirmedValue } : {},
    ...entry.confirmationState !== void 0 ? { confirmationState: entry.confirmationState } : {},
    ...entry.channel !== void 0 ? { channel: entry.channel } : {},
    ...clonedMetrics !== void 0 ? { metrics: clonedMetrics } : {},
    ...entry.reason !== void 0 ? { reason: entry.reason } : {}
  };
}
function normalizeDecisionEntry(input, ts) {
  const outcome = VALID_OUTCOMES.has(input.outcome) ? input.outcome : "error";
  const rule = VALID_RULES.has(input.rule) ? input.rule : "System";
  const channel = outcome === "simulated" ? "simulation" : input.channel && VALID_CHANNELS.has(input.channel) ? input.channel : "none";
  const source = typeof input.source === "string" && input.source.trim() !== "" ? input.source.trim() : rule;
  const target = typeof input.target === "string" && input.target.trim() !== "" ? input.target.trim() : void 0;
  const reason = typeof input.reason === "string" && input.reason.trim() !== "" ? input.reason.trim() : void 0;
  const requestedValue = input.requestedValue !== void 0 ? sanitizePrimitiveValue(input.requestedValue) : void 0;
  const rawConfirmed = outcome === "applied" && input.confirmedValue !== void 0 ? sanitizePrimitiveValue(input.confirmedValue) : outcome !== "applied" && (input.confirmedValue !== void 0 || requestedValue !== void 0) ? null : void 0;
  let confirmationState;
  if (outcome === "simulated") {
    confirmationState = "simulated";
  } else if (outcome === "applied") {
    confirmationState = rawConfirmed !== void 0 && rawConfirmed !== null ? "confirmed" : "unconfirmed";
  } else {
    confirmationState = "not_applicable";
  }
  const eventKind = input.eventKind ?? (outcome === "simulated" ? "simulation" : outcome === "applied" ? confirmationState === "confirmed" ? "physical_change" : "adapter_request" : "diagnostic");
  const clonedMetrics = cloneMetrics(input.metrics);
  return {
    ts,
    rule,
    outcome,
    eventKind,
    summary: input.summary,
    source,
    channel,
    confirmationState,
    ...target !== void 0 ? { target } : {},
    ...requestedValue !== void 0 ? { requestedValue } : {},
    ...rawConfirmed !== void 0 ? { confirmedValue: rawConfirmed } : {},
    ...clonedMetrics !== void 0 ? { metrics: clonedMetrics } : {},
    ...reason !== void 0 ? { reason } : {}
  };
}
function createDecisionState() {
  return {
    entries: [],
    lastDedupeMap: /* @__PURE__ */ new Map(),
    closed: false,
    abortControllers: /* @__PURE__ */ new Set(),
    pendingFlush: false,
    activeFlushPromise: null
  };
}
function getActiveDecisionState(adapter) {
  if (closedAdapters.has(adapter)) {
    return null;
  }
  let state = decisionStates.get(adapter);
  if (!state) {
    state = createDecisionState();
    decisionStates.set(adapter, state);
  }
  return state.closed ? null : state;
}
function recordDedupeKeyWithHardCap(map, key, now) {
  if (map.has(key)) {
    map.delete(key);
  }
  map.set(key, now);
  if (map.size <= MAX_DEDUPE_ENTRIES) {
    return;
  }
  for (const [existingKey, ts] of map) {
    if (now - ts >= DEDUPE_WINDOW_MS) {
      map.delete(existingKey);
    }
  }
  while (map.size > MAX_DEDUPE_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === void 0) {
      break;
    }
    map.delete(oldestKey);
  }
}
async function raceWriteWithTimeoutAndAbort(adapter, operation, timeoutMs, signal) {
  if (signal.aborted) {
    operation.catch(() => void 0);
    return { status: "aborted" };
  }
  const safeTimeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.round(timeoutMs) : DEFAULT_DECISION_WRITE_TIMEOUT_MS;
  const abortSignalWithTimeout = AbortSignal;
  return await new Promise((resolve) => {
    let settled = false;
    let timer;
    let fallbackTimeoutSignal = null;
    let onFallbackTimeout = null;
    let onAbort = null;
    const finish = (result) => {
      if (settled) {
        return;
      }
      settled = true;
      if (timer !== void 0 && typeof adapter.clearTimeout === "function") {
        adapter.clearTimeout(timer);
        timer = void 0;
      }
      if (fallbackTimeoutSignal !== null && onFallbackTimeout !== null) {
        fallbackTimeoutSignal.removeEventListener("abort", onFallbackTimeout);
        fallbackTimeoutSignal = null;
        onFallbackTimeout = null;
      }
      if (onAbort !== null) {
        signal.removeEventListener("abort", onAbort);
        onAbort = null;
      }
      resolve(result);
    };
    onAbort = () => {
      finish({ status: "aborted" });
    };
    signal.addEventListener("abort", onAbort, { once: true });
    if (typeof adapter.setTimeout === "function") {
      timer = adapter.setTimeout(() => {
        finish({ status: "timeout" });
      }, safeTimeoutMs);
    } else if (typeof abortSignalWithTimeout.timeout === "function") {
      fallbackTimeoutSignal = abortSignalWithTimeout.timeout(safeTimeoutMs);
      onFallbackTimeout = () => {
        finish({ status: "timeout" });
      };
      fallbackTimeoutSignal.addEventListener("abort", onFallbackTimeout, { once: true });
    }
    operation.then(
      () => finish({ status: "completed" }),
      (err) => finish({
        status: "error",
        errorMessage: err instanceof Error ? err.message : String(err)
      })
    );
  });
}
async function flushDecisionLog(adapter, state, dp, writeTimeoutMs) {
  if (state.closed || closedAdapters.has(adapter)) {
    return;
  }
  state.pendingFlush = true;
  if (state.activeFlushPromise) {
    await state.activeFlushPromise;
    return;
  }
  const runFlushLoop = async () => {
    try {
      while (state.pendingFlush && !state.closed && !closedAdapters.has(adapter)) {
        state.pendingFlush = false;
        const serialized = JSON.stringify(state.entries);
        const controller = new AbortController();
        state.abortControllers.add(controller);
        try {
          const writePromise = Promise.resolve(
            adapter.setStateChangedAsync(dp, { val: serialized, ack: true })
          );
          const outcome = await raceWriteWithTimeoutAndAbort(
            adapter,
            writePromise,
            writeTimeoutMs,
            controller.signal
          );
          if (outcome.status === "error") {
            (0, import_logger.writeLog)(
              `[DecisionLog] Non-critical error writing decision_log_json: ${outcome.errorMessage ?? "unknown"}`,
              "debug",
              adapter
            );
          } else if (outcome.status === "timeout") {
            (0, import_logger.writeLog)(
              `[DecisionLog] Timed out writing decision_log_json after ${writeTimeoutMs} ms; continuing without blocking.`,
              "debug",
              adapter
            );
            break;
          } else if (outcome.status === "aborted") {
            break;
          }
        } finally {
          state.abortControllers.delete(controller);
        }
      }
    } finally {
      state.activeFlushPromise = null;
    }
  };
  const loopPromise = runFlushLoop();
  state.activeFlushPromise = loopPromise;
  await loopPromise;
}
function isSimulationMode(adapter) {
  const cfg = adapter.config;
  return cfg.operation_mode === "simulation";
}
async function initDecisionLog(adapter) {
  closedAdapters.delete(adapter);
  const state = createDecisionState();
  decisionStates.set(adapter, state);
  const dp = (0, import_stateMapping.getDpPath)("decision_log_json");
  if (!dp) {
    return;
  }
  try {
    const existing = await adapter.getStateAsync(dp);
    if (state.closed || closedAdapters.has(adapter)) {
      return;
    }
    if (existing && typeof existing.val === "string" && existing.val.trim() !== "") {
      const parsed = JSON.parse(existing.val);
      if (Array.isArray(parsed)) {
        const validEntries = [];
        for (const item of parsed) {
          if (!item || typeof item !== "object" || Array.isArray(item)) {
            continue;
          }
          const raw = item;
          if (typeof raw.ts !== "number" || !Number.isFinite(raw.ts) || typeof raw.summary !== "string") {
            continue;
          }
          const normalized = normalizeDecisionEntry(
            {
              rule: VALID_RULES.has(raw.rule) ? raw.rule : "System",
              outcome: VALID_OUTCOMES.has(raw.outcome) ? raw.outcome : "applied",
              eventKind: raw.eventKind === "physical_change" || raw.eventKind === "adapter_request" || raw.eventKind === "simulation" || raw.eventKind === "diagnostic" ? raw.eventKind : void 0,
              summary: raw.summary,
              source: typeof raw.source === "string" ? raw.source : void 0,
              target: typeof raw.target === "string" ? raw.target : void 0,
              requestedValue: sanitizePrimitiveValue(raw.requestedValue),
              confirmedValue: sanitizePrimitiveValue(raw.confirmedValue),
              channel: VALID_CHANNELS.has(raw.channel) ? raw.channel : void 0,
              metrics: cloneMetrics(raw.metrics),
              reason: typeof raw.reason === "string" ? raw.reason : void 0
            },
            raw.ts
          );
          validEntries.push(normalized);
        }
        validEntries.sort((a, b) => b.ts - a.ts);
        const { maxEntries, retentionMs } = getDecisionLogLimits(adapter);
        state.entries = pruneDecisionEntries(validEntries, maxEntries, retentionMs, Date.now());
        if (state.entries.length !== validEntries.length && !state.closed && !closedAdapters.has(adapter)) {
          await flushDecisionLog(adapter, state, dp, DEFAULT_DECISION_WRITE_TIMEOUT_MS);
        }
      }
    }
  } catch {
    if (!state.closed) {
      state.entries = [];
    }
  }
  if (state.closed || closedAdapters.has(adapter)) {
    return;
  }
  if (isSimulationMode(adapter)) {
    const isDe = adapter.config.language === "de";
    await recordDecision(adapter, {
      rule: "System",
      outcome: "simulated",
      source: "System",
      channel: "simulation",
      confirmedValue: null,
      summary: isDe ? "Simulationsmodus (Dry-Run) aktiv: Regeln werden live berechnet, alle Hardware- & Relaisbefehle sind blockiert." : "Simulation mode (Dry-Run) active: Rules run on live telemetry while all hardware & relay writes are blocked."
    });
  }
}
async function recordDecision(adapter, input, options) {
  const state = getActiveDecisionState(adapter);
  if (!state) {
    return;
  }
  const now = Date.now();
  const entry = normalizeDecisionEntry(input, now);
  if (entry.outcome === "blocked" || entry.outcome === "skipped" || entry.outcome === "simulated") {
    const dedupeKey = `${entry.rule}|${entry.outcome}|${entry.target ?? ""}|${String(entry.requestedValue ?? "")}|${entry.reason ?? ""}|${entry.summary}`;
    const prevTs = state.lastDedupeMap.get(dedupeKey);
    if (prevTs !== void 0 && now - prevTs < DEDUPE_WINDOW_MS) {
      return;
    }
    recordDedupeKeyWithHardCap(state.lastDedupeMap, dedupeKey, now);
  }
  state.entries.unshift(entry);
  const { maxEntries, retentionMs } = getDecisionLogLimits(adapter);
  state.entries = pruneDecisionEntries(state.entries, maxEntries, retentionMs, now);
  const dp = (0, import_stateMapping.getDpPath)("decision_log_json");
  if (!dp) {
    return;
  }
  const timeoutMs = options?.writeTimeoutMs ?? DEFAULT_DECISION_WRITE_TIMEOUT_MS;
  await flushDecisionLog(adapter, state, dp, timeoutMs);
}
function getDecisionLog(adapter) {
  const state = decisionStates.get(adapter);
  if (!state || state.closed || closedAdapters.has(adapter)) {
    return [];
  }
  return state.entries.map(cloneDecisionEntry);
}
function clearDecisionLog(adapter) {
  closedAdapters.add(adapter);
  const state = decisionStates.get(adapter);
  if (state) {
    state.closed = true;
    state.pendingFlush = false;
    for (const controller of state.abortControllers) {
      try {
        controller.abort();
      } catch {
      }
    }
    state.abortControllers.clear();
    state.entries = [];
    state.lastDedupeMap.clear();
  }
  decisionStates.delete(adapter);
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  clearDecisionLog,
  getDecisionLog,
  initDecisionLog,
  isSimulationMode,
  recordDecision
});
//# sourceMappingURL=decisionLogger.js.map
