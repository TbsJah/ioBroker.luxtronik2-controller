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
  createInstanceLogger: () => createInstanceLogger,
  initLogger: () => initLogger,
  runWithLoggerContext: () => runWithLoggerContext,
  setCustomDebug: () => setCustomDebug,
  unregisterLogger: () => unregisterLogger,
  writeLog: () => writeLog
});
module.exports = __toCommonJS(logger_exports);
var import_node_async_hooks = require("node:async_hooks");
const instanceStates = /* @__PURE__ */ new WeakMap();
const activeAdapters = /* @__PURE__ */ new Set();
const loggerContext = new import_node_async_hooks.AsyncLocalStorage();
let fallbackAdapter = null;
function resolveAdapter(explicitAdapter) {
  var _a;
  return (_a = explicitAdapter != null ? explicitAdapter : loggerContext.getStore()) != null ? _a : fallbackAdapter;
}
function initLogger(adapterInstance) {
  const initialDebug = Boolean(adapterInstance.isDebugLogActive);
  if (!instanceStates.has(adapterInstance)) {
    instanceStates.set(adapterInstance, { customDebugActive: initialDebug });
  }
  activeAdapters.add(adapterInstance);
  fallbackAdapter = adapterInstance;
}
function unregisterLogger(adapterInstance) {
  activeAdapters.delete(adapterInstance);
  instanceStates.delete(adapterInstance);
  if (fallbackAdapter === adapterInstance) {
    let nextFallback = null;
    for (const inst of activeAdapters) {
      nextFallback = inst;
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
    instanceStates.set(target, { customDebugActive: active });
  }
}
function createInstanceLogger(adapterInstance) {
  initLogger(adapterInstance);
  return {
    writeLog: (text, level = "info") => writeLog(text, level, adapterInstance),
    setCustomDebug: (active) => setCustomDebug(active, adapterInstance)
  };
}
function writeLog(text, level = "info", adapterInstance) {
  var _a, _b;
  const target = resolveAdapter(adapterInstance);
  if (!target) {
    return;
  }
  const state = instanceStates.get(target);
  const isDebugActive = state ? state.customDebugActive : Boolean(target.isDebugLogActive);
  if (level === "debug" && !isDebugActive) {
    return;
  }
  const targetLevel = level === "debug" ? "info" : level;
  (_b = (_a = target.log)[targetLevel]) == null ? void 0 : _b.call(_a, text);
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  createInstanceLogger,
  initLogger,
  runWithLoggerContext,
  setCustomDebug,
  unregisterLogger,
  writeLog
});
//# sourceMappingURL=logger.js.map
