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
  HISTORY_7D_SCHEMA_VERSION: () => HISTORY_7D_SCHEMA_VERSION,
  HISTORY_7D_WINDOW_DAYS: () => HISTORY_7D_WINDOW_DAYS,
  LIFETIME_COOLING_EER_STATE_ID: () => LIFETIME_COOLING_EER_STATE_ID,
  LIFETIME_JAZ_SINCE_STATE_ID: () => LIFETIME_JAZ_SINCE_STATE_ID,
  PENDING_TX_JOURNAL_ID: () => PENDING_TX_JOURNAL_ID,
  TRACKING_SINCE_STATE_ID: () => TRACKING_SINCE_STATE_ID,
  formatLocalCalendarDate: () => formatLocalCalendarDate,
  parseHistory7dStore: () => parseHistory7dStore,
  processCopData: () => processCopData,
  pruneHistory7dToCalendarWindow: () => pruneHistory7dToCalendarWindow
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
const MS_PER_DAY = 864e5;
const HISTORY_7D_SCHEMA_VERSION = 2;
const HISTORY_7D_WINDOW_DAYS = 7;
const PENDING_TX_JOURNAL_ID = "hidden.cop_buckets.pending_tx_json";
const TRACKING_SINCE_STATE_ID = "hidden.cop_buckets.tracking_since";
const LIFETIME_JAZ_SINCE_STATE_ID = "Information.16_Efficiency.Live.lifetime_jaz_since";
const LIFETIME_COOLING_EER_STATE_ID = "Information.16_Efficiency.Live.lifetime_cooling_eer";
function createEmptyDerivedChannel(anchorTs = 0) {
  return {
    lastImpulseTs: anchorTs,
    derivedW: null,
    derivedTs: 0,
    windowSec: 0
  };
}
function createEmptyDerivedMeasurement() {
  return {
    watts: null,
    windowSec: null,
    ageSec: null,
    derivedAt: null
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
function formatLocalCalendarDate(nowMs = Date.now()) {
  const dt = new Date(nowMs);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
function parseCalendarDateUtcMs(dateStr) {
  if (typeof dateStr !== "string") {
    return null;
  }
  const trimmed = dateStr.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1970 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const utcMs = Date.UTC(year, month - 1, day);
  const check = new Date(utcMs);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return null;
  }
  return utcMs;
}
function diffCalendarDays(olderDate, newerDate) {
  const olderMs = parseCalendarDateUtcMs(olderDate);
  const newerMs = parseCalendarDateUtcMs(newerDate);
  if (olderMs === null || newerMs === null) {
    return null;
  }
  return Math.round((newerMs - olderMs) / MS_PER_DAY);
}
function pruneHistory7dToCalendarWindow(points, currentDate) {
  const byDate = /* @__PURE__ */ new Map();
  let pruned = false;
  for (const pt of points) {
    const diff = diffCalendarDays(pt.date, currentDate);
    if (diff === null || diff < 0 || diff >= HISTORY_7D_WINDOW_DAYS) {
      pruned = true;
      continue;
    }
    if (!byDate.has(pt.date)) {
      byDate.set(pt.date, { date: pt.date, power: pt.power, thermal: pt.thermal });
    } else {
      pruned = true;
    }
  }
  const sorted = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  return { points: sorted, pruned };
}
function parseHistory7dStore(rawVal, historyId, currentDate, adapter) {
  if (rawVal === null || rawVal === void 0 || rawVal === "") {
    return {
      store: { version: HISTORY_7D_SCHEMA_VERSION, points: [] },
      needsPersist: false,
      prunedOutOfWindow: false,
      migratedFromLegacy: false
    };
  }
  if (typeof rawVal !== "string") {
    (0, import_logger.writeLog)(
      `[COP] Corrupted 7d history in '${historyId}' (non-string value). Resetting to dated schema v2.`,
      "warn",
      adapter
    );
    return {
      store: { version: HISTORY_7D_SCHEMA_VERSION, points: [] },
      needsPersist: true,
      prunedOutOfWindow: false,
      migratedFromLegacy: false
    };
  }
  let parsed;
  try {
    parsed = JSON.parse(rawVal);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(
      `[COP] Invalid JSON in 7d history '${historyId}' (${msg}). Resetting to dated schema v2.`,
      "warn",
      adapter
    );
    return {
      store: { version: HISTORY_7D_SCHEMA_VERSION, points: [] },
      needsPersist: true,
      prunedOutOfWindow: false,
      migratedFromLegacy: false
    };
  }
  const rawPoints = [];
  let needsPersist = false;
  let migratedFromLegacy = false;
  let droppedInvalid = false;
  const extractDatedPoint = (item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return null;
    }
    const rec = item;
    if (typeof rec.date === "string" && parseCalendarDateUtcMs(rec.date) !== null && typeof rec.power === "number" && Number.isFinite(rec.power) && rec.power >= 0 && typeof rec.thermal === "number" && Number.isFinite(rec.thermal) && rec.thermal >= 0) {
      return {
        date: rec.date.trim(),
        power: rec.power,
        thermal: rec.thermal
      };
    }
    return null;
  };
  if (Array.isArray(parsed)) {
    let undatedCount = 0;
    for (const item of parsed) {
      const dated = extractDatedPoint(item);
      if (dated) {
        rawPoints.push(dated);
      } else if (item && typeof item === "object" && !Array.isArray(item) && typeof item.power === "number" && typeof item.thermal === "number") {
        undatedCount++;
      } else {
        droppedInvalid = true;
      }
    }
    needsPersist = true;
    if (undatedCount > 0) {
      migratedFromLegacy = true;
      (0, import_logger.writeLog)(
        `[COP] Conservatively migrated ${undatedCount} undated legacy 7d history entry/entries in '${historyId}' to dated schema v2 without inventing dates.`,
        "info",
        adapter
      );
    } else if (droppedInvalid) {
      (0, import_logger.writeLog)(`[COP] Removed malformed entries from 7d history '${historyId}'.`, "warn", adapter);
    }
  } else if (parsed && typeof parsed === "object") {
    const obj = parsed;
    if (obj.version === HISTORY_7D_SCHEMA_VERSION && Array.isArray(obj.points)) {
      for (const item of obj.points) {
        const dated = extractDatedPoint(item);
        if (dated) {
          rawPoints.push(dated);
        } else {
          droppedInvalid = true;
        }
      }
      if (droppedInvalid) {
        needsPersist = true;
        (0, import_logger.writeLog)(`[COP] Removed malformed dated entries from 7d history '${historyId}'.`, "warn", adapter);
      }
    } else {
      (0, import_logger.writeLog)(
        `[COP] Corrupted 7d history in '${historyId}' (unsupported object structure). Resetting to dated schema v2.`,
        "warn",
        adapter
      );
      return {
        store: { version: HISTORY_7D_SCHEMA_VERSION, points: [] },
        needsPersist: true,
        prunedOutOfWindow: false,
        migratedFromLegacy: false
      };
    }
  } else {
    (0, import_logger.writeLog)(
      `[COP] Corrupted 7d history in '${historyId}' (expected v2 object or array, got ${parsed === null ? "null" : typeof parsed}). Resetting.`,
      "warn",
      adapter
    );
    return {
      store: { version: HISTORY_7D_SCHEMA_VERSION, points: [] },
      needsPersist: true,
      prunedOutOfWindow: false,
      migratedFromLegacy: false
    };
  }
  const { points: prunedPoints, pruned } = pruneHistory7dToCalendarWindow(rawPoints, currentDate);
  if (pruned) {
    needsPersist = true;
  }
  const store = {
    version: HISTORY_7D_SCHEMA_VERSION,
    points: prunedPoints,
    ...migratedFromLegacy ? { migratedFromLegacy: true, migratedAt: currentDate } : {}
  };
  return {
    store,
    needsPersist,
    prunedOutOfWindow: pruned,
    migratedFromLegacy
  };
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
    const trimmed = state.val.trim();
    if (!/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed.replace(",", "."));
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
function readReliableBooleanState(state, nowMs, maxAgeMs) {
  if (!state || state.val === null || state.val === void 0 || !(0, import_costManager.hasGoodStateQuality)(state) || !(0, import_costManager.isStateFresh)(state, maxAgeMs, nowMs)) {
    return null;
  }
  if (state.val === true || state.val === 1) {
    return true;
  }
  if (state.val === false || state.val === 0) {
    return false;
  }
  if (typeof state.val === "string") {
    const norm = state.val.trim().toLowerCase();
    if (norm === "true" || norm === "1") {
      return true;
    }
    if (norm === "false" || norm === "0") {
      return false;
    }
  }
  return null;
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
async function readLiveTelemetrySnapshot(adapter, bzVal, nowMs) {
  const liveMaxAgeMs = getLiveSensorMaxAgeMs(adapter);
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
  const vd1Opt = readReliableBooleanState(vd1State, nowMs, liveMaxAgeMs);
  const zw1Opt = readReliableBooleanState(zw1State, nowMs, liveMaxAgeMs);
  const compressorStateKnown = vd1Opt !== null || zw1Opt !== null;
  const vd1 = vd1Opt === true;
  const zw1 = zw1Opt === true;
  return {
    vd1,
    zw1,
    compressorStateKnown,
    isRunning: compressorStateKnown && (vd1 || zw1),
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
  const ageMs = channel.derivedTs > 0 ? Math.max(0, nowMs - channel.derivedTs) : null;
  const isFresh = channel.derivedW !== null && ageMs !== null && ageMs <= DERIVED_HOLD_MS;
  if (!isFresh) {
    return createEmptyDerivedMeasurement();
  }
  return {
    watts: channel.derivedW,
    windowSec: channel.windowSec,
    ageSec: Math.round((ageMs != null ? ageMs : 0) / 1e3),
    derivedAt: channel.derivedTs
  };
}
function getMaxStatesAgeSec(states, nowMs) {
  let maxAgeMs = null;
  for (const st of states) {
    const ageMs = (0, import_costManager.getStateAgeMs)(st, nowMs);
    if (ageMs !== null) {
      maxAgeMs = maxAgeMs === null ? ageMs : Math.max(maxAgeMs, ageMs);
    }
  }
  return maxAgeMs !== null ? Math.max(0, Math.round(maxAgeMs / 1e3)) : null;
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
      name: { en: "Overall JAZ (Heating + DHW, synchronized)", de: "Gesamt-JAZ (Heizen + WW, synchronisiert)" },
      unit: "",
      role: "value"
    },
    {
      id: LIFETIME_COOLING_EER_STATE_ID,
      name: { en: "Overall Cooling EER (synchronized)", de: "Gesamt-K\xFChl-EER (synchronisiert)" },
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
  await ensureCopObject(adapter, LIFETIME_JAZ_SINCE_STATE_ID, {
    type: "state",
    common: {
      name: { en: "Overall JAZ Measurement Start", de: "Messbeginn Gesamt-JAZ" },
      type: "string",
      role: "date",
      read: true,
      write: false
    },
    native: {}
  });
  adapter.createdStates.add(LIFETIME_JAZ_SINCE_STATE_ID);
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
async function ensureTrackingStartDate(adapter, currentDate) {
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
  await ensureCopObject(adapter, TRACKING_SINCE_STATE_ID, {
    type: "state",
    common: { name: "COP Bucket Tracking Start Date", type: "string", role: "date", read: true, write: false },
    native: {}
  });
  const existing = await adapter.getStateAsync(TRACKING_SINCE_STATE_ID);
  if (typeof (existing == null ? void 0 : existing.val) === "string") {
    const trimmed = existing.val.trim();
    if (trimmed === "unknown") {
      return null;
    }
    if (parseCalendarDateUtcMs(trimmed) !== null) {
      return trimmed;
    }
  }
  const [totP, totT, coolP, coolT] = await Promise.all([
    getAbsoluteValue(adapter, "Total", "power"),
    getAbsoluteValue(adapter, "Total", "thermal"),
    getAbsoluteValue(adapter, "Cooling", "power"),
    getAbsoluteValue(adapter, "Cooling", "thermal")
  ]);
  const hasPreExistingAccumulatedData = totP > 0 || totT > 0 || coolP > 0 || coolT > 0;
  if (hasPreExistingAccumulatedData) {
    await adapter.setState(TRACKING_SINCE_STATE_ID, { val: "unknown", ack: true });
    return null;
  }
  await adapter.setState(TRACKING_SINCE_STATE_ID, { val: currentDate, ack: true });
  return currentDate;
}
async function recoverInterruptedBookingJournal(adapter) {
  let journalState;
  try {
    journalState = await adapter.getStateAsync(PENDING_TX_JOURNAL_ID);
  } catch {
    return;
  }
  if (!journalState || typeof journalState.val !== "string" || journalState.val.trim() === "") {
    return;
  }
  let parsed;
  try {
    parsed = JSON.parse(journalState.val);
  } catch {
    (0, import_logger.writeLog)("[COP] Clearing corrupted pending booking journal.", "warn", adapter);
    await adapter.setState(PENDING_TX_JOURNAL_ID, { val: "", ack: true }).catch(() => void 0);
    return;
  }
  const journal = parsed;
  if (journal.version !== 1 || !Array.isArray(journal.entries) || journal.entries.length === 0) {
    await adapter.setState(PENDING_TX_JOURNAL_ID, { val: "", ack: true }).catch(() => void 0);
    return;
  }
  let allCommitted = journal.status === "pending";
  if (allCommitted) {
    for (const entry of journal.entries) {
      const cur = await adapter.getStateAsync(entry.id);
      const curVal = cur ? cur.val : null;
      if (curVal !== entry.nextVal) {
        allCommitted = false;
        break;
      }
    }
  }
  if (allCommitted) {
    (0, import_logger.writeLog)(
      "[COP] Recovery journal found already-committed transaction; clearing stale journal.",
      "info",
      adapter
    );
    await adapter.setState(PENDING_TX_JOURNAL_ID, { val: "", ack: true }).catch(() => void 0);
    return;
  }
  (0, import_logger.writeLog)(
    `[COP] Recovering interrupted booking transaction (${journal.entries.length} state(s), status=${String(journal.status)}).`,
    "warn",
    adapter
  );
  const remainingFailed = [];
  for (let i = journal.entries.length - 1; i >= 0; i--) {
    const entry = journal.entries[i];
    try {
      await adapter.setState(entry.id, { val: entry.prevVal, ack: true });
    } catch (rbErr) {
      const rbMsg = rbErr instanceof Error ? rbErr.message : String(rbErr);
      (0, import_logger.writeLog)(`[COP] Journal recovery failed for state '${entry.id}': ${rbMsg}`, "error", adapter);
      remainingFailed.unshift(entry);
    }
  }
  if (remainingFailed.length === 0) {
    await adapter.setState(PENDING_TX_JOURNAL_ID, { val: "", ack: true }).catch(() => void 0);
    (0, import_logger.writeLog)("[COP] Interrupted booking transaction recovered cleanly.", "info", adapter);
  } else {
    const nextJournal = {
      version: 1,
      startedAt: typeof journal.startedAt === "number" ? journal.startedAt : Date.now(),
      status: "rollback_incomplete",
      entries: remainingFailed
    };
    await adapter.setState(PENDING_TX_JOURNAL_ID, { val: JSON.stringify(nextJournal), ack: true }).catch(() => void 0);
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
async function executeBookingsWithJournalAndRollback(adapter, bookings, plans) {
  const plannedWrites = [];
  for (const booking of bookings) {
    const prevPower = await getAbsoluteValue(adapter, booking.category, "power");
    const prevThermal = await getAbsoluteValue(adapter, booking.category, "thermal");
    plannedWrites.push({
      id: `hidden.cop_buckets.${booking.category}_power_absolute`,
      prevVal: prevPower,
      nextVal: prevPower + booking.deltaPower
    });
    plannedWrites.push({
      id: `hidden.cop_buckets.${booking.category}_thermal_absolute`,
      prevVal: prevThermal,
      nextVal: prevThermal + booking.deltaThermal
    });
  }
  for (const plan of plans) {
    if (plan.shouldCommitRef && plan.nextRef !== null) {
      plannedWrites.push({
        id: plan.id,
        prevVal: plan.prevRef,
        nextVal: plan.nextRef
      });
    }
  }
  const streaks = getDecreaseStreakMap(adapter);
  if (plannedWrites.length === 0) {
    for (const plan of plans) {
      if (plan.nextDecreaseStreak > 0) {
        streaks.set(plan.id, plan.nextDecreaseStreak);
      } else {
        streaks.delete(plan.id);
      }
    }
    return;
  }
  await ensureCopObject(adapter, PENDING_TX_JOURNAL_ID, {
    type: "state",
    common: { name: "Pending COP Booking Journal", type: "string", role: "json", read: true, write: false },
    native: {}
  });
  const journal = {
    version: 1,
    startedAt: Date.now(),
    status: "pending",
    entries: plannedWrites
  };
  await adapter.setState(PENDING_TX_JOURNAL_ID, { val: JSON.stringify(journal), ack: true });
  const appliedWrites = [];
  try {
    for (const entry of plannedWrites) {
      await adapter.setState(entry.id, { val: entry.nextVal, ack: true });
      appliedWrites.push(entry);
    }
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
    try {
      await adapter.setState(PENDING_TX_JOURNAL_ID, { val: "", ack: true });
    } catch (clearErr) {
      const clearMsg = clearErr instanceof Error ? clearErr.message : String(clearErr);
      (0, import_logger.writeLog)(`[COP] Could not clear completed booking journal: ${clearMsg}`, "warn", adapter);
    }
  } catch (err) {
    const failedRollbacks = [];
    for (let i = appliedWrites.length - 1; i >= 0; i--) {
      const entry = appliedWrites[i];
      try {
        await adapter.setState(entry.id, { val: entry.prevVal, ack: true });
      } catch (rbErr) {
        const rbMsg = rbErr instanceof Error ? rbErr.message : String(rbErr);
        (0, import_logger.writeLog)(`[COP] Best-effort rollback failed for state '${entry.id}': ${rbMsg}`, "error", adapter);
        failedRollbacks.unshift(entry);
      }
    }
    if (failedRollbacks.length === 0) {
      await adapter.setState(PENDING_TX_JOURNAL_ID, { val: "", ack: true }).catch(() => void 0);
    } else {
      const incompleteJournal = {
        version: 1,
        startedAt: journal.startedAt,
        status: "rollback_incomplete",
        entries: failedRollbacks
      };
      await adapter.setState(PENDING_TX_JOURNAL_ID, { val: JSON.stringify(incompleteJournal), ack: true }).catch(() => void 0);
    }
    throw err;
  }
}
function classifyLiveMode(bzVal, snapshot) {
  if (!snapshot.compressorStateKnown && bzVal === "") {
    return "unknown";
  }
  if (snapshot.isDefrost) {
    return "defrost";
  }
  if (snapshot.isCooling) {
    return "cooling";
  }
  if (bzVal === "0") {
    return "heating";
  }
  if (bzVal === "1") {
    return "hotwater";
  }
  if (bzVal === "5") {
    return "idle";
  }
  return snapshot.isRunning ? "other" : snapshot.compressorStateKnown ? "idle" : "unknown";
}
async function updateLiveEfficiencyStates(adapter, bzVal, snapshot, derivedElec, derivedThermal, nowMs) {
  var _a, _b;
  const config = adapter.config;
  await ensureLiveEfficiencyObjects(adapter);
  const { isRunning, compressorStateKnown, isDefrost, isCooling } = snapshot;
  const liveMaxAgeMs = getLiveSensorMaxAgeMs(adapter);
  const currentDate = formatLocalCalendarDate(nowMs);
  const trackingSince = await ensureTrackingStartDate(adapter, currentDate);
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
  let elecQuality = {
    source: "none",
    method: "unknown",
    unit: "W",
    windowSec: null,
    ageSec: null,
    reliable: false
  };
  if (extWpPower.watts !== null && (!isRunning || extWpPower.watts > 0)) {
    elecW = extWpPower.watts;
    elecQuality = {
      source: "external_power_dp",
      method: "measured",
      unit: "W",
      windowSec: null,
      ageSec: extWpPower.ageSec,
      reliable: true
    };
  } else if (internalElec.watts !== null && (!isRunning || internalElec.watts > 0)) {
    elecW = internalElec.watts;
    elecQuality = {
      source: "current_power_consumption",
      method: "measured",
      unit: "W",
      windowSec: null,
      ageSec: internalElec.ageSec,
      reliable: true
    };
  } else if (isRunning && derivedElec.watts !== null && derivedElec.watts > 0) {
    elecW = derivedElec.watts;
    elecQuality = {
      source: "energy_meter_delta",
      method: "estimated_meter",
      unit: "W",
      windowSec: derivedElec.windowSec,
      ageSec: derivedElec.ageSec,
      derivedAt: derivedElec.derivedAt,
      reliable: true
    };
  } else if (compressorStateKnown && !isRunning) {
    elecW = (_b = (_a = extWpPower.watts) != null ? _a : internalElec.watts) != null ? _b : 0;
    const measured = extWpPower.watts !== null || internalElec.watts !== null;
    elecQuality = {
      source: extWpPower.watts !== null ? "external_power_dp" : internalElec.watts !== null ? "current_power_consumption" : "idle",
      method: measured ? "measured" : "unknown",
      unit: "W",
      windowSec: null,
      ageSec: extWpPower.watts !== null ? extWpPower.ageSec : internalElec.ageSec,
      reliable: measured
    };
  } else if (!compressorStateKnown) {
    elecQuality = {
      source: "compressor_unknown",
      method: "unknown",
      unit: "W",
      windowSec: null,
      ageSec: null,
      reliable: false
    };
  }
  let thermalW = null;
  let thermalQuality = {
    source: "none",
    method: "unknown",
    unit: "W",
    windowSec: null,
    ageSec: null,
    reliable: false
  };
  if (isDefrost) {
    thermalW = 0;
    thermalQuality = {
      source: "defrost",
      method: "measured",
      unit: "W",
      windowSec: null,
      ageSec: 0,
      reliable: true
    };
  } else if (compressorStateKnown && !isRunning) {
    thermalW = 0;
    thermalQuality = {
      source: "idle",
      method: "measured",
      unit: "W",
      windowSec: null,
      ageSec: 0,
      reliable: true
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
    if (directHeat.watts !== null && (directHeat.watts > 0 || !compressorStateKnown)) {
      thermalW = directHeat.watts;
      thermalQuality = {
        source: "current_heat_output",
        method: "measured",
        unit: "W",
        windowSec: null,
        ageSec: directHeat.ageSec,
        reliable: true
      };
    } else if (isRunning && derivedThermal.watts !== null && derivedThermal.watts > 0) {
      thermalW = derivedThermal.watts;
      thermalQuality = {
        source: "thermal_meter_delta",
        method: "estimated_meter",
        unit: "W",
        windowSec: derivedThermal.windowSec,
        ageSec: derivedThermal.ageSec,
        derivedAt: derivedThermal.derivedAt,
        reliable: true
      };
    } else if (isRunning) {
      const flowLph = readFreshFiniteMeter(snapshot.flowRateState, nowMs, liveMaxAgeMs);
      const directSpread = readFreshFiniteNumber(snapshot.spreadState, nowMs, liveMaxAgeMs);
      const supplyT = readFreshFiniteNumber(snapshot.supplyState, nowMs, liveMaxAgeMs);
      const returnT = readFreshFiniteNumber(snapshot.returnState, nowMs, liveMaxAgeMs);
      const usedSpreadDirectly = directSpread !== null;
      const spreadK = usedSpreadDirectly ? directSpread : supplyT !== null && returnT !== null ? supplyT - returnT : null;
      if (flowLph !== null && flowLph >= 200 && flowLph <= 3e3 && spreadK !== null) {
        const effectiveDeltaK = isCooling ? -spreadK : spreadK;
        if (effectiveDeltaK >= 0.5 && effectiveDeltaK <= 12) {
          const calcW = Math.round(flowLph * 1.163 * effectiveDeltaK);
          if (calcW >= 200 && calcW <= 25e3) {
            const usedStates = usedSpreadDirectly ? [snapshot.flowRateState, snapshot.spreadState] : [snapshot.flowRateState, snapshot.supplyState, snapshot.returnState];
            thermalW = calcW;
            thermalQuality = {
              source: "hydraulic_flow_spread",
              method: "estimated_hydraulic",
              unit: "W",
              windowSec: null,
              ageSec: getMaxStatesAgeSec(usedStates, nowMs),
              reliable: true
            };
          }
        }
      }
    } else if (!compressorStateKnown) {
      thermalQuality = {
        source: "compressor_unknown",
        method: "unknown",
        unit: "W",
        windowSec: null,
        ageSec: null,
        reliable: false
      };
    }
  }
  let liveCop = isDefrost || compressorStateKnown && !isRunning ? 0 : null;
  let liveMetricType = isDefrost || compressorStateKnown && !isRunning ? "idle" : "unknown";
  if (!isDefrost && thermalW !== null && thermalW > 0 && elecW !== null && elecW > 50) {
    const ratio = Math.round(thermalW / elecW * 100) / 100;
    if (ratio > 0 && ratio <= 15) {
      liveCop = ratio;
      liveMetricType = isCooling ? "eer" : "cop";
    }
  }
  const [totalPowerBucket, totalThermalBucket, coolingPowerBucket, coolingThermalBucket, copYearState] = await Promise.all([
    getAbsoluteValue(adapter, "Total", "power"),
    getAbsoluteValue(adapter, "Total", "thermal"),
    getAbsoluteValue(adapter, "Cooling", "power"),
    getAbsoluteValue(adapter, "Cooling", "thermal"),
    getMappedStateSafe(adapter, "cop_total_year")
  ]);
  let lifetimeJaz = 0;
  let lifetimeJazBasis = "none";
  if (totalPowerBucket > 0.5 && totalThermalBucket > 0) {
    lifetimeJaz = Math.round(totalThermalBucket / totalPowerBucket * 100) / 100;
    lifetimeJazBasis = "heating_and_dhw_buckets";
  } else {
    const yearVal = readFiniteMeter(copYearState);
    if (yearVal !== null && yearVal > 0) {
      lifetimeJaz = Math.round(yearVal * 100) / 100;
      lifetimeJazBasis = "year_fallback";
    }
  }
  let lifetimeCoolingEer = 0;
  let lifetimeCoolingBasis = "none";
  if (coolingPowerBucket > 0.5 && coolingThermalBucket > 0) {
    lifetimeCoolingEer = Math.round(coolingThermalBucket / coolingPowerBucket * 100) / 100;
    lifetimeCoolingBasis = "cooling_buckets";
  }
  const qualityPayload = JSON.stringify({
    version: 2,
    updatedAt: nowMs,
    mode: classifyLiveMode(bzVal, snapshot),
    bzVal,
    isRunning,
    compressorStateKnown,
    isDefrost,
    isCooling,
    liveMetricType,
    electrical: elecQuality,
    thermal: thermalQuality,
    lifetimeJaz: {
      value: lifetimeJaz,
      since: trackingSince,
      sinceKnown: trackingSince !== null,
      basis: lifetimeJazBasis,
      excludesCooling: true
    },
    lifetimeCoolingEer: {
      value: lifetimeCoolingEer,
      since: trackingSince,
      sinceKnown: trackingSince !== null,
      basis: lifetimeCoolingBasis
    }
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
    adapter.setStateChangedAsync(LIFETIME_JAZ_SINCE_STATE_ID, {
      val: trackingSince != null ? trackingSince : "",
      ack: true
    }),
    adapter.setStateChangedAsync(LIFETIME_COOLING_EER_STATE_ID, {
      val: lifetimeCoolingEer,
      ack: true
    }),
    adapter.setStateChangedAsync("Information.16_Efficiency.Live.live_quality_json", {
      val: qualityPayload,
      ack: true
    })
  ]);
}
async function runLiveAndCostPipelines(adapter, bzVal, snapshot, derivedElec, derivedThermal, nowMs) {
  try {
    await updateLiveEfficiencyStates(adapter, bzVal, snapshot, derivedElec, derivedThermal, nowMs);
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
    await recoverInterruptedBookingJournal(adapter);
    const now = Date.now();
    const currentDate = formatLocalCalendarDate(now);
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
    const telemetrySnapshot = await readLiveTelemetrySnapshot(adapter, bzVal, now);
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
      await ensureTrackingStartDate(adapter, currentDate);
      const initialAnchor = telemetrySnapshot.isRunning ? now : 0;
      livePowerTrackByAdapter.set(adapter, {
        lastBzVal: bzVal,
        wasRunning: telemetrySnapshot.isRunning,
        elec: createEmptyDerivedChannel(initialAnchor),
        thermal: createEmptyDerivedChannel(initialAnchor)
      });
      initializedAdapters.add(adapter);
      await handleTimeRollover(adapter, now);
      await ensureInitialSnapshots(adapter, now);
      await runLiveAndCostPipelines(
        adapter,
        bzVal,
        telemetrySnapshot,
        createEmptyDerivedMeasurement(),
        createEmptyDerivedMeasurement(),
        now
      );
      return;
    }
    await handleTimeRollover(adapter, now);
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
        } else if (bzVal === "7") {
          bookPowerCooling = deltaPowerTotal;
        }
      }
      const heatWwPowerSum = bookPowerHeating + bookPowerWater;
      const nonCoolingPowerTotal = deltaPowerTotal > 0 ? Math.max(0, deltaPowerTotal - deltaPowerCooling) : 0;
      bookPowerTotal = bzVal === "7" ? heatWwPowerSum : nonCoolingPowerTotal > 0 ? nonCoolingPowerTotal : heatWwPowerSum;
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
        } else if (bzVal === "7") {
          bookThermalCooling = deltaThermalTotal;
        }
      }
      const heatWwThermalSum = bookThermalHeating + bookThermalWater;
      const nonCoolingThermalTotal = deltaThermalTotal > 0 ? Math.max(0, deltaThermalTotal - deltaThermalCooling) : 0;
      bookThermalTotal = bzVal === "7" ? heatWwThermalSum : nonCoolingThermalTotal > 0 ? nonCoolingThermalTotal : heatWwThermalSum;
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
    await executeBookingsWithJournalAndRollback(adapter, bookings, plans);
    await Promise.all(COP_CATEGORIES.map((cat) => calculateAndWriteCop(adapter, cat, now)));
    const tracker = (_a = livePowerTrackByAdapter.get(adapter)) != null ? _a : {
      lastBzVal: bzVal,
      wasRunning: telemetrySnapshot.isRunning,
      elec: createEmptyDerivedChannel(telemetrySnapshot.isRunning ? now : 0),
      thermal: createEmptyDerivedChannel(telemetrySnapshot.isRunning ? now : 0)
    };
    let derivedElec = createEmptyDerivedMeasurement();
    let derivedThermal = createEmptyDerivedMeasurement();
    const modeOrCycleChanged = !telemetrySnapshot.isRunning || !tracker.wasRunning || tracker.lastBzVal !== bzVal;
    if (modeOrCycleChanged) {
      const nextAnchor = telemetrySnapshot.isRunning ? now : 0;
      tracker.elec = createEmptyDerivedChannel(nextAnchor);
      tracker.thermal = createEmptyDerivedChannel(nextAnchor);
      tracker.wasRunning = telemetrySnapshot.isRunning;
      tracker.lastBzVal = bzVal;
    } else {
      const totalPowerDeltaKwh = bzVal === "7" ? bookPowerCooling : bookPowerTotal;
      const totalThermalDeltaKwh = bzVal === "7" ? bookThermalCooling : bookThermalTotal;
      derivedElec = updateDerivedPowerChannel(tracker.elec, totalPowerDeltaKwh, now, 40, 3e4);
      derivedThermal = updateDerivedPowerChannel(tracker.thermal, totalThermalDeltaKwh, now, 100, 4e4);
    }
    livePowerTrackByAdapter.set(adapter, tracker);
    await runLiveAndCostPipelines(adapter, bzVal, telemetrySnapshot, derivedElec, derivedThermal, now);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Fehler bei der COP-Berechnung: ${msg}`, "error", adapter);
  }
}
async function buildTodaySeedPoint(adapter, category, currentDate, currentPower, currentThermal) {
  const [lastDateState, pStartState, tStartState] = await Promise.all([
    adapter.getStateAsync("hidden.cop_buckets.last_date"),
    adapter.getStateAsync(`hidden.cop_buckets.${category}_power_start_today`),
    adapter.getStateAsync(`hidden.cop_buckets.${category}_thermal_start_today`)
  ]);
  if ((lastDateState == null ? void 0 : lastDateState.val) === currentDate) {
    const pStart = readFiniteMeter(pStartState);
    const tStart = readFiniteMeter(tStartState);
    if (pStart !== null && tStart !== null && pStart <= currentPower && tStart <= currentThermal) {
      return { date: currentDate, power: pStart, thermal: tStart };
    }
  }
  return { date: currentDate, power: currentPower, thermal: currentThermal };
}
async function ensureInitialSnapshots(adapter, nowMs = Date.now()) {
  const timeframes = ["today", "month", "year"];
  const currentDate = formatLocalCalendarDate(nowMs);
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
    const parsed = parseHistory7dStore(hState == null ? void 0 : hState.val, historyId, currentDate, adapter);
    if (parsed.store.points.length === 0 || parsed.needsPersist) {
      const seed = await buildTodaySeedPoint(adapter, cat, currentDate, powerAbs, thermalAbs);
      await update7DaysHistory(adapter, cat, seed.power, seed.thermal, currentDate);
    }
  }
}
async function handleTimeRollover(adapter, nowMs = Date.now()) {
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
  const currentDate = formatLocalCalendarDate(nowMs);
  const currentMonth = currentDate.substring(0, 7);
  const currentYear = currentDate.substring(0, 4);
  if (lastDate !== currentDate) {
    const lastMonth = lastDate ? lastDate.substring(0, 7) : "";
    const lastYear = lastDate ? lastDate.substring(0, 4) : "";
    for (const cat of COP_CATEGORIES) {
      const [powerAbs, thermalAbs] = await Promise.all([
        getAbsoluteValue(adapter, cat, "power"),
        getAbsoluteValue(adapter, cat, "thermal")
      ]);
      await setSnapshot(adapter, cat, "today", powerAbs, thermalAbs);
      await update7DaysHistory(adapter, cat, powerAbs, thermalAbs, currentDate);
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
async function update7DaysHistory(adapter, category, currentPower, currentThermal, currentDate) {
  const historyId = `hidden.cop_buckets.${category}_history_7d`;
  await ensureCopObject(adapter, historyId, {
    type: "state",
    common: { name: `${category} 7 Days History`, type: "string", role: "json", read: true, write: false },
    native: {}
  });
  const state = await adapter.getStateAsync(historyId);
  const parsed = parseHistory7dStore(state == null ? void 0 : state.val, historyId, currentDate, adapter);
  const points = [...parsed.store.points];
  if (!points.some((p) => p.date === currentDate)) {
    points.push({ date: currentDate, power: currentPower, thermal: currentThermal });
  }
  const { points: prunedPoints } = pruneHistory7dToCalendarWindow(points, currentDate);
  const nextStore = {
    version: HISTORY_7D_SCHEMA_VERSION,
    points: prunedPoints,
    ...parsed.migratedFromLegacy ? { migratedFromLegacy: true, migratedAt: currentDate } : {}
  };
  await adapter.setState(historyId, { val: JSON.stringify(nextStore), ack: true });
}
async function calculateAndWriteCop(adapter, category, nowMs = Date.now()) {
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
  const currentDate = formatLocalCalendarDate(nowMs);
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
      const pUsed2 = currentPower - pStart;
      const tGen2 = currentThermal - tStart;
      let cop2 = 0;
      if (pUsed2 > 0 && tGen2 >= 0) {
        cop2 = Math.round(tGen2 / pUsed2 * 100) / 100;
      }
      await adapter.setStateChangedAsync(targetId, { val: cop2, ack: true });
    })
  );
  const target7dId = (0, import_stateMapping.getDpPath)(categoryMap["7d"]);
  if (!target7dId || !adapter.createdStates.has(target7dId)) {
    return;
  }
  const historyId = `hidden.cop_buckets.${category}_history_7d`;
  const hState = await adapter.getStateAsync(historyId);
  const parsed = parseHistory7dStore(hState == null ? void 0 : hState.val, historyId, currentDate, adapter);
  let points = parsed.store.points;
  let shouldPersist = parsed.needsPersist;
  if (points.length === 0) {
    const seed = await buildTodaySeedPoint(adapter, category, currentDate, currentPower, currentThermal);
    points = [seed];
    shouldPersist = true;
  }
  if (shouldPersist) {
    const repairedStore = {
      version: HISTORY_7D_SCHEMA_VERSION,
      points,
      ...parsed.migratedFromLegacy ? { migratedFromLegacy: true, migratedAt: currentDate } : {}
    };
    await adapter.setState(historyId, { val: JSON.stringify(repairedStore), ack: true });
  }
  const oldest = points[0];
  const pUsed = currentPower - oldest.power;
  const tGen = currentThermal - oldest.thermal;
  let cop = 0;
  if (pUsed > 0 && tGen >= 0) {
    cop = Math.round(tGen / pUsed * 100) / 100;
  }
  await adapter.setStateChangedAsync(target7dId, { val: cop, ack: true });
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  HISTORY_7D_SCHEMA_VERSION,
  HISTORY_7D_WINDOW_DAYS,
  LIFETIME_COOLING_EER_STATE_ID,
  LIFETIME_JAZ_SINCE_STATE_ID,
  PENDING_TX_JOURNAL_ID,
  TRACKING_SINCE_STATE_ID,
  formatLocalCalendarDate,
  parseHistory7dStore,
  processCopData,
  pruneHistory7dToCalendarWindow
});
//# sourceMappingURL=copManager.js.map
