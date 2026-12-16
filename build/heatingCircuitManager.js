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
var heatingCircuitManager_exports = {};
__export(heatingCircuitManager_exports, {
  HEATING_CIRCUITS_SNAPSHOT_SCHEMA_VERSION: () => HEATING_CIRCUITS_SNAPSHOT_SCHEMA_VERSION,
  HeatingCircuitManager: () => HeatingCircuitManager
});
module.exports = __toCommonJS(heatingCircuitManager_exports);
const HEATING_CIRCUITS_SNAPSHOT_SCHEMA_VERSION = 2;
const BASE_FOLDER = "Information.18_HeatingCircuits";
const SENSOR_DEBOUNCE_MS = 300;
const SENSOR_MAX_DEBOUNCE_WAIT_MS = 1e3;
const DEFAULT_SNAPSHOT_MAX_AGE_DAYS = 14;
const DEFAULT_SENSOR_MAX_AGE_MS = 30 * 6e4;
const MAX_FUTURE_TIMESTAMP_SKEW_MS = 6e4;
const STRICT_NUMBER_REGEX = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/;
const HEURISTIC_METHODOLOGY = {
  isHeuristic: true,
  flowGuidanceBasis: "length_proportional_heuristic",
  automaticValveControl: false,
  disclaimerDe: "Heuristische Richtwerte auf Basis von Kreisl\xE4ngen, R\xFCcklauftemperaturen und optionalen Raumtemperaturen \u2013 keine vollst\xE4ndige Heizlast- oder Rohrnetzberechnung. Keine automatische Ventilverstellung ableiten; \xC4nderungen stets manuell und schrittweise pr\xFCfen.",
  disclaimerEn: "Heuristic guidance based on loop lengths, return temperatures, and optional room temperatures \u2014 not a complete heat-load or hydraulic pipe-network calculation. Do not derive automatic valve adjustments; verify changes manually and incrementally."
};
const GLOBAL_STATE_DEFS = [
  { id: "is_stable_heating", name: "Stable heating phase active", type: "boolean", role: "indicator" },
  { id: "last_stable_snapshot", name: "Last stable snapshot timestamp", type: "number", role: "value.time" },
  {
    id: "avg_circuit_return",
    name: "Average circuit return temperature",
    type: "number",
    role: "value.temperature",
    unit: "\xB0C"
  },
  {
    id: "max_return_spread",
    name: "Max return difference across circuits",
    type: "number",
    role: "value.temperature",
    unit: "K"
  },
  {
    id: "calculated_total_flow_lpm",
    name: "Calculated total flow rate (l/min)",
    type: "number",
    role: "value",
    unit: "l/min"
  },
  {
    id: "calculated_total_flow_lph",
    name: "Calculated total flow rate (l/h)",
    type: "number",
    role: "value",
    unit: "l/h"
  },
  {
    id: "max_transit_time_min",
    name: "Longest circuit transit time",
    type: "number",
    role: "value",
    unit: "min"
  },
  {
    id: "effective_stabilize_min",
    name: "Effective snapshot stabilization time",
    type: "number",
    role: "value",
    unit: "min"
  },
  { id: "circuits_summary_json", name: "Heating circuits summary JSON", type: "string", role: "json" }
];
const RESERVED_CIRCUIT_SLUGS_LOWER = /* @__PURE__ */ new Set([
  "manifolds",
  ...GLOBAL_STATE_DEFS.map((def) => def.id.toLowerCase())
]);
function createInitialSensorReading(configured) {
  return {
    value: null,
    ts: null,
    status: configured ? "missing" : "unconfigured",
    q: null,
    ack: null
  };
}
function toSlug(name, fallbackPrefix, index) {
  const cleaned = (name || `${fallbackPrefix}_${index + 1}`).trim().replace(/ä/gi, "ae").replace(/ö/gi, "oe").replace(/ü/gi, "ue").replace(/ß/g, "ss").replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
  return cleaned || `${fallbackPrefix}_${index + 1}`;
}
function resolveUniqueSlug(explicitId, name, fallbackPrefix, index, usedLower, reservedLower) {
  const preferredRaw = typeof explicitId === "string" && explicitId.trim() !== "" ? explicitId.trim() : name;
  const base = toSlug(preferredRaw, fallbackPrefix, index);
  const isTaken = (candidate2) => {
    const lower = candidate2.toLowerCase();
    return usedLower.has(lower) || Boolean(reservedLower == null ? void 0 : reservedLower.has(lower));
  };
  let candidate = base;
  let suffix = 2;
  while (isTaken(candidate)) {
    candidate = `${base}_${suffix}`;
    suffix++;
  }
  usedLower.add(candidate.toLowerCase());
  return candidate;
}
function normKey(name) {
  return (name || "").trim().toLowerCase();
}
function roundTo(val, digits = 2) {
  const f = Math.pow(10, digits);
  return Math.round(val * f) / f;
}
function toNumber(val) {
  if (typeof val === "number") {
    return Number.isFinite(val) ? val : null;
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (trimmed === "" || !STRICT_NUMBER_REGEX.test(trimmed)) {
      return null;
    }
    const n = Number(trimmed.replace(",", "."));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}
function parseIncomingForeignState(state, nowMs, maxAgeMs, divisor = 1) {
  if (state === null) {
    return { value: null, ts: null, status: "deleted", q: null, ack: null };
  }
  if (state === void 0) {
    return { value: null, ts: null, status: "missing", q: null, ack: null };
  }
  const qVal = typeof state.q === "number" && Number.isFinite(state.q) ? state.q : null;
  const ackVal = typeof state.ack === "boolean" ? state.ack : null;
  if (state.q !== void 0 && state.q !== null && state.q !== 0) {
    return { value: null, ts: null, status: "bad_quality", q: qVal, ack: ackVal };
  }
  if (state.ack === false) {
    return { value: null, ts: null, status: "unconfirmed", q: qVal, ack: false };
  }
  if (state.val === null || state.val === void 0 || state.val === "") {
    return { value: null, ts: null, status: "missing", q: qVal, ack: ackVal };
  }
  const rawNum = toNumber(state.val);
  if (rawNum === null) {
    return { value: null, ts: null, status: "invalid_number", q: qVal, ack: ackVal };
  }
  const normalizedValue = divisor !== 1 ? roundTo(rawNum / divisor, 2) : rawNum;
  if (state.ts === void 0 || state.ts === null) {
    return {
      value: normalizedValue,
      ts: null,
      status: "missing_timestamp",
      q: qVal != null ? qVal : 0,
      ack: ackVal
    };
  }
  if (typeof state.ts !== "number" || !Number.isFinite(state.ts) || state.ts <= 0) {
    return {
      value: null,
      ts: null,
      status: "invalid_timestamp",
      q: qVal != null ? qVal : 0,
      ack: ackVal
    };
  }
  if (state.ts - nowMs > MAX_FUTURE_TIMESTAMP_SKEW_MS) {
    return {
      value: null,
      ts: state.ts,
      status: "future_timestamp",
      q: qVal != null ? qVal : 0,
      ack: ackVal
    };
  }
  if (nowMs - state.ts > maxAgeMs) {
    return {
      value: null,
      ts: state.ts,
      status: "stale",
      q: qVal != null ? qVal : 0,
      ack: ackVal
    };
  }
  return {
    value: normalizedValue,
    ts: state.ts,
    status: "ok",
    q: qVal != null ? qVal : 0,
    ack: ackVal
  };
}
function evaluateStoredSensorReading(reading, configured, nowMs, maxAgeMs) {
  if (!configured) {
    return {
      value: null,
      quality: {
        status: "unconfigured",
        usable: false,
        freshnessVerified: false,
        ts: null,
        ageSec: null,
        q: null,
        ack: null
      }
    };
  }
  if (reading.status === "missing_timestamp" && reading.value !== null) {
    return {
      value: reading.value,
      quality: {
        status: "missing_timestamp",
        usable: true,
        freshnessVerified: false,
        ts: null,
        ageSec: null,
        q: reading.q,
        ack: reading.ack
      }
    };
  }
  if (reading.status === "ok" && reading.value !== null && reading.ts !== null) {
    const diffMs = nowMs - reading.ts;
    if (diffMs < -MAX_FUTURE_TIMESTAMP_SKEW_MS) {
      return {
        value: null,
        quality: {
          status: "future_timestamp",
          usable: false,
          freshnessVerified: false,
          ts: reading.ts,
          ageSec: null,
          q: reading.q,
          ack: reading.ack
        }
      };
    }
    if (diffMs > maxAgeMs) {
      return {
        value: null,
        quality: {
          status: "stale",
          usable: false,
          freshnessVerified: false,
          ts: reading.ts,
          ageSec: Math.round(diffMs / 1e3),
          q: reading.q,
          ack: reading.ack
        }
      };
    }
    return {
      value: reading.value,
      quality: {
        status: "ok",
        usable: true,
        freshnessVerified: true,
        ts: reading.ts,
        ageSec: Math.max(0, Math.round(diffMs / 1e3)),
        q: reading.q,
        ack: reading.ack
      }
    };
  }
  const ageSec = reading.ts !== null && nowMs >= reading.ts ? Math.round((nowMs - reading.ts) / 1e3) : null;
  return {
    value: null,
    quality: {
      status: reading.status,
      usable: false,
      freshnessVerified: false,
      ts: reading.ts,
      ageSec,
      q: reading.q,
      ack: reading.ack
    }
  };
}
function resolveFlowDivisor(unit) {
  if (typeof unit !== "string") {
    return 1;
  }
  const norm = unit.trim().toLowerCase().replace(/\s+/g, "");
  if (norm === "l/h" || norm === "lph" || norm === "l/std" || norm === "liter/h") {
    return 60;
  }
  return 1;
}
function buildGlobalConfigSignature(params) {
  return [
    `v${HEATING_CIRCUITS_SNAPSHOT_SCHEMA_VERSION}`,
    params.innerDiaMm,
    params.targetSpread,
    params.baseStabilizeMin,
    params.totalFlowDp,
    params.configuredTotalFlowLpm
  ].join("|");
}
function buildManifoldConfigSignature(cfg, baseStabilizeMin) {
  var _a, _b, _c;
  return [
    `v${HEATING_CIRCUITS_SNAPSHOT_SCHEMA_VERSION}`,
    normKey(cfg.name),
    (_a = cfg.supplyDp) != null ? _a : "",
    (_b = cfg.offset) != null ? _b : 0,
    (_c = cfg.flowDp) != null ? _c : "",
    baseStabilizeMin
  ].join("|");
}
function buildCircuitConfigSignature(cfg, manifold, globalSig) {
  var _a, _b, _c, _d, _e, _f, _g, _h;
  const mSig = manifold ? `${manifold.key}:${(_a = manifold.cfg.supplyDp) != null ? _a : ""}:${(_b = manifold.cfg.offset) != null ? _b : 0}:${(_c = manifold.cfg.flowDp) != null ? _c : ""}` : "";
  return [
    `v${HEATING_CIRCUITS_SNAPSHOT_SCHEMA_VERSION}`,
    cfg.returnDp,
    (_d = cfg.offset) != null ? _d : 0,
    (_e = cfg.lengthM) != null ? _e : 0,
    (_f = cfg.currentFlowLpm) != null ? _f : 0,
    (_g = cfg.roomTempDp) != null ? _g : "",
    (_h = cfg.roomTarget) != null ? _h : 0,
    mSig,
    globalSig
  ].join("|");
}
class HeatingCircuitManager {
  adapter;
  manifolds = [];
  manifoldByKey = /* @__PURE__ */ new Map();
  circuits = [];
  watchedReturnIds = /* @__PURE__ */ new Map();
  watchedRoomIds = /* @__PURE__ */ new Map();
  watchedManifoldSupplyIds = /* @__PURE__ */ new Map();
  watchedManifoldFlowIds = /* @__PURE__ */ new Map();
  flowDivisorById = /* @__PURE__ */ new Map();
  totalFlowDp = "";
  globalConfigSignature = "";
  totalFlowReading = createInitialSensorReading(false);
  heatingStartTs = null;
  lastIsHeatingNow = false;
  isStableHeating = false;
  effectiveStabilizeMin = 15;
  lastStableSnapshotTs = 0;
  lastSupplyTemp = null;
  lastWpReturnTemp = null;
  stableSupplyTemp = null;
  stableWpReturnTemp = null;
  stableTotalFlowLpm = null;
  snapshotRestoreStatus = "none";
  snapshotInvalidatedCount = 0;
  /** Cache zuletzt geschriebener State-Werte zur Reduzierung unnötiger DB-Writes */
  lastPublishedValues = /* @__PURE__ */ new Map();
  /** Serialisierungs- und zeitlicher Debounce-Zustand für schnelle Sensor-Bursts */
  disposed = false;
  isRecalculating = false;
  recalcPending = false;
  debounceTimer;
  debounceFirstRequestTs = null;
  debouncePromise = null;
  debounceResolvers = [];
  followUpPromise = null;
  followUpResolvers = [];
  /**
   * Erstellt eine neue Manager-Instanz.
   *
   * @param adapter - Laufende Adapter-Instanz.
   */
  constructor(adapter) {
    this.adapter = adapter;
  }
  /**
   * Ermittelt das maximal zulässige Messwertalter für Fremdsensoren in Millisekunden.
   *
   * @returns Maximales Alter in ms (Standard 30 Minuten).
   */
  getMaxSensorAgeMs() {
    const cfg = this.adapter.config;
    const mins = toNumber(cfg.hc_sensor_max_age_min);
    if (mins !== null && mins > 0) {
      return Math.round(mins * 6e4);
    }
    return DEFAULT_SENSOR_MAX_AGE_MS;
  }
  /**
   * Räumt offene Debounce-Timer und wartende Promises beim Adapter-Shutdown sauber auf.
   */
  dispose() {
    this.disposed = true;
    this.recalcPending = false;
    if (this.debounceTimer) {
      this.adapter.clearTimeout(this.debounceTimer);
      this.debounceTimer = void 0;
    }
    this.debounceFirstRequestTs = null;
    const debounceResolvers = this.debounceResolvers;
    this.debounceResolvers = [];
    this.debouncePromise = null;
    for (const resolve of debounceResolvers) {
      resolve();
    }
    const followUpResolvers = this.followUpResolvers;
    this.followUpResolvers = [];
    this.followUpPromise = null;
    for (const resolve of followUpResolvers) {
      resolve();
    }
  }
  /**
   * Initialisiert Datenpunkte, versionierte Konfigurations-Signaturen und Fremd-State-Abonnements.
   */
  async init() {
    var _a, _b, _c, _d, _e, _f, _g, _h, _i, _j, _k, _l, _m;
    this.disposed = false;
    const cfg = this.adapter.config;
    if (cfg.heating_circuits_enabled !== true) {
      return;
    }
    const rawList = Array.isArray(cfg.heating_circuits) ? cfg.heating_circuits : [];
    const activeList = rawList.filter(
      (c) => c && c.enabled !== false && typeof c.returnDp === "string" && c.returnDp.trim() !== ""
    );
    if (activeList.length === 0) {
      this.adapter.log.info("[HeatingCircuits] Enabled, but no active circuits with return sensors configured.");
      return;
    }
    await this.ensureGlobalObjects();
    this.manifolds = [];
    this.manifoldByKey.clear();
    this.circuits = [];
    this.watchedReturnIds.clear();
    this.watchedRoomIds.clear();
    this.watchedManifoldSupplyIds.clear();
    this.watchedManifoldFlowIds.clear();
    this.flowDivisorById.clear();
    this.lastPublishedValues.clear();
    this.totalFlowDp = typeof cfg.hc_total_flow_dp === "string" ? cfg.hc_total_flow_dp.trim() : "";
    this.totalFlowReading = createInitialSensorReading(Boolean(this.totalFlowDp));
    this.lastIsHeatingNow = false;
    this.lastStableSnapshotTs = 0;
    this.stableSupplyTemp = null;
    this.stableWpReturnTemp = null;
    this.stableTotalFlowLpm = null;
    this.snapshotRestoreStatus = "none";
    this.snapshotInvalidatedCount = 0;
    const innerDiaMm = Math.max(6, Math.min(32, (_a = toNumber(cfg.hc_pipe_inner_diameter_mm)) != null ? _a : 12));
    const targetSpread = (_b = toNumber(cfg.hc_target_spread)) != null ? _b : 5;
    const baseStabilizeMin = Math.max(1, (_c = toNumber(cfg.hc_stabilize_minutes)) != null ? _c : 15);
    const configuredTotalFlowLpm = Math.max(0, (_d = toNumber(cfg.hc_total_flow_lpm)) != null ? _d : 0);
    this.globalConfigSignature = buildGlobalConfigSignature({
      innerDiaMm,
      targetSpread,
      baseStabilizeMin,
      totalFlowDp: this.totalFlowDp,
      configuredTotalFlowLpm
    });
    const rawManifolds = Array.isArray(cfg.heating_manifolds) ? cfg.heating_manifolds : [];
    const usedManifoldSlugsLower = /* @__PURE__ */ new Set();
    for (let i = 0; i < rawManifolds.length; i++) {
      const m = rawManifolds[i];
      if (!m || typeof m.name !== "string" || m.name.trim() === "") {
        continue;
      }
      const cleanName = m.name.trim();
      const key = normKey(cleanName);
      if (this.manifoldByKey.has(key)) {
        continue;
      }
      const slug = resolveUniqueSlug(m.id, cleanName, "manifold", i, usedManifoldSlugsLower);
      const normalizedManifoldCfg = {
        id: slug,
        name: cleanName,
        supplyDp: ((_e = m.supplyDp) == null ? void 0 : _e.trim()) || "",
        offset: (_f = toNumber(m.offset)) != null ? _f : 0,
        flowDp: ((_g = m.flowDp) == null ? void 0 : _g.trim()) || ""
      };
      const mRuntime = {
        id: slug,
        key,
        configSignature: buildManifoldConfigSignature(normalizedManifoldCfg, baseStabilizeMin),
        cfg: normalizedManifoldCfg,
        supplyReading: createInitialSensorReading(Boolean(normalizedManifoldCfg.supplyDp)),
        flowReading: createInitialSensorReading(Boolean(normalizedManifoldCfg.flowDp)),
        stableSupply: null,
        stableSupplyDropVsWp: null
      };
      await this.ensureManifoldObjects(mRuntime);
      this.manifolds.push(mRuntime);
      this.manifoldByKey.set(key, mRuntime);
      if (mRuntime.cfg.supplyDp) {
        const sList = this.watchedManifoldSupplyIds.get(mRuntime.cfg.supplyDp) || [];
        sList.push(mRuntime);
        this.watchedManifoldSupplyIds.set(mRuntime.cfg.supplyDp, sList);
      }
      if (mRuntime.cfg.flowDp) {
        const fList = this.watchedManifoldFlowIds.get(mRuntime.cfg.flowDp) || [];
        fList.push(mRuntime);
        this.watchedManifoldFlowIds.set(mRuntime.cfg.flowDp, fList);
      }
    }
    const usedSlugsLower = /* @__PURE__ */ new Set();
    for (let i = 0; i < activeList.length; i++) {
      const c = activeList[i];
      const slug = resolveUniqueSlug(c.id, c.name, "circuit", i, usedSlugsLower, RESERVED_CIRCUIT_SLUGS_LOWER);
      const rawManifoldName = typeof c.manifold === "string" ? c.manifold.trim() : "";
      const mKey = normKey(rawManifoldName);
      const matchedManifold = mKey ? this.manifoldByKey.get(mKey) : void 0;
      const normalizedCircuitCfg = {
        ...c,
        id: slug,
        manifold: rawManifoldName,
        returnDp: c.returnDp.trim(),
        roomTempDp: ((_h = c.roomTempDp) == null ? void 0 : _h.trim()) || "",
        offset: (_i = toNumber(c.offset)) != null ? _i : 0,
        lengthM: (_j = toNumber(c.lengthM)) != null ? _j : 0,
        currentFlowLpm: (_k = toNumber(c.currentFlowLpm)) != null ? _k : 0,
        roomTarget: (_l = toNumber(c.roomTarget)) != null ? _l : 0
      };
      const runtime = {
        id: slug,
        manifoldKey: mKey,
        manifoldName: matchedManifold ? matchedManifold.cfg.name : rawManifoldName,
        configSignature: buildCircuitConfigSignature(
          normalizedCircuitCfg,
          matchedManifold,
          this.globalConfigSignature
        ),
        cfg: normalizedCircuitCfg,
        returnReading: createInitialSensorReading(true),
        roomReading: createInitialSensorReading(Boolean(normalizedCircuitCfg.roomTempDp)),
        stableReturn: null,
        stableSpread: null,
        stableRoom: null
      };
      await this.ensureCircuitObjects(runtime);
      this.circuits.push(runtime);
      const rList = this.watchedReturnIds.get(runtime.cfg.returnDp) || [];
      rList.push(runtime);
      this.watchedReturnIds.set(runtime.cfg.returnDp, rList);
      if (runtime.cfg.roomTempDp) {
        const rmList = this.watchedRoomIds.get(runtime.cfg.roomTempDp) || [];
        rmList.push(runtime);
        this.watchedRoomIds.set(runtime.cfg.roomTempDp, rmList);
      }
    }
    const flowSensorIds = new Set(this.watchedManifoldFlowIds.keys());
    if (this.totalFlowDp) {
      flowSensorIds.add(this.totalFlowDp);
    }
    const allForeignIds = /* @__PURE__ */ new Set([
      ...this.watchedReturnIds.keys(),
      ...this.watchedRoomIds.keys(),
      ...this.watchedManifoldSupplyIds.keys(),
      ...flowSensorIds
    ]);
    for (const foreignId of allForeignIds) {
      try {
        if (flowSensorIds.has(foreignId) && typeof this.adapter.getForeignObjectAsync === "function") {
          const fObj = await this.adapter.getForeignObjectAsync(foreignId);
          const divisor = resolveFlowDivisor((_m = fObj == null ? void 0 : fObj.common) == null ? void 0 : _m.unit);
          this.flowDivisorById.set(foreignId, divisor);
          if (divisor === 60) {
            this.adapter.log.info(
              `[HeatingCircuits] Flow sensor '${foreignId}' reports unit 'l/h'; automatically converting to 'l/min'.`
            );
          }
        }
        await this.adapter.subscribeForeignStatesAsync(foreignId);
        const st = await this.adapter.getForeignStateAsync(foreignId);
        this.applyForeignValue(foreignId, st);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.adapter.log.warn(`[HeatingCircuits] Could not subscribe to ${foreignId}: ${msg}`);
      }
    }
    await this.restorePreviousSnapshots();
    this.adapter.log.info(
      `[HeatingCircuits] Initialized ${this.circuits.length} active heating circuits across ${this.manifolds.length} configured manifolds.`
    );
    await this.scheduleRecalculate(true);
  }
  /**
   * Verarbeitet eingehende Änderungen und Löschungen (`state === null`) abonnierter Fremd-States aus `onStateChange()`.
   * Behält den zuletzt bekannten Heizbetrieb bei und bündelt schnelle Updates zeitlich (300 ms Debounce).
   *
   * @param id - Vollständige ioBroker-State-ID.
   * @param state - Neuer State oder null/undefined bei Löschung.
   * @returns true, wenn der State zu einem überwachten Heizkreis-Sensor gehörte.
   */
  async handleForeignStateChange(id, state) {
    if (this.disposed || this.circuits.length === 0) {
      return false;
    }
    const matched = this.applyForeignValue(id, state);
    if (matched) {
      await this.scheduleRecalculate(false);
    }
    return matched;
  }
  /**
   * Wird im regulären Poll-Zyklus (`updateData`) aufgerufen, um WP-Betriebszustand
   * und Vorlauftemperatur auszuwerten und stabile Heiz-Snapshots einzufrieren.
   *
   * @param modeCode - Aktueller Betriebszustand (`WP_BZ_akt`, `0` = Heizen).
   * @param vd1Active - Verdichter 1 aktiv (`VD1out`).
   * @param supplyTemp - Aktuelle Vorlauftemperatur der WP (°C).
   * @param wpReturnTemp - Aktuelle Gesamt-Rücklauftemperatur der WP (°C).
   */
  async onHeatpumpPoll(modeCode, vd1Active, supplyTemp, wpReturnTemp) {
    if (this.disposed || this.circuits.length === 0) {
      return;
    }
    this.lastSupplyTemp = supplyTemp !== null && Number.isFinite(supplyTemp) ? supplyTemp : null;
    this.lastWpReturnTemp = wpReturnTemp !== null && Number.isFinite(wpReturnTemp) ? wpReturnTemp : null;
    const isHeatingNow = modeCode === 0 && vd1Active;
    this.lastIsHeatingNow = isHeatingNow;
    const now = Date.now();
    if (isHeatingNow) {
      if (this.heatingStartTs === null) {
        this.heatingStartTs = now;
      }
    } else {
      this.heatingStartTs = null;
      this.isStableHeating = false;
    }
    await this.scheduleRecalculate(true);
  }
  /**
   * Bündelt Fremd-Sensor-Updates über ein zeitliches Debounce-Fenster (300 ms, max. 1000 ms),
   * während Poll-Zyklen und Initialisierung sofort flushen und wartende Sensor-Aufrufe mitauflösen.
   *
   * @param immediate - Bei true wird ohne Debounce-Wartezeit sofort neu berechnet.
   * @returns Promise, das nach Abschluss der zugehörigen Neuberechnung auflöst.
   */
  scheduleRecalculate(immediate = false) {
    if (this.disposed) {
      return Promise.resolve();
    }
    if (immediate) {
      if (this.debounceTimer) {
        this.adapter.clearTimeout(this.debounceTimer);
        this.debounceTimer = void 0;
      }
      this.debounceFirstRequestTs = null;
      const pendingResolvers = this.debounceResolvers;
      this.debounceResolvers = [];
      this.debouncePromise = null;
      return this.runSerializedRecalculate().finally(() => {
        for (const resolve of pendingResolvers) {
          resolve();
        }
      });
    }
    if (!this.debouncePromise) {
      this.debouncePromise = new Promise((resolve) => {
        this.debounceResolvers.push(resolve);
      });
    }
    const now = Date.now();
    if (this.debounceFirstRequestTs === null) {
      this.debounceFirstRequestTs = now;
    }
    const elapsed = now - this.debounceFirstRequestTs;
    const delayMs = Math.max(0, Math.min(SENSOR_DEBOUNCE_MS, SENSOR_MAX_DEBOUNCE_WAIT_MS - elapsed));
    if (this.debounceTimer) {
      this.adapter.clearTimeout(this.debounceTimer);
      this.debounceTimer = void 0;
    }
    const timerHandle = this.adapter.setTimeout(() => {
      this.debounceTimer = void 0;
      this.debounceFirstRequestTs = null;
      const resolvers = this.debounceResolvers;
      this.debounceResolvers = [];
      this.debouncePromise = null;
      if (this.disposed) {
        for (const resolve of resolvers) {
          resolve();
        }
        return;
      }
      void this.runSerializedRecalculate().finally(() => {
        for (const resolve of resolvers) {
          resolve();
        }
      });
    }, delayMs);
    if (timerHandle) {
      this.debounceTimer = timerHandle;
    } else {
      this.debounceFirstRequestTs = null;
      const resolvers = this.debounceResolvers;
      this.debounceResolvers = [];
      this.debouncePromise = null;
      for (const resolve of resolvers) {
        resolve();
      }
      return Promise.resolve();
    }
    return this.debouncePromise;
  }
  /**
   * Führt `recalculateAndPublish` exklusiv aus und stößt bei Bedarf exakt einen Sammel-Folgelauf an.
   *
   * @returns Promise, das nach Abschluss des aktuellen bzw. Sammel-Folgelaufs auflöst.
   */
  runSerializedRecalculate() {
    if (this.disposed) {
      return Promise.resolve();
    }
    if (this.isRecalculating) {
      this.recalcPending = true;
      if (!this.followUpPromise) {
        this.followUpPromise = new Promise((resolve) => {
          this.followUpResolvers.push(resolve);
        });
      }
      return this.followUpPromise;
    }
    this.isRecalculating = true;
    return (async () => {
      try {
        await this.recalculateAndPublish(this.lastIsHeatingNow);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.adapter.log.error(`[HeatingCircuits] Error during recalculation: ${msg}`);
      } finally {
        this.isRecalculating = false;
        if (!this.disposed && this.recalcPending) {
          this.recalcPending = false;
          const resolvers = this.followUpResolvers;
          this.followUpResolvers = [];
          this.followUpPromise = null;
          void this.runSerializedRecalculate().finally(() => {
            for (const resolve of resolvers) {
              resolve();
            }
          });
        } else {
          this.recalcPending = false;
          const resolvers = this.followUpResolvers;
          this.followUpResolvers = [];
          this.followUpPromise = null;
          for (const resolve of resolvers) {
            resolve();
          }
        }
      }
    })();
  }
  /**
   * Schreibt einen Datenpunkt nur dann in die ioBroker-DB, wenn sich der Wert gegenüber dem letzten Publish geändert hat.
   *
   * @param id - Relative State-ID.
   * @param val - Neuer State-Wert (inkl. explizitem `null` bei ungültigen/unbekannten Werten).
   */
  async publishStateIfChanged(id, val) {
    if (this.lastPublishedValues.has(id) && this.lastPublishedValues.get(id) === val) {
      return;
    }
    if (typeof this.adapter.setStateChangedAsync === "function") {
      await this.adapter.setStateChangedAsync(id, { val, ack: true });
    } else {
      await this.adapter.setState(id, { val, ack: true });
    }
    this.lastPublishedValues.set(id, val);
  }
  /**
   * Überträgt den Wert eines abonnierten Fremd-States auf die zugehörigen Laufzeit-Objekte.
   * Prüft Qualitätskennzeichen (`q === 0`), Bestätigung (`ack !== false`), Alter,
   * fehlende/ungültige/zukünftige Zeitstempel und Löschungen (`state === null`).
   *
   * @param id - Fremde State-ID.
   * @param state - ioBroker-State oder null/undefined bei Löschung.
   * @returns true, wenn mindestens ein Sensor zugeordnet war.
   */
  applyForeignValue(id, state) {
    var _a;
    let matched = false;
    const nowMs = Date.now();
    const maxAgeMs = this.getMaxSensorAgeMs();
    const baseReading = parseIncomingForeignState(state, nowMs, maxAgeMs, 1);
    if (baseReading.status === "bad_quality") {
      this.adapter.log.debug(
        `[HeatingCircuits] Ignoring sensor '${id}' due to bad quality flag q=${String(state == null ? void 0 : state.q)}.`
      );
    } else if (baseReading.status === "unconfirmed") {
      this.adapter.log.debug(`[HeatingCircuits] Ignoring unconfirmed sensor '${id}' (ack=false).`);
    } else if (baseReading.status === "stale") {
      this.adapter.log.debug(
        `[HeatingCircuits] Ignoring stale sensor '${id}' (age ${baseReading.ts !== null ? Math.round((nowMs - baseReading.ts) / 1e3) : "?"}s > ${Math.round(maxAgeMs / 1e3)}s).`
      );
    } else if (baseReading.status === "future_timestamp") {
      this.adapter.log.debug(
        `[HeatingCircuits] Ignoring sensor '${id}' due to future timestamp (${String(state == null ? void 0 : state.ts)}).`
      );
    } else if (baseReading.status === "invalid_timestamp") {
      this.adapter.log.debug(
        `[HeatingCircuits] Ignoring sensor '${id}' due to invalid timestamp (${String(state == null ? void 0 : state.ts)}).`
      );
    } else if (baseReading.status === "missing_timestamp") {
      this.adapter.log.debug(
        `[HeatingCircuits] Sensor '${id}' reported a value without timestamp; freshness is unverified.`
      );
    }
    const retCircuits = this.watchedReturnIds.get(id);
    if (retCircuits) {
      for (const c of retCircuits) {
        c.returnReading = { ...baseReading };
      }
      matched = true;
    }
    const roomCircuits = this.watchedRoomIds.get(id);
    if (roomCircuits) {
      for (const c of roomCircuits) {
        c.roomReading = { ...baseReading };
      }
      matched = true;
    }
    const supManifolds = this.watchedManifoldSupplyIds.get(id);
    if (supManifolds) {
      for (const m of supManifolds) {
        m.supplyReading = { ...baseReading };
      }
      matched = true;
    }
    const flowDivisor = (_a = this.flowDivisorById.get(id)) != null ? _a : 1;
    const flowReading = flowDivisor === 1 ? { ...baseReading } : parseIncomingForeignState(state, nowMs, maxAgeMs, flowDivisor);
    const flowManifolds = this.watchedManifoldFlowIds.get(id);
    if (flowManifolds) {
      for (const m of flowManifolds) {
        m.flowReading = { ...flowReading };
      }
      matched = true;
    }
    if (this.totalFlowDp && id === this.totalFlowDp) {
      this.totalFlowReading = { ...flowReading };
      matched = true;
    }
    return matched;
  }
  /**
   * Liefert die effektive Live-Vorlauftemperatur für einen Heizkreis (gültiger Verteiler-Fühler oder WP-Vorlauf).
   *
   * @param c - Laufzeit-Objekt des Heizkreises.
   * @param nowMs - Aktueller Zeitstempel (ms).
   * @param maxAgeMs - Maximal zulässiges Messwertalter (ms).
   * @returns Effektive Vorlauftemperatur in °C oder null.
   */
  getEffectiveSupplyForCircuit(c, nowMs, maxAgeMs) {
    var _a;
    if (c.manifoldKey) {
      const m = this.manifoldByKey.get(c.manifoldKey);
      if (m) {
        const evaluated = evaluateStoredSensorReading(
          m.supplyReading,
          Boolean(m.cfg.supplyDp),
          nowMs,
          maxAgeMs
        );
        if (evaluated.value !== null) {
          return roundTo(evaluated.value + ((_a = m.cfg.offset) != null ? _a : 0), 2);
        }
      }
    }
    return this.lastSupplyTemp;
  }
  /**
   * Berechnet alle Hydraulik-, Durchlaufzeit-, Qualitäts- und Thermik-Kennzahlen getrennt für Live und Snapshot,
   * setzt ungültige/unbekannte veröffentlichte Werte konsequent auf `null` und erhält letzte stabile Messungen separat.
   *
   * @param isHeatingNow - Gibt an, ob gerade aktiver Heizbetrieb mit Verdichter läuft.
   */
  async recalculateAndPublish(isHeatingNow) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _i, _j, _k;
    const cfg = this.adapter.config;
    const baseStabilizeMin = Math.max(1, (_a = toNumber(cfg.hc_stabilize_minutes)) != null ? _a : 15);
    const targetSpread = (_b = toNumber(cfg.hc_target_spread)) != null ? _b : 5;
    const innerDiaMm = Math.max(6, Math.min(32, (_c = toNumber(cfg.hc_pipe_inner_diameter_mm)) != null ? _c : 12));
    const literPerMeter = Math.PI * innerDiaMm * innerDiaMm / 4e3;
    const now = Date.now();
    const maxAgeMs = this.getMaxSensorAgeMs();
    const totalLength = this.circuits.reduce((sum, c) => {
      var _a2;
      return sum + Math.max(0, (_a2 = c.cfg.lengthM) != null ? _a2 : 0);
    }, 0);
    const calculatedTotalFlowLpm = roundTo(
      this.circuits.reduce((sum, c) => {
        var _a2;
        return sum + Math.max(0, (_a2 = c.cfg.currentFlowLpm) != null ? _a2 : 0);
      }, 0),
      2
    );
    const calculatedTotalFlowLph = Math.round(calculatedTotalFlowLpm * 60);
    const manifoldSupplyEvalByKey = /* @__PURE__ */ new Map();
    const manifoldFlowEvalByKey = /* @__PURE__ */ new Map();
    let manifoldLiveFlowSum = 0;
    for (const m of this.manifolds) {
      const supEval = evaluateStoredSensorReading(m.supplyReading, Boolean(m.cfg.supplyDp), now, maxAgeMs);
      const flowEval = evaluateStoredSensorReading(m.flowReading, Boolean(m.cfg.flowDp), now, maxAgeMs);
      manifoldSupplyEvalByKey.set(m.key, supEval);
      manifoldFlowEvalByKey.set(m.key, flowEval);
      if (flowEval.value !== null && flowEval.value > 0) {
        manifoldLiveFlowSum += flowEval.value;
      }
    }
    manifoldLiveFlowSum = roundTo(manifoldLiveFlowSum, 2);
    const totalFlowEval = evaluateStoredSensorReading(
      this.totalFlowReading,
      Boolean(this.totalFlowDp),
      now,
      maxAgeMs
    );
    const freshTotalFlowLpm = totalFlowEval.value;
    const configuredFlow = (_d = toNumber(cfg.hc_total_flow_lpm)) != null ? _d : 0;
    const effectiveTotalFlow = freshTotalFlowLpm !== null && freshTotalFlowLpm > 0 ? freshTotalFlowLpm : manifoldLiveFlowSum > 0 ? manifoldLiveFlowSum : configuredFlow > 0 ? configuredFlow : calculatedTotalFlowLpm > 0 ? calculatedTotalFlowLpm : null;
    const totalFlowSource = freshTotalFlowLpm !== null && freshTotalFlowLpm > 0 ? "sensor" : manifoldLiveFlowSum > 0 ? "manifolds" : configuredFlow > 0 ? "manual" : calculatedTotalFlowLpm > 0 ? "calculated" : "none";
    let maxTransitMin = 0;
    for (const c of this.circuits) {
      const lengthM = Math.max(0, (_e = c.cfg.lengthM) != null ? _e : 0);
      if (lengthM <= 0) {
        continue;
      }
      const sharePct = totalLength > 0 ? lengthM / totalLength * 100 : 0;
      const recFlow = effectiveTotalFlow !== null && sharePct > 0 ? effectiveTotalFlow * sharePct / 100 : null;
      const curFlow = c.cfg.currentFlowLpm && c.cfg.currentFlowLpm > 0 ? c.cfg.currentFlowLpm : null;
      const flowForTransit = curFlow != null ? curFlow : recFlow;
      if (flowForTransit && flowForTransit > 0) {
        const volL = lengthM * literPerMeter;
        const tMin = volL / flowForTransit;
        if (tMin > maxTransitMin) {
          maxTransitMin = tMin;
        }
      }
    }
    const maxTransitRounded = maxTransitMin > 0 ? roundTo(maxTransitMin, 1) : null;
    this.effectiveStabilizeMin = maxTransitMin > 0 ? Math.min(60, Math.max(baseStabilizeMin, Math.ceil(maxTransitMin) + 2)) : baseStabilizeMin;
    if (isHeatingNow && this.heatingStartTs !== null) {
      this.isStableHeating = now - this.heatingStartTs >= this.effectiveStabilizeMin * 6e4;
    } else {
      this.isStableHeating = false;
    }
    const captureSnapshot = this.isStableHeating;
    const circuitReturnEvalById = /* @__PURE__ */ new Map();
    const circuitRoomEvalById = /* @__PURE__ */ new Map();
    for (const c of this.circuits) {
      circuitReturnEvalById.set(c.id, evaluateStoredSensorReading(c.returnReading, true, now, maxAgeMs));
      circuitRoomEvalById.set(
        c.id,
        evaluateStoredSensorReading(c.roomReading, Boolean(c.cfg.roomTempDp), now, maxAgeMs)
      );
    }
    if (captureSnapshot) {
      this.lastStableSnapshotTs = now;
      if (this.lastSupplyTemp !== null) {
        this.stableSupplyTemp = this.lastSupplyTemp;
      }
      if (this.lastWpReturnTemp !== null) {
        this.stableWpReturnTemp = this.lastWpReturnTemp;
      }
      if (effectiveTotalFlow !== null) {
        this.stableTotalFlowLpm = effectiveTotalFlow;
      }
      for (const m of this.manifolds) {
        const supEval = manifoldSupplyEvalByKey.get(m.key);
        if (supEval && supEval.value !== null) {
          const mSup = roundTo(supEval.value + ((_f = m.cfg.offset) != null ? _f : 0), 2);
          m.stableSupply = mSup;
          m.stableSupplyDropVsWp = this.lastSupplyTemp !== null ? roundTo(mSup - this.lastSupplyTemp, 2) : null;
        } else if (!m.cfg.supplyDp && this.lastSupplyTemp !== null) {
          m.stableSupply = this.lastSupplyTemp;
          m.stableSupplyDropVsWp = null;
        }
      }
    }
    for (const c of this.circuits) {
      const effSupply = this.getEffectiveSupplyForCircuit(c, now, maxAgeMs);
      const retEval = circuitReturnEvalById.get(c.id);
      const roomEval = circuitRoomEvalById.get(c.id);
      const corrRet = retEval && retEval.value !== null ? roundTo(retEval.value + ((_g = c.cfg.offset) != null ? _g : 0), 2) : null;
      const liveSpread = effSupply !== null && corrRet !== null ? roundTo(effSupply - corrRet, 2) : null;
      if (captureSnapshot && corrRet !== null) {
        c.stableReturn = corrRet;
        c.stableSpread = liveSpread;
        c.stableRoom = roomEval && roomEval.value !== null ? roundTo(roomEval.value, 2) : null;
      }
    }
    const refReturns = [];
    const stableReturnsOnly = [];
    const liveReturnsOnly = [];
    for (const c of this.circuits) {
      const retEval = circuitReturnEvalById.get(c.id);
      const liveCorr = retEval && retEval.value !== null ? roundTo(retEval.value + ((_h = c.cfg.offset) != null ? _h : 0), 2) : null;
      if (liveCorr !== null) {
        liveReturnsOnly.push(liveCorr);
      }
      if (c.stableReturn !== null) {
        stableReturnsOnly.push(c.stableReturn);
      }
      const refVal = c.stableReturn !== null ? c.stableReturn : liveCorr;
      if (refVal !== null) {
        refReturns.push(refVal);
      }
    }
    const avgReturn = refReturns.length > 0 ? roundTo(refReturns.reduce((a, b) => a + b, 0) / refReturns.length, 2) : null;
    const maxReturnSpread = refReturns.length >= 2 ? roundTo(Math.max(...refReturns) - Math.min(...refReturns), 2) : null;
    const stableAvgReturn = stableReturnsOnly.length > 0 ? roundTo(stableReturnsOnly.reduce((a, b) => a + b, 0) / stableReturnsOnly.length, 2) : null;
    const stableMaxReturnSpread = stableReturnsOnly.length >= 2 ? roundTo(Math.max(...stableReturnsOnly) - Math.min(...stableReturnsOnly), 2) : null;
    const liveAvgReturn = liveReturnsOnly.length > 0 ? roundTo(liveReturnsOnly.reduce((a, b) => a + b, 0) / liveReturnsOnly.length, 2) : null;
    const liveMaxReturnSpread = liveReturnsOnly.length >= 2 ? roundTo(Math.max(...liveReturnsOnly) - Math.min(...liveReturnsOnly), 2) : null;
    const summary = [];
    const writes = [];
    const sensorIssues = [];
    if (this.totalFlowDp && totalFlowEval.quality.status !== "ok") {
      sensorIssues.push({
        scope: "global",
        id: "total_flow",
        name: "Total flow sensor",
        sensor: "total_flow",
        oid: this.totalFlowDp,
        quality: totalFlowEval.quality.status
      });
    }
    let circuitsWithValidLiveReturn = 0;
    let circuitsWithInvalidLiveReturn = 0;
    let circuitsWithUnverifiedReturnTimestamp = 0;
    let circuitsWithRoomSensorConfigured = 0;
    let circuitsWithValidLiveRoom = 0;
    for (const c of this.circuits) {
      const effSupply = this.getEffectiveSupplyForCircuit(c, now, maxAgeMs);
      const retEval = circuitReturnEvalById.get(c.id);
      const roomEval = circuitRoomEvalById.get(c.id);
      if (retEval.value !== null) {
        circuitsWithValidLiveReturn++;
        if (retEval.quality.status === "missing_timestamp") {
          circuitsWithUnverifiedReturnTimestamp++;
          sensorIssues.push({
            scope: "circuit",
            id: c.id,
            name: c.cfg.name || c.id,
            sensor: "return",
            oid: c.cfg.returnDp,
            quality: retEval.quality.status
          });
        }
      } else {
        circuitsWithInvalidLiveReturn++;
        sensorIssues.push({
          scope: "circuit",
          id: c.id,
          name: c.cfg.name || c.id,
          sensor: "return",
          oid: c.cfg.returnDp,
          quality: retEval.quality.status
        });
      }
      if (c.cfg.roomTempDp) {
        circuitsWithRoomSensorConfigured++;
        if (roomEval.value !== null) {
          circuitsWithValidLiveRoom++;
        }
        if (roomEval.quality.status !== "ok") {
          sensorIssues.push({
            scope: "circuit",
            id: c.id,
            name: c.cfg.name || c.id,
            sensor: "room",
            oid: c.cfg.roomTempDp,
            quality: roomEval.quality.status
          });
        }
      }
      const liveReturn = retEval.value !== null ? roundTo(retEval.value + ((_i = c.cfg.offset) != null ? _i : 0), 2) : null;
      const liveSpread = effSupply !== null && liveReturn !== null ? roundTo(effSupply - liveReturn, 2) : null;
      const liveRoom = roomEval.value !== null ? roundTo(roomEval.value, 2) : null;
      const roomTarget = c.cfg.roomTarget && c.cfg.roomTarget > 0 ? c.cfg.roomTarget : null;
      const evalReturn = c.stableReturn !== null ? c.stableReturn : liveReturn;
      const evalSpread = c.stableSpread !== null ? c.stableSpread : liveSpread;
      const evalRoom = c.stableRoom !== null ? c.stableRoom : liveRoom;
      const devToAvg = evalReturn !== null && avgReturn !== null ? roundTo(evalReturn - avgReturn, 2) : null;
      const roomDev = evalRoom !== null && roomTarget !== null ? roundTo(evalRoom - roomTarget, 2) : null;
      const liveDevToAvg = liveReturn !== null && liveAvgReturn !== null ? roundTo(liveReturn - liveAvgReturn, 2) : null;
      const liveRoomDev = liveRoom !== null && roomTarget !== null ? roundTo(liveRoom - roomTarget, 2) : null;
      const lengthM = Math.max(0, (_j = c.cfg.lengthM) != null ? _j : 0);
      const sharePct = totalLength > 0 && lengthM > 0 ? roundTo(lengthM / totalLength * 100, 1) : null;
      const recFlow = effectiveTotalFlow !== null && sharePct !== null ? roundTo(effectiveTotalFlow * sharePct / 100, 2) : null;
      const curFlow = c.cfg.currentFlowLpm && c.cfg.currentFlowLpm > 0 ? c.cfg.currentFlowLpm : null;
      const waterVolumeL = lengthM > 0 ? roundTo(lengthM * literPerMeter, 2) : null;
      const flowForTransit = curFlow != null ? curFlow : recFlow;
      const transitTimeMin = waterVolumeL !== null && flowForTransit !== null && flowForTransit > 0 ? roundTo(waterVolumeL / flowForTransit, 1) : null;
      const flowVelocityMs = flowForTransit !== null && flowForTransit > 0 ? roundTo(flowForTransit / 60 / literPerMeter, 2) : null;
      const expectedArrivalTs = this.heatingStartTs !== null && transitTimeMin !== null ? Math.round(this.heatingStartTs + transitTimeMin * 6e4) : null;
      const frontArrived = expectedArrivalTs !== null && now >= expectedArrivalTs;
      const hasValidHydraulicBasis = c.stableReturn !== null || this.isStableHeating;
      const { status, recommendation } = this.evaluateCircuit(
        devToAvg,
        evalSpread,
        roomDev,
        targetSpread,
        hasValidHydraulicBasis
      );
      const { status: liveStatus, recommendation: liveRecommendation } = this.evaluateCircuit(
        liveDevToAvg,
        liveSpread,
        liveRoomDev,
        targetSpread,
        this.isStableHeating
      );
      const entry = {
        id: c.id,
        name: c.cfg.name || c.id,
        configSignature: c.configSignature,
        manifold: c.manifoldName,
        lengthM,
        waterVolumeL,
        transitTimeMin,
        expectedArrivalTs,
        frontArrived,
        flowVelocityMs,
        effectiveSupplyTemp: effSupply,
        hydraulicSharePct: sharePct,
        currentFlowLpm: curFlow,
        recommendedFlowLpm: recFlow,
        liveReturnTemp: liveReturn,
        liveSpread,
        liveRoomTemp: liveRoom,
        liveDeviationToAvg: liveDevToAvg,
        liveRoomDeviation: liveRoomDev,
        liveStatus,
        liveRecommendation,
        roomTarget,
        stableReturnTemp: c.stableReturn,
        stableSpread: c.stableSpread,
        stableRoomTemp: c.stableRoom,
        deviationToAvg: devToAvg,
        roomDeviation: roomDev,
        status,
        recommendation,
        returnQuality: retEval.quality,
        roomQuality: roomEval.quality,
        isHeuristic: true
      };
      summary.push(entry);
      const base = `${BASE_FOLDER}.${c.id}`;
      writes.push(this.publishStateIfChanged(`${base}.return_temp`, liveReturn));
      writes.push(this.publishStateIfChanged(`${base}.spread`, liveSpread));
      writes.push(this.publishStateIfChanged(`${base}.room_temp`, liveRoom));
      writes.push(this.publishStateIfChanged(`${base}.room_deviation`, roomDev));
      writes.push(this.publishStateIfChanged(`${base}.deviation_to_avg`, devToAvg));
      writes.push(this.publishStateIfChanged(`${base}.stable_return_temp`, c.stableReturn));
      writes.push(this.publishStateIfChanged(`${base}.stable_spread`, c.stableSpread));
      writes.push(this.publishStateIfChanged(`${base}.hydraulic_share_pct`, sharePct));
      writes.push(this.publishStateIfChanged(`${base}.recommended_flow_lpm`, recFlow));
      writes.push(this.publishStateIfChanged(`${base}.water_volume_l`, waterVolumeL));
      writes.push(this.publishStateIfChanged(`${base}.transit_time_min`, transitTimeMin));
      writes.push(this.publishStateIfChanged(`${base}.flow_velocity_ms`, flowVelocityMs));
      writes.push(this.publishStateIfChanged(`${base}.expected_arrival_ts`, expectedArrivalTs));
      writes.push(this.publishStateIfChanged(`${base}.status`, status));
      writes.push(this.publishStateIfChanged(`${base}.recommendation`, recommendation));
    }
    const manifoldSummaries = [];
    const seenManifoldKeys = /* @__PURE__ */ new Set();
    const usedSummaryManifoldIdsLower = new Set(this.manifolds.map((m) => m.id.toLowerCase()));
    let manifoldsWithSupplySensorConfigured = 0;
    let manifoldsWithValidLiveSupply = 0;
    let manifoldsWithFlowSensorConfigured = 0;
    let manifoldsWithValidLiveFlow = 0;
    const unconfiguredQuality = () => ({
      status: "unconfigured",
      usable: false,
      freshnessVerified: false,
      ts: null,
      ageSec: null,
      q: null,
      ack: null
    });
    const buildManifoldEntry = (id, key, name, mRuntime) => {
      var _a2, _b2, _c2, _d2, _e2;
      const groupCircuits = summary.filter((e) => normKey(e.manifold) === key);
      const calcFlow = roundTo(
        groupCircuits.reduce((s, e) => {
          var _a3;
          return s + ((_a3 = e.currentFlowLpm) != null ? _a3 : 0);
        }, 0),
        2
      );
      const retVals = groupCircuits.map((e) => e.stableReturnTemp !== null ? e.stableReturnTemp : e.liveReturnTemp).filter((v) => v !== null);
      const mAvgRet = retVals.length > 0 ? roundTo(retVals.reduce((a, b) => a + b, 0) / retVals.length, 2) : null;
      const stableRetVals = groupCircuits.map((e) => e.stableReturnTemp).filter((v) => v !== null);
      const mStableAvgRet = stableRetVals.length > 0 ? roundTo(stableRetVals.reduce((a, b) => a + b, 0) / stableRetVals.length, 2) : null;
      const liveRetVals = groupCircuits.map((e) => e.liveReturnTemp).filter((v) => v !== null);
      const mLiveAvgRet = liveRetVals.length > 0 ? roundTo(liveRetVals.reduce((a, b) => a + b, 0) / liveRetVals.length, 2) : null;
      const supEval = mRuntime ? manifoldSupplyEvalByKey.get(mRuntime.key) : void 0;
      const flowEval = mRuntime ? manifoldFlowEvalByKey.get(mRuntime.key) : void 0;
      if (mRuntime == null ? void 0 : mRuntime.cfg.supplyDp) {
        manifoldsWithSupplySensorConfigured++;
        if (supEval && supEval.value !== null) {
          manifoldsWithValidLiveSupply++;
        }
        if (supEval && supEval.quality.status !== "ok") {
          sensorIssues.push({
            scope: "manifold",
            id: mRuntime.id,
            name: mRuntime.cfg.name,
            sensor: "supply",
            oid: mRuntime.cfg.supplyDp,
            quality: supEval.quality.status
          });
        }
      }
      if (mRuntime == null ? void 0 : mRuntime.cfg.flowDp) {
        manifoldsWithFlowSensorConfigured++;
        if (flowEval && flowEval.value !== null && flowEval.value > 0) {
          manifoldsWithValidLiveFlow++;
        }
        if (flowEval && flowEval.quality.status !== "ok") {
          sensorIssues.push({
            scope: "manifold",
            id: mRuntime.id,
            name: mRuntime.cfg.name,
            sensor: "flow",
            oid: mRuntime.cfg.flowDp,
            quality: flowEval.quality.status
          });
        }
      }
      const hasDedicated = Boolean(supEval && supEval.value !== null);
      const mSupply = mRuntime && supEval && supEval.value !== null ? roundTo(supEval.value + ((_a2 = mRuntime.cfg.offset) != null ? _a2 : 0), 2) : this.lastSupplyTemp;
      const supplyDrop = hasDedicated && mSupply !== null && this.lastSupplyTemp !== null ? roundTo(mSupply - this.lastSupplyTemp, 2) : null;
      const mStableSupply = (_b2 = mRuntime == null ? void 0 : mRuntime.stableSupply) != null ? _b2 : stableRetVals.length > 0 ? this.stableSupplyTemp : null;
      const mStableDrop = (_c2 = mRuntime == null ? void 0 : mRuntime.stableSupplyDropVsWp) != null ? _c2 : hasDedicated && mStableSupply !== null && this.stableSupplyTemp !== null ? roundTo(mStableSupply - this.stableSupplyTemp, 2) : null;
      const mLiveFlow = flowEval && flowEval.value !== null && flowEval.value > 0 ? roundTo(flowEval.value, 2) : null;
      const mEffFlow = mLiveFlow != null ? mLiveFlow : calcFlow > 0 ? calcFlow : null;
      return {
        id,
        name,
        configSignature: mRuntime == null ? void 0 : mRuntime.configSignature,
        supplyTemp: mSupply,
        stableSupplyTemp: mStableSupply,
        hasDedicatedSupplySensor: hasDedicated,
        supplyDropVsWp: supplyDrop,
        stableSupplyDropVsWp: mStableDrop,
        calculatedFlowLpm: calcFlow,
        liveFlowLpm: mLiveFlow,
        effectiveFlowLpm: mEffFlow,
        avgReturnTemp: mAvgRet,
        stableAvgReturnTemp: mStableAvgRet,
        liveAvgReturnTemp: mLiveAvgRet,
        circuitCount: groupCircuits.length,
        supplyQuality: (_d2 = supEval == null ? void 0 : supEval.quality) != null ? _d2 : unconfiguredQuality(),
        flowQuality: (_e2 = flowEval == null ? void 0 : flowEval.quality) != null ? _e2 : unconfiguredQuality()
      };
    };
    for (const m of this.manifolds) {
      seenManifoldKeys.add(m.key);
      const mEntry = buildManifoldEntry(m.id, m.key, m.cfg.name, m);
      manifoldSummaries.push(mEntry);
      const mBase = `${BASE_FOLDER}.Manifolds.${m.id}`;
      writes.push(this.publishStateIfChanged(`${mBase}.supply_temp`, mEntry.supplyTemp));
      writes.push(this.publishStateIfChanged(`${mBase}.supply_drop_vs_wp`, mEntry.supplyDropVsWp));
      writes.push(this.publishStateIfChanged(`${mBase}.calculated_flow_lpm`, mEntry.calculatedFlowLpm));
      writes.push(this.publishStateIfChanged(`${mBase}.avg_return_temp`, mEntry.avgReturnTemp));
    }
    for (let i = 0; i < this.circuits.length; i++) {
      const c = this.circuits[i];
      if (c.manifoldKey && !seenManifoldKeys.has(c.manifoldKey)) {
        seenManifoldKeys.add(c.manifoldKey);
        const groupId = resolveUniqueSlug(void 0, c.manifoldName, "group", i, usedSummaryManifoldIdsLower);
        manifoldSummaries.push(buildManifoldEntry(groupId, c.manifoldKey, c.manifoldName));
      }
    }
    const elapsedMin = this.heatingStartTs !== null ? roundTo(Math.max(0, (now - this.heatingStartTs) / 6e4), 1) : 0;
    const hasSnapshot = stableReturnsOnly.length > 0;
    const publishedSnapshotTs = hasSnapshot && this.lastStableSnapshotTs > 0 ? this.lastStableSnapshotTs : null;
    writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.is_stable_heating`, this.isStableHeating));
    writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.calculated_total_flow_lpm`, calculatedTotalFlowLpm));
    writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.calculated_total_flow_lph`, calculatedTotalFlowLph));
    writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.max_transit_time_min`, maxTransitRounded));
    writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.effective_stabilize_min`, this.effectiveStabilizeMin));
    writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.last_stable_snapshot`, publishedSnapshotTs));
    writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.avg_circuit_return`, avgReturn));
    writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.max_return_spread`, maxReturnSpread));
    const effectiveStableSupply = hasSnapshot ? this.stableSupplyTemp : null;
    const effectiveStableTotalFlow = hasSnapshot ? (_k = this.stableTotalFlowLpm) != null ? _k : effectiveTotalFlow : null;
    const coverage = {
      totalCircuits: this.circuits.length,
      circuitsWithValidLiveReturn,
      circuitsWithInvalidLiveReturn,
      circuitsWithUnverifiedReturnTimestamp,
      circuitsWithRoomSensorConfigured,
      circuitsWithValidLiveRoom,
      circuitsWithSnapshot: stableReturnsOnly.length,
      snapshotCoverageRatio: this.circuits.length > 0 ? roundTo(stableReturnsOnly.length / this.circuits.length, 3) : 0,
      manifoldsTotal: this.manifolds.length,
      manifoldsWithSupplySensorConfigured,
      manifoldsWithValidLiveSupply,
      manifoldsWithFlowSensorConfigured,
      manifoldsWithValidLiveFlow,
      totalFlowSensorConfigured: Boolean(this.totalFlowDp),
      totalFlowSensorQuality: totalFlowEval.quality.status,
      snapshotRestoreStatus: this.snapshotRestoreStatus,
      snapshotInvalidatedCount: this.snapshotInvalidatedCount,
      sensorIssues
    };
    const payload = {
      schemaVersion: HEATING_CIRCUITS_SNAPSHOT_SCHEMA_VERSION,
      globalConfigSignature: this.globalConfigSignature,
      updatedAt: now,
      hasSnapshot,
      isStableHeating: this.isStableHeating,
      heatingStartTs: this.heatingStartTs,
      heatingElapsedMin: elapsedMin,
      effectiveStabilizeMin: this.effectiveStabilizeMin,
      maxTransitTimeMin: maxTransitRounded,
      lastStableSnapshotTs: publishedSnapshotTs != null ? publishedSnapshotTs : 0,
      supplyTemp: this.lastSupplyTemp,
      wpReturnTemp: this.lastWpReturnTemp,
      stableSupplyTemp: effectiveStableSupply,
      stableWpReturnTemp: hasSnapshot ? this.stableWpReturnTemp : null,
      avgCircuitReturn: avgReturn,
      maxReturnSpread,
      stableAvgCircuitReturn: stableAvgReturn,
      stableMaxReturnSpread,
      liveAvgCircuitReturn: liveAvgReturn,
      liveMaxReturnSpread,
      targetSpread,
      pipeInnerDiameterMm: innerDiaMm,
      totalFlowLpm: effectiveTotalFlow,
      totalFlowLph: effectiveTotalFlow !== null ? Math.round(effectiveTotalFlow * 60) : null,
      stableTotalFlowLpm: effectiveStableTotalFlow,
      stableTotalFlowLph: effectiveStableTotalFlow !== null ? Math.round(effectiveStableTotalFlow * 60) : null,
      totalFlowSource,
      totalFlowQuality: totalFlowEval.quality,
      calculatedTotalFlowLpm,
      calculatedTotalFlowLph,
      methodology: HEURISTIC_METHODOLOGY,
      coverage,
      manifolds: manifoldSummaries,
      circuits: summary
    };
    writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.circuits_summary_json`, JSON.stringify(payload)));
    await Promise.all(writes);
  }
  /**
   * Bewertet einen einzelnen Heizkreis heuristisch (Thermik vor Hydraulik).
   * Empfehlungen dienen als manuelle Orientierungshilfe und ersetzen keine Heizlast-/Hydraulikberechnung.
   *
   * @param devToAvg - Abweichung der Rücklauftemperatur zum Mittelwert (K).
   * @param spread - Spreizung ΔT des Kreises (K).
   * @param roomDev - Abweichung der Raumtemperatur zur Zieltemperatur (K).
   * @param targetSpread - Konfigurierte Ziel-Spreizung (K).
   * @param hasValidHydraulicBasis - True, wenn ein stabiler Snapshot oder aktiver stabiler Heiztakt vorliegt.
   * @returns Statuscode und heuristische Klartext-Empfehlung.
   */
  evaluateCircuit(devToAvg, spread, roomDev, targetSpread, hasValidHydraulicBasis) {
    if (devToAvg === null && roomDev === null) {
      return { status: "no_data", recommendation: "Warte auf g\xFCltige Messwerte" };
    }
    if (!hasValidHydraulicBasis) {
      if (roomDev !== null) {
        if (roomDev >= 0.5) {
          return {
            status: "throttle_room_warm",
            recommendation: "Hinweis (Heuristik): Raum zu warm (Hydraulik wartet auf Heiztakt)"
          };
        }
        if (roomDev <= -0.5) {
          return {
            status: "open_room_cold",
            recommendation: "Hinweis (Heuristik): Raum zu kalt (Hydraulik wartet auf Heiztakt)"
          };
        }
        return { status: "waiting_cycle", recommendation: "Raum im Ziel \u2013 Hydraulik wartet auf Heiztakt" };
      }
      return { status: "waiting_cycle", recommendation: "Warte auf stabilen Heiztakt f\xFCr Hydraulik-Abgleich" };
    }
    if (roomDev !== null) {
      if (roomDev >= 0.5) {
        if (devToAvg !== null && devToAvg >= 0.5) {
          return {
            status: "throttle_room_warm",
            recommendation: "Hinweis (Heuristik): Raum zu warm & RL hoch \u2192 schrittweise drosseln pr\xFCfen"
          };
        }
        return {
          status: "throttle_room_warm",
          recommendation: "Hinweis (Heuristik): Raum zu warm \u2192 leichtes Drosseln pr\xFCfen"
        };
      }
      if (roomDev <= -0.5) {
        if (devToAvg !== null && devToAvg <= -0.5) {
          return {
            status: "open_room_cold",
            recommendation: "Hinweis (Heuristik): Raum zu kalt & RL tief \u2192 schrittweise \xF6ffnen pr\xFCfen"
          };
        }
        return {
          status: "check_curve_cold",
          recommendation: "Hinweis (Heuristik): Raum zu kalt trotz gutem RL \u2192 Heizkurve pr\xFCfen"
        };
      }
      if (devToAvg !== null && (devToAvg >= 1.5 || devToAvg >= 0.8 && spread !== null && spread <= 2)) {
        return {
          status: "warn_shortcircuit",
          recommendation: "Hinweis (Heuristik): Raum OK, aber Kurzschluss-Verdacht \u2192 leichtes Drosseln pr\xFCfen"
        };
      }
      return { status: "ok", recommendation: "Thermisch im Ziel (Heuristik)" };
    }
    const lowSpreadLimit = Math.max(0.5, Math.min(2, targetSpread - 2));
    if (devToAvg !== null && (devToAvg >= 1 || devToAvg >= 0.5 && spread !== null && spread <= lowSpreadLimit)) {
      return {
        status: "throttle_shortcircuit",
        recommendation: "Hinweis (Heuristik): Kurzschluss / RL zu warm \u2192 Drosseln pr\xFCfen"
      };
    }
    if (devToAvg !== null && (devToAvg <= -1 || devToAvg <= -0.5 && spread !== null && spread >= targetSpread + 2)) {
      return {
        status: "open_undersupplied",
        recommendation: "Hinweis (Heuristik): Unterversorgt / RL zu kalt \u2192 \xD6ffnen pr\xFCfen"
      };
    }
    return { status: "ok", recommendation: "Hydraulisch ausgeglichen (Heuristik)" };
  }
  /**
   * Stellt den zuletzt gespeicherten stabilen Snapshot inkl. Kopf- und Verteilerdaten nach einem Neustart
   * nur dann wieder her, wenn Schema-Version (`v2`), Alter sowie globale und elementbezogene
   * Konfigurations-Signaturen (Sensoren, Offsets, Raumziele, Rohrdaten, Bewertungsparameter) übereinstimmen.
   * Altformate ohne Version oder Signatur werden konservativ verworfen.
   */
  async restorePreviousSnapshots() {
    var _a, _b, _c;
    try {
      const cfg = this.adapter.config;
      const maxAgeDays = Math.max(1, (_a = toNumber(cfg.hc_snapshot_max_age_days)) != null ? _a : DEFAULT_SNAPSHOT_MAX_AGE_DAYS);
      const maxAgeMs = maxAgeDays * 864e5;
      const [tsState, summaryState] = await Promise.all([
        this.adapter.getStateAsync(`${BASE_FOLDER}.last_stable_snapshot`),
        this.adapter.getStateAsync(`${BASE_FOLDER}.circuits_summary_json`)
      ]);
      const tsFromState = toNumber(tsState == null ? void 0 : tsState.val);
      if (typeof (summaryState == null ? void 0 : summaryState.val) !== "string" || summaryState.val.trim() === "") {
        this.snapshotRestoreStatus = tsFromState && tsFromState > 0 ? "legacy_discarded" : "none";
        if (this.snapshotRestoreStatus === "legacy_discarded") {
          this.adapter.log.info(
            "[HeatingCircuits] Unsigned legacy snapshot state found without versioned summary; discarding conservatively until next stable heating cycle."
          );
        }
        return;
      }
      let parsedSummary = null;
      try {
        const parsed = JSON.parse(summaryState.val);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          parsedSummary = parsed;
        }
      } catch {
        this.snapshotRestoreStatus = "legacy_discarded";
        this.adapter.log.info(
          "[HeatingCircuits] Corrupted previous snapshot JSON; discarding conservatively until next stable heating cycle."
        );
        return;
      }
      if (!parsedSummary) {
        this.snapshotRestoreStatus = "none";
        return;
      }
      const schemaVersion = toNumber(parsedSummary.schemaVersion);
      if (schemaVersion !== HEATING_CIRCUITS_SNAPSHOT_SCHEMA_VERSION) {
        this.snapshotRestoreStatus = "legacy_discarded";
        this.snapshotInvalidatedCount = this.circuits.length;
        this.adapter.log.info(
          `[HeatingCircuits] Snapshot schema mismatch (found ${String(parsedSummary.schemaVersion)}, expected v${HEATING_CIRCUITS_SNAPSHOT_SCHEMA_VERSION}); discarding legacy snapshot conservatively.`
        );
        return;
      }
      const prevTs = (_c = (_b = toNumber(parsedSummary.lastStableSnapshotTs)) != null ? _b : tsFromState) != null ? _c : 0;
      if (!prevTs || prevTs <= 0) {
        this.snapshotRestoreStatus = "none";
        return;
      }
      const now = Date.now();
      if (prevTs - now > MAX_FUTURE_TIMESTAMP_SKEW_MS || now - prevTs > maxAgeMs) {
        this.snapshotRestoreStatus = "expired";
        this.snapshotInvalidatedCount = this.circuits.length;
        this.adapter.log.info(
          `[HeatingCircuits] Discarding expired or future-dated snapshot (limit: ${maxAgeDays} day(s)); waiting for next stable heating cycle.`
        );
        return;
      }
      const prevGlobalSig = typeof parsedSummary.globalConfigSignature === "string" ? parsedSummary.globalConfigSignature : "";
      if (!prevGlobalSig || prevGlobalSig !== this.globalConfigSignature) {
        this.snapshotRestoreStatus = "invalidated";
        this.snapshotInvalidatedCount = this.circuits.length;
        this.adapter.log.info(
          "[HeatingCircuits] Global hydraulic/evaluation configuration changed (pipe diameter, target spread, stabilize time, or flow config); invalidating previous snapshot."
        );
        return;
      }
      let restoredManifolds = 0;
      if (Array.isArray(parsedSummary.manifolds)) {
        for (const rawManifold of parsedSummary.manifolds) {
          if (!rawManifold || typeof rawManifold !== "object") {
            continue;
          }
          const pm = rawManifold;
          const mKey = normKey(typeof pm.name === "string" ? pm.name : void 0);
          const mRuntime = mKey ? this.manifoldByKey.get(mKey) : void 0;
          if (!mRuntime) {
            continue;
          }
          if (typeof pm.configSignature !== "string" || pm.configSignature !== mRuntime.configSignature) {
            this.adapter.log.info(
              `[HeatingCircuits] Manifold '${mRuntime.cfg.name}' configuration changed or unsigned; invalidating previous manifold snapshot.`
            );
            continue;
          }
          mRuntime.stableSupply = toNumber(pm.stableSupplyTemp);
          mRuntime.stableSupplyDropVsWp = toNumber(pm.stableSupplyDropVsWp);
          restoredManifolds++;
        }
      }
      let restoredCircuits = 0;
      let invalidatedCircuits = 0;
      if (Array.isArray(parsedSummary.circuits)) {
        const byId = /* @__PURE__ */ new Map();
        for (const rawCircuit of parsedSummary.circuits) {
          if (rawCircuit && typeof rawCircuit === "object") {
            const pc = rawCircuit;
            if (typeof pc.id === "string") {
              byId.set(pc.id, pc);
            }
          }
        }
        for (const c of this.circuits) {
          const pc = byId.get(c.id);
          if (!pc) {
            continue;
          }
          if (typeof pc.configSignature !== "string" || pc.configSignature !== c.configSignature) {
            invalidatedCircuits++;
            this.adapter.log.info(
              `[HeatingCircuits] Circuit '${c.cfg.name || c.id}' configuration changed or unsigned (sensor/offset/target/pipe/flow); invalidating previous snapshot.`
            );
            continue;
          }
          const stableRet = toNumber(pc.stableReturnTemp);
          if (stableRet !== null) {
            c.stableReturn = stableRet;
            c.stableSpread = toNumber(pc.stableSpread);
            c.stableRoom = toNumber(pc.stableRoomTemp);
            restoredCircuits++;
          }
        }
      }
      this.snapshotInvalidatedCount = invalidatedCircuits;
      if (restoredCircuits > 0) {
        this.lastStableSnapshotTs = prevTs;
        this.stableSupplyTemp = toNumber(parsedSummary.stableSupplyTemp);
        this.stableWpReturnTemp = toNumber(parsedSummary.stableWpReturnTemp);
        this.stableTotalFlowLpm = toNumber(parsedSummary.stableTotalFlowLpm);
        this.snapshotRestoreStatus = invalidatedCircuits > 0 || restoredCircuits < this.circuits.length ? "partial" : "restored";
        this.adapter.log.debug(
          `[HeatingCircuits] Restored v${HEATING_CIRCUITS_SNAPSHOT_SCHEMA_VERSION} snapshot (${restoredCircuits}/${this.circuits.length} circuits, ${restoredManifolds} manifolds).`
        );
      } else {
        this.lastStableSnapshotTs = 0;
        this.stableSupplyTemp = null;
        this.stableWpReturnTemp = null;
        this.stableTotalFlowLpm = null;
        this.snapshotRestoreStatus = invalidatedCircuits > 0 ? "invalidated" : "none";
      }
    } catch {
      this.snapshotRestoreStatus = "none";
    }
  }
  /**
   * Legt die globalen Datenpunkte unter `Information.18_HeatingCircuits` an.
   */
  async ensureGlobalObjects() {
    await this.adapter.setObjectNotExistsAsync(BASE_FOLDER, {
      type: "channel",
      common: { name: { en: "Heating Circuits", de: "Heizkreisl\xE4ufe" } },
      native: {}
    });
    await Promise.all(
      GLOBAL_STATE_DEFS.map(
        (d) => this.adapter.setObjectNotExistsAsync(`${BASE_FOLDER}.${d.id}`, {
          type: "state",
          common: { name: d.name, type: d.type, role: d.role, unit: d.unit, read: true, write: false },
          native: {}
        })
      )
    );
  }
  /**
   * Legt die Datenpunkte für einen konfigurierten Heizkreisverteiler an.
   *
   * @param m - Laufzeit-Objekt des Verteilers.
   */
  async ensureManifoldObjects(m) {
    const root = `${BASE_FOLDER}.Manifolds`;
    await this.adapter.setObjectNotExistsAsync(root, {
      type: "channel",
      common: { name: { en: "Manifolds", de: "Heizkreisverteiler" } },
      native: {}
    });
    const base = `${root}.${m.id}`;
    await this.adapter.setObjectNotExistsAsync(base, {
      type: "channel",
      common: { name: m.cfg.name },
      native: {}
    });
    const defs = [
      {
        id: "supply_temp",
        name: "Manifold supply temperature",
        type: "number",
        role: "value.temperature",
        unit: "\xB0C"
      },
      {
        id: "supply_drop_vs_wp",
        name: "Supply drop vs heat pump",
        type: "number",
        role: "value.temperature",
        unit: "K"
      },
      {
        id: "calculated_flow_lpm",
        name: "Sum of circuit flow rates",
        type: "number",
        role: "value",
        unit: "l/min"
      },
      {
        id: "avg_return_temp",
        name: "Average return temperature",
        type: "number",
        role: "value.temperature",
        unit: "\xB0C"
      }
    ];
    await Promise.all(
      defs.map(
        (d) => this.adapter.setObjectNotExistsAsync(`${base}.${d.id}`, {
          type: "state",
          common: { name: d.name, type: d.type, role: d.role, unit: d.unit, read: true, write: false },
          native: {}
        })
      )
    );
  }
  /**
   * Legt alle Datenpunkte für einen einzelnen Heizkreis an.
   *
   * @param c - Laufzeit-Objekt des Heizkreises.
   */
  async ensureCircuitObjects(c) {
    const base = `${BASE_FOLDER}.${c.id}`;
    await this.adapter.setObjectNotExistsAsync(base, {
      type: "channel",
      common: { name: c.cfg.name || c.id },
      native: {}
    });
    const defs = [
      {
        id: "return_temp",
        name: "Live return temperature",
        type: "number",
        role: "value.temperature",
        unit: "\xB0C"
      },
      { id: "spread", name: "Live spread \u0394T", type: "number", role: "value.temperature", unit: "K" },
      {
        id: "stable_return_temp",
        name: "Stable snapshot return temperature",
        type: "number",
        role: "value.temperature",
        unit: "\xB0C"
      },
      {
        id: "stable_spread",
        name: "Stable snapshot spread \u0394T",
        type: "number",
        role: "value.temperature",
        unit: "K"
      },
      { id: "room_temp", name: "Room actual temperature", type: "number", role: "value.temperature", unit: "\xB0C" },
      {
        id: "room_deviation",
        name: "Room deviation to target",
        type: "number",
        role: "value.temperature",
        unit: "K"
      },
      {
        id: "deviation_to_avg",
        name: "Return deviation to circuit average",
        type: "number",
        role: "value.temperature",
        unit: "K"
      },
      { id: "hydraulic_share_pct", name: "Hydraulic length share", type: "number", role: "value", unit: "%" },
      {
        id: "recommended_flow_lpm",
        name: "Heuristic flow guidance",
        type: "number",
        role: "value",
        unit: "l/min"
      },
      { id: "water_volume_l", name: "Circuit water volume", type: "number", role: "value", unit: "l" },
      { id: "transit_time_min", name: "Estimated loop transit time", type: "number", role: "value", unit: "min" },
      { id: "flow_velocity_ms", name: "Estimated flow velocity", type: "number", role: "value", unit: "m/s" },
      { id: "expected_arrival_ts", name: "Expected thermal front arrival", type: "number", role: "value.time" },
      { id: "status", name: "Balancing status code", type: "string", role: "text" },
      { id: "recommendation", name: "Heuristic balancing recommendation", type: "string", role: "text" }
    ];
    await Promise.all(
      defs.map(
        (d) => this.adapter.setObjectNotExistsAsync(`${base}.${d.id}`, {
          type: "state",
          common: { name: d.name, type: d.type, role: d.role, unit: d.unit, read: true, write: false },
          native: {}
        })
      )
    );
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  HEATING_CIRCUITS_SNAPSHOT_SCHEMA_VERSION,
  HeatingCircuitManager
});
//# sourceMappingURL=heatingCircuitManager.js.map
