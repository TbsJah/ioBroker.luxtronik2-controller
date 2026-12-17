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
var utils_exports = {};
__export(utils_exports, {
  abortAdapterDelays: () => abortAdapterDelays,
  delay: () => delay,
  delayWithStatus: () => delayWithStatus,
  getNumber: () => getNumber,
  getStateAgeMs: () => getStateAgeMs,
  hasConfirmedState: () => hasConfirmedState,
  hasGoodStateQuality: () => hasGoodStateQuality,
  isStateFresh: () => isStateFresh,
  parseStrictFiniteNumber: () => parseStrictFiniteNumber,
  readReliableNumberState: () => readReliableNumberState
});
module.exports = __toCommonJS(utils_exports);
const STRICT_NUMBER_REGEX = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/;
const MAX_FUTURE_SKEW_MS = 6e4;
const MAX_NODE_TIMEOUT_MS = 2147483647;
const activeDelayAborters = /* @__PURE__ */ new WeakMap();
function registerActiveDelay(adapter, abortFn) {
  let set = activeDelayAborters.get(adapter);
  if (!set) {
    set = /* @__PURE__ */ new Set();
    activeDelayAborters.set(adapter, set);
  }
  set.add(abortFn);
  return () => {
    set == null ? void 0 : set.delete(abortFn);
  };
}
function normalizeUnitString(unit) {
  if (typeof unit !== "string") {
    return null;
  }
  const norm = unit.trim().toLowerCase().replace(/\s+/g, "");
  return norm !== "" ? norm : null;
}
function parseStrictFiniteNumber(raw) {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed === "" || !STRICT_NUMBER_REGEX.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed.replace(",", "."));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}
function hasGoodStateQuality(state) {
  return Boolean(state && (state.q === void 0 || state.q === null || state.q === 0));
}
function hasConfirmedState(state) {
  return Boolean(state && state.ack !== false);
}
function getStateAgeMs(state, nowMs = Date.now()) {
  if (!state || typeof state.ts !== "number" || !Number.isFinite(state.ts) || state.ts <= 0) {
    return null;
  }
  return nowMs - state.ts;
}
function isStateFresh(state, maxAgeMs, nowMs = Date.now()) {
  if (!hasGoodStateQuality(state)) {
    return false;
  }
  if (!Number.isFinite(maxAgeMs) || maxAgeMs <= 0) {
    return true;
  }
  const ageMs = getStateAgeMs(state, nowMs);
  if (ageMs === null) {
    return true;
  }
  return ageMs <= maxAgeMs && ageMs >= -MAX_FUTURE_SKEW_MS;
}
function readReliableNumberState(state, options = {}) {
  var _a, _b, _c;
  if (!state || state.val === null || state.val === void 0 || state.val === "") {
    return { ok: false, reason: "missing", detail: `val=${String(state == null ? void 0 : state.val)}` };
  }
  if (!hasGoodStateQuality(state)) {
    const qDetail = typeof state.q === "number" && Number.isFinite(state.q) ? `0x${state.q.toString(16)}` : String(state.q);
    return { ok: false, reason: "bad_quality", detail: `q=${qDetail}` };
  }
  if (options.requireAck !== false && state.ack === false) {
    return { ok: false, reason: "unconfirmed", detail: "ack=false" };
  }
  if (typeof state.val !== "number" && typeof state.val !== "string") {
    return { ok: false, reason: "invalid_type", detail: `type=${typeof state.val}` };
  }
  const num = parseStrictFiniteNumber(state.val);
  if (num === null) {
    return { ok: false, reason: "invalid_number", detail: `val=${String(state.val)}` };
  }
  if (options.integer === true && !Number.isInteger(num)) {
    return { ok: false, reason: "invalid_number", detail: `non-integer=${num}` };
  }
  const nowMs = (_a = options.nowMs) != null ? _a : Date.now();
  let ts = null;
  let ageMs = null;
  if (state.ts !== void 0 && state.ts !== null) {
    if (typeof state.ts !== "number" || !Number.isFinite(state.ts) || state.ts <= 0) {
      return { ok: false, reason: "invalid_timestamp", detail: `ts=${String(state.ts)}` };
    }
    ts = state.ts;
    ageMs = nowMs - state.ts;
    if (ageMs < -MAX_FUTURE_SKEW_MS) {
      return {
        ok: false,
        reason: "future_timestamp",
        detail: `future=${Math.round(-ageMs / 1e3)}s`
      };
    }
    if (options.maxAgeMs !== void 0 && Number.isFinite(options.maxAgeMs) && options.maxAgeMs > 0) {
      if (ageMs > options.maxAgeMs) {
        return {
          ok: false,
          reason: "stale",
          detail: `age=${Math.round(ageMs / 1e3)}s>max=${Math.round(options.maxAgeMs / 1e3)}s`
        };
      }
    }
  } else if (options.requireTimestamp === true) {
    return { ok: false, reason: "invalid_timestamp", detail: "ts=missing" };
  }
  const expectedUnit = normalizeUnitString(options.expectedUnit);
  const actualUnit = normalizeUnitString(options.actualUnit);
  if (expectedUnit && actualUnit && expectedUnit !== actualUnit) {
    return {
      ok: false,
      reason: "unit_mismatch",
      detail: `expected=${expectedUnit},actual=${actualUnit}`
    };
  }
  if (options.min !== void 0 && num < options.min || options.max !== void 0 && num > options.max) {
    return {
      ok: false,
      reason: "out_of_range",
      detail: `val=${num},range=[${(_b = options.min) != null ? _b : "-inf"},${(_c = options.max) != null ? _c : "+inf"}]`
    };
  }
  return {
    ok: true,
    value: num,
    quality: typeof state.q === "number" && Number.isFinite(state.q) ? state.q : 0,
    ack: typeof state.ack === "boolean" ? state.ack : null,
    ts,
    ageMs: ageMs !== null ? Math.max(0, ageMs) : null,
    unit: actualUnit != null ? actualUnit : expectedUnit
  };
}
function getNumber(state, fallback = 0) {
  const parsed = parseStrictFiniteNumber(state == null ? void 0 : state.val);
  return parsed !== null ? parsed : fallback;
}
function abortAdapterDelays(adapter) {
  const aborters = activeDelayAborters.get(adapter);
  if (!aborters || aborters.size === 0) {
    return;
  }
  const copy = Array.from(aborters);
  aborters.clear();
  for (const abortFn of copy) {
    try {
      abortFn();
    } catch {
    }
  }
}
function delayWithStatus(adapter, ms, options = {}) {
  const startTs = Date.now();
  const { signal, deadlineMs, throwOnAbort = false, rejectOnUnavailableTimer = false } = options;
  if (signal == null ? void 0 : signal.aborted) {
    if (throwOnAbort) {
      return Promise.reject(
        signal.reason instanceof Error ? signal.reason : new Error("Delay aborted before start")
      );
    }
    return Promise.resolve({ completed: false, reason: "aborted", elapsedMs: 0 });
  }
  if (!Number.isFinite(ms) || ms <= 0) {
    return Promise.resolve({ completed: true, reason: "zero_duration", elapsedMs: 0 });
  }
  let effectiveMs = Math.min(Math.round(ms), MAX_NODE_TIMEOUT_MS);
  let hitDeadline = false;
  if (deadlineMs !== void 0 && Number.isFinite(deadlineMs)) {
    const remainingToDeadline = Math.floor(deadlineMs - startTs);
    if (remainingToDeadline <= 0) {
      return Promise.resolve({ completed: false, reason: "deadline_exceeded", elapsedMs: 0 });
    }
    if (remainingToDeadline < effectiveMs) {
      effectiveMs = remainingToDeadline;
      hitDeadline = true;
    }
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    let handle;
    let onSignalAbort = null;
    let unregisterInstanceAbort = null;
    const cleanup = () => {
      if (handle !== void 0) {
        try {
          adapter.clearTimeout(handle);
        } catch {
        }
        handle = void 0;
      }
      if (signal && onSignalAbort) {
        signal.removeEventListener("abort", onSignalAbort);
        onSignalAbort = null;
      }
      if (unregisterInstanceAbort) {
        unregisterInstanceAbort();
        unregisterInstanceAbort = null;
      }
    };
    const finish = (completed, reason, shouldReject = false, errMsg) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      const elapsedMs = Math.max(0, Date.now() - startTs);
      if (shouldReject) {
        reject(new Error(errMsg != null ? errMsg : `Delay interrupted (${reason})`));
        return;
      }
      resolve({ completed, reason, elapsedMs });
    };
    onSignalAbort = () => {
      const msg = (signal == null ? void 0 : signal.reason) instanceof Error ? signal.reason.message : "Delay aborted";
      finish(false, "aborted", throwOnAbort, msg);
    };
    if (signal) {
      signal.addEventListener("abort", onSignalAbort, { once: true });
    }
    unregisterInstanceAbort = registerActiveDelay(adapter, () => {
      finish(false, "aborted", throwOnAbort, "Adapter delay aborted due to shutdown");
    });
    try {
      handle = adapter.setTimeout(() => {
        handle = void 0;
        if (hitDeadline) {
          finish(false, "deadline_exceeded");
        } else {
          finish(true, "completed");
        }
      }, effectiveMs);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      finish(false, "timer_unavailable", rejectOnUnavailableTimer, `Adapter timer unavailable: ${msg}`);
      return;
    }
    if (handle === void 0) {
      finish(false, "timer_unavailable", rejectOnUnavailableTimer, "Adapter timer unavailable (shutdown)");
    }
  });
}
async function delay(adapter, ms, options) {
  await delayWithStatus(adapter, ms, options);
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  abortAdapterDelays,
  delay,
  delayWithStatus,
  getNumber,
  getStateAgeMs,
  hasConfirmedState,
  hasGoodStateQuality,
  isStateFresh,
  parseStrictFiniteNumber,
  readReliableNumberState
});
//# sourceMappingURL=utils.js.map
