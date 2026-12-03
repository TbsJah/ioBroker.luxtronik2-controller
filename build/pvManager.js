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
var pvManager_exports = {};
__export(pvManager_exports, {
  evaluatePvBoost: () => evaluatePvBoost,
  forceResetPvBoost: () => forceResetPvBoost,
  handlePvCycleCheck: () => handlePvCycleCheck,
  handlePvFeedInChange: () => handlePvFeedInChange,
  initPvManagement: () => initPvManagement,
  isPvBoostActive: () => isPvBoostActive,
  isPvWaitingForCycleEnd: () => isPvWaitingForCycleEnd
});
module.exports = __toCommonJS(pvManager_exports);
var import_convert = require("./convert");
var import_logger = require("./logger");
var import_stateMapping = require("./stateMapping");
const MIN_REAL_SURPLUS_FOR_START_W = 100;
const DEFAULT_SENSOR_MAX_AGE_MS = 5 * 60 * 1e3;
const MAX_WATCHDOG_INTERVAL_MS = 60 * 1e3;
const MIN_WW_TARGET_C = 30;
const MAX_WW_TARGET_C = 70;
const pvStates = /* @__PURE__ */ new WeakMap();
function createEmptySample() {
  return { value: 0, valid: false, ts: 0, receivedAt: 0 };
}
function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  promise.catch(() => void 0);
  return { promise, resolve, reject };
}
function createInitialPvState() {
  return {
    pvStartTimer: void 0,
    pvStopTimer: void 0,
    pvWatchdogInterval: void 0,
    pvIsBoostActive: false,
    pvWaitingForCycleEnd: false,
    activeBoostWwApplied: false,
    activeBoostHzApplied: false,
    isEvaluatingPv: false,
    deactivatingPromise: null,
    pendingEvalDeferred: null,
    pendingForceReapply: false,
    gridNetSample: createEmptySample(),
    gridImportSample: createEmptySample(),
    batteryNetSample: createEmptySample(),
    batteryDischargeSample: createEmptySample(),
    wpPowerSample: createEmptySample(),
    originalWw: null,
    originalHz: null,
    systemLatitude: null,
    systemLongitude: null,
    sunsetBlockLoggedDate: "",
    lastStaleWarnTs: 0
  };
}
function getPvState(adapter) {
  let state = pvStates.get(adapter);
  if (!state) {
    state = createInitialPvState();
    pvStates.set(adapter, state);
  }
  return state;
}
function isPvBoostActive(adapter) {
  var _a, _b;
  return (_b = (_a = pvStates.get(adapter)) == null ? void 0 : _a.pvIsBoostActive) != null ? _b : false;
}
function isPvWaitingForCycleEnd(adapter) {
  var _a, _b;
  return (_b = (_a = pvStates.get(adapter)) == null ? void 0 : _a.pvWaitingForCycleEnd) != null ? _b : false;
}
function parseConfigFloat(val, fallback = 0) {
  if (typeof val === "number" && Number.isFinite(val)) {
    return val;
  }
  if (typeof val === "string" && val.trim() !== "") {
    const parsed = parseFloat(val.trim().replace(",", "."));
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}
function readFiniteStateNumber(state) {
  if (!state || state.val === null || state.val === void 0 || state.val === "") {
    return null;
  }
  const parsed = parseConfigFloat(state.val, NaN);
  return Number.isFinite(parsed) ? parsed : null;
}
function getSensorMaxAgeMs(config) {
  const configuredSec = parseConfigFloat(config.pv_sensor_max_age_sec, NaN);
  if (Number.isFinite(configuredSec) && configuredSec >= 5) {
    return configuredSec * 1e3;
  }
  return DEFAULT_SENSOR_MAX_AGE_MS;
}
function isSampleFresh(sample, now, maxAgeMs) {
  if (!sample.valid || sample.receivedAt <= 0) {
    return false;
  }
  const effectiveTs = sample.ts > 0 ? Math.min(sample.ts, sample.receivedAt) : sample.receivedAt;
  return now - effectiveTs <= maxAgeMs;
}
function stopFreshnessWatchdog(adapter) {
  const state = getPvState(adapter);
  if (state.pvWatchdogInterval) {
    adapter.clearInterval(state.pvWatchdogInterval);
    state.pvWatchdogInterval = void 0;
  }
}
function syncFreshnessWatchdog(adapter) {
  const state = getPvState(adapter);
  const needsWatchdog = state.pvIsBoostActive || state.pvWaitingForCycleEnd || Boolean(state.pvStartTimer) || Boolean(state.pvStopTimer);
  if (needsWatchdog) {
    if (!state.pvWatchdogInterval) {
      const maxAgeMs = getSensorMaxAgeMs(adapter.config);
      const intervalMs = Math.min(MAX_WATCHDOG_INTERVAL_MS, Math.max(1e3, Math.floor(maxAgeMs / 2)));
      state.pvWatchdogInterval = adapter.setInterval(() => {
        if (!adapter.config.pv_active) {
          stopFreshnessWatchdog(adapter);
          return;
        }
        processSurplusThresholds(adapter);
      }, intervalMs);
    }
  } else {
    stopFreshnessWatchdog(adapter);
  }
}
function getLocalDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
function calculateSunEventTimestamp(date, lat, lon, isSunrise) {
  const rad = Math.PI / 180;
  const deg = 180 / Math.PI;
  const startOfYear = Date.UTC(date.getFullYear(), 0, 1);
  const currentDay = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const dayOfYear = Math.floor((currentDay - startOfYear) / 864e5) + 1;
  const lngHour = lon / 15;
  const t = dayOfYear + ((isSunrise ? 6 : 18) - lngHour) / 24;
  const meanAnomaly = 0.9856 * t - 3.289;
  let trueLong = meanAnomaly + 1.916 * Math.sin(meanAnomaly * rad) + 0.02 * Math.sin(2 * meanAnomaly * rad) + 282.634;
  trueLong = (trueLong % 360 + 360) % 360;
  let rightAscension = Math.atan(0.91764 * Math.tan(trueLong * rad)) * deg;
  rightAscension = (rightAscension % 360 + 360) % 360;
  const lQuadrant = Math.floor(trueLong / 90) * 90;
  const raQuadrant = Math.floor(rightAscension / 90) * 90;
  rightAscension = (rightAscension + (lQuadrant - raQuadrant)) / 15;
  const sinDec = 0.39782 * Math.sin(trueLong * rad);
  const cosDec = Math.cos(Math.asin(sinDec));
  const cosH = (Math.cos(90.8333 * rad) - sinDec * Math.sin(lat * rad)) / (cosDec * Math.cos(lat * rad));
  if (cosH > 1 || cosH < -1) {
    return null;
  }
  const hourAngle = isSunrise ? (360 - Math.acos(cosH) * deg) / 15 : Math.acos(cosH) * deg / 15;
  const localMeanTime = hourAngle + rightAscension - 0.06571 * t - 6.622;
  const utcHours = ((localMeanTime - lngHour) % 24 + 24) % 24;
  const solarNoonUtcHours = 12 - lngHour;
  if (isSunrise) {
    const hoursBeforeNoon = ((solarNoonUtcHours - utcHours) % 24 + 24) % 24;
    return currentDay + (solarNoonUtcHours - hoursBeforeNoon) * 36e5;
  }
  const hoursAfterNoon = ((utcHours - solarNoonUtcHours) % 24 + 24) % 24;
  return currentDay + (solarNoonUtcHours + hoursAfterNoon) * 36e5;
}
function getSunBlockStatus(adapter) {
  const config = adapter.config;
  const state = getPvState(adapter);
  if (!config.pv_sunset_cutoff_active || state.systemLatitude === null || state.systemLongitude === null) {
    return "none";
  }
  const bufferMinutes = Math.max(0, parseConfigFloat(config.pv_sunset_buffer, 60));
  const now = /* @__PURE__ */ new Date();
  const nowTs = now.getTime();
  const sunriseTs = calculateSunEventTimestamp(now, state.systemLatitude, state.systemLongitude, true);
  const sunsetTs = calculateSunEventTimestamp(now, state.systemLatitude, state.systemLongitude, false);
  if (sunriseTs === null || sunsetTs === null) {
    return "none";
  }
  const todayKey = getLocalDateKey(now);
  if (nowTs < sunriseTs || nowTs >= sunsetTs) {
    if (state.sunsetBlockLoggedDate !== `${todayKey}:night`) {
      state.sunsetBlockLoggedDate = `${todayKey}:night`;
      const sunriseStr = new Date(sunriseTs).toLocaleTimeString("de-DE", {
        hour: "2-digit",
        minute: "2-digit"
      });
      const sunsetStr = new Date(sunsetTs).toLocaleTimeString("de-DE", {
        hour: "2-digit",
        minute: "2-digit"
      });
      (0, import_logger.writeLog)(
        `[PV] Night lock active (outside daylight ${sunriseStr}\u2013${sunsetStr}): Blocking PV boost.`,
        "info"
      );
    }
    return "night";
  }
  const cutoffTs = sunsetTs - bufferMinutes * 6e4;
  if (bufferMinutes > 0 && nowTs >= cutoffTs) {
    if (state.sunsetBlockLoggedDate !== `${todayKey}:cutoff`) {
      state.sunsetBlockLoggedDate = `${todayKey}:cutoff`;
      const sunsetStr = new Date(sunsetTs).toLocaleTimeString("de-DE", {
        hour: "2-digit",
        minute: "2-digit"
      });
      (0, import_logger.writeLog)(
        `[PV] Sunset cutoff active: Blocking new PV boost starts (${bufferMinutes} min buffer before sunset at ${sunsetStr}).`,
        "info"
      );
    }
    return "cutoff";
  }
  return "none";
}
function computeSurplus(state, config, now = Date.now()) {
  var _a, _b, _c, _d;
  const maxAgeMs = getSensorMaxAgeMs(config);
  const hasGridImportDp = Boolean((_a = config.pv_grid_import_dp) == null ? void 0 : _a.trim());
  const hasBatteryDp = Boolean(config.pv_battery_active && ((_b = config.pv_battery_dp) == null ? void 0 : _b.trim()));
  const hasBatteryDischargeDp = Boolean(config.pv_battery_active && ((_c = config.pv_battery_discharge_dp) == null ? void 0 : _c.trim()));
  const hasWpPowerDp = Boolean(config.pv_wp_power_active && ((_d = config.pv_wp_power_dp) == null ? void 0 : _d.trim()));
  let mandatoryFresh = true;
  let staleReason = "";
  if (!isSampleFresh(state.gridNetSample, now, maxAgeMs)) {
    mandatoryFresh = false;
    staleReason = state.gridNetSample.valid ? `grid feed-in value is stale (> ${Math.round(maxAgeMs / 1e3)}s old)` : "grid feed-in value is unavailable/invalid";
  } else if (hasGridImportDp && !state.gridImportSample.valid) {
    mandatoryFresh = false;
    staleReason = "grid import value is unavailable/invalid";
  } else if (hasBatteryDp && !state.batteryNetSample.valid) {
    mandatoryFresh = false;
    staleReason = "battery power value is unavailable/invalid";
  } else if (hasBatteryDischargeDp && !state.batteryDischargeSample.valid) {
    mandatoryFresh = false;
    staleReason = "battery discharge value is unavailable/invalid";
  } else if (hasWpPowerDp && !state.wpPowerSample.valid) {
    mandatoryFresh = false;
    staleReason = "WP power value is unavailable/invalid";
  }
  const gridNetW = isSampleFresh(state.gridNetSample, now, maxAgeMs) ? state.gridNetSample.value : 0;
  const gridImportW = hasGridImportDp && state.gridImportSample.valid ? state.gridImportSample.value : 0;
  let batteryNetW = 0;
  if (hasBatteryDp && state.batteryNetSample.valid) {
    if (state.batteryNetSample.value > 0 && !isSampleFresh(state.batteryNetSample, now, maxAgeMs)) {
      batteryNetW = 0;
      if (!staleReason) {
        staleReason = "battery charge surplus value is stale";
      }
    } else {
      batteryNetW = state.batteryNetSample.value;
    }
  }
  const batteryDischargeW = hasBatteryDischargeDp && state.batteryDischargeSample.valid ? state.batteryDischargeSample.value : 0;
  let effectiveWpW = 0;
  if (hasWpPowerDp && state.wpPowerSample.valid) {
    if (state.wpPowerSample.value > 0 && !isSampleFresh(state.wpPowerSample, now, maxAgeMs)) {
      effectiveWpW = 0;
      if (!staleReason) {
        staleReason = "WP power compensation value is stale";
      }
    } else {
      effectiveWpW = state.wpPowerSample.value;
    }
  }
  const netGridW = gridNetW - gridImportW;
  const netBatteryW = batteryNetW - batteryDischargeW;
  const realSurplusW = Math.round(netGridW + netBatteryW);
  const totalSurplusW = Math.round(realSurplusW + effectiveWpW);
  return { realSurplusW, totalSurplusW, effectiveWpW, mandatoryFresh, staleReason };
}
function hasSufficientRealSurplusForStart(config, realSurplusW, effectiveWpW) {
  if (!config.pv_wp_power_active || effectiveWpW <= 0) {
    return true;
  }
  return realSurplusW >= MIN_REAL_SURPLUS_FOR_START_W;
}
function updateSensorCache(adapter, id, stateObj) {
  var _a, _b, _c, _d, _e;
  const config = adapter.config;
  if (!config.pv_active) {
    return false;
  }
  const isGridDp = id === ((_a = config.pv_feed_in_dp) == null ? void 0 : _a.trim());
  const isGridImportDp = Boolean((_b = config.pv_grid_import_dp) == null ? void 0 : _b.trim()) && id === config.pv_grid_import_dp.trim();
  const isBatteryDp = config.pv_battery_active && id === ((_c = config.pv_battery_dp) == null ? void 0 : _c.trim());
  const isBatteryDischargeDp = config.pv_battery_active && Boolean((_d = config.pv_battery_discharge_dp) == null ? void 0 : _d.trim()) && id === config.pv_battery_discharge_dp.trim();
  const isWpPowerDp = config.pv_wp_power_active && id === ((_e = config.pv_wp_power_dp) == null ? void 0 : _e.trim());
  if (!isGridDp && !isGridImportDp && !isBatteryDp && !isBatteryDischargeDp && !isWpPowerDp) {
    return false;
  }
  const pvState = getPvState(adapter);
  const now = Date.now();
  const stateTs = stateObj && typeof stateObj.ts === "number" && Number.isFinite(stateObj.ts) && stateObj.ts > 0 ? stateObj.ts : now;
  const baseValue = stateObj ? parseConfigFloat(stateObj.val, NaN) : NaN;
  const isValidNum = Number.isFinite(baseValue);
  const writeInvalid = (target) => {
    target.value = 0;
    target.valid = false;
    target.ts = stateTs;
    target.receivedAt = now;
  };
  const writeValid = (target, val) => {
    target.value = val;
    target.valid = true;
    target.ts = stateTs;
    target.receivedAt = now;
  };
  if (isGridDp) {
    if (!isValidNum) {
      writeInvalid(pvState.gridNetSample);
    } else {
      const watts = config.pv_feed_in_unit === "kW" ? baseValue * 1e3 : baseValue;
      writeValid(pvState.gridNetSample, config.pv_feed_in_sign === "negative" ? -watts : watts);
    }
  }
  if (isGridImportDp) {
    if (!isValidNum) {
      writeInvalid(pvState.gridImportSample);
    } else {
      const watts = config.pv_feed_in_unit === "kW" ? baseValue * 1e3 : baseValue;
      writeValid(pvState.gridImportSample, Math.abs(watts));
    }
  }
  if (isBatteryDp) {
    if (!isValidNum) {
      writeInvalid(pvState.batteryNetSample);
    } else {
      const watts = config.pv_battery_unit === "kW" ? baseValue * 1e3 : baseValue;
      writeValid(pvState.batteryNetSample, config.pv_battery_sign === "negative" ? -watts : watts);
    }
  }
  if (isBatteryDischargeDp) {
    if (!isValidNum) {
      writeInvalid(pvState.batteryDischargeSample);
    } else {
      const watts = config.pv_battery_unit === "kW" ? baseValue * 1e3 : baseValue;
      writeValid(pvState.batteryDischargeSample, Math.abs(watts));
    }
  }
  if (isWpPowerDp) {
    if (!isValidNum) {
      writeInvalid(pvState.wpPowerSample);
    } else {
      const watts = config.pv_wp_power_unit === "kW" ? baseValue * 1e3 : baseValue;
      writeValid(pvState.wpPowerSample, watts > 0 ? watts : 0);
    }
  }
  return true;
}
function processSurplusThresholds(adapter) {
  const config = adapter.config;
  const state = getPvState(adapter);
  const now = Date.now();
  const sunBlock = getSunBlockStatus(adapter);
  if (sunBlock === "night") {
    if (state.pvStartTimer) {
      adapter.clearTimeout(state.pvStartTimer);
      state.pvStartTimer = void 0;
      (0, import_logger.writeLog)("[PV] Cancelled pending PV start timer due to night lock.", "debug");
    }
    if (state.pvIsBoostActive && !state.deactivatingPromise) {
      if (state.pvStopTimer) {
        adapter.clearTimeout(state.pvStopTimer);
        state.pvStopTimer = void 0;
      }
      (0, import_logger.writeLog)("[PV] Night emergency stop: Deactivating lingering PV boost outside daylight hours.", "warn");
      void deactivateBoost(adapter).catch(() => void 0);
    }
    syncFreshnessWatchdog(adapter);
    return;
  }
  const { realSurplusW, totalSurplusW, effectiveWpW, mandatoryFresh, staleReason } = computeSurplus(
    state,
    config,
    now
  );
  const thresholdStart = parseConfigFloat(config.pv_threshold_start, 2e3);
  const thresholdStop = parseConfigFloat(config.pv_threshold_stop, 0);
  const delayStartMs = Math.max(0, parseConfigFloat(config.pv_delay_start, 5)) * 6e4;
  const delayStopMs = Math.max(0, parseConfigFloat(config.pv_delay_stop, 10)) * 6e4;
  if (!mandatoryFresh) {
    if (state.pvStartTimer) {
      adapter.clearTimeout(state.pvStartTimer);
      state.pvStartTimer = void 0;
      (0, import_logger.writeLog)(`[PV] Start timer cancelled: ${staleReason}.`, "warn");
    } else if (now - state.lastStaleWarnTs > 6e4) {
      state.lastStaleWarnTs = now;
      (0, import_logger.writeLog)(`[PV] Blocking PV boost evaluation: ${staleReason}.`, "debug");
    }
    if (state.pvIsBoostActive && !state.pvStopTimer && !state.pvWaitingForCycleEnd && !state.deactivatingPromise) {
      (0, import_logger.writeLog)(
        `[PV] Mandatory PV telemetry unavailable/stale (${staleReason}). Starting ${config.pv_delay_stop} min deactivation timer.`,
        "warn"
      );
      state.pvStopTimer = adapter.setTimeout(() => {
        void initiateDeactivation(adapter);
      }, delayStopMs);
    }
    syncFreshnessWatchdog(adapter);
    return;
  }
  if (totalSurplusW >= thresholdStart) {
    if (state.pvStopTimer) {
      adapter.clearTimeout(state.pvStopTimer);
      state.pvStopTimer = void 0;
      (0, import_logger.writeLog)(
        `[PV] Surplus restored (${totalSurplusW} W >= ${thresholdStart} W). Stop timer cancelled.`,
        "info"
      );
    }
    state.pvWaitingForCycleEnd = false;
    if (!state.pvIsBoostActive) {
      if (sunBlock === "cutoff") {
        if (state.pvStartTimer) {
          adapter.clearTimeout(state.pvStartTimer);
          state.pvStartTimer = void 0;
        }
        syncFreshnessWatchdog(adapter);
        return;
      }
      if (!hasSufficientRealSurplusForStart(config, realSurplusW, effectiveWpW)) {
        if (state.pvStartTimer) {
          adapter.clearTimeout(state.pvStartTimer);
          state.pvStartTimer = void 0;
          (0, import_logger.writeLog)(
            `[PV] Start timer cancelled: Real net surplus (${realSurplusW} W) < ${MIN_REAL_SURPLUS_FOR_START_W} W while WP power compensation (${Math.round(effectiveWpW)} W) is active.`,
            "debug"
          );
        }
        syncFreshnessWatchdog(adapter);
        return;
      }
      if (!state.pvStartTimer) {
        (0, import_logger.writeLog)(
          `[PV] Surplus of ${totalSurplusW} W (net: ${realSurplusW} W, WP: ${Math.round(effectiveWpW)} W) exceeds start threshold (${thresholdStart} W). Starting ${config.pv_delay_start} min activation timer.`,
          "info"
        );
        state.pvStartTimer = adapter.setTimeout(() => {
          void activateBoost(adapter);
        }, delayStartMs);
      }
    } else {
      void evaluatePvBoost(adapter).catch(() => void 0);
    }
  } else if (totalSurplusW <= thresholdStop) {
    if (state.pvStartTimer) {
      adapter.clearTimeout(state.pvStartTimer);
      state.pvStartTimer = void 0;
      (0, import_logger.writeLog)(
        `[PV] Surplus dropped to ${totalSurplusW} W (<= ${thresholdStop} W). Start timer cancelled.`,
        "debug"
      );
    }
    if (state.pvIsBoostActive && !state.pvStopTimer && !state.pvWaitingForCycleEnd && !state.deactivatingPromise) {
      (0, import_logger.writeLog)(
        `[PV] Surplus dropped to ${totalSurplusW} W (<= stop threshold ${thresholdStop} W). Starting ${config.pv_delay_stop} min deactivation timer.`,
        "info"
      );
      state.pvStopTimer = adapter.setTimeout(() => {
        void initiateDeactivation(adapter);
      }, delayStopMs);
    }
  } else {
    if (state.pvStartTimer) {
      adapter.clearTimeout(state.pvStartTimer);
      state.pvStartTimer = void 0;
      (0, import_logger.writeLog)(`[PV] Surplus ${totalSurplusW} W is below start threshold. Start timer cancelled.`, "debug");
    }
    if (state.pvIsBoostActive) {
      void evaluatePvBoost(adapter).catch(() => void 0);
    }
  }
  syncFreshnessWatchdog(adapter);
}
async function getCompressorRuntimeInfo(adapter) {
  const [vd1State, wpOnTimerState] = await Promise.all([
    adapter.getStateAsync((0, import_stateMapping.getDpPath)("VD1out")),
    adapter.getStateAsync((0, import_stateMapping.getDpPath)("Time_WPein_akt"))
  ]);
  const hasVd1 = vd1State !== null && vd1State !== void 0 && vd1State.val !== null && vd1State.val !== void 0;
  const vd1Active = hasVd1 ? vd1State.val === true || vd1State.val === 1 || String(vd1State.val).trim().toLowerCase() === "true" || String(vd1State.val).trim() === "1" || String(vd1State.val).trim().toLowerCase() === "ein" : false;
  if (hasVd1 && !vd1Active) {
    return { isCompressorRunning: false, runtimeMinutes: 0 };
  }
  if (wpOnTimerState && wpOnTimerState.val !== null && wpOnTimerState.val !== void 0) {
    let seconds = NaN;
    if (typeof wpOnTimerState.val === "number" && Number.isFinite(wpOnTimerState.val)) {
      seconds = wpOnTimerState.val;
    } else if (typeof wpOnTimerState.val === "string") {
      seconds = (0, import_convert.timeStringToSeconds)(wpOnTimerState.val, true);
    }
    if (Number.isFinite(seconds) && seconds > 0) {
      return { isCompressorRunning: true, runtimeMinutes: seconds / 60 };
    }
  }
  if (vd1Active && typeof (vd1State == null ? void 0 : vd1State.lc) === "number" && vd1State.lc > 0) {
    return { isCompressorRunning: true, runtimeMinutes: Math.max(0, (Date.now() - vd1State.lc) / 6e4) };
  }
  return { isCompressorRunning: vd1Active, runtimeMinutes: null };
}
async function runSinglePvEvaluation(adapter, state, forceReapply) {
  var _a, _b;
  const config = adapter.config;
  const priority = config.pv_priority || "both";
  const boostWwAmount = Math.max(0, parseConfigFloat(config.pv_boost_ww, 0));
  const boostHzAmount = Math.max(0, parseConfigFloat(config.pv_boost_hz, 0));
  const wwDone = state.activeBoostWwApplied || boostWwAmount <= 0;
  const hzDone = state.activeBoostHzApplied || boostHzAmount <= 0;
  if (!forceReapply && wwDone && hzDone) {
    return;
  }
  const [wwIstState, rlIstState, rlSollState, hzHystState, hzLimitState, mittelTempState, threshLimitState] = await Promise.all([
    adapter.getStateAsync((0, import_stateMapping.getDpPath)("Wamwassertemperatur_Ist")),
    adapter.getStateAsync((0, import_stateMapping.getDpPath)("temperature_return")),
    adapter.getStateAsync((0, import_stateMapping.getDpPath)("temperature_target_return")),
    adapter.getStateAsync((0, import_stateMapping.getDpPath)("returnTemperatureHysteresis")),
    adapter.getStateAsync((0, import_stateMapping.getDpPath)("heatingLimit")),
    adapter.getStateAsync((0, import_stateMapping.getDpPath)("Mitteltemperatur")),
    adapter.getStateAsync((0, import_stateMapping.getDpPath)("thresholdHeatingLimit"))
  ]);
  const wwIst = readFiniteStateNumber(wwIstState);
  const rlIst = readFiniteStateNumber(rlIstState);
  const rlSoll = readFiniteStateNumber(rlSollState);
  const hzHyst = (_a = readFiniteStateNumber(hzHystState)) != null ? _a : 1.5;
  const mittelTemp = readFiniteStateNumber(mittelTempState);
  const threshLimit = readFiniteStateNumber(threshLimitState);
  const isHeatingLimitEnabled = (hzLimitState == null ? void 0 : hzLimitState.val) === 1 || (hzLimitState == null ? void 0 : hzLimitState.val) === true || String(hzLimitState == null ? void 0 : hzLimitState.val) === "1" || String(hzLimitState == null ? void 0 : hzLimitState.val).toLowerCase() === "true";
  const heatingBlockedByLimit = isHeatingLimitEnabled && mittelTemp !== null && threshLimit !== null && mittelTemp >= threshLimit;
  const isShiHeatingOffset = Boolean(
    config.modbus_active && ((_b = adapter.modbusManager) == null ? void 0 : _b.isAvailable) && adapter.modbusManager.protocolVersion === "shi" && config.sync_modbus_holding_23 === true
  );
  const maxHzOffset = isShiHeatingOffset ? 10 : 5;
  const clampedWwTarget = state.originalWw !== null ? Math.min(
    MAX_WW_TARGET_C,
    Math.max(MIN_WW_TARGET_C, Math.round((state.originalWw + boostWwAmount) * 10) / 10)
  ) : null;
  const clampedHzTarget = state.originalHz !== null ? Math.min(maxHzOffset, Math.max(-maxHzOffset, Math.round((state.originalHz + boostHzAmount) * 10) / 10)) : null;
  const isWwFull = boostWwAmount <= 0 || clampedWwTarget !== null && wwIst !== null && wwIst >= clampedWwTarget;
  const isHzFull = boostHzAmount <= 0 || heatingBlockedByLimit || rlIst !== null && rlSoll !== null && rlSoll > 0 && rlIst >= rlSoll + hzHyst;
  let shouldBoostWw = false;
  let shouldBoostHz = false;
  if (priority === "ww") {
    shouldBoostWw = true;
    if (isWwFull || state.activeBoostHzApplied) {
      shouldBoostHz = true;
    }
  } else if (priority === "hz") {
    shouldBoostHz = true;
    if (isHzFull || state.activeBoostWwApplied) {
      shouldBoostWw = true;
    }
  } else {
    shouldBoostWw = true;
    shouldBoostHz = true;
  }
  let writeError = null;
  if (shouldBoostWw && boostWwAmount > 0 && clampedWwTarget !== null) {
    if (!state.activeBoostWwApplied || forceReapply) {
      try {
        await adapter.syncConfigValue("temperature_hot_water_target", clampedWwTarget);
        if (!state.activeBoostWwApplied) {
          state.activeBoostWwApplied = true;
          (0, import_logger.writeLog)(
            `[PV] Priority logic: Applying Hot Water boost (+${boostWwAmount}K -> ${clampedWwTarget}\xB0C).`,
            "info"
          );
        }
      } catch (err) {
        const errObj = err instanceof Error ? err : new Error(String(err));
        writeError = writeError != null ? writeError : errObj;
        (0, import_logger.writeLog)(`[PV] Failed to apply Hot Water boost: ${errObj.message}`, "error");
      }
    }
  } else if ((state.activeBoostWwApplied || forceReapply) && state.originalWw !== null) {
    try {
      await adapter.syncConfigValue("temperature_hot_water_target", state.originalWw);
      if (state.activeBoostWwApplied) {
        state.activeBoostWwApplied = false;
        (0, import_logger.writeLog)(`[PV] Priority logic: Target reached. Revoking Hot Water boost.`, "info");
      }
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      writeError = writeError != null ? writeError : errObj;
      (0, import_logger.writeLog)(`[PV] Failed to revoke Hot Water boost: ${errObj.message}`, "error");
    }
  }
  if (shouldBoostHz && boostHzAmount > 0 && clampedHzTarget !== null) {
    if (!state.activeBoostHzApplied || forceReapply) {
      if (adapter.forcedHeatingBoostActive) {
        (0, import_logger.writeLog)(
          "[PV] Priority logic: Skipping Heating boost because cycle optimization / forced heating is currently active.",
          "debug"
        );
      } else {
        try {
          await adapter.syncConfigValue("heating_temperature", clampedHzTarget);
          if (!state.activeBoostHzApplied) {
            state.activeBoostHzApplied = true;
            (0, import_logger.writeLog)(
              `[PV] Priority logic: Applying Heating boost (+${boostHzAmount}K -> ${clampedHzTarget}K).`,
              "info"
            );
          }
        } catch (err) {
          const errObj = err instanceof Error ? err : new Error(String(err));
          writeError = writeError != null ? writeError : errObj;
          (0, import_logger.writeLog)(`[PV] Failed to apply Heating boost: ${errObj.message}`, "error");
        }
      }
    }
  } else if ((state.activeBoostHzApplied || forceReapply) && state.originalHz !== null) {
    if (!adapter.forcedHeatingBoostActive) {
      try {
        await adapter.syncConfigValue("heating_temperature", state.originalHz);
        if (state.activeBoostHzApplied) {
          state.activeBoostHzApplied = false;
          (0, import_logger.writeLog)(`[PV] Priority logic: Target reached. Revoking Heating boost.`, "info");
        }
      } catch (err) {
        const errObj = err instanceof Error ? err : new Error(String(err));
        writeError = writeError != null ? writeError : errObj;
        (0, import_logger.writeLog)(`[PV] Failed to revoke Heating boost: ${errObj.message}`, "error");
      }
    } else if (state.activeBoostHzApplied) {
      state.activeBoostHzApplied = false;
      (0, import_logger.writeLog)(`[PV] Priority logic: Target reached. Revoking Heating boost.`, "info");
    }
  }
  if (writeError) {
    throw writeError;
  }
}
async function initPvManagement(adapter) {
  const state = getPvState(adapter);
  if (state.pvStartTimer) {
    adapter.clearTimeout(state.pvStartTimer);
    state.pvStartTimer = void 0;
  }
  if (state.pvStopTimer) {
    adapter.clearTimeout(state.pvStopTimer);
    state.pvStopTimer = void 0;
  }
  stopFreshnessWatchdog(adapter);
  if (state.pendingEvalDeferred) {
    state.pendingEvalDeferred.resolve();
    state.pendingEvalDeferred = null;
    state.pendingForceReapply = false;
  }
  const config = adapter.config;
  if (!config.pv_active || !config.pv_feed_in_dp || config.pv_feed_in_dp.trim() === "") {
    (0, import_logger.writeLog)("[PV] PV surplus management is disabled or no valid datapoint provided.", "debug");
    return;
  }
  state.systemLatitude = null;
  state.systemLongitude = null;
  state.sunsetBlockLoggedDate = "";
  state.lastStaleWarnTs = 0;
  if (config.pv_sunset_cutoff_active) {
    try {
      const sysConfig = await adapter.getForeignObjectAsync("system.config");
      const sysCommon = sysConfig == null ? void 0 : sysConfig.common;
      const lat = parseConfigFloat(sysCommon == null ? void 0 : sysCommon.latitude, NaN);
      const lon = parseConfigFloat(sysCommon == null ? void 0 : sysCommon.longitude, NaN);
      if (Number.isFinite(lat) && Number.isFinite(lon) && (lat !== 0 || lon !== 0)) {
        state.systemLatitude = lat;
        state.systemLongitude = lon;
        const now = /* @__PURE__ */ new Date();
        const sunriseTs = calculateSunEventTimestamp(now, lat, lon, true);
        const sunsetTs = calculateSunEventTimestamp(now, lat, lon, false);
        const sunriseStr = sunriseTs ? new Date(sunriseTs).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }) : "n/a";
        const sunsetStr = sunsetTs ? new Date(sunsetTs).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }) : "n/a";
        const bufferMin = parseConfigFloat(config.pv_sunset_buffer, 60);
        (0, import_logger.writeLog)(
          `[PV] Sunset cutoff & night lock enabled (${bufferMin} min before sunset). System coordinates loaded (${lat}, ${lon}, today's daylight: ${sunriseStr}\u2013${sunsetStr}).`,
          "info"
        );
      } else {
        (0, import_logger.writeLog)(
          "[PV] Sunset cutoff is enabled, but no valid latitude/longitude found in system.config. Feature paused.",
          "warn"
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      (0, import_logger.writeLog)(`[PV] Failed to read coordinates from system.config: ${msg}`, "warn");
    }
  }
  try {
    state.gridNetSample = createEmptySample();
    state.gridImportSample = createEmptySample();
    state.batteryNetSample = createEmptySample();
    state.batteryDischargeSample = createEmptySample();
    state.wpPowerSample = createEmptySample();
    state.pvIsBoostActive = false;
    state.pvWaitingForCycleEnd = false;
    state.activeBoostWwApplied = false;
    state.activeBoostHzApplied = false;
    state.isEvaluatingPv = false;
    state.deactivatingPromise = null;
    state.pendingEvalDeferred = null;
    state.pendingForceReapply = false;
    state.originalWw = null;
    state.originalHz = null;
    const dpActive = (0, import_stateMapping.getDpPath)("pv_boost_active");
    const dpSince = (0, import_stateMapping.getDpPath)("pv_boost_active_since");
    const prevActiveState = dpActive ? await adapter.getStateAsync(dpActive) : null;
    let recoveryComplete = true;
    if ((prevActiveState == null ? void 0 : prevActiveState.val) === true) {
      const defaultWw = parseConfigFloat(config.sync_warmwater_target_temperature, 54);
      const defaultHz = parseConfigFloat(config.sync_heating_temperature, 0);
      (0, import_logger.writeLog)(
        `[PV] Previous PV boost was active before restart. Restoring baseline (WW: ${defaultWw}\xB0C, Heating Offset: ${defaultHz}K).`,
        "info"
      );
      try {
        await adapter.syncConfigValue("temperature_hot_water_target", defaultWw);
      } catch (recErr) {
        recoveryComplete = false;
        const msg = recErr instanceof Error ? recErr.message : String(recErr);
        (0, import_logger.writeLog)(`[PV] Failed to restore hot water baseline after restart: ${msg}`, "error");
      }
      try {
        await adapter.syncConfigValue("heating_temperature", defaultHz);
      } catch (recErr) {
        recoveryComplete = false;
        const msg = recErr instanceof Error ? recErr.message : String(recErr);
        (0, import_logger.writeLog)(`[PV] Failed to restore heating offset baseline after restart: ${msg}`, "error");
      }
    }
    if (recoveryComplete) {
      if (dpActive) {
        await adapter.setState(dpActive, { val: false, ack: true });
      }
      if (dpSince) {
        await adapter.setState(dpSince, { val: "", ack: true });
      }
    }
    const sensorIdsToSeed = [];
    const gridDp = config.pv_feed_in_dp.trim();
    await adapter.subscribeForeignStatesAsync(gridDp);
    sensorIdsToSeed.push(gridDp);
    (0, import_logger.writeLog)(`[PV] Initialized PV management. Subscribed to grid feed-in: ${gridDp}`, "info");
    if (config.pv_grid_import_dp && config.pv_grid_import_dp.trim() !== "") {
      const gridImpDp = config.pv_grid_import_dp.trim();
      await adapter.subscribeForeignStatesAsync(gridImpDp);
      sensorIdsToSeed.push(gridImpDp);
      (0, import_logger.writeLog)(`[PV] Subscribed to separate grid import datapoint: ${gridImpDp}`, "info");
    }
    if (config.pv_battery_active && config.pv_battery_dp && config.pv_battery_dp.trim() !== "") {
      const batDp = config.pv_battery_dp.trim();
      await adapter.subscribeForeignStatesAsync(batDp);
      sensorIdsToSeed.push(batDp);
      (0, import_logger.writeLog)(`[PV] Battery prioritization active. Subscribed to battery datapoint: ${batDp}`, "info");
    }
    if (config.pv_battery_active && config.pv_battery_discharge_dp && config.pv_battery_discharge_dp.trim() !== "") {
      const batDisDp = config.pv_battery_discharge_dp.trim();
      await adapter.subscribeForeignStatesAsync(batDisDp);
      sensorIdsToSeed.push(batDisDp);
      (0, import_logger.writeLog)(`[PV] Subscribed to separate battery discharge datapoint: ${batDisDp}`, "info");
    }
    if (config.pv_wp_power_active && config.pv_wp_power_dp && config.pv_wp_power_dp.trim() !== "") {
      const wpDp = config.pv_wp_power_dp.trim();
      await adapter.subscribeForeignStatesAsync(wpDp);
      sensorIdsToSeed.push(wpDp);
      (0, import_logger.writeLog)(`[PV] Heat pump power compensation active. Subscribed to WP power datapoint: ${wpDp}`, "info");
    }
    let seededAny = false;
    await Promise.all(
      sensorIdsToSeed.map(async (oid) => {
        try {
          const initialState = await adapter.getForeignStateAsync(oid);
          if (updateSensorCache(adapter, oid, initialState)) {
            seededAny = true;
          }
        } catch {
        }
      })
    );
    if (seededAny) {
      processSurplusThresholds(adapter);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`[PV] Error initializing PV management: ${msg}`, "error");
  }
}
function handlePvFeedInChange(adapter, id, state) {
  if (!updateSensorCache(adapter, id, state)) {
    return;
  }
  processSurplusThresholds(adapter);
}
async function activateBoost(adapter) {
  const state = getPvState(adapter);
  state.pvStartTimer = void 0;
  if (state.pvIsBoostActive) {
    syncFreshnessWatchdog(adapter);
    return;
  }
  const config = adapter.config;
  const sunBlock = getSunBlockStatus(adapter);
  if (sunBlock !== "none") {
    (0, import_logger.writeLog)(`[PV] Activation aborted: ${sunBlock === "night" ? "Night lock" : "Sunset cutoff"} active.`, "info");
    syncFreshnessWatchdog(adapter);
    return;
  }
  const thresholdStart = parseConfigFloat(config.pv_threshold_start, 2e3);
  const { realSurplusW, totalSurplusW, effectiveWpW, mandatoryFresh, staleReason } = computeSurplus(state, config);
  if (!mandatoryFresh) {
    (0, import_logger.writeLog)(`[PV] Activation aborted: ${staleReason}.`, "warn");
    syncFreshnessWatchdog(adapter);
    return;
  }
  if (totalSurplusW < thresholdStart) {
    (0, import_logger.writeLog)(
      `[PV] Activation aborted: Current surplus (${totalSurplusW} W) is below start threshold (${thresholdStart} W).`,
      "info"
    );
    syncFreshnessWatchdog(adapter);
    return;
  }
  if (!hasSufficientRealSurplusForStart(config, realSurplusW, effectiveWpW)) {
    (0, import_logger.writeLog)(
      `[PV] Activation aborted: Real net surplus (${realSurplusW} W) < ${MIN_REAL_SURPLUS_FOR_START_W} W while WP power compensation (${Math.round(effectiveWpW)} W) is active.`,
      "info"
    );
    syncFreshnessWatchdog(adapter);
    return;
  }
  const boostWwAmount = Math.max(0, parseConfigFloat(config.pv_boost_ww, 0));
  const boostHzAmount = Math.max(0, parseConfigFloat(config.pv_boost_hz, 0));
  if (boostWwAmount <= 0 && boostHzAmount <= 0) {
    (0, import_logger.writeLog)("[PV] Activation skipped: Both hot water and heating boost amounts are configured to 0 K.", "debug");
    syncFreshnessWatchdog(adapter);
    return;
  }
  try {
    state.originalWw = parseConfigFloat(config.sync_warmwater_target_temperature, 54);
    state.originalHz = parseConfigFloat(config.sync_heating_temperature, 0);
    state.pvIsBoostActive = true;
    state.pvWaitingForCycleEnd = false;
    state.activeBoostWwApplied = false;
    state.activeBoostHzApplied = false;
    (0, import_logger.writeLog)(
      `[PV] Timer finished. Activating boost logic with clean config base (WW: ${state.originalWw}\xB0C, Hz: ${state.originalHz}K)...`,
      "info"
    );
    let evalError = null;
    try {
      await evaluatePvBoost(adapter, true);
    } catch (err) {
      evalError = err instanceof Error ? err : new Error(typeof err === "string" ? err : "Unexpected PV evaluation error");
    }
    if (!state.activeBoostWwApplied && !state.activeBoostHzApplied) {
      state.pvIsBoostActive = false;
      state.pvWaitingForCycleEnd = false;
      state.originalWw = null;
      state.originalHz = null;
      const msg = evalError ? evalError.message : "no boost setpoint could be applied";
      (0, import_logger.writeLog)(`[PV] Activation failed (hardware write not confirmed): ${msg}`, "error");
      syncFreshnessWatchdog(adapter);
      return;
    }
    if (evalError) {
      (0, import_logger.writeLog)(
        `[PV] Partial activation: At least one boost setpoint was applied, but another failed (${evalError.message}).`,
        "warn"
      );
    }
    const nowStr = (/* @__PURE__ */ new Date()).toISOString().replace("T", " ").substring(0, 19);
    const dpActive = (0, import_stateMapping.getDpPath)("pv_boost_active");
    const dpSince = (0, import_stateMapping.getDpPath)("pv_boost_active_since");
    const dpLast = (0, import_stateMapping.getDpPath)("pv_boost_last_activation");
    if (dpActive) {
      await adapter.setState(dpActive, { val: true, ack: true });
    }
    if (dpSince) {
      await adapter.setState(dpSince, { val: nowStr, ack: true });
    }
    if (dpLast) {
      await adapter.setState(dpLast, { val: nowStr, ack: true });
    }
  } catch (err) {
    if (!state.activeBoostWwApplied && !state.activeBoostHzApplied) {
      state.pvIsBoostActive = false;
      state.originalWw = null;
      state.originalHz = null;
    }
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`[PV] Error activating boost: ${msg}`, "error");
  } finally {
    syncFreshnessWatchdog(adapter);
  }
}
async function evaluatePvBoost(adapter, forceReapply = false) {
  const state = getPvState(adapter);
  if (!state.pvIsBoostActive || state.pvWaitingForCycleEnd) {
    return;
  }
  if (state.isEvaluatingPv) {
    state.pendingForceReapply = state.pendingForceReapply || forceReapply;
    if (!state.pendingEvalDeferred) {
      state.pendingEvalDeferred = createDeferred();
    }
    return state.pendingEvalDeferred.promise;
  }
  state.isEvaluatingPv = true;
  let firstRunError = null;
  let isFirstRun = true;
  let currentDeferred = null;
  let currentForceReapply = forceReapply;
  try {
    while (true) {
      let runError = null;
      try {
        if (state.pvIsBoostActive && !state.pvWaitingForCycleEnd) {
          await runSinglePvEvaluation(adapter, state, currentForceReapply);
        }
      } catch (err) {
        runError = err instanceof Error ? err : new Error(typeof err === "string" ? err : "Unexpected PV evaluation error");
      }
      if (isFirstRun) {
        firstRunError = runError;
        isFirstRun = false;
      } else if (currentDeferred) {
        if (runError) {
          currentDeferred.reject(runError);
        } else {
          currentDeferred.resolve();
        }
      }
      if (state.pendingEvalDeferred) {
        currentDeferred = state.pendingEvalDeferred;
        currentForceReapply = state.pendingForceReapply;
        state.pendingEvalDeferred = null;
        state.pendingForceReapply = false;
      } else {
        break;
      }
    }
  } finally {
    state.isEvaluatingPv = false;
    if (state.pendingEvalDeferred) {
      state.pendingEvalDeferred.resolve();
      state.pendingEvalDeferred = null;
      state.pendingForceReapply = false;
    }
  }
  if (firstRunError) {
    throw firstRunError;
  }
}
function deactivateBoost(adapter) {
  const state = getPvState(adapter);
  if (state.deactivatingPromise) {
    return state.deactivatingPromise;
  }
  let run = null;
  const work = (async () => {
    try {
      const config = adapter.config;
      const targetWw = parseConfigFloat(config.sync_warmwater_target_temperature, 54);
      const targetHz = parseConfigFloat(config.sync_heating_temperature, 0);
      (0, import_logger.writeLog)(`[PV] Reverting values to original base targets (WW: ${targetWw}\xB0C, Hz: ${targetHz}K).`, "info");
      let firstError = null;
      try {
        await adapter.syncConfigValue("temperature_hot_water_target", targetWw);
        state.activeBoostWwApplied = false;
      } catch (err) {
        const errObj = err instanceof Error ? err : new Error(String(err));
        firstError = firstError != null ? firstError : errObj;
        (0, import_logger.writeLog)(`[PV] Failed to revert hot water target to ${targetWw}\xB0C: ${errObj.message}`, "error");
      }
      if (!adapter.forcedHeatingBoostActive) {
        try {
          await adapter.syncConfigValue("heating_temperature", targetHz);
          state.activeBoostHzApplied = false;
        } catch (err) {
          const errObj = err instanceof Error ? err : new Error(String(err));
          firstError = firstError != null ? firstError : errObj;
          (0, import_logger.writeLog)(`[PV] Failed to revert heating offset to ${targetHz}K: ${errObj.message}`, "error");
        }
      } else {
        state.activeBoostHzApplied = false;
      }
      if (firstError) {
        state.pvWaitingForCycleEnd = false;
        throw firstError;
      }
      state.pvIsBoostActive = false;
      state.pvWaitingForCycleEnd = false;
      state.activeBoostWwApplied = false;
      state.activeBoostHzApplied = false;
      state.originalWw = null;
      state.originalHz = null;
      const dpActive = (0, import_stateMapping.getDpPath)("pv_boost_active");
      const dpSince = (0, import_stateMapping.getDpPath)("pv_boost_active_since");
      if (dpActive) {
        await adapter.setState(dpActive, { val: false, ack: true });
      }
      if (dpSince) {
        await adapter.setState(dpSince, { val: "", ack: true });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      (0, import_logger.writeLog)(`[PV] Error deactivating boost: ${msg}`, "error");
      throw err instanceof Error ? err : new Error(msg);
    }
  })();
  run = work.finally(() => {
    if (state.deactivatingPromise === run) {
      state.deactivatingPromise = null;
    }
    syncFreshnessWatchdog(adapter);
  });
  state.deactivatingPromise = run;
  return run;
}
async function initiateDeactivation(adapter) {
  const state = getPvState(adapter);
  state.pvStopTimer = void 0;
  if (!state.pvIsBoostActive) {
    syncFreshnessWatchdog(adapter);
    return;
  }
  const config = adapter.config;
  const targetWw = parseConfigFloat(config.sync_warmwater_target_temperature, 54);
  const targetHz = parseConfigFloat(config.sync_heating_temperature, 0);
  (0, import_logger.writeLog)("[PV] Deactivation timer finished.", "info");
  if (config.pv_finish_cycle) {
    try {
      const bzPath = (0, import_stateMapping.getDpPath)("WP_BZ_akt");
      const [bzState, compressorInfo] = await Promise.all([
        bzPath ? adapter.getStateAsync(bzPath) : Promise.resolve(null),
        getCompressorRuntimeInfo(adapter)
      ]);
      const bzVal = bzState && bzState.val !== null ? Number(bzState.val) : 5;
      if (bzVal === 0 || bzVal === 4) {
        try {
          await adapter.syncConfigValue("temperature_hot_water_target", targetWw);
          state.activeBoostWwApplied = false;
        } catch (wwErr) {
          const msg = wwErr instanceof Error ? wwErr.message : String(wwErr);
          (0, import_logger.writeLog)(`[PV] Failed to reset inactive hot water target: ${msg}`, "error");
        }
      } else if (bzVal === 1) {
        if (!adapter.forcedHeatingBoostActive) {
          try {
            await adapter.syncConfigValue("heating_temperature", targetHz);
            state.activeBoostHzApplied = false;
          } catch (hzErr) {
            const msg = hzErr instanceof Error ? hzErr.message : String(hzErr);
            (0, import_logger.writeLog)(`[PV] Failed to reset inactive heating offset: ${msg}`, "error");
          }
        } else {
          state.activeBoostHzApplied = false;
        }
      }
      const runtimeMinutes = compressorInfo.runtimeMinutes !== null ? compressorInfo.runtimeMinutes : (bzState == null ? void 0 : bzState.lc) ? (Date.now() - bzState.lc) / 6e4 : 999;
      if (compressorInfo.isCompressorRunning && bzVal !== 5 && runtimeMinutes < 10) {
        const remainingMs = Math.max(1e4, Math.ceil((10 - runtimeMinutes) * 6e4));
        (0, import_logger.writeLog)(
          `[PV] Compressor running for ${Math.round(runtimeMinutes)} min (< 10 min minimum runtime). Delaying final reset by ${Math.ceil(remainingMs / 6e4)} min.`,
          "info"
        );
        state.pvWaitingForCycleEnd = true;
        state.pvStopTimer = adapter.setTimeout(() => {
          state.pvStopTimer = void 0;
          void deactivateBoost(adapter).catch(() => void 0);
        }, remainingMs);
        syncFreshnessWatchdog(adapter);
        return;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      (0, import_logger.writeLog)(`[PV] Error checking compressor status: ${msg}`, "error");
    }
  }
  await deactivateBoost(adapter).catch(() => void 0);
}
async function handlePvCycleCheck(adapter, newBzVal) {
  const state = getPvState(adapter);
  if (state.pvWaitingForCycleEnd && newBzVal === 5) {
    if (state.pvStopTimer) {
      adapter.clearTimeout(state.pvStopTimer);
      state.pvStopTimer = void 0;
    }
    (0, import_logger.writeLog)("[PV] Compressor finished cycle (Status: 5). Resetting PV boost targets now.", "info");
    await deactivateBoost(adapter).catch(() => void 0);
  }
}
async function forceResetPvBoost(adapter) {
  const state = pvStates.get(adapter);
  if (!state) {
    return;
  }
  if (state.pvStartTimer) {
    adapter.clearTimeout(state.pvStartTimer);
    state.pvStartTimer = void 0;
  }
  if (state.pvStopTimer) {
    adapter.clearTimeout(state.pvStopTimer);
    state.pvStopTimer = void 0;
  }
  stopFreshnessWatchdog(adapter);
  if (state.pvIsBoostActive || state.pvWaitingForCycleEnd) {
    (0, import_logger.writeLog)("[PV] Manual override / shutdown triggered. Cancelling active PV boost...", "info");
    try {
      await deactivateBoost(adapter);
    } finally {
      stopFreshnessWatchdog(adapter);
    }
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  evaluatePvBoost,
  forceResetPvBoost,
  handlePvCycleCheck,
  handlePvFeedInChange,
  initPvManagement,
  isPvBoostActive,
  isPvWaitingForCycleEnd
});
//# sourceMappingURL=pvManager.js.map
