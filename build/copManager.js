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
function readFiniteNumber(state) {
  if (!state || state.val === null || state.val === void 0 || state.val === "") {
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
function normalizeToWatts(raw, unitHint) {
  if (raw === null || !Number.isFinite(raw) || raw < 0) {
    return null;
  }
  if (raw === 0) {
    return 0;
  }
  if (unitHint === "kW") {
    return Math.round(raw * 1e3);
  }
  if (unitHint === "W") {
    return Math.round(raw);
  }
  return Math.round(raw < 30 ? raw * 1e3 : raw);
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
  const defs = [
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
  for (const d of defs) {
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
async function updateLiveEfficiencyStates(adapter, bzVal, deltaPowerW, deltaThermalW) {
  var _a, _b;
  const config = adapter.config;
  await ensureLiveEfficiencyObjects(adapter);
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
  const isDefrost = bzVal === "4";
  const isCooling = bzVal === "7";
  const isRunning = vd1 || zw1;
  let extWpPowerW = null;
  if (config.pv_wp_power_dp) {
    const extState = await adapter.getForeignStateAsync(String(config.pv_wp_power_dp).trim());
    extWpPowerW = normalizeToWatts(readFiniteMeter(extState), config.pv_wp_power_unit === "kW" ? "kW" : "W");
  }
  const elecW = (_a = extWpPowerW != null ? extWpPowerW : normalizeToWatts(readFiniteMeter(powerOutState))) != null ? _a : isRunning && deltaPowerW > 0 ? Math.round(deltaPowerW) : 0;
  let thermalW = 0;
  if (isRunning && !isDefrost) {
    const directHeatW = normalizeToWatts(readFiniteMeter(heatOutState));
    if (directHeatW !== null && directHeatW > 0) {
      thermalW = directHeatW;
    } else if (deltaThermalW > 0) {
      thermalW = Math.round(deltaThermalW);
    } else {
      const flowLph = readFiniteMeter(flowRateState);
      const supplyT = readFiniteNumber(supplyState);
      const returnT = readFiniteNumber(returnState);
      const spreadK = (_b = readFiniteNumber(spreadState)) != null ? _b : supplyT !== null && returnT !== null ? supplyT - returnT : null;
      if (flowLph !== null && flowLph >= 200 && flowLph <= 3e3 && spreadK !== null) {
        const effectiveDeltaK = isCooling ? -spreadK : spreadK;
        if (effectiveDeltaK >= 0.5 && effectiveDeltaK <= 12) {
          const calcW = Math.round(flowLph * 1.163 * effectiveDeltaK);
          if (calcW >= 200 && calcW <= 25e3) {
            thermalW = calcW;
          }
        }
      }
    }
  }
  let liveCop = 0;
  if (isRunning && !isDefrost && thermalW > 0 && elecW > 50) {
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
    })
  ]);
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
    const isExternalPower = config.cop_source_power === "external" && Boolean(config.cop_oid_power_total);
    const isExternalThermal = config.cop_source_thermal === "external" && Boolean(config.cop_oid_thermal_total);
    const powerSourceSignature = isExternalPower ? `external:${String(config.cop_oid_power_total)}` : "internal";
    const thermalSourceSignature = isExternalThermal ? `external:${String(config.cop_oid_thermal_total)}` : "internal";
    let currentPowerTotal = null;
    let currentPowerHeating = null;
    let currentPowerWater = null;
    let currentPowerCooling = null;
    if (isExternalPower) {
      const state = await adapter.getForeignStateAsync(config.cop_oid_power_total);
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
      const state = await adapter.getForeignStateAsync(config.cop_oid_thermal_total);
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
      livePowerTrackByAdapter.set(adapter, {
        lastPollTs: Date.now(),
        elecDerivedW: 0,
        elecDerivedTs: 0,
        thermalDerivedW: 0,
        thermalDerivedTs: 0
      });
      initializedAdapters.add(adapter);
      await handleTimeRollover(adapter);
      await ensureInitialSnapshots(adapter);
      await updateLiveEfficiencyStates(adapter, bzVal, 0, 0);
      await (0, import_costManager.processCostData)(adapter);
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
    const now = Date.now();
    const tracker = (_a = livePowerTrackByAdapter.get(adapter)) != null ? _a : {
      lastPollTs: now,
      elecDerivedW: 0,
      elecDerivedTs: 0,
      thermalDerivedW: 0,
      thermalDerivedTs: 0
    };
    const dtSec = (now - tracker.lastPollTs) / 1e3;
    tracker.lastPollTs = now;
    const totalPowerDeltaKwh = Math.max(bookPowerTotal, bookPowerCooling);
    const totalThermalDeltaKwh = Math.max(bookThermalTotal, bookThermalCooling);
    if (dtSec >= 5 && dtSec <= 900) {
      if (totalPowerDeltaKwh > 0) {
        const w = totalPowerDeltaKwh * 36e5 / dtSec;
        if (w >= 40 && w <= 3e4) {
          tracker.elecDerivedW = w;
          tracker.elecDerivedTs = now;
        }
      }
      if (totalThermalDeltaKwh > 0) {
        const w = totalThermalDeltaKwh * 36e5 / dtSec;
        if (w >= 100 && w <= 4e4) {
          tracker.thermalDerivedW = w;
          tracker.thermalDerivedTs = now;
        }
      }
    }
    livePowerTrackByAdapter.set(adapter, tracker);
    const activeElecW = now - tracker.elecDerivedTs <= 6e5 ? tracker.elecDerivedW : 0;
    const activeThermalW = now - tracker.thermalDerivedTs <= 6e5 ? tracker.thermalDerivedW : 0;
    await updateLiveEfficiencyStates(adapter, bzVal, activeElecW, activeThermalW);
    await (0, import_costManager.processCostData)(adapter);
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
