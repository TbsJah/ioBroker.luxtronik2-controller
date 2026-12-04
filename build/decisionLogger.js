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
const MAX_DECISION_ENTRIES = 50;
const DEDUPE_WINDOW_MS = 6e4;
const decisionStates = /* @__PURE__ */ new WeakMap();
function getDecisionState(adapter) {
  let state = decisionStates.get(adapter);
  if (!state) {
    state = {
      entries: [],
      lastDedupeMap: /* @__PURE__ */ new Map(),
      writeChain: Promise.resolve()
    };
    decisionStates.set(adapter, state);
  }
  return state;
}
function isSimulationMode(adapter) {
  const cfg = adapter.config;
  return cfg.operation_mode === "simulation";
}
async function initDecisionLog(adapter) {
  const state = getDecisionState(adapter);
  const dp = (0, import_stateMapping.getDpPath)("decision_log_json");
  if (!dp) {
    return;
  }
  try {
    const existing = await adapter.getStateAsync(dp);
    if (existing && typeof existing.val === "string" && existing.val.trim() !== "") {
      const parsed = JSON.parse(existing.val);
      if (Array.isArray(parsed)) {
        state.entries = parsed.filter(
          (item) => Boolean(item) && typeof item === "object" && typeof item.ts === "number" && typeof item.summary === "string"
        ).slice(0, MAX_DECISION_ENTRIES);
      }
    }
  } catch {
    state.entries = [];
  }
  if (isSimulationMode(adapter)) {
    const isDe = adapter.config.language === "de";
    await recordDecision(adapter, {
      rule: "System",
      outcome: "simulated",
      channel: "simulation",
      summary: isDe ? "Simulationsmodus (Dry-Run) aktiv: Regeln werden live berechnet, alle Hardware- & Relaisbefehle sind blockiert." : "Simulation mode (Dry-Run) active: Rules run on live telemetry while all hardware & relay writes are blocked."
    });
  }
}
async function recordDecision(adapter, input) {
  var _a, _b;
  const state = getDecisionState(adapter);
  const now = Date.now();
  if (input.outcome === "blocked" || input.outcome === "skipped" || input.outcome === "simulated") {
    const dedupeKey = `${input.rule}|${input.outcome}|${(_a = input.target) != null ? _a : ""}|${String((_b = input.requestedValue) != null ? _b : "")}|${input.summary}`;
    const prevTs = state.lastDedupeMap.get(dedupeKey);
    if (prevTs !== void 0 && now - prevTs < DEDUPE_WINDOW_MS) {
      return;
    }
    state.lastDedupeMap.set(dedupeKey, now);
    if (state.lastDedupeMap.size > 200) {
      for (const [k, ts] of state.lastDedupeMap) {
        if (now - ts >= DEDUPE_WINDOW_MS) {
          state.lastDedupeMap.delete(k);
        }
      }
    }
  }
  const entry = {
    ts: now,
    rule: input.rule,
    outcome: input.outcome,
    summary: input.summary,
    ...input.target !== void 0 ? { target: input.target } : {},
    ...input.requestedValue !== void 0 ? { requestedValue: input.requestedValue } : {},
    ...input.confirmedValue !== void 0 ? { confirmedValue: input.confirmedValue } : {},
    ...input.channel !== void 0 ? { channel: input.channel } : {},
    ...input.metrics !== void 0 ? { metrics: input.metrics } : {},
    ...input.reason !== void 0 ? { reason: input.reason } : {}
  };
  state.entries.unshift(entry);
  if (state.entries.length > MAX_DECISION_ENTRIES) {
    state.entries.length = MAX_DECISION_ENTRIES;
  }
  const dp = (0, import_stateMapping.getDpPath)("decision_log_json");
  if (!dp) {
    return;
  }
  const serialized = JSON.stringify(state.entries);
  const writeOp = state.writeChain.then(async () => {
    try {
      await adapter.setStateChangedAsync(dp, { val: serialized, ack: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      (0, import_logger.writeLog)(`[DecisionLog] Non-critical error writing decision_log_json: ${msg}`, "debug", adapter);
    }
  });
  state.writeChain = writeOp.catch(() => void 0);
  await writeOp;
}
function getDecisionLog(adapter) {
  const state = decisionStates.get(adapter);
  return state ? [...state.entries] : [];
}
function clearDecisionLog(adapter) {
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
