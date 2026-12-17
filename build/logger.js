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
var logger_exports = {};
__export(logger_exports, {
  LOGGER_POLICY: () => LOGGER_POLICY,
  createInstanceLogger: () => createInstanceLogger,
  getRecentStructuredLogs: () => getRecentStructuredLogs,
  initLogger: () => initLogger,
  runWithLoggerContext: () => runWithLoggerContext,
  setCustomDebug: () => setCustomDebug,
  unregisterLogger: () => unregisterLogger,
  writeLog: () => writeLog
});
module.exports = __toCommonJS(logger_exports);
var import_node_async_hooks = require("node:async_hooks");
const LOGGER_POLICY = {
  redirectCustomDebugToInfo: true,
  defaultThrottleWindowMs: 6e4,
  maxThrottleKeysPerInstance: 200,
  maxStructuredRingEntries: 100
};
const instanceStates = /* @__PURE__ */ new WeakMap();
const unregisteredAdapters = /* @__PURE__ */ new WeakSet();
const activeAdapters = /* @__PURE__ */ new Set();
const loggerContext = new import_node_async_hooks.AsyncLocalStorage();
let fallbackAdapter = null;
function createInstanceState(customDebugActive) {
  return {
    customDebugActive,
    throttleBuckets: /* @__PURE__ */ new Map(),
    recentEntries: []
  };
}
function cloneContext(context) {
  if (!context || typeof context !== "object" || Array.isArray(context)) {
    return void 0;
  }
  const copy = {};
  let hasKeys = false;
  for (const [k, v] of Object.entries(context)) {
    if (v === null || typeof v === "string" || typeof v === "boolean") {
      copy[k] = v;
      hasKeys = true;
    } else if (typeof v === "number") {
      copy[k] = Number.isFinite(v) ? v : null;
      hasKeys = true;
    }
  }
  return hasKeys ? copy : void 0;
}
function resolveAdapter(explicitAdapter) {
  if (explicitAdapter) {
    return unregisteredAdapters.has(explicitAdapter) ? null : explicitAdapter;
  }
  const contextAdapter = loggerContext.getStore();
  if (contextAdapter) {
    return unregisteredAdapters.has(contextAdapter) ? null : contextAdapter;
  }
  if (fallbackAdapter && !unregisteredAdapters.has(fallbackAdapter)) {
    return fallbackAdapter;
  }
  return null;
}
function evaluateThrottle(state, key, windowMs, nowMs) {
  const existing = state.throttleBuckets.get(key);
  if (existing && nowMs - existing.lastEmittedAt < windowMs) {
    existing.suppressedCount += 1;
    return { emit: false, suppressedCount: 0 };
  }
  const suppressedCount = existing ? existing.suppressedCount : 0;
  if (state.throttleBuckets.has(key)) {
    state.throttleBuckets.delete(key);
  }
  state.throttleBuckets.set(key, { lastEmittedAt: nowMs, suppressedCount: 0 });
  if (state.throttleBuckets.size > LOGGER_POLICY.maxThrottleKeysPerInstance) {
    for (const [k, bucket] of state.throttleBuckets) {
      if (nowMs - bucket.lastEmittedAt >= windowMs) {
        state.throttleBuckets.delete(k);
      }
    }
    while (state.throttleBuckets.size > LOGGER_POLICY.maxThrottleKeysPerInstance) {
      const oldest = state.throttleBuckets.keys().next().value;
      if (oldest === void 0) {
        break;
      }
      state.throttleBuckets.delete(oldest);
    }
  }
  return { emit: true, suppressedCount };
}
function formatLogMessage(text, meta, suppressedCount) {
  const prefixes = [];
  if ((meta == null ? void 0 : meta.component) && meta.component.trim() !== "") {
    prefixes.push(`[${meta.component.trim()}]`);
  }
  if ((meta == null ? void 0 : meta.code) && meta.code.trim() !== "") {
    prefixes.push(`[${meta.code.trim()}]`);
  }
  let formatted = prefixes.length > 0 ? `${prefixes.join(" ")} ${text}` : text;
  if (suppressedCount > 0) {
    formatted += ` (+${suppressedCount} suppressed)`;
  }
  return formatted;
}
function initLogger(adapterInstance) {
  if (!adapterInstance) {
    return;
  }
  unregisteredAdapters.delete(adapterInstance);
  const initialDebug = Boolean(adapterInstance.isDebugLogActive);
  if (!instanceStates.has(adapterInstance)) {
    instanceStates.set(adapterInstance, createInstanceState(initialDebug));
  }
  activeAdapters.add(adapterInstance);
  fallbackAdapter = adapterInstance;
}
function unregisterLogger(adapterInstance) {
  if (!adapterInstance) {
    return;
  }
  unregisteredAdapters.add(adapterInstance);
  activeAdapters.delete(adapterInstance);
  const state = instanceStates.get(adapterInstance);
  if (state) {
    state.throttleBuckets.clear();
    state.recentEntries = [];
  }
  instanceStates.delete(adapterInstance);
  if (fallbackAdapter === adapterInstance) {
    let nextFallback = null;
    for (const inst of activeAdapters) {
      if (!unregisteredAdapters.has(inst)) {
        nextFallback = inst;
      }
    }
    fallbackAdapter = nextFallback;
  }
}
function runWithLoggerContext(adapterInstance, fn) {
  return loggerContext.run(adapterInstance, fn);
}
function setCustomDebug(active, adapterInstance) {
  const target = resolveAdapter(adapterInstance);
  if (!target) {
    return;
  }
  const existing = instanceStates.get(target);
  if (existing) {
    existing.customDebugActive = active;
  } else {
    instanceStates.set(target, createInstanceState(active));
  }
}
function getRecentStructuredLogs(adapterInstance) {
  if (!adapterInstance || unregisteredAdapters.has(adapterInstance)) {
    return [];
  }
  const state = instanceStates.get(adapterInstance);
  if (!state) {
    return [];
  }
  return state.recentEntries.map((entry) => ({
    ...entry,
    ...entry.context ? { context: { ...entry.context } } : {}
  }));
}
function createInstanceLogger(adapterInstance) {
  initLogger(adapterInstance);
  return {
    writeLog: (text, level = "info", meta) => writeLog(text, level, adapterInstance, meta),
    writeStructured: (code, text, level = "info", meta) => writeLog(text, level, adapterInstance, { ...meta, code }),
    setCustomDebug: (active) => setCustomDebug(active, adapterInstance),
    getRecentEntries: () => getRecentStructuredLogs(adapterInstance)
  };
}
function writeLog(text, level = "info", adapterInstance, meta) {
  const target = resolveAdapter(adapterInstance);
  if (!target || !target.log) {
    return;
  }
  const state = instanceStates.get(target);
  const isDebugActive = state ? state.customDebugActive : Boolean(target.isDebugLogActive);
  if (level === "debug" && !isDebugActive) {
    return;
  }
  const nowMs = Date.now();
  let suppressedCount = 0;
  if ((meta == null ? void 0 : meta.throttleKey) && meta.critical !== true && state) {
    const windowMs = typeof meta.throttleMs === "number" && Number.isFinite(meta.throttleMs) && meta.throttleMs > 0 ? Math.round(meta.throttleMs) : LOGGER_POLICY.defaultThrottleWindowMs;
    const throttleResult = evaluateThrottle(state, meta.throttleKey, windowMs, nowMs);
    if (!throttleResult.emit) {
      return;
    }
    suppressedCount = throttleResult.suppressedCount;
  }
  const targetLevel = level === "debug" ? "info" : level;
  const formattedMessage = formatLogMessage(text, meta, suppressedCount);
  if (state && ((meta == null ? void 0 : meta.code) || (meta == null ? void 0 : meta.component) || (meta == null ? void 0 : meta.context))) {
    const entry = {
      ts: nowMs,
      level,
      emittedLevel: targetLevel,
      message: text,
      ...meta.code ? { code: meta.code } : {},
      ...meta.component ? { component: meta.component } : {},
      ...meta.context ? { context: cloneContext(meta.context) } : {},
      suppressedCount
    };
    state.recentEntries.unshift(entry);
    if (state.recentEntries.length > LOGGER_POLICY.maxStructuredRingEntries) {
      state.recentEntries.length = LOGGER_POLICY.maxStructuredRingEntries;
    }
  }
  const logFn = target.log[targetLevel];
  if (typeof logFn === "function") {
    logFn.call(target.log, formattedMessage);
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  LOGGER_POLICY,
  createInstanceLogger,
  getRecentStructuredLogs,
  initLogger,
  runWithLoggerContext,
  setCustomDebug,
  unregisterLogger,
  writeLog
});
//# sourceMappingURL=logger.js.map
