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
var copManager_exports = {};
__export(copManager_exports, {
  processCopData: () => processCopData
});
module.exports = __toCommonJS(copManager_exports);
var import_costManager = require("./costManager");
var import_logger = require("./logger");
var import_stateMapping = require("./stateMapping");
const initializedAdapters = /* @__PURE__ */ new WeakSet();
const ensuredObjectsByAdapter = /* @__PURE__ */ new WeakMap();
const decreaseStreakByAdapter = /* @__PURE__ */ new WeakMap();
const livePowerTrackByAdapter = /* @__PURE__ */ new WeakMap();
const COP_CATEGORIES = ["Total", "Heating", "HotWater", "Cooling"];
const RESET_CONFIRM_POLLS = 3;
const LIVE_SENSOR_MAX_AGE_MS = 3e5;
const LIVE_SENSOR_HARD_CAP_AGE_MS = 9e5;
const DERIVED_MIN_WINDOW_SEC = 5;
const DERIVED_MAX_WINDOW_SEC = 1800;
const DERIVED_HOLD_MS = 6e5;
function createEmptyDerivedChannel(anchorTs = 0) {
  return {
    lastImpulseTs: anchorTs,
    derivedW: null,
    derivedTs: 0,
    windowSec: 0
  };
}
function getEnsuredObjects(adapter) {
  let set = ensuredObjectsByAdapter.get(adapter);
  if (!set) {
    set = /* @__PURE__ */ new Set();
    ensuredObjectsByAdapter.set(adapter, set);
  }
  return set;
}
function getDecreaseStreakMap(adapter) {
  let map = decreaseStreakByAdapter.get(adapter);
  if (!map) {
    map = /* @__PURE__ */ new Map();
    decreaseStreakByAdapter.set(adapter, map);
  }
  return map;
}
function getLiveSensorMaxAgeMs(adapter) {
  const rawInterval = adapter.config.interval;
  const intervalSec = typeof rawInterval === "number" && Number.isFinite(rawInterval) && rawInterval > 0 ? rawInterval : 45;
  return Math.min(LIVE_SENSOR_HARD_CAP_AGE_MS, Math.max(LIVE_SENSOR_MAX_AGE_MS, Math.round(intervalSec * 3 * 1e3)));
}
function readFiniteNumber(state) {
  if (!state || !(0, import_costManager.hasGoodStateQuality)(state) || state.val === null || state.val === void 0 || state.val === "") {
    return null;
  }
  if (typeof state.val === "number") {
    return Number.isFinite(state.val) ? state.val : null;
  }
  if (typeof state.val === "string") {
    const parsed = Number(state.val.trim().replace(",", "."));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}
function readFiniteMeter(state) {
  const num = readFiniteNumber(state);
  return num !== null && num >= 0 ? num : null;
}
function readFreshFiniteNumber(state, nowMs, maxAgeMs) {
  if (!(0, import_costManager.isStateFresh)(state, maxAgeMs, nowMs)) {
    return null;
  }
  return readFiniteNumber(state);
}
function readFreshFiniteMeter(state, nowMs, maxAgeMs) {
  const num = readFreshFiniteNumber(state, nowMs, maxAgeMs);
  return num !== null && num >= 0 ? num : null;
}
function getMappedUnit(mappingKey) {
  if (!Object.prototype.hasOwnProperty.call(import_stateMapping.STATE_MAPPING, mappingKey)) {
    return "W";
  }
  const entry = import_stateMapping.STATE_MAPPING[mappingKey];
  return typeof (entry == null ? void 0 : entry.unit) === "string" && entry.unit.trim() !== "" ? entry.unit.trim() : "W";
}
async function getMappedStateSafe(adapter, mappingKey) {
  if (!Object.prototype.hasOwnProperty.call(import_stateMapping.STATE_MAPPING, mappingKey)) {
    return null;
  }
  try {
    const path = (0, import_stateMapping.getDpPath)(mappingKey);
    if (!path) {
      return null;
    }
    return await adapter.getStateAsync(path);
  } catch {
    return null;
  }
}
async function getForeignStateSafe(adapter, oid, label) {
  const cleanOid = oid.trim();
  if (!cleanOid) {
    return null;
  }
  try {
    return await adapter.getForeignStateAsync(cleanOid);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`[COP] Optional external sensor '${label}' (${cleanOid}) failed: ${msg}`, "warn", adapter);
    return null;
  }
}
function normalizeToWatts(raw, unit) {
  if (raw === null || !Number.isFinite(raw) || raw < 0) {
    return null;
  }
  if (raw === 0) {
    return 0;
  }
  if (unit.trim().toLowerCase() === "kw") {
    return Math.round(raw * 1e3);
  }
  return Math.round(raw);
}
function readReliableLivePowerW(state, unit, nowMs, maxAgeMs, label, adapter) {
  if (!state) {
    return { watts: null, ageSec: null };
  }
  const ageMs = (0, import_costManager.getStateAgeMs)(state, nowMs);
  const ageSec = ageMs !== null ? Math.round(ageMs / 1e3) : null;
  if (!(0, import_costManager.hasGoodStateQuality)(state)) {
    (0, import_logger.writeLog)(
      `[COP] Ignoring live power sensor '${label}' due to bad quality flag q=${String(state.q)}.`,
      "debug",
      adapter
    );
    return { watts: null, ageSec };
  }
  if (!(0, import_costManager.isStateFresh)(state, maxAgeMs, nowMs)) {
    (0, import_logger.writeLog)(
      `[COP] Ignoring stale live power sensor '${label}' (age ${String(ageSec)}s > ${Math.round(maxAgeMs / 1e3)}s).`,
      "debug",
      adapter
    );
    return { watts: null, ageSec };
  }
  const watts = normalizeToWatts(readFiniteMeter(state), unit);
  return { watts, ageSec };
}
async function readReliableExternalPowerW(adapter, oid, unit, nowMs, maxAgeMs) {
  const cleanOid = oid.trim();
  if (!cleanOid) {
    return { watts: null, ageSec: null };
  }
  const extState = await getForeignStateSafe(adapter, cleanOid, "pv_wp_power_dp");
  return readReliableLivePowerW(extState, unit, nowMs, maxAgeMs, cleanOid, adapter);
}
async function readLiveTelemetrySnapshot(adapter, bzVal) {
  const [vd1State, zw1State, heatOutState, powerOutState, flowRateState, spreadState, supplyState, returnState] = await Promise.all([
    getMappedStateSafe(adapter, "VD1out"),
    getMappedStateSafe(adapter, "ZW1out"),
    getMappedStateSafe(adapter, "current_heat_output"),
    getMappedStateSafe(adapter, "current_power_consumption"),
    getMappedStateSafe(adapter, "heat_amount_flow_rate"),
    getMappedStateSafe(adapter, "spreizung_vorlauf_ruecklauf"),
    getMappedStateSafe(adapter, "temperature_supply"),
    getMappedStateSafe(adapter, "temperature_return")
  ]);
  const vd1 = (vd1State == null ? void 0 : vd1State.val) === true || (vd1State == null ? void 0 : vd1State.val) === 1 || String(vd1State == null ? void 0 : vd1State.val).toLowerCase() === "true";
  const zw1 = (zw1State == null ? void 0 : zw1State.val) === true || (zw1State == null ? void 0 : zw1State.val) === 1 || String(zw1State == null ? void 0 : zw1State.val).toLowerCase() === "true";
  return {
    vd1,
    zw1,
    isRunning: vd1 || zw1,
    isDefrost: bzVal === "4",
    isCooling: bzVal === "7",
    heatOutState,
    powerOutState,
    flowRateState,
    spreadState,
    supplyState,
    returnState
  };
}
function updateDerivedPowerChannel(channel, deltaKwh, nowMs, minW, maxW) {
  if (deltaKwh > 0) {
    if (channel.lastImpulseTs > 0) {
      const elapsedSec = (nowMs - channel.lastImpulseTs) / 1e3;
      if (elapsedSec >= DERIVED_MIN_WINDOW_SEC && elapsedSec <= DERIVED_MAX_WINDOW_SEC) {
        const avgW = deltaKwh * 36e5 / elapsedSec;
        if (Number.isFinite(avgW) && avgW >= minW && avgW <= maxW) {
          channel.derivedW = Math.round(avgW);
          channel.derivedTs = nowMs;
          channel.windowSec = Math.round(elapsedSec);
        }
      }
    }
    channel.lastImpulseTs = nowMs;
  }
  const isFresh = channel.derivedW !== null && channel.derivedTs > 0 && nowMs - channel.derivedTs <= DERIVED_HOLD_MS;
  return {
    watts: isFresh ? channel.derivedW : null,
    windowSec: isFresh ? channel.windowSec : null
  };
}
function parseHistory7d(rawVal, historyId, adapter) {
  if (rawVal === null || rawVal === void 0 || rawVal === "") {
    return { entries: [], wasRepaired: false };
  }
  if (typeof rawVal !== "string") {
    (0, import_logger.writeLog)(
      `[COP] Corrupted 7d history in '${historyId}' (non-string value). Resetting history.`,
      "warn",
      adapter
    );
    return { entries: [], wasRepaired: true };
  }
  try {
    const parsed = JSON.parse(rawVal);
    if (!Array.isArray(parsed)) {
      (0, import_logger.writeLog)(
        `[COP] Corrupted 7d history in '${historyId}' (expected array, got ${parsed === null ? "null" : typeof parsed}). Resetting history.`,
        "warn",
        adapter
      );
      return { entries: [], wasRepaired: true };
    }
    const validEntries = [];
    let droppedInvalid = false;
    for (const item of parsed) {
      if (item && typeof item === "object" && !Array.isArray(item) && typeof item.power === "number" && Number.isFinite(item.power) && item.power >= 0 && typeof item.thermal === "number" && Number.isFinite(item.thermal) && item.thermal >= 0) {
        validEntries.push({
          power: item.power,
          thermal: item.thermal
        });
      } else {
        droppedInvalid = true;
      }
    }
    if (droppedInvalid) {
      (0, import_logger.writeLog)(`[COP] Removed malformed entries from 7d history '${historyId}'.`, "warn", adapter);
    }
    return { entries: validEntries, wasRepaired: droppedInvalid };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`[COP] Invalid JSON in 7d history '${historyId}' (${msg}). Resetting history.`, "warn", adapter);
    return { entries: [], wasRepaired: true };
  }
}
async function ensureCopObject(adapter, id, obj) {
  const ensured = getEnsuredObjects(adapter);
  if (ensured.has(id)) {
    return;
  }
  await adapter.setObjectNotExistsAsync(id, obj);
  ensured.add(id);
}
async function ensureLiveEfficiencyObjects(adapter) {
  await ensureCopObject(adapter, "Information.16_Efficiency.Live", {
    type: "channel",
    common: { name: "Live Efficiency & Power" },
    native: {}
  });
  const numericDefs = [
    {
      id: "Information.16_Efficiency.Live.live_thermal_power",
      name: { en: "Current Thermal Power", de: "Thermische Leistung aktuell" },
      unit: "W",
      role: "value.power"
    },
    {
      id: "Information.16_Efficiency.Live.live_electrical_power",
      name: { en: "Current Electrical Power", de: "Elektrische Leistung aktuell" },
      unit: "W",
      role: "value.power"
    },
    {
      id: "Information.16_Efficiency.Live.live_cop",
      name: { en: "Current Live COP / EER", de: "COP / EER aktuell" },
      unit: "",
      role: "value"
    },
    {
      id: "Information.16_Efficiency.Live.lifetime_jaz",
      name: { en: "Overall JAZ (Synchronized)", de: "Gesamt-JAZ (synchronisiert)" },
      unit: "",
      role: "value"
    }
  ];
  for (const d of numericDefs) {
    await ensureCopObject(adapter, d.id, {
      type: "state",
      common: {
        name: d.name,
        type: "number",
        role: d.role,
        unit: d.unit,
        read: true,
        write: false
      },
      native: {}
    });
    adapter.createdStates.add(d.id);
  }
  const qualityId = "Information.16_Efficiency.Live.live_quality_json";
  await ensureCopObject(adapter, qualityId, {
    type: "state",
    common: {
      name: { en: "Live Power Source Quality", de: "Quellenqualit\xE4t Live-Leistung" },
      type: "string",
      role: "json",
      read: true,
      write: false
    },
    native: {}
  });
  adapter.createdStates.add(qualityId);
}
async function planMeterDelta(adapter, id, currentVal) {
  var _a;
  const streaks = getDecreaseStreakMap(adapter);
  const currentStreak = (_a = streaks.get(id)) != null ? _a : 0;
  if (currentVal === null) {
    return {
      id,
      delta: 0,
      shouldCommitRef: false,
      nextRef: null,
      prevRef: null,
      resetConfirmed: false,
      nextDecreaseStreak: currentStreak
    };
  }
  const lastState = await adapter.getStateAsync(id);
  const lastVal = readFiniteMeter(lastState);
  if (lastVal === null) {
    return {
      id,
      delta: 0,
      shouldCommitRef: true,
      nextRef: currentVal,
      prevRef: null,
      resetConfirmed: false,
      nextDecreaseStreak: 0
    };
  }
  if (currentVal >= lastVal) {
    const delta = currentVal - lastVal;
    return {
      id,
      delta,
      shouldCommitRef: currentVal !== lastVal,
      nextRef: currentVal,
      prevRef: lastVal,
      resetConfirmed: false,
      nextDecreaseStreak: 0
    };
  }
  const nextStreak = currentStreak + 1;
  if (nextStreak >= RESET_CONFIRM_POLLS) {
    return {
      id,
      delta: 0,
      shouldCommitRef: true,
      nextRef: currentVal,
      prevRef: lastVal,
      resetConfirmed: true,
      nextDecreaseStreak: 0
    };
  }
  (0, import_logger.writeLog)(
    `[COP] Ignored transient meter drop for '${id}' (${lastVal} -> ${currentVal} kWh, ${nextStreak}/${RESET_CONFIRM_POLLS}).`,
    "debug",
    adapter
  );
  return {
    id,
    delta: 0,
    shouldCommitRef: false,
    nextRef: null,
    prevRef: lastVal,
    resetConfirmed: false,
    nextDecreaseStreak: nextStreak
  };
}
async function executeAtomicBookingsAndCommit(adapter, bookings, plans) {
  const appliedWrites = [];
  try {
    for (const booking of bookings) {
      const prevPower = await getAbsoluteValue(adapter, booking.category, "power");
      const prevThermal = await getAbsoluteValue(adapter, booking.category, "thermal");
      const powerId = `hidden.cop_buckets.${booking.category}_power_absolute`;
      const thermalId = `hidden.cop_buckets.${booking.category}_thermal_absolute`;
      await adapter.setState(powerId, { val: prevPower + booking.deltaPower, ack: true });
      appliedWrites.push({ id: powerId, prevVal: prevPower });
      await adapter.setState(thermalId, { val: prevThermal + booking.deltaThermal, ack: true });
      appliedWrites.push({ id: thermalId, prevVal: prevThermal });
    }
    for (const plan of plans) {
      if (plan.shouldCommitRef && plan.nextRef !== null) {
        await adapter.setState(plan.id, { val: plan.nextRef, ack: true });
        appliedWrites.push({ id: plan.id, prevVal: plan.prevRef });
      }
    }
    const streaks = getDecreaseStreakMap(adapter);
    for (const plan of plans) {
      if (plan.shouldCommitRef && plan.nextRef !== null && plan.resetConfirmed) {
        (0, import_logger.writeLog)(
          `[COP] Meter reset confirmed for '${plan.id}' (${plan.prevRef} -> ${plan.nextRef} kWh). Re-seeding reference value.`,
          "info",
          adapter
        );
      }
      if (plan.nextDecreaseStreak > 0) {
        streaks.set(plan.id, plan.nextDecreaseStreak);
      } else {
        streaks.delete(plan.id);
      }
    }
  } catch (err) {
    for (let i = appliedWrites.length - 1; i >= 0; i--) {
      const entry = appliedWrites[i];
      try {
        await adapter.setState(entry.id, { val: entry.prevVal, ack: true });
      } catch (rbErr) {
        const rbMsg = rbErr instanceof Error ? rbErr.message : String(rbErr);
        (0, import_logger.writeLog)(`[COP] Rollback failed for state '${entry.id}': ${rbMsg}`, "error", adapter);
      }
    }
    throw err;
  }
}
async function updateLiveEfficiencyStates(adapter, snapshot, derivedElec, derivedThermal, nowMs) {
  var _a, _b, _c;
  const config = adapter.config;
  await ensureLiveEfficiencyObjects(adapter);
  const { isRunning, isDefrost, isCooling } = snapshot;
  const liveMaxAgeMs = getLiveSensorMaxAgeMs(adapter);
  let extWpPower = { watts: null, ageSec: null };
  if (typeof config.pv_wp_power_dp === "string" && config.pv_wp_power_dp.trim() !== "") {
    const extUnit = config.pv_wp_power_unit === "kW" ? "kW" : "W";
    extWpPower = await readReliableExternalPowerW(adapter, config.pv_wp_power_dp, extUnit, nowMs, liveMaxAgeMs);
  }
  const internalElec = readReliableLivePowerW(
    snapshot.powerOutState,
    getMappedUnit("current_power_consumption"),
    nowMs,
    liveMaxAgeMs,
    "current_power_consumption",
    adapter
  );
  let elecW = null;
  let elecQuality = { source: "none", method: "unknown", windowSec: null, ageSec: null };
  if (extWpPower.watts !== null && (!isRunning || extWpPower.watts > 0)) {
    elecW = extWpPower.watts;
    elecQuality = {
      source: "external_power_dp",
      method: "measured",
      windowSec: null,
      ageSec: extWpPower.ageSec
    };
  } else if (internalElec.watts !== null && (!isRunning || internalElec.watts > 0)) {
    elecW = internalElec.watts;
    elecQuality = {
      source: "current_power_consumption",
      method: "measured",
      windowSec: null,
      ageSec: internalElec.ageSec
    };
  } else if (isRunning && derivedElec.watts !== null && derivedElec.watts > 0) {
    elecW = derivedElec.watts;
    elecQuality = {
      source: "energy_meter_delta",
      method: "estimated_meter",
      windowSec: derivedElec.windowSec,
      ageSec: 0
    };
  } else if (!isRunning) {
    elecW = (_b = (_a = extWpPower.watts) != null ? _a : internalElec.watts) != null ? _b : 0;
    elecQuality = {
      source: extWpPower.watts !== null ? "external_power_dp" : internalElec.watts !== null ? "current_power_consumption" : "idle",
      method: extWpPower.watts !== null || internalElec.watts !== null ? "measured" : "unknown",
      windowSec: null,
      ageSec: extWpPower.watts !== null ? extWpPower.ageSec : internalElec.ageSec
    };
  }
  let thermalW = null;
  let thermalQuality = { source: "none", method: "unknown", windowSec: null, ageSec: null };
  if (!isRunning || isDefrost) {
    thermalW = 0;
    thermalQuality = {
      source: isDefrost ? "defrost" : "idle",
      method: "measured",
      windowSec: null,
      ageSec: 0
    };
  } else {
    const directHeat = readReliableLivePowerW(
      snapshot.heatOutState,
      getMappedUnit("current_heat_output"),
      nowMs,
      liveMaxAgeMs,
      "current_heat_output",
      adapter
    );
    if (directHeat.watts !== null && directHeat.watts > 0) {
      thermalW = directHeat.watts;
      thermalQuality = {
        source: "current_heat_output",
        method: "measured",
        windowSec: null,
        ageSec: directHeat.ageSec
      };
    } else if (derivedThermal.watts !== null && derivedThermal.watts > 0) {
      thermalW = derivedThermal.watts;
      thermalQuality = {
        source: "thermal_meter_delta",
        method: "estimated_meter",
        windowSec: derivedThermal.windowSec,
        ageSec: 0
      };
    } else {
      const flowLph = readFreshFiniteMeter(snapshot.flowRateState, nowMs, liveMaxAgeMs);
      const supplyT = readFreshFiniteNumber(snapshot.supplyState, nowMs, liveMaxAgeMs);
      const returnT = readFreshFiniteNumber(snapshot.returnState, nowMs, liveMaxAgeMs);
      const spreadK = (_c = readFreshFiniteNumber(snapshot.spreadState, nowMs, liveMaxAgeMs)) != null ? _c : supplyT !== null && returnT !== null ? supplyT - returnT : null;
      if (flowLph !== null && flowLph >= 200 && flowLph <= 3e3 && spreadK !== null) {
        const effectiveDeltaK = isCooling ? -spreadK : spreadK;
        if (effectiveDeltaK >= 0.5 && effectiveDeltaK <= 12) {
          const calcW = Math.round(flowLph * 1.163 * effectiveDeltaK);
          if (calcW >= 200 && calcW <= 25e3) {
            thermalW = calcW;
            thermalQuality = {
              source: "hydraulic_flow_spread",
              method: "estimated_hydraulic",
              windowSec: null,
              ageSec: 0
            };
          }
        }
      }
    }
  }
  let liveCop = !isRunning || isDefrost ? 0 : null;
  if (isRunning && !isDefrost && thermalW !== null && thermalW > 0 && elecW !== null && elecW > 50) {
    const ratio = Math.round(thermalW / elecW * 100) / 100;
    if (ratio > 0 && ratio <= 15) {
      liveCop = ratio;
    }
  }
  const [totalPowerBucket, totalThermalBucket, copYearState] = await Promise.all([
    getAbsoluteValue(adapter, "Total", "power"),
    getAbsoluteValue(adapter, "Total", "thermal"),
    getMappedStateSafe(adapter, "cop_total_year")
  ]);
  let lifetimeJaz = 0;
  if (totalPowerBucket > 0.5 && totalThermalBucket > 0) {
    lifetimeJaz = Math.round(totalThermalBucket / totalPowerBucket * 100) / 100;
  } else {
    const yearVal = readFiniteMeter(copYearState);
    if (yearVal !== null && yearVal > 0) {
      lifetimeJaz = Math.round(yearVal * 100) / 100;
    }
  }
  const qualityPayload = JSON.stringify({
    updatedAt: nowMs,
    isRunning,
    electrical: elecQuality,
    thermal: thermalQuality
  });
  await Promise.all([
    adapter.setStateChangedAsync("Information.16_Efficiency.Live.live_thermal_power", {
      val: thermalW,
      ack: true
    }),
    adapter.setStateChangedAsync("Information.16_Efficiency.Live.live_electrical_power", {
      val: elecW,
      ack: true
    }),
    adapter.setStateChangedAsync("Information.16_Efficiency.Live.live_cop", {
      val: liveCop,
      ack: true
    }),
    adapter.setStateChangedAsync("Information.16_Efficiency.Live.lifetime_jaz", {
      val: lifetimeJaz,
      ack: true
    }),
    adapter.setStateChangedAsync("Information.16_Efficiency.Live.live_quality_json", {
      val: qualityPayload,
      ack: true
    })
  ]);
}
async function runLiveAndCostPipelines(adapter, snapshot, derivedElec, derivedThermal, nowMs) {
  try {
    await updateLiveEfficiencyStates(adapter, snapshot, derivedElec, derivedThermal, nowMs);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`[COP] Fehler bei der Live-Leistungsberechnung: ${msg}`, "error", adapter);
  }
  try {
    await (0, import_costManager.processCostData)(adapter);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`[COP] Fehler beim Aufruf der Kostenberechnung: ${msg}`, "error", adapter);
  }
}
async function processCopData(adapter, bzVal) {
  var _a;
  const config = adapter.config;
  if (!config.cop_calculation_active) {
    return;
  }
  try {
    (0, import_logger.writeLog)(`COP Manager gestartet. Modus: ${bzVal}`, "debug", adapter);
    await ensureLiveEfficiencyObjects(adapter);
    const now = Date.now();
    const isExternalPower = config.cop_source_power === "external" && Boolean(config.cop_oid_power_total);
    const isExternalThermal = config.cop_source_thermal === "external" && Boolean(config.cop_oid_thermal_total);
    const powerSourceSignature = isExternalPower ? `external:${String(config.cop_oid_power_total)}` : "internal";
    const thermalSourceSignature = isExternalThermal ? `external:${String(config.cop_oid_thermal_total)}` : "internal";
    let currentPowerTotal = null;
    let currentPowerHeating = null;
    let currentPowerWater = null;
    let currentPowerCooling = null;
    if (isExternalPower) {
      const state = await getForeignStateSafe(adapter, String(config.cop_oid_power_total), "cop_oid_power_total");
      currentPowerTotal = readFiniteMeter(state);
    } else {
      const [sTotal, sHeat, sWater, sCool] = await Promise.all([
        getMappedStateSafe(adapter, "energy_total"),
        getMappedStateSafe(adapter, "energy_heating"),
        getMappedStateSafe(adapter, "energy_warmwater"),
        getMappedStateSafe(adapter, "energy_cooling")
      ]);
      currentPowerTotal = readFiniteMeter(sTotal);
      currentPowerHeating = readFiniteMeter(sHeat);
      currentPowerWater = readFiniteMeter(sWater);
      currentPowerCooling = readFiniteMeter(sCool);
    }
    let currentThermalTotal = null;
    let currentThermalHeating = null;
    let currentThermalWater = null;
    let currentThermalCooling = null;
    if (isExternalThermal) {
      const state = await getForeignStateSafe(
        adapter,
        String(config.cop_oid_thermal_total),
        "cop_oid_thermal_total"
      );
      currentThermalTotal = readFiniteMeter(state);
    } else {
      const [sTotal, sHeat, sWater, sCool] = await Promise.all([
        getMappedStateSafe(adapter, "thermalenergy_total"),
        getMappedStateSafe(adapter, "thermalenergy_heating"),
        getMappedStateSafe(adapter, "thermalenergy_warmwater"),
        getMappedStateSafe(adapter, "thermalenergy_cooling")
      ]);
      currentThermalTotal = readFiniteMeter(sTotal);
      currentThermalHeating = readFiniteMeter(sHeat);
      currentThermalWater = readFiniteMeter(sWater);
      currentThermalCooling = readFiniteMeter(sCool);
    }
    const rawPowerTotalId = "hidden.cop_buckets.last_raw_power";
    const rawPowerHeatId = "hidden.cop_buckets.last_raw_power_heating";
    const rawPowerWaterId = "hidden.cop_buckets.last_raw_power_water";
    const rawPowerCoolingId = "hidden.cop_buckets.last_raw_power_cooling";
    const rawThermalTotalId = "hidden.cop_buckets.last_raw_thermal";
    const rawThermalHeatId = "hidden.cop_buckets.last_raw_thermal_heating";
    const rawThermalWaterId = "hidden.cop_buckets.last_raw_thermal_water";
    const rawThermalCoolingId = "hidden.cop_buckets.last_raw_thermal_cooling";
    const powerSourceId = "hidden.cop_buckets.last_source_power";
    const thermalSourceId = "hidden.cop_buckets.last_source_thermal";
    const powerTrackers = [
      { id: rawPowerTotalId, name: "Last Raw Power Total", current: currentPowerTotal },
      { id: rawPowerHeatId, name: "Last Raw Power Heating", current: currentPowerHeating },
      { id: rawPowerWaterId, name: "Last Raw Power Water", current: currentPowerWater },
      { id: rawPowerCoolingId, name: "Last Raw Power Cooling", current: currentPowerCooling }
    ];
    const thermalTrackers = [
      { id: rawThermalTotalId, name: "Last Raw Thermal Total", current: currentThermalTotal },
      { id: rawThermalHeatId, name: "Last Raw Thermal Heating", current: currentThermalHeating },
      { id: rawThermalWaterId, name: "Last Raw Thermal Water", current: currentThermalWater },
      { id: rawThermalCoolingId, name: "Last Raw Thermal Cooling", current: currentThermalCooling }
    ];
    const allTrackers = [...powerTrackers, ...thermalTrackers];
    const telemetrySnapshot = await readLiveTelemetrySnapshot(adapter, bzVal);
    if (!initializedAdapters.has(adapter)) {
      await ensureCopObject(adapter, "hidden", {
        type: "folder",
        common: { name: "Hidden System Data" },
        native: {}
      });
      await ensureCopObject(adapter, "hidden.cop_buckets", {
        type: "folder",
        common: { name: "COP Data Buckets" },
        native: {}
      });
      await ensureCopObject(adapter, powerSourceId, {
        type: "state",
        common: { name: "Last Power Source Signature", type: "string", role: "text", read: true, write: false },
        native: {}
      });
      await ensureCopObject(adapter, thermalSourceId, {
        type: "state",
        common: {
          name: "Last Thermal Source Signature",
          type: "string",
          role: "text",
          read: true,
          write: false
        },
        native: {}
      });
      for (const tracker2 of allTrackers) {
        await ensureCopObject(adapter, tracker2.id, {
          type: "state",
          common: { name: tracker2.name, type: "number", role: "value", read: true, write: false },
          native: {}
        });
      }
      const [prevPowerSrcState, prevThermalSrcState] = await Promise.all([
        adapter.getStateAsync(powerSourceId),
        adapter.getStateAsync(thermalSourceId)
      ]);
      const powerSourceChanged = typeof (prevPowerSrcState == null ? void 0 : prevPowerSrcState.val) === "string" && prevPowerSrcState.val !== "" && prevPowerSrcState.val !== powerSourceSignature;
      const thermalSourceChanged = typeof (prevThermalSrcState == null ? void 0 : prevThermalSrcState.val) === "string" && prevThermalSrcState.val !== "" && prevThermalSrcState.val !== thermalSourceSignature;
      for (const tracker2 of powerTrackers) {
        if (powerSourceChanged) {
          await adapter.setState(tracker2.id, { val: tracker2.current, ack: true });
          continue;
        }
        if (tracker2.current === null) {
          continue;
        }
        const stateInit = await adapter.getStateAsync(tracker2.id);
        if (readFiniteMeter(stateInit) === null) {
          await adapter.setState(tracker2.id, { val: tracker2.current, ack: true });
        }
      }
      for (const tracker2 of thermalTrackers) {
        if (thermalSourceChanged) {
          await adapter.setState(tracker2.id, { val: tracker2.current, ack: true });
          continue;
        }
        if (tracker2.current === null) {
          continue;
        }
        const stateInit = await adapter.getStateAsync(tracker2.id);
        if (readFiniteMeter(stateInit) === null) {
          await adapter.setState(tracker2.id, { val: tracker2.current, ack: true });
        }
      }
      if (powerSourceChanged) {
        (0, import_logger.writeLog)(
          `[COP] Power meter source changed to '${powerSourceSignature}'. Reference values re-seeded.`,
          "info",
          adapter
        );
      }
      if (thermalSourceChanged) {
        (0, import_logger.writeLog)(
          `[COP] Thermal meter source changed to '${thermalSourceSignature}'. Reference values re-seeded.`,
          "info",
          adapter
        );
      }
      await adapter.setStateChangedAsync(powerSourceId, { val: powerSourceSignature, ack: true });
      await adapter.setStateChangedAsync(thermalSourceId, { val: thermalSourceSignature, ack: true });
      const initialAnchor = telemetrySnapshot.isRunning ? now : 0;
      livePowerTrackByAdapter.set(adapter, {
        lastBzVal: bzVal,
        wasRunning: telemetrySnapshot.isRunning,
        elec: createEmptyDerivedChannel(initialAnchor),
        thermal: createEmptyDerivedChannel(initialAnchor)
      });
      initializedAdapters.add(adapter);
      await handleTimeRollover(adapter);
      await ensureInitialSnapshots(adapter);
      await runLiveAndCostPipelines(
        adapter,
        telemetrySnapshot,
        { watts: null, windowSec: null },
        { watts: null, windowSec: null },
        now
      );
      return;
    }
    await handleTimeRollover(adapter);
    const plans = await Promise.all([
      planMeterDelta(adapter, rawPowerTotalId, currentPowerTotal),
      planMeterDelta(adapter, rawPowerHeatId, currentPowerHeating),
      planMeterDelta(adapter, rawPowerWaterId, currentPowerWater),
      planMeterDelta(adapter, rawPowerCoolingId, currentPowerCooling),
      planMeterDelta(adapter, rawThermalTotalId, currentThermalTotal),
      planMeterDelta(adapter, rawThermalHeatId, currentThermalHeating),
      planMeterDelta(adapter, rawThermalWaterId, currentThermalWater),
      planMeterDelta(adapter, rawThermalCoolingId, currentThermalCooling)
    ]);
    const [
      planPowerTotal,
      planPowerHeating,
      planPowerWater,
      planPowerCooling,
      planThermalTotal,
      planThermalHeating,
      planThermalWater,
      planThermalCooling
    ] = plans;
    const deltaPowerTotal = planPowerTotal.delta;
    const deltaPowerHeating = planPowerHeating.delta;
    const deltaPowerWater = planPowerWater.delta;
    const deltaPowerCooling = planPowerCooling.delta;
    const deltaThermalTotal = planThermalTotal.delta;
    const deltaThermalHeating = planThermalHeating.delta;
    const deltaThermalWater = planThermalWater.delta;
    const deltaThermalCooling = planThermalCooling.delta;
    let bookPowerHeating = 0;
    let bookPowerWater = 0;
    let bookPowerCooling = 0;
    let bookPowerTotal = 0;
    if (isExternalPower) {
      if (bzVal === "0" || bzVal === "4") {
        bookPowerHeating = deltaPowerTotal;
      } else if (bzVal === "1") {
        bookPowerWater = deltaPowerTotal;
      } else if (bzVal === "7") {
        bookPowerCooling = deltaPowerTotal;
      }
      if (bzVal !== "7") {
        bookPowerTotal = deltaPowerTotal;
      }
    } else {
      bookPowerHeating = deltaPowerHeating;
      bookPowerWater = deltaPowerWater;
      bookPowerCooling = deltaPowerCooling;
      const hasAnyDedicatedPowerDelta = deltaPowerHeating > 0 || deltaPowerWater > 0 || deltaPowerCooling > 0;
      if (!hasAnyDedicatedPowerDelta && deltaPowerTotal > 0) {
        if (bzVal === "0" || bzVal === "4") {
          bookPowerHeating = deltaPowerTotal;
        } else if (bzVal === "1") {
          bookPowerWater = deltaPowerTotal;
          (0, import_logger.writeLog)(
            `[COP] WW-Stromz\xE4hler meldet 0 Delta. Nutze Delta von energy_total (${deltaPowerTotal} kWh) als Fallback.`,
            "debug",
            adapter
          );
        }
      }
      const heatWwPowerSum = bookPowerHeating + bookPowerWater;
      bookPowerTotal = bzVal === "7" ? heatWwPowerSum : deltaPowerTotal > 0 ? deltaPowerTotal : heatWwPowerSum;
    }
    let bookThermalHeating = 0;
    let bookThermalWater = 0;
    let bookThermalCooling = 0;
    let bookThermalTotal = 0;
    if (isExternalThermal) {
      if (bzVal === "0" || bzVal === "4") {
        bookThermalHeating = deltaThermalTotal;
      } else if (bzVal === "1") {
        bookThermalWater = deltaThermalTotal;
      } else if (bzVal === "7") {
        bookThermalCooling = deltaThermalTotal;
      }
      if (bzVal !== "7") {
        bookThermalTotal = deltaThermalTotal;
      }
    } else {
      bookThermalHeating = deltaThermalHeating;
      bookThermalWater = deltaThermalWater;
      bookThermalCooling = deltaThermalCooling;
      const hasAnyDedicatedThermalDelta = deltaThermalHeating > 0 || deltaThermalWater > 0 || deltaThermalCooling > 0;
      if (!hasAnyDedicatedThermalDelta && deltaThermalTotal > 0) {
        if (bzVal === "0" || bzVal === "4") {
          bookThermalHeating = deltaThermalTotal;
        } else if (bzVal === "1") {
          bookThermalWater = deltaThermalTotal;
          (0, import_logger.writeLog)(
            `[COP] WW-W\xE4rmez\xE4hler meldet 0 Delta. Nutze Delta von thermalenergy_total (${deltaThermalTotal} kWh) als Fallback.`,
            "debug",
            adapter
          );
        }
      }
      const heatWwThermalSum = bookThermalHeating + bookThermalWater;
      bookThermalTotal = bzVal === "7" ? heatWwThermalSum : deltaThermalTotal > 0 ? deltaThermalTotal : heatWwThermalSum;
    }
    const bookings = [];
    if (bookPowerHeating > 0 || bookThermalHeating > 0) {
      bookings.push({ category: "Heating", deltaPower: bookPowerHeating, deltaThermal: bookThermalHeating });
    }
    if (bookPowerWater > 0 || bookThermalWater > 0) {
      bookings.push({ category: "HotWater", deltaPower: bookPowerWater, deltaThermal: bookThermalWater });
    }
    if (bookPowerCooling > 0 || bookThermalCooling > 0) {
      bookings.push({ category: "Cooling", deltaPower: bookPowerCooling, deltaThermal: bookThermalCooling });
    }
    if (bookPowerTotal > 0 || bookThermalTotal > 0) {
      bookings.push({ category: "Total", deltaPower: bookPowerTotal, deltaThermal: bookThermalTotal });
    }
    await executeAtomicBookingsAndCommit(adapter, bookings, plans);
    await Promise.all(COP_CATEGORIES.map((cat) => calculateAndWriteCop(adapter, cat)));
    const tracker = (_a = livePowerTrackByAdapter.get(adapter)) != null ? _a : {
      lastBzVal: bzVal,
      wasRunning: telemetrySnapshot.isRunning,
      elec: createEmptyDerivedChannel(telemetrySnapshot.isRunning ? now : 0),
      thermal: createEmptyDerivedChannel(telemetrySnapshot.isRunning ? now : 0)
    };
    let derivedElec = { watts: null, windowSec: null };
    let derivedThermal = { watts: null, windowSec: null };
    const modeOrCycleChanged = !telemetrySnapshot.isRunning || !tracker.wasRunning || tracker.lastBzVal !== bzVal;
    if (modeOrCycleChanged) {
      const nextAnchor = telemetrySnapshot.isRunning ? now : 0;
      tracker.elec = createEmptyDerivedChannel(nextAnchor);
      tracker.thermal = createEmptyDerivedChannel(nextAnchor);
      tracker.wasRunning = telemetrySnapshot.isRunning;
      tracker.lastBzVal = bzVal;
    } else {
      const totalPowerDeltaKwh = Math.max(bookPowerTotal, bookPowerCooling);
      const totalThermalDeltaKwh = Math.max(bookThermalTotal, bookThermalCooling);
      derivedElec = updateDerivedPowerChannel(tracker.elec, totalPowerDeltaKwh, now, 40, 3e4);
      derivedThermal = updateDerivedPowerChannel(tracker.thermal, totalThermalDeltaKwh, now, 100, 4e4);
    }
    livePowerTrackByAdapter.set(adapter, tracker);
    await runLiveAndCostPipelines(adapter, telemetrySnapshot, derivedElec, derivedThermal, now);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Fehler bei der COP-Berechnung: ${msg}`, "error", adapter);
  }
}
async function ensureInitialSnapshots(adapter) {
  const timeframes = ["today", "month", "year"];
  for (const cat of COP_CATEGORIES) {
    const [powerAbs, thermalAbs] = await Promise.all([
      getAbsoluteValue(adapter, cat, "power"),
      getAbsoluteValue(adapter, cat, "thermal")
    ]);
    for (const tf of timeframes) {
      const [pState, tState] = await Promise.all([
        adapter.getStateAsync(`hidden.cop_buckets.${cat}_power_start_${tf}`),
        adapter.getStateAsync(`hidden.cop_buckets.${cat}_thermal_start_${tf}`)
      ]);
      if (readFiniteMeter(pState) === null || readFiniteMeter(tState) === null) {
        await setSnapshot(adapter, cat, tf, powerAbs, thermalAbs);
      }
    }
    const historyId = `hidden.cop_buckets.${cat}_history_7d`;
    const hState = await adapter.getStateAsync(historyId);
    const { entries, wasRepaired } = parseHistory7d(hState == null ? void 0 : hState.val, historyId, adapter);
    if (entries.length === 0 || wasRepaired) {
      await update7DaysHistory(adapter, cat, powerAbs, thermalAbs);
    }
  }
}
async function handleTimeRollover(adapter) {
  (0, import_logger.writeLog)(`Pr\xFCfe Tageswechsel und lege Ordner an...`, "debug", adapter);
  const dateStateId = "hidden.cop_buckets.last_date";
  await ensureCopObject(adapter, "hidden", {
    type: "folder",
    common: { name: "Hidden System Data" },
    native: {}
  });
  await ensureCopObject(adapter, "hidden.cop_buckets", {
    type: "folder",
    common: { name: "COP Data Buckets" },
    native: {}
  });
  await ensureCopObject(adapter, dateStateId, {
    type: "state",
    common: { name: "Last calculation date", type: "string", role: "date", read: true, write: false },
    native: {}
  });
  const state = await adapter.getStateAsync(dateStateId);
  const lastDate = state && typeof state.val === "string" ? state.val : "";
  const now = /* @__PURE__ */ new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const currentDate = `${y}-${m}-${d}`;
  const currentMonth = `${y}-${m}`;
  const currentYear = `${y}`;
  if (lastDate !== currentDate) {
    const lastMonth = lastDate ? lastDate.substring(0, 7) : "";
    const lastYear = lastDate ? lastDate.substring(0, 4) : "";
    for (const cat of COP_CATEGORIES) {
      const [powerAbs, thermalAbs] = await Promise.all([
        getAbsoluteValue(adapter, cat, "power"),
        getAbsoluteValue(adapter, cat, "thermal")
      ]);
      await setSnapshot(adapter, cat, "today", powerAbs, thermalAbs);
      await update7DaysHistory(adapter, cat, powerAbs, thermalAbs);
      if (lastMonth !== currentMonth) {
        await setSnapshot(adapter, cat, "month", powerAbs, thermalAbs);
      }
      if (lastYear !== currentYear) {
        await setSnapshot(adapter, cat, "year", powerAbs, thermalAbs);
      }
    }
    await adapter.setState(dateStateId, { val: currentDate, ack: true });
    (0, import_logger.writeLog)(`Tageswechsel erkannt. COP-Snapshots f\xFCr ${currentDate} wurden gesichert.`, "info", adapter);
  }
}
async function getAbsoluteValue(adapter, category, type) {
  var _a;
  const id = `hidden.cop_buckets.${category}_${type}_absolute`;
  await ensureCopObject(adapter, id, {
    type: "state",
    common: { name: `${category} ${type} Absolute`, type: "number", role: "value", read: true, write: false },
    native: {}
  });
  const state = await adapter.getStateAsync(id);
  return (_a = readFiniteMeter(state)) != null ? _a : 0;
}
async function setSnapshot(adapter, category, timeframe, power, thermal) {
  const powerId = `hidden.cop_buckets.${category}_power_start_${timeframe}`;
  const thermalId = `hidden.cop_buckets.${category}_thermal_start_${timeframe}`;
  await Promise.all([
    ensureCopObject(adapter, powerId, {
      type: "state",
      common: {
        name: `${category} Power Start ${timeframe}`,
        type: "number",
        role: "value",
        read: true,
        write: false
      },
      native: {}
    }),
    ensureCopObject(adapter, thermalId, {
      type: "state",
      common: {
        name: `${category} Thermal Start ${timeframe}`,
        type: "number",
        role: "value",
        read: true,
        write: false
      },
      native: {}
    })
  ]);
  await Promise.all([
    adapter.setState(powerId, { val: power, ack: true }),
    adapter.setState(thermalId, { val: thermal, ack: true })
  ]);
}
async function update7DaysHistory(adapter, category, currentPower, currentThermal) {
  const historyId = `hidden.cop_buckets.${category}_history_7d`;
  await ensureCopObject(adapter, historyId, {
    type: "state",
    common: { name: `${category} 7 Days History`, type: "string", role: "json", read: true, write: false },
    native: {}
  });
  const state = await adapter.getStateAsync(historyId);
  const { entries: history } = parseHistory7d(state == null ? void 0 : state.val, historyId, adapter);
  history.push({ power: currentPower, thermal: currentThermal });
  while (history.length > 7) {
    history.shift();
  }
  await adapter.setState(historyId, { val: JSON.stringify(history), ack: true });
}
async function calculateAndWriteCop(adapter, category) {
  const dpMap = {
    Total: { today: "cop_total_today", "7d": "cop_total_7d", month: "cop_total_month", year: "cop_total_year" },
    Heating: {
      today: "cop_heating_today",
      "7d": "cop_heating_7d",
      month: "cop_heating_month",
      year: "cop_heating_year"
    },
    HotWater: { today: "cop_water_today", "7d": "cop_water_7d", month: "cop_water_month", year: "cop_water_year" },
    Cooling: {
      today: "cop_cooling_today",
      "7d": "cop_cooling_7d",
      month: "cop_cooling_month",
      year: "cop_cooling_year"
    }
  };
  const categoryMap = dpMap[category];
  if (!categoryMap) {
    return;
  }
  const [currentPower, currentThermal] = await Promise.all([
    getAbsoluteValue(adapter, category, "power"),
    getAbsoluteValue(adapter, category, "thermal")
  ]);
  const timeframes = ["today", "month", "year"];
  await Promise.all(
    timeframes.map(async (tf) => {
      var _a, _b;
      const targetId = (0, import_stateMapping.getDpPath)(categoryMap[tf]);
      if (!targetId || !adapter.createdStates.has(targetId)) {
        return;
      }
      const powerStartId = `hidden.cop_buckets.${category}_power_start_${tf}`;
      const thermalStartId = `hidden.cop_buckets.${category}_thermal_start_${tf}`;
      const [pState, tState] = await Promise.all([
        adapter.getStateAsync(powerStartId),
        adapter.getStateAsync(thermalStartId)
      ]);
      const pStart = (_a = readFiniteMeter(pState)) != null ? _a : currentPower;
      const tStart = (_b = readFiniteMeter(tState)) != null ? _b : currentThermal;
      const pUsed = currentPower - pStart;
      const tGen = currentThermal - tStart;
      let cop = 0;
      if (pUsed > 0 && tGen >= 0) {
        cop = Math.round(tGen / pUsed * 100) / 100;
      }
      await adapter.setStateChangedAsync(targetId, { val: cop, ack: true });
    })
  );
  const target7dId = (0, import_stateMapping.getDpPath)(categoryMap["7d"]);
  if (!target7dId || !adapter.createdStates.has(target7dId)) {
    return;
  }
  const historyId = `hidden.cop_buckets.${category}_history_7d`;
  const hState = await adapter.getStateAsync(historyId);
  const { entries: history, wasRepaired } = parseHistory7d(hState == null ? void 0 : hState.val, historyId, adapter);
  if (wasRepaired) {
    const repaired = history.length > 0 ? history : [{ power: currentPower, thermal: currentThermal }];
    await adapter.setState(historyId, { val: JSON.stringify(repaired), ack: true });
  }
  if (history.length > 0) {
    const oldest = history[0];
    const pUsed = currentPower - oldest.power;
    const tGen = currentThermal - oldest.thermal;
    let cop = 0;
    if (pUsed > 0 && tGen >= 0) {
      cop = Math.round(tGen / pUsed * 100) / 100;
    }
    await adapter.setStateChangedAsync(target7dId, { val: cop, ack: true });
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  processCopData
});
//# sourceMappingURL=copManager.js.map
