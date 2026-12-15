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
  HeatingCircuitManager: () => HeatingCircuitManager
});
module.exports = __toCommonJS(heatingCircuitManager_exports);
const BASE_FOLDER = "Information.18_HeatingCircuits";
const SENSOR_DEBOUNCE_MS = 300;
const SENSOR_MAX_DEBOUNCE_WAIT_MS = 1e3;
const DEFAULT_SNAPSHOT_MAX_AGE_DAYS = 14;
const DEFAULT_SENSOR_MAX_AGE_MS = 30 * 6e4;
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
    if (trimmed === "") {
      return null;
    }
    const n = Number(trimmed.replace(",", "."));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}
function getFreshValue(val, ts, nowMs, maxAgeMs) {
  if (val === null) {
    return null;
  }
  if (ts !== null && ts > 0 && nowMs - ts > maxAgeMs) {
    return null;
  }
  return val;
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
function buildManifoldConfigSignature(cfg) {
  var _a, _b, _c;
  return `${(_a = cfg.supplyDp) != null ? _a : ""}|${(_b = cfg.offset) != null ? _b : 0}|${(_c = cfg.flowDp) != null ? _c : ""}`;
}
function buildCircuitConfigSignature(cfg, manifold, innerDiaMm) {
  var _a, _b, _c, _d, _e;
  const mSig = manifold ? `${manifold.key}:${(_a = manifold.cfg.supplyDp) != null ? _a : ""}:${(_b = manifold.cfg.offset) != null ? _b : 0}` : "";
  return [cfg.returnDp, (_c = cfg.offset) != null ? _c : 0, (_d = cfg.lengthM) != null ? _d : 0, (_e = cfg.roomTempDp) != null ? _e : "", mSig, innerDiaMm].join("|");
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
  liveTotalFlowLpm = null;
  liveTotalFlowTs = null;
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
   * @param adapter - Laufende Adapter-Instanz
   */
  constructor(adapter) {
    this.adapter = adapter;
  }
  /**
   * Ermittelt das maximal zulässige Messwertalter für Fremdsensoren in Millisekunden.
   *
   * @returns Maximales Alter in ms (Standard 30 Minuten)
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
   * Initialisiert Datenpunkte und Fremd-State-Abonnements bei aktivierter Option.
   */
  async init() {
    var _a, _b, _c, _d, _e, _f, _g, _h, _i, _j;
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
    this.liveTotalFlowLpm = null;
    this.liveTotalFlowTs = null;
    this.lastIsHeatingNow = false;
    this.lastStableSnapshotTs = 0;
    this.stableSupplyTemp = null;
    this.stableWpReturnTemp = null;
    this.stableTotalFlowLpm = null;
    const innerDiaMm = Math.max(6, Math.min(32, (_a = toNumber(cfg.hc_pipe_inner_diameter_mm)) != null ? _a : 12));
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
        supplyDp: ((_b = m.supplyDp) == null ? void 0 : _b.trim()) || "",
        offset: (_c = toNumber(m.offset)) != null ? _c : 0,
        flowDp: ((_d = m.flowDp) == null ? void 0 : _d.trim()) || ""
      };
      const mRuntime = {
        id: slug,
        key,
        configSignature: buildManifoldConfigSignature(normalizedManifoldCfg),
        cfg: normalizedManifoldCfg,
        rawSupply: null,
        rawSupplyTs: null,
        rawFlow: null,
        rawFlowTs: null,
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
        roomTempDp: ((_e = c.roomTempDp) == null ? void 0 : _e.trim()) || "",
        offset: (_f = toNumber(c.offset)) != null ? _f : 0,
        lengthM: (_g = toNumber(c.lengthM)) != null ? _g : 0,
        currentFlowLpm: (_h = toNumber(c.currentFlowLpm)) != null ? _h : 0,
        roomTarget: (_i = toNumber(c.roomTarget)) != null ? _i : 0
      };
      const runtime = {
        id: slug,
        manifoldKey: mKey,
        manifoldName: matchedManifold ? matchedManifold.cfg.name : rawManifoldName,
        configSignature: buildCircuitConfigSignature(normalizedCircuitCfg, matchedManifold, innerDiaMm),
        cfg: normalizedCircuitCfg,
        rawReturn: null,
        rawReturnTs: null,
        rawRoom: null,
        rawRoomTs: null,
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
    this.totalFlowDp = typeof cfg.hc_total_flow_dp === "string" ? cfg.hc_total_flow_dp.trim() : "";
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
          const divisor = resolveFlowDivisor((_j = fObj == null ? void 0 : fObj.common) == null ? void 0 : _j.unit);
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
   * Verarbeitet eingehende Änderungen und Löschungen (`state === null`) abonnierter Fremd-States aus onStateChange().
   * Behält den zuletzt bekannten Heizbetrieb bei und bündelt schnelle Updates zeitlich (300 ms Debounce).
   *
   * @param id - Vollständige ioBroker-State-ID
   * @param state - Neuer State oder null/undefined bei Löschung
   * @returns true, wenn der State zu einem überwachten Heizkreis-Sensor gehörte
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
   * Wird im regulären Poll-Zyklus (updateData) aufgerufen, um WP-Betriebszustand
   * und Vorlauftemperatur auszuwerten und stabile Heiz-Snapshots einzufrieren.
   *
   * @param modeCode - Aktueller Betriebszustand (WP_BZ_akt, 0 = Heizen)
   * @param vd1Active - Verdichter 1 aktiv (VD1out)
   * @param supplyTemp - Aktuelle Vorlauftemperatur der WP (°C)
   * @param wpReturnTemp - Aktuelle Gesamt-Rücklauftemperatur der WP (°C)
   */
  async onHeatpumpPoll(modeCode, vd1Active, supplyTemp, wpReturnTemp) {
    if (this.disposed || this.circuits.length === 0) {
      return;
    }
    this.lastSupplyTemp = supplyTemp;
    this.lastWpReturnTemp = wpReturnTemp;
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
   * @param immediate - Bei true wird ohne Debounce-Wartezeit sofort neu berechnet
   * @returns Promise, das nach Abschluss der zugehörigen Neuberechnung auflöst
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
   * @returns Promise, das nach Abschluss des aktuellen bzw. Sammel-Folgelaufs auflöst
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
   * @param id - Relative State-ID
   * @param val - Neuer State-Wert (inkl. explizitem null bei ungültigen/gelöschten Livewerten)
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
   * Prüft Qualitätskennzeichen (`q === 0` oder nicht gesetzt), Messwertalter (`ts`) und Löschungen (`state === null`).
   *
   * @param id - Fremde State-ID
   * @param state - ioBroker-State oder null/undefined bei Löschung
   * @returns true, wenn mindestens ein Sensor zugeordnet war
   */
  applyForeignValue(id, state) {
    var _a;
    let matched = false;
    const nowMs = Date.now();
    const maxAgeMs = this.getMaxSensorAgeMs();
    let val = null;
    let ts = null;
    if (state !== null && state !== void 0) {
      const qualityOk = state.q === void 0 || state.q === 0;
      const stateTs = typeof state.ts === "number" && Number.isFinite(state.ts) && state.ts > 0 ? state.ts : null;
      const isStale = stateTs !== null && nowMs - stateTs > maxAgeMs;
      if (!qualityOk) {
        this.adapter.log.debug(
          `[HeatingCircuits] Ignoring sensor '${id}' due to bad quality flag q=${String(state.q)}.`
        );
      } else if (isStale) {
        this.adapter.log.debug(
          `[HeatingCircuits] Ignoring stale sensor '${id}' (age ${Math.round((nowMs - stateTs) / 1e3)}s > ${Math.round(maxAgeMs / 1e3)}s).`
        );
      } else {
        val = toNumber(state.val);
        ts = val !== null ? stateTs != null ? stateTs : nowMs : null;
      }
    }
    const retCircuits = this.watchedReturnIds.get(id);
    if (retCircuits) {
      for (const c of retCircuits) {
        c.rawReturn = val;
        c.rawReturnTs = ts;
      }
      matched = true;
    }
    const roomCircuits = this.watchedRoomIds.get(id);
    if (roomCircuits) {
      for (const c of roomCircuits) {
        c.rawRoom = val;
        c.rawRoomTs = ts;
      }
      matched = true;
    }
    const supManifolds = this.watchedManifoldSupplyIds.get(id);
    if (supManifolds) {
      for (const m of supManifolds) {
        m.rawSupply = val;
        m.rawSupplyTs = ts;
      }
      matched = true;
    }
    const flowDivisor = (_a = this.flowDivisorById.get(id)) != null ? _a : 1;
    const normalizedFlow = val !== null ? roundTo(val / flowDivisor, 2) : null;
    const flowManifolds = this.watchedManifoldFlowIds.get(id);
    if (flowManifolds) {
      for (const m of flowManifolds) {
        m.rawFlow = normalizedFlow;
        m.rawFlowTs = normalizedFlow !== null ? ts : null;
      }
      matched = true;
    }
    if (this.totalFlowDp && id === this.totalFlowDp) {
      this.liveTotalFlowLpm = normalizedFlow;
      this.liveTotalFlowTs = normalizedFlow !== null ? ts : null;
      matched = true;
    }
    return matched;
  }
  /**
   * Liefert die effektive Live-Vorlauftemperatur für einen Heizkreis (frischer Verteiler-Fühler oder WP-Vorlauf).
   *
   * @param c - Laufzeit-Objekt des Heizkreises
   * @param nowMs - Aktueller Zeitstempel (ms)
   * @param maxAgeMs - Maximal zulässiges Messwertalter (ms)
   * @returns Effektive Vorlauftemperatur in °C oder null
   */
  getEffectiveSupplyForCircuit(c, nowMs, maxAgeMs) {
    var _a;
    if (c.manifoldKey) {
      const m = this.manifoldByKey.get(c.manifoldKey);
      if (m) {
        const freshSupply = getFreshValue(m.rawSupply, m.rawSupplyTs, nowMs, maxAgeMs);
        if (freshSupply !== null) {
          return roundTo(freshSupply + ((_a = m.cfg.offset) != null ? _a : 0), 2);
        }
      }
    }
    return this.lastSupplyTemp;
  }
  /**
   * Berechnet alle Hydraulik-, Durchlaufzeit- und Thermik-Kennzahlen getrennt für Live und Snapshot,
   * setzt ungültige/gelöschte Live-States ausdrücklich auf null und behält stabile Snapshots unberührt.
   *
   * @param isHeatingNow - Gibt an, ob gerade aktiver Heizbetrieb mit Verdichter läuft
   */
  async recalculateAndPublish(isHeatingNow) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _i, _j, _k, _l;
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
    let manifoldLiveFlowSum = 0;
    for (const m of this.manifolds) {
      const freshFlow = getFreshValue(m.rawFlow, m.rawFlowTs, now, maxAgeMs);
      if (freshFlow !== null && freshFlow > 0) {
        manifoldLiveFlowSum += freshFlow;
      }
    }
    manifoldLiveFlowSum = roundTo(manifoldLiveFlowSum, 2);
    const freshTotalFlowLpm = getFreshValue(this.liveTotalFlowLpm, this.liveTotalFlowTs, now, maxAgeMs);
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
    const maxTransitRounded = maxTransitMin > 0 ? roundTo(maxTransitMin, 1) : 0;
    this.effectiveStabilizeMin = maxTransitMin > 0 ? Math.min(60, Math.max(baseStabilizeMin, Math.ceil(maxTransitMin) + 2)) : baseStabilizeMin;
    if (isHeatingNow && this.heatingStartTs !== null) {
      this.isStableHeating = now - this.heatingStartTs >= this.effectiveStabilizeMin * 6e4;
    } else {
      this.isStableHeating = false;
    }
    const captureSnapshot = this.isStableHeating;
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
        const freshManifoldSupply = getFreshValue(m.rawSupply, m.rawSupplyTs, now, maxAgeMs);
        if (freshManifoldSupply !== null) {
          const mSup = roundTo(freshManifoldSupply + ((_f = m.cfg.offset) != null ? _f : 0), 2);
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
      const freshReturn = getFreshValue(c.rawReturn, c.rawReturnTs, now, maxAgeMs);
      const freshRoom = getFreshValue(c.rawRoom, c.rawRoomTs, now, maxAgeMs);
      const corrRet = freshReturn !== null ? roundTo(freshReturn + ((_g = c.cfg.offset) != null ? _g : 0), 2) : null;
      const liveSpread = effSupply !== null && corrRet !== null ? roundTo(effSupply - corrRet, 2) : null;
      if (captureSnapshot && corrRet !== null) {
        c.stableReturn = corrRet;
        c.stableSpread = liveSpread;
        c.stableRoom = freshRoom !== null ? roundTo(freshRoom, 2) : null;
      }
    }
    const refReturns = [];
    const stableReturnsOnly = [];
    const liveReturnsOnly = [];
    for (const c of this.circuits) {
      const freshReturn = getFreshValue(c.rawReturn, c.rawReturnTs, now, maxAgeMs);
      const liveCorr = freshReturn !== null ? roundTo(freshReturn + ((_h = c.cfg.offset) != null ? _h : 0), 2) : null;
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
    const maxReturnSpread = refReturns.length >= 2 ? roundTo(Math.max(...refReturns) - Math.min(...refReturns), 2) : 0;
    const stableAvgReturn = stableReturnsOnly.length > 0 ? roundTo(stableReturnsOnly.reduce((a, b) => a + b, 0) / stableReturnsOnly.length, 2) : null;
    const stableMaxReturnSpread = stableReturnsOnly.length >= 2 ? roundTo(Math.max(...stableReturnsOnly) - Math.min(...stableReturnsOnly), 2) : null;
    const liveAvgReturn = liveReturnsOnly.length > 0 ? roundTo(liveReturnsOnly.reduce((a, b) => a + b, 0) / liveReturnsOnly.length, 2) : null;
    const liveMaxReturnSpread = liveReturnsOnly.length >= 2 ? roundTo(Math.max(...liveReturnsOnly) - Math.min(...liveReturnsOnly), 2) : 0;
    const summary = [];
    const writes = [];
    for (const c of this.circuits) {
      const effSupply = this.getEffectiveSupplyForCircuit(c, now, maxAgeMs);
      const freshReturn = getFreshValue(c.rawReturn, c.rawReturnTs, now, maxAgeMs);
      const freshRoom = getFreshValue(c.rawRoom, c.rawRoomTs, now, maxAgeMs);
      const liveReturn = freshReturn !== null ? roundTo(freshReturn + ((_i = c.cfg.offset) != null ? _i : 0), 2) : null;
      const liveSpread = effSupply !== null && liveReturn !== null ? roundTo(effSupply - liveReturn, 2) : null;
      const liveRoom = freshRoom !== null ? roundTo(freshRoom, 2) : null;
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
        recommendation
      };
      summary.push(entry);
      const base = `${BASE_FOLDER}.${c.id}`;
      writes.push(this.publishStateIfChanged(`${base}.return_temp`, liveReturn));
      writes.push(this.publishStateIfChanged(`${base}.spread`, liveSpread));
      writes.push(this.publishStateIfChanged(`${base}.room_temp`, liveRoom));
      writes.push(this.publishStateIfChanged(`${base}.room_deviation`, roomDev));
      writes.push(this.publishStateIfChanged(`${base}.deviation_to_avg`, devToAvg));
      if (c.stableReturn !== null) {
        writes.push(this.publishStateIfChanged(`${base}.stable_return_temp`, c.stableReturn));
      }
      if (c.stableSpread !== null) {
        writes.push(this.publishStateIfChanged(`${base}.stable_spread`, c.stableSpread));
      }
      if (sharePct !== null) {
        writes.push(this.publishStateIfChanged(`${base}.hydraulic_share_pct`, sharePct));
      }
      if (recFlow !== null) {
        writes.push(this.publishStateIfChanged(`${base}.recommended_flow_lpm`, recFlow));
      }
      if (waterVolumeL !== null) {
        writes.push(this.publishStateIfChanged(`${base}.water_volume_l`, waterVolumeL));
      }
      if (transitTimeMin !== null) {
        writes.push(this.publishStateIfChanged(`${base}.transit_time_min`, transitTimeMin));
      }
      if (flowVelocityMs !== null) {
        writes.push(this.publishStateIfChanged(`${base}.flow_velocity_ms`, flowVelocityMs));
      }
      writes.push(this.publishStateIfChanged(`${base}.expected_arrival_ts`, expectedArrivalTs != null ? expectedArrivalTs : 0));
      writes.push(this.publishStateIfChanged(`${base}.status`, status));
      writes.push(this.publishStateIfChanged(`${base}.recommendation`, recommendation));
    }
    const manifoldSummaries = [];
    const seenManifoldKeys = /* @__PURE__ */ new Set();
    const usedSummaryManifoldIdsLower = new Set(this.manifolds.map((m) => m.id.toLowerCase()));
    const buildManifoldEntry = (id, key, name, mRuntime) => {
      var _a2, _b2, _c2, _d2;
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
      const freshManifoldSupply = mRuntime ? getFreshValue(mRuntime.rawSupply, mRuntime.rawSupplyTs, now, maxAgeMs) : null;
      const hasDedicated = freshManifoldSupply !== null;
      const mSupply = mRuntime && freshManifoldSupply !== null ? roundTo(freshManifoldSupply + ((_a2 = mRuntime.cfg.offset) != null ? _a2 : 0), 2) : this.lastSupplyTemp;
      const supplyDrop = hasDedicated && mSupply !== null && this.lastSupplyTemp !== null ? roundTo(mSupply - this.lastSupplyTemp, 2) : null;
      const inferredStableSupply = (() => {
        const pairs = groupCircuits.filter((e) => e.stableReturnTemp !== null && e.stableSpread !== null).map((e) => e.stableReturnTemp + e.stableSpread);
        return pairs.length > 0 ? roundTo(pairs.reduce((a, b) => a + b, 0) / pairs.length, 2) : null;
      })();
      const mStableSupply = (_c2 = (_b2 = mRuntime == null ? void 0 : mRuntime.stableSupply) != null ? _b2 : this.stableSupplyTemp) != null ? _c2 : inferredStableSupply;
      const mStableDrop = (_d2 = mRuntime == null ? void 0 : mRuntime.stableSupplyDropVsWp) != null ? _d2 : hasDedicated && mStableSupply !== null && this.stableSupplyTemp !== null ? roundTo(mStableSupply - this.stableSupplyTemp, 2) : null;
      const freshManifoldFlow = mRuntime ? getFreshValue(mRuntime.rawFlow, mRuntime.rawFlowTs, now, maxAgeMs) : null;
      const mLiveFlow = freshManifoldFlow !== null && freshManifoldFlow > 0 ? roundTo(freshManifoldFlow, 2) : null;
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
        circuitCount: groupCircuits.length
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
    writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.is_stable_heating`, this.isStableHeating));
    writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.calculated_total_flow_lpm`, calculatedTotalFlowLpm));
    writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.calculated_total_flow_lph`, calculatedTotalFlowLph));
    writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.max_transit_time_min`, maxTransitRounded));
    writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.effective_stabilize_min`, this.effectiveStabilizeMin));
    if (this.lastStableSnapshotTs > 0) {
      writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.last_stable_snapshot`, this.lastStableSnapshotTs));
    }
    writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.avg_circuit_return`, avgReturn));
    writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.max_return_spread`, maxReturnSpread));
    const hasSnapshot = stableReturnsOnly.length > 0;
    const effectiveStableSupply = (_k = this.stableSupplyTemp) != null ? _k : (() => {
      const pairs = summary.filter((e) => e.stableReturnTemp !== null && e.stableSpread !== null).map((e) => e.stableReturnTemp + e.stableSpread);
      return pairs.length > 0 ? roundTo(pairs.reduce((a, b) => a + b, 0) / pairs.length, 2) : null;
    })();
    const effectiveStableTotalFlow = (_l = this.stableTotalFlowLpm) != null ? _l : effectiveTotalFlow;
    const payload = {
      hasSnapshot,
      isStableHeating: this.isStableHeating,
      heatingStartTs: this.heatingStartTs,
      heatingElapsedMin: elapsedMin,
      effectiveStabilizeMin: this.effectiveStabilizeMin,
      maxTransitTimeMin: maxTransitRounded,
      lastStableSnapshotTs: this.lastStableSnapshotTs,
      supplyTemp: this.lastSupplyTemp,
      wpReturnTemp: this.lastWpReturnTemp,
      stableSupplyTemp: effectiveStableSupply,
      stableWpReturnTemp: this.stableWpReturnTemp,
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
      calculatedTotalFlowLpm,
      calculatedTotalFlowLph,
      manifolds: manifoldSummaries,
      circuits: summary
    };
    writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.circuits_summary_json`, JSON.stringify(payload)));
    await Promise.all(writes);
  }
  /**
   * Bewertet einen einzelnen Heizkreis (Thermik vor Hydraulik).
   *
   * @param devToAvg - Abweichung der Rücklauftemperatur zum Mittelwert (K)
   * @param spread - Spreizung ΔT des Kreises (K)
   * @param roomDev - Abweichung der Raumtemperatur zur Zieltemperatur (K)
   * @param targetSpread - Konfigurierte Ziel-Spreizung (K)
   * @param hasValidHydraulicBasis - True, wenn ein stabiler Snapshot oder aktiver stabiler Heiztakt vorliegt
   * @returns Statuscode und Klartext-Empfehlung
   */
  evaluateCircuit(devToAvg, spread, roomDev, targetSpread, hasValidHydraulicBasis) {
    if (devToAvg === null && roomDev === null) {
      return { status: "no_data", recommendation: "Warte auf Messwerte" };
    }
    if (!hasValidHydraulicBasis) {
      if (roomDev !== null) {
        if (roomDev >= 0.5) {
          return {
            status: "throttle_room_warm",
            recommendation: "Raum zu warm (Hydraulik wartet auf Heiztakt)"
          };
        }
        if (roomDev <= -0.5) {
          return { status: "open_room_cold", recommendation: "Raum zu kalt (Hydraulik wartet auf Heiztakt)" };
        }
        return { status: "waiting_cycle", recommendation: "Raum im Ziel \u2013 Hydraulik wartet auf Heiztakt" };
      }
      return { status: "waiting_cycle", recommendation: "Warte auf stabilen Heiztakt f\xFCr Hydraulik-Abgleich" };
    }
    if (roomDev !== null) {
      if (roomDev >= 0.5) {
        if (devToAvg !== null && devToAvg >= 0.5) {
          return { status: "throttle_room_warm", recommendation: "Raum zu warm & RL hoch \u2192 drosseln" };
        }
        return { status: "throttle_room_warm", recommendation: "Raum zu warm \u2192 leicht drosseln" };
      }
      if (roomDev <= -0.5) {
        if (devToAvg !== null && devToAvg <= -0.5) {
          return { status: "open_room_cold", recommendation: "Raum zu kalt & RL tief \u2192 \xF6ffnen" };
        }
        return {
          status: "check_curve_cold",
          recommendation: "Raum zu kalt trotz gutem RL \u2192 Heizkurve pr\xFCfen"
        };
      }
      if (devToAvg !== null && (devToAvg >= 1.5 || devToAvg >= 0.8 && spread !== null && spread <= 2)) {
        return {
          status: "warn_shortcircuit",
          recommendation: "Raum OK, aber Kurzschluss-Verdacht \u2192 leicht drosseln"
        };
      }
      return { status: "ok", recommendation: "Thermisch im Ziel" };
    }
    const lowSpreadLimit = Math.max(0.5, Math.min(2, targetSpread - 2));
    if (devToAvg !== null && (devToAvg >= 1 || devToAvg >= 0.5 && spread !== null && spread <= lowSpreadLimit)) {
      return { status: "throttle_shortcircuit", recommendation: "Kurzschluss / RL zu warm \u2192 drosseln" };
    }
    if (devToAvg !== null && (devToAvg <= -1 || devToAvg <= -0.5 && spread !== null && spread >= targetSpread + 2)) {
      return { status: "open_undersupplied", recommendation: "Unterversorgt / RL zu kalt \u2192 \xF6ffnen" };
    }
    return { status: "ok", recommendation: "Hydraulisch ausgeglichen" };
  }
  /**
   * Stellt den zuletzt gespeicherten stabilen Snapshot inkl. Kopf- und Verteilerdaten nach einem Neustart
   * wieder her, sofern Alter und Konfigurations-Signatur (Sensoren, Offsets, Kreislängen) noch passen.
   */
  async restorePreviousSnapshots() {
    var _a;
    try {
      const cfg = this.adapter.config;
      const maxAgeDays = Math.max(1, (_a = toNumber(cfg.hc_snapshot_max_age_days)) != null ? _a : DEFAULT_SNAPSHOT_MAX_AGE_DAYS);
      const maxAgeMs = maxAgeDays * 864e5;
      const [tsState, summaryState] = await Promise.all([
        this.adapter.getStateAsync(`${BASE_FOLDER}.last_stable_snapshot`),
        this.adapter.getStateAsync(`${BASE_FOLDER}.circuits_summary_json`)
      ]);
      const ts = toNumber(tsState == null ? void 0 : tsState.val);
      if (ts && ts > 0) {
        this.lastStableSnapshotTs = ts;
      }
      let parsedSummary = null;
      if (typeof (summaryState == null ? void 0 : summaryState.val) === "string" && summaryState.val.trim() !== "") {
        try {
          const parsed = JSON.parse(summaryState.val);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            parsedSummary = parsed;
            const prevTs = toNumber(parsed.lastStableSnapshotTs);
            if (prevTs && prevTs > 0 && this.lastStableSnapshotTs <= 0) {
              this.lastStableSnapshotTs = prevTs;
            }
          }
        } catch {
        }
      }
      if (this.lastStableSnapshotTs > 0 && Date.now() - this.lastStableSnapshotTs > maxAgeMs) {
        this.adapter.log.info(
          `[HeatingCircuits] Discarding stale snapshot older than ${maxAgeDays} day(s); waiting for next stable heating cycle.`
        );
        this.lastStableSnapshotTs = 0;
        return;
      }
      const invalidatedCircuitIds = /* @__PURE__ */ new Set();
      if (parsedSummary) {
        this.stableSupplyTemp = toNumber(parsedSummary.stableSupplyTemp);
        this.stableWpReturnTemp = toNumber(parsedSummary.stableWpReturnTemp);
        this.stableTotalFlowLpm = toNumber(parsedSummary.stableTotalFlowLpm);
        if (Array.isArray(parsedSummary.manifolds)) {
          for (const pm of parsedSummary.manifolds) {
            const mKey = normKey(pm == null ? void 0 : pm.name);
            const mRuntime = mKey ? this.manifoldByKey.get(mKey) : void 0;
            if (!mRuntime) {
              continue;
            }
            if (typeof pm.configSignature === "string" && pm.configSignature !== "" && pm.configSignature !== mRuntime.configSignature) {
              this.adapter.log.info(
                `[HeatingCircuits] Manifold '${mRuntime.cfg.name}' configuration changed; invalidating previous manifold snapshot.`
              );
              continue;
            }
            mRuntime.stableSupply = toNumber(pm.stableSupplyTemp);
            mRuntime.stableSupplyDropVsWp = toNumber(pm.stableSupplyDropVsWp);
          }
        }
        if (Array.isArray(parsedSummary.circuits)) {
          const byId = /* @__PURE__ */ new Map();
          for (const pc of parsedSummary.circuits) {
            if (pc && typeof pc.id === "string") {
              byId.set(pc.id, pc);
            }
          }
          for (const c of this.circuits) {
            const pc = byId.get(c.id);
            if (!pc) {
              continue;
            }
            if (typeof pc.configSignature === "string" && pc.configSignature !== "" && pc.configSignature !== c.configSignature) {
              invalidatedCircuitIds.add(c.id);
              this.adapter.log.info(
                `[HeatingCircuits] Circuit '${c.cfg.name || c.id}' configuration changed (sensor/offset/length); invalidating previous snapshot.`
              );
              continue;
            }
            c.stableReturn = toNumber(pc.stableReturnTemp);
            c.stableSpread = toNumber(pc.stableSpread);
            c.stableRoom = toNumber(pc.stableRoomTemp);
          }
        }
      }
      await Promise.all(
        this.circuits.map(async (c) => {
          if (invalidatedCircuitIds.has(c.id) || c.stableReturn !== null && c.stableSpread !== null) {
            return;
          }
          const base = `${BASE_FOLDER}.${c.id}`;
          const [sr, ss] = await Promise.all([
            this.adapter.getStateAsync(`${base}.stable_return_temp`),
            this.adapter.getStateAsync(`${base}.stable_spread`)
          ]);
          if (c.stableReturn === null) {
            c.stableReturn = toNumber(sr == null ? void 0 : sr.val);
          }
          if (c.stableSpread === null) {
            c.stableSpread = toNumber(ss == null ? void 0 : ss.val);
          }
        })
      );
    } catch {
    }
  }
  /**
   * Legt die globalen Datenpunkte unter Information.18_HeatingCircuits an.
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
   * @param m - Laufzeit-Objekt des Verteilers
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
   * @param c - Laufzeit-Objekt des Heizkreises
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
      { id: "recommended_flow_lpm", name: "Recommended flow rate", type: "number", role: "value", unit: "l/min" },
      { id: "water_volume_l", name: "Circuit water volume", type: "number", role: "value", unit: "l" },
      { id: "transit_time_min", name: "Estimated loop transit time", type: "number", role: "value", unit: "min" },
      { id: "flow_velocity_ms", name: "Estimated flow velocity", type: "number", role: "value", unit: "m/s" },
      { id: "expected_arrival_ts", name: "Expected thermal front arrival", type: "number", role: "value.time" },
      { id: "status", name: "Balancing status code", type: "string", role: "text" },
      { id: "recommendation", name: "Balancing recommendation", type: "string", role: "text" }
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
  HeatingCircuitManager
});
//# sourceMappingURL=heatingCircuitManager.js.map
