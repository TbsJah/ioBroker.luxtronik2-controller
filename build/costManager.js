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
var costManager_exports = {};
__export(costManager_exports, {
  getStateAgeMs: () => getStateAgeMs,
  hasGoodStateQuality: () => hasGoodStateQuality,
  isStateFresh: () => isStateFresh,
  processCostData: () => processCostData
});
module.exports = __toCommonJS(costManager_exports);
var import_logger = require("./logger");
var import_pvManager = require("./pvManager");
var import_stateMapping = require("./stateMapping");
const CATEGORIES = ["Total", "Heating", "HotWater", "Cooling"];
const COST_BUCKET_PREFIX = "hidden.cop_buckets";
const MIN_PLAUSIBLE_PRICE_EUR = -2;
const MAX_PLAUSIBLE_PRICE_EUR = 5;
const DEFAULT_EXTERNAL_PRICE_MAX_AGE_MS = 24 * 60 * 60 * 1e3;
const ensuredObjectsByAdapter = /* @__PURE__ */ new WeakSet();
const idleCacheByAdapter = /* @__PURE__ */ new WeakMap();
function hasGoodStateQuality(state) {
  return Boolean(state && (state.q === void 0 || state.q === 0));
}
function getStateAgeMs(state, nowMs = Date.now()) {
  if (!state || typeof state.ts !== "number" || !Number.isFinite(state.ts) || state.ts <= 0) {
    return null;
  }
  return Math.max(0, nowMs - state.ts);
}
function isStateFresh(state, maxAgeMs, nowMs = Date.now()) {
  if (!hasGoodStateQuality(state)) {
    return false;
  }
  if (!Number.isFinite(maxAgeMs) || maxAgeMs <= 0) {
    return true;
  }
  const ageMs = getStateAgeMs(state, nowMs);
  return ageMs === null || ageMs <= maxAgeMs;
}
function parseNumber(val, fallback) {
  if (typeof val === "number" && Number.isFinite(val)) {
    return val;
  }
  if (typeof val === "string" && val.trim() !== "") {
    const parsed = Number(val.trim().replace(",", "."));
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
}
function roundTo(val, digits = 4) {
  const factor = Math.pow(10, digits);
  return Math.round(val * factor) / factor;
}
function getLocalDateStr(date = /* @__PURE__ */ new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
function getExternalPriceMaxAgeMs(cfg) {
  if (cfg.cop_price_max_age_hours === void 0 || cfg.cop_price_max_age_hours === null || cfg.cop_price_max_age_hours === "") {
    return DEFAULT_EXTERNAL_PRICE_MAX_AGE_MS;
  }
  const hours = parseNumber(cfg.cop_price_max_age_hours, 24);
  if (hours <= 0) {
    return 0;
  }
  return Math.round(hours * 36e5);
}
async function readStateNumber(adapter, id) {
  const st = await adapter.getStateAsync(id);
  if (!st || !hasGoodStateQuality(st) || st.val === null || st.val === void 0 || st.val === "") {
    return null;
  }
  const num = parseNumber(st.val, NaN);
  return Number.isFinite(num) ? num : null;
}
function isTargetStateAvailable(adapter, dp) {
  if (!dp) {
    return false;
  }
  if (!adapter.createdStates || adapter.createdStates.size === 0) {
    return true;
  }
  return adapter.createdStates.has(dp);
}
async function ensureCostBucketObjects(adapter) {
  if (ensuredObjectsByAdapter.has(adapter)) {
    return;
  }
  await adapter.setObjectNotExistsAsync("hidden", {
    type: "folder",
    common: { name: "Hidden System Data" },
    native: {}
  });
  await adapter.setObjectNotExistsAsync(COST_BUCKET_PREFIX, {
    type: "folder",
    common: { name: "COP Data Buckets" },
    native: {}
  });
  const objectOps = [
    adapter.setObjectNotExistsAsync(`${COST_BUCKET_PREFIX}.cost_last_date`, {
      type: "state",
      common: { name: "Last cost rollover date", type: "string", role: "text", read: true, write: false },
      native: {}
    })
  ];
  for (const cat of CATEGORIES) {
    const numericIds = [
      `${cat}_cost_absolute`,
      `${cat}_cost_last_power`,
      `${cat}_cost_last_thermal`,
      `${cat}_cost_start_today`,
      `${cat}_cost_start_month`,
      `${cat}_cost_start_year`,
      `${cat}_cost_power_start_today`,
      `${cat}_cost_power_start_month`,
      `${cat}_cost_power_start_year`,
      `${cat}_cost_thermal_start_today`,
      `${cat}_cost_thermal_start_month`,
      `${cat}_cost_thermal_start_year`
    ];
    for (const suffix of numericIds) {
      objectOps.push(
        adapter.setObjectNotExistsAsync(`${COST_BUCKET_PREFIX}.${suffix}`, {
          type: "state",
          common: { name: suffix, type: "number", role: "value", read: true, write: false },
          native: {}
        })
      );
    }
    objectOps.push(
      adapter.setObjectNotExistsAsync(`${COST_BUCKET_PREFIX}.${cat}_cost_history_7d`, {
        type: "state",
        common: { name: `${cat} 7d cost history`, type: "string", role: "json", read: true, write: false },
        native: {}
      })
    );
  }
  await Promise.all(objectOps);
  ensuredObjectsByAdapter.add(adapter);
}
async function resolveCurrentPricing(adapter) {
  var _a;
  const cfg = adapter.config;
  const source = cfg.cop_price_source === "external" ? "external" : "fixed";
  const fixedPriceEur = Math.max(0, parseNumber(cfg.cop_price_fixed_eur, 0.32));
  const feedInTariffEur = Math.max(0, parseNumber(cfg.cop_pv_feed_in_tariff_eur, 0.082));
  const pvTariffActive = cfg.cop_pv_use_feed_in_tariff === true;
  let gridPriceEur = fixedPriceEur;
  let usedFallbackPrice = false;
  if (source === "external") {
    const oid = typeof cfg.cop_price_oid === "string" ? cfg.cop_price_oid.trim() : "";
    const maxPriceAgeMs = getExternalPriceMaxAgeMs(cfg);
    if (oid) {
      try {
        const st = await adapter.getForeignStateAsync(oid);
        if (!st || !hasGoodStateQuality(st)) {
          usedFallbackPrice = true;
          (0, import_logger.writeLog)(
            `[Cost] Ignoring external tariff '${oid}' due to missing state or bad quality flag (q=${String(st == null ? void 0 : st.q)}). Using fixed fallback price.`,
            "warn",
            adapter
          );
        } else if (!isStateFresh(st, maxPriceAgeMs)) {
          usedFallbackPrice = true;
          const ageMin = Math.round(((_a = getStateAgeMs(st)) != null ? _a : 0) / 6e4);
          (0, import_logger.writeLog)(
            `[Cost] Ignoring stale external tariff '${oid}' (age ${ageMin} min > ${Math.round(maxPriceAgeMs / 6e4)} min). Using fixed fallback price.`,
            "warn",
            adapter
          );
        } else {
          const raw = parseNumber(st.val, NaN);
          const unit = cfg.cop_price_unit === "ct" ? "ct" : "eur";
          const normalizedEur = unit === "ct" ? raw / 100 : raw;
          if (Number.isFinite(normalizedEur) && normalizedEur >= MIN_PLAUSIBLE_PRICE_EUR && normalizedEur <= MAX_PLAUSIBLE_PRICE_EUR) {
            gridPriceEur = normalizedEur;
          } else {
            usedFallbackPrice = true;
          }
        }
      } catch {
        usedFallbackPrice = true;
      }
    } else {
      usedFallbackPrice = true;
    }
  }
  let currentPvShare = 0;
  let pvShareStatus = "inactive";
  let usedFallbackPvShare = false;
  if (pvTariffActive) {
    const pvSnap = (0, import_pvManager.getPvStatusSnapshot)(adapter);
    if (pvSnap.enabled && pvSnap.sensors.mandatoryFresh) {
      if (pvSnap.surplus.netGridW >= 0) {
        currentPvShare = 1;
        pvShareStatus = "measured";
      } else if (pvSnap.sensors.wpConfigured && pvSnap.surplus.wpPowerW > 50) {
        const gridImportW = Math.abs(pvSnap.surplus.netGridW);
        const gridShare = Math.min(1, gridImportW / pvSnap.surplus.wpPowerW);
        currentPvShare = roundTo(Math.max(0, 1 - gridShare), 3);
        pvShareStatus = "measured";
      } else {
        currentPvShare = 0;
        pvShareStatus = "unknown_fallback";
        usedFallbackPvShare = true;
        if ((0, import_pvManager.isPvBoostActive)(adapter)) {
          (0, import_logger.writeLog)(
            "[Cost] PV coverage unknown during active PV boost (grid import present without valid WP power measurement). Falling back to grid tariff (currentPvShare=0).",
            "debug",
            adapter
          );
        }
      }
    } else {
      currentPvShare = 0;
      pvShareStatus = "unknown_fallback";
      usedFallbackPvShare = true;
      if ((0, import_pvManager.isPvBoostActive)(adapter)) {
        (0, import_logger.writeLog)(
          "[Cost] PV coverage unknown during active PV boost (PV sensors missing or stale). Falling back to grid tariff (currentPvShare=0).",
          "debug",
          adapter
        );
      }
    }
  }
  const effectivePriceEur = pvTariffActive ? currentPvShare * feedInTariffEur + (1 - currentPvShare) * gridPriceEur : gridPriceEur;
  return {
    source,
    gridPriceEurPerKwh: roundTo(gridPriceEur, 4),
    feedInTariffEurPerKwh: roundTo(feedInTariffEur, 4),
    pvTariffActive,
    currentPvShare: roundTo(currentPvShare, 3),
    pvShareStatus,
    usedFallbackPvShare,
    effectivePriceEurPerKwh: roundTo(effectivePriceEur, 4),
    usedFallbackPrice
  };
}
function buildMetrics(costEur, powerKwh, thermalKwh) {
  const safeCost = roundTo(costEur, 2);
  const safePower = Math.max(0, roundTo(powerKwh, 2));
  const safeThermal = Math.max(0, roundTo(thermalKwh, 2));
  return {
    costEur: safeCost,
    powerKwh: safePower,
    thermalKwh: safeThermal,
    heatCostCtPerKwh: safeThermal > 0.05 ? roundTo(costEur / safeThermal * 100, 2) : null,
    avgElecPriceCtPerKwh: safePower > 0.01 ? roundTo(costEur / safePower * 100, 2) : null
  };
}
function parseHistory(raw) {
  if (!raw || typeof raw.val !== "string" || raw.val.trim() === "") {
    return [];
  }
  try {
    const parsed = JSON.parse(raw.val);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(
      (e) => Boolean(e) && typeof e === "object" && typeof e.date === "string" && typeof e.cost === "number" && Number.isFinite(e.cost) && typeof e.power === "number" && Number.isFinite(e.power) && typeof e.thermal === "number" && Number.isFinite(e.thermal)
    );
  } catch {
    return [];
  }
}
async function executeAtomicCostWrites(adapter, plannedWrites) {
  const appliedWrites = [];
  const dataWrites = plannedWrites.filter((w) => w.phase === "data" && w.prevVal !== w.nextVal);
  const refWrites = plannedWrites.filter((w) => w.phase === "reference" && w.prevVal !== w.nextVal);
  try {
    for (const write of dataWrites) {
      await adapter.setState(write.id, { val: write.nextVal, ack: true });
      appliedWrites.push({ id: write.id, prevVal: write.prevVal });
    }
    for (const write of refWrites) {
      await adapter.setState(write.id, { val: write.nextVal, ack: true });
      appliedWrites.push({ id: write.id, prevVal: write.prevVal });
    }
  } catch (err) {
    for (let i = appliedWrites.length - 1; i >= 0; i--) {
      const entry = appliedWrites[i];
      try {
        await adapter.setState(entry.id, { val: entry.prevVal, ack: true });
      } catch (rbErr) {
        const rbMsg = rbErr instanceof Error ? rbErr.message : String(rbErr);
        (0, import_logger.writeLog)(`[Cost] Rollback failed for state '${entry.id}': ${rbMsg}`, "error", adapter);
      }
    }
    throw err;
  }
}
async function processCostData(adapter) {
  var _a, _b, _c, _d, _e, _f, _g;
  const cfg = adapter.config;
  if (cfg.cop_calculation_active !== true || cfg.cop_cost_active !== true) {
    return;
  }
  try {
    await ensureCostBucketObjects(adapter);
    const pricing = await resolveCurrentPricing(adapter);
    const now = /* @__PURE__ */ new Date();
    const todayStr = getLocalDateStr(now);
    const cutoff7dStr = getLocalDateStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6));
    const [lastDateState, ...absValues] = await Promise.all([
      adapter.getStateAsync(`${COST_BUCKET_PREFIX}.cost_last_date`),
      ...CATEGORIES.flatMap((cat) => [
        readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_power_absolute`),
        readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_thermal_absolute`)
      ])
    ]);
    const lastDateStr = typeof (lastDateState == null ? void 0 : lastDateState.val) === "string" ? lastDateState.val.trim() : "";
    const absByCategory = {};
    for (let i = 0; i < CATEGORIES.length; i++) {
      const cat = CATEGORIES[i];
      absByCategory[cat] = {
        power: absValues[i * 2],
        thermal: absValues[i * 2 + 1]
      };
    }
    const pricingKey = `${pricing.source}|${pricing.gridPriceEurPerKwh}|${pricing.feedInTariffEurPerKwh}|${pricing.pvTariffActive}|${pricing.currentPvShare}|${pricing.pvShareStatus}|${pricing.effectivePriceEurPerKwh}|${pricing.usedFallbackPrice}`;
    const metersKey = CATEGORIES.map(
      (c) => {
        var _a2, _b2;
        return `${(_a2 = absByCategory[c].power) != null ? _a2 : "null"}:${(_b2 = absByCategory[c].thermal) != null ? _b2 : "null"}`;
      }
    ).join("|");
    const prevCache = idleCacheByAdapter.get(adapter);
    if (prevCache && lastDateStr === todayStr && prevCache.lastDateStr === todayStr && prevCache.pricingKey === pricingKey && prevCache.metersKey === metersKey) {
      return;
    }
    const isNewDay = Boolean(lastDateStr) && lastDateStr !== todayStr;
    const isNewMonth = isNewDay && lastDateStr.slice(0, 7) !== todayStr.slice(0, 7);
    const isNewYear = isNewDay && lastDateStr.slice(0, 4) !== todayStr.slice(0, 4);
    const categoryResults = {};
    const plannedWrites = [];
    for (const cat of CATEGORIES) {
      const [
        prevPower,
        prevThermal,
        prevCost,
        startCostToday,
        startCostMonth,
        startCostYear,
        startPowerToday,
        startPowerMonth,
        startPowerYear,
        startThermalToday,
        startThermalMonth,
        startThermalYear,
        historyState
      ] = await Promise.all([
        readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_cost_last_power`),
        readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_cost_last_thermal`),
        readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_cost_absolute`),
        readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_cost_start_today`),
        readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_cost_start_month`),
        readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_cost_start_year`),
        readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_cost_power_start_today`),
        readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_cost_power_start_month`),
        readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_cost_power_start_year`),
        readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_cost_thermal_start_today`),
        readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_cost_thermal_start_month`),
        readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_cost_thermal_start_year`),
        adapter.getStateAsync(`${COST_BUCKET_PREFIX}.${cat}_cost_history_7d`)
      ]);
      const rawPower = absByCategory[cat].power;
      const rawThermal = absByCategory[cat].thermal;
      const baseCost = prevCost != null ? prevCost : 0;
      const deltaPower = rawPower !== null && prevPower !== null && rawPower > prevPower ? rawPower - prevPower : 0;
      const deltaCost = deltaPower * pricing.effectivePriceEurPerKwh;
      const nextCost = roundTo(baseCost + deltaCost, 6);
      const effectivePower = (_a = rawPower != null ? rawPower : prevPower) != null ? _a : 0;
      const effectiveThermal = (_b = rawThermal != null ? rawThermal : prevThermal) != null ? _b : 0;
      let cStartToday = startCostToday != null ? startCostToday : nextCost;
      let cStartMonth = startCostMonth != null ? startCostMonth : nextCost;
      let cStartYear = startCostYear != null ? startCostYear : nextCost;
      let pStartToday = startPowerToday != null ? startPowerToday : effectivePower;
      let pStartMonth = startPowerMonth != null ? startPowerMonth : effectivePower;
      let pStartYear = startPowerYear != null ? startPowerYear : effectivePower;
      let tStartToday = startThermalToday != null ? startThermalToday : effectiveThermal;
      let tStartMonth = startThermalMonth != null ? startThermalMonth : effectiveThermal;
      let tStartYear = startThermalYear != null ? startThermalYear : effectiveThermal;
      const prevHistoryStr = typeof (historyState == null ? void 0 : historyState.val) === "string" ? historyState.val : "";
      let history = parseHistory(historyState);
      let historyChanged = false;
      if (!lastDateStr) {
        history = [{ date: todayStr, cost: nextCost, power: effectivePower, thermal: effectiveThermal }];
        historyChanged = true;
      } else if (isNewDay) {
        cStartToday = baseCost;
        pStartToday = prevPower != null ? prevPower : effectivePower;
        tStartToday = prevThermal != null ? prevThermal : effectiveThermal;
        if (isNewMonth) {
          cStartMonth = baseCost;
          pStartMonth = prevPower != null ? prevPower : effectivePower;
          tStartMonth = prevThermal != null ? prevThermal : effectiveThermal;
        }
        if (isNewYear) {
          cStartYear = baseCost;
          pStartYear = prevPower != null ? prevPower : effectivePower;
          tStartYear = prevThermal != null ? prevThermal : effectiveThermal;
        }
        if (history.length === 0 || history[history.length - 1].date !== todayStr) {
          history.push({
            date: todayStr,
            cost: cStartToday,
            power: pStartToday,
            thermal: tStartToday
          });
          historyChanged = true;
        }
      }
      const recentHistory = history.filter((e) => e.date >= cutoff7dStr);
      const trimmedHistory = recentHistory.length > 7 ? recentHistory.slice(recentHistory.length - 7) : recentHistory;
      if (trimmedHistory.length !== history.length) {
        history = trimmedHistory;
        historyChanged = true;
      }
      if (history.length === 0) {
        history = [{ date: todayStr, cost: cStartToday, power: pStartToday, thermal: tStartToday }];
        historyChanged = true;
      }
      plannedWrites.push(
        {
          id: `${COST_BUCKET_PREFIX}.${cat}_cost_absolute`,
          prevVal: prevCost,
          nextVal: nextCost,
          phase: "data"
        },
        {
          id: `${COST_BUCKET_PREFIX}.${cat}_cost_start_today`,
          prevVal: startCostToday,
          nextVal: cStartToday,
          phase: "data"
        },
        {
          id: `${COST_BUCKET_PREFIX}.${cat}_cost_start_month`,
          prevVal: startCostMonth,
          nextVal: cStartMonth,
          phase: "data"
        },
        {
          id: `${COST_BUCKET_PREFIX}.${cat}_cost_start_year`,
          prevVal: startCostYear,
          nextVal: cStartYear,
          phase: "data"
        },
        {
          id: `${COST_BUCKET_PREFIX}.${cat}_cost_power_start_today`,
          prevVal: startPowerToday,
          nextVal: pStartToday,
          phase: "data"
        },
        {
          id: `${COST_BUCKET_PREFIX}.${cat}_cost_power_start_month`,
          prevVal: startPowerMonth,
          nextVal: pStartMonth,
          phase: "data"
        },
        {
          id: `${COST_BUCKET_PREFIX}.${cat}_cost_power_start_year`,
          prevVal: startPowerYear,
          nextVal: pStartYear,
          phase: "data"
        },
        {
          id: `${COST_BUCKET_PREFIX}.${cat}_cost_thermal_start_today`,
          prevVal: startThermalToday,
          nextVal: tStartToday,
          phase: "data"
        },
        {
          id: `${COST_BUCKET_PREFIX}.${cat}_cost_thermal_start_month`,
          prevVal: startThermalMonth,
          nextVal: tStartMonth,
          phase: "data"
        },
        {
          id: `${COST_BUCKET_PREFIX}.${cat}_cost_thermal_start_year`,
          prevVal: startThermalYear,
          nextVal: tStartYear,
          phase: "data"
        }
      );
      if (historyChanged) {
        plannedWrites.push({
          id: `${COST_BUCKET_PREFIX}.${cat}_cost_history_7d`,
          prevVal: prevHistoryStr,
          nextVal: JSON.stringify(history),
          phase: "data"
        });
      }
      if (rawPower !== null) {
        plannedWrites.push({
          id: `${COST_BUCKET_PREFIX}.${cat}_cost_last_power`,
          prevVal: prevPower,
          nextVal: rawPower,
          phase: "reference"
        });
      }
      if (rawThermal !== null) {
        plannedWrites.push({
          id: `${COST_BUCKET_PREFIX}.${cat}_cost_last_thermal`,
          prevVal: prevThermal,
          nextVal: rawThermal,
          phase: "reference"
        });
      }
      const oldest7d = (_c = history[0]) != null ? _c : { cost: cStartToday, power: pStartToday, thermal: tStartToday };
      categoryResults[cat] = {
        today: buildMetrics(
          nextCost - cStartToday,
          effectivePower - pStartToday,
          effectiveThermal - tStartToday
        ),
        "7d": buildMetrics(
          nextCost - oldest7d.cost,
          effectivePower - oldest7d.power,
          effectiveThermal - oldest7d.thermal
        ),
        month: buildMetrics(
          nextCost - cStartMonth,
          effectivePower - pStartMonth,
          effectiveThermal - tStartMonth
        ),
        year: buildMetrics(nextCost - cStartYear, effectivePower - pStartYear, effectiveThermal - tStartYear)
      };
    }
    if (!lastDateStr || isNewDay) {
      plannedWrites.push({
        id: `${COST_BUCKET_PREFIX}.cost_last_date`,
        prevVal: lastDateStr,
        nextVal: todayStr,
        phase: "reference"
      });
    }
    const summary = {
      enabled: true,
      updatedAt: Date.now(),
      currency: "\u20AC",
      pricing,
      categories: categoryResults
    };
    const dpCostToday = (0, import_stateMapping.getDpPath)("cost_total_today");
    const dpCostMonth = (0, import_stateMapping.getDpPath)("cost_total_month");
    const dpCostYear = (0, import_stateMapping.getDpPath)("cost_total_year");
    const dpHeatToday = (0, import_stateMapping.getDpPath)("heat_cost_per_kwh_today");
    const dpHeatMonth = (0, import_stateMapping.getDpPath)("heat_cost_per_kwh_month");
    const dpSummary = (0, import_stateMapping.getDpPath)("cost_summary_json");
    const outputSpecs = [
      { dp: dpCostToday, nextVal: categoryResults.Total.today.costEur },
      { dp: dpCostMonth, nextVal: categoryResults.Total.month.costEur },
      { dp: dpCostYear, nextVal: categoryResults.Total.year.costEur },
      { dp: dpHeatToday, nextVal: (_d = categoryResults.Total.today.heatCostCtPerKwh) != null ? _d : 0 },
      { dp: dpHeatMonth, nextVal: (_e = categoryResults.Total.month.heatCostCtPerKwh) != null ? _e : 0 },
      { dp: dpSummary, nextVal: JSON.stringify(summary) }
    ];
    const activeOutputs = outputSpecs.filter(
      (o) => isTargetStateAvailable(adapter, o.dp)
    );
    const prevOutputStates = await Promise.all(activeOutputs.map((o) => adapter.getStateAsync(o.dp)));
    for (let i = 0; i < activeOutputs.length; i++) {
      plannedWrites.push({
        id: activeOutputs[i].dp,
        prevVal: (_g = (_f = prevOutputStates[i]) == null ? void 0 : _f.val) != null ? _g : null,
        nextVal: activeOutputs[i].nextVal,
        phase: "data"
      });
    }
    await executeAtomicCostWrites(adapter, plannedWrites);
    idleCacheByAdapter.set(adapter, {
      lastDateStr: todayStr,
      pricingKey,
      metersKey
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`[Cost] Error processing time-weighted energy costs: ${msg}`, "error", adapter);
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  getStateAgeMs,
  hasGoodStateQuality,
  isStateFresh,
  processCostData
});
//# sourceMappingURL=costManager.js.map
