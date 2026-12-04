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
  processCostData: () => processCostData
});
module.exports = __toCommonJS(costManager_exports);
var import_logger = require("./logger");
var import_pvManager = require("./pvManager");
var import_stateMapping = require("./stateMapping");
const CATEGORIES = ["Total", "Heating", "HotWater", "Cooling"];
const COST_BUCKET_PREFIX = "hidden.cop_buckets";
const ensuredObjectsByAdapter = /* @__PURE__ */ new WeakSet();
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
async function readStateNumber(adapter, id) {
  const st = await adapter.getStateAsync(id);
  if (!st || st.val === null || st.val === void 0 || st.val === "") {
    return null;
  }
  const num = parseNumber(st.val, NaN);
  return Number.isFinite(num) ? num : null;
}
async function ensureCostBucketObjects(adapter) {
  if (ensuredObjectsByAdapter.has(adapter)) {
    return;
  }
  await adapter.setObjectNotExistsAsync("hidden", {
    type: "folder",
    common: { name: "Internal persistent adapter state" },
    native: {}
  });
  await adapter.setObjectNotExistsAsync(COST_BUCKET_PREFIX, {
    type: "channel",
    common: { name: "COP & Cost buckets" },
    native: {}
  });
  await adapter.setObjectNotExistsAsync(`${COST_BUCKET_PREFIX}.cost_last_date`, {
    type: "state",
    common: { name: "Last cost rollover date", type: "string", role: "text", read: true, write: false },
    native: {}
  });
  for (const cat of CATEGORIES) {
    const numericIds = [
      `${cat}_cost_absolute`,
      `${cat}_cost_last_power`,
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
      await adapter.setObjectNotExistsAsync(`${COST_BUCKET_PREFIX}.${suffix}`, {
        type: "state",
        common: { name: suffix, type: "number", role: "value", read: true, write: false },
        native: {}
      });
    }
    await adapter.setObjectNotExistsAsync(`${COST_BUCKET_PREFIX}.${cat}_cost_history_7d`, {
      type: "state",
      common: { name: `${cat} 7d cost history`, type: "string", role: "json", read: true, write: false },
      native: {}
    });
  }
  ensuredObjectsByAdapter.add(adapter);
}
async function resolveCurrentPricing(adapter) {
  const cfg = adapter.config;
  const source = cfg.cop_price_source === "external" ? "external" : "fixed";
  const fixedPriceEur = Math.max(0, parseNumber(cfg.cop_price_fixed_eur, 0.32));
  const feedInTariffEur = Math.max(0, parseNumber(cfg.cop_pv_feed_in_tariff_eur, 0.082));
  const pvTariffActive = cfg.cop_pv_use_feed_in_tariff === true;
  let gridPriceEur = fixedPriceEur;
  let usedFallbackPrice = false;
  if (source === "external") {
    const oid = typeof cfg.cop_price_oid === "string" ? cfg.cop_price_oid.trim() : "";
    if (oid) {
      try {
        const st = await adapter.getForeignStateAsync(oid);
        const raw = parseNumber(st == null ? void 0 : st.val, NaN);
        if (Number.isFinite(raw) && raw >= -2 && raw <= 500) {
          const unit = cfg.cop_price_unit === "ct" ? "ct" : "eur";
          const normalizedEur = unit === "ct" ? raw / 100 : raw;
          gridPriceEur = Math.max(0, normalizedEur);
        } else {
          usedFallbackPrice = true;
        }
      } catch {
        usedFallbackPrice = true;
      }
    } else {
      usedFallbackPrice = true;
    }
  }
  let currentPvShare = 0;
  if (pvTariffActive) {
    const pvSnap = (0, import_pvManager.getPvStatusSnapshot)(adapter);
    if (pvSnap.enabled && pvSnap.sensors.mandatoryFresh) {
      if (pvSnap.surplus.netGridW >= 0) {
        currentPvShare = 1;
      } else if (pvSnap.sensors.wpConfigured && pvSnap.surplus.wpPowerW > 50) {
        const gridImportW = Math.abs(pvSnap.surplus.netGridW);
        const gridShare = Math.min(1, gridImportW / pvSnap.surplus.wpPowerW);
        currentPvShare = roundTo(Math.max(0, 1 - gridShare), 3);
      } else if ((0, import_pvManager.isPvBoostActive)(adapter)) {
        currentPvShare = 1;
      }
    } else if ((0, import_pvManager.isPvBoostActive)(adapter)) {
      currentPvShare = 1;
    }
  }
  const effectivePriceEur = pvTariffActive ? currentPvShare * feedInTariffEur + (1 - currentPvShare) * gridPriceEur : gridPriceEur;
  return {
    source,
    gridPriceEurPerKwh: roundTo(gridPriceEur, 4),
    feedInTariffEurPerKwh: roundTo(feedInTariffEur, 4),
    pvTariffActive,
    currentPvShare: roundTo(currentPvShare, 3),
    effectivePriceEurPerKwh: roundTo(effectivePriceEur, 4),
    usedFallbackPrice
  };
}
function buildMetrics(costEur, powerKwh, thermalKwh) {
  const safeCost = Math.max(0, roundTo(costEur, 2));
  const safePower = Math.max(0, roundTo(powerKwh, 2));
  const safeThermal = Math.max(0, roundTo(thermalKwh, 2));
  return {
    costEur: safeCost,
    powerKwh: safePower,
    thermalKwh: safeThermal,
    heatCostCtPerKwh: safeThermal > 0.05 ? roundTo(Math.max(0, costEur) / safeThermal * 100, 2) : null,
    avgElecPriceCtPerKwh: safePower > 0.01 ? roundTo(Math.max(0, costEur) / safePower * 100, 2) : null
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
async function processCostData(adapter) {
  var _a, _b, _c;
  const cfg = adapter.config;
  if (cfg.cop_calculation_active !== true || cfg.cop_cost_active !== true) {
    return;
  }
  try {
    await ensureCostBucketObjects(adapter);
    const pricing = await resolveCurrentPricing(adapter);
    const now = /* @__PURE__ */ new Date();
    const todayStr = getLocalDateStr(now);
    const lastDateState = await adapter.getStateAsync(`${COST_BUCKET_PREFIX}.cost_last_date`);
    const lastDateStr = typeof (lastDateState == null ? void 0 : lastDateState.val) === "string" ? lastDateState.val.trim() : "";
    const isNewDay = Boolean(lastDateStr) && lastDateStr !== todayStr;
    const isNewMonth = isNewDay && lastDateStr.slice(0, 7) !== todayStr.slice(0, 7);
    const isNewYear = isNewDay && lastDateStr.slice(0, 4) !== todayStr.slice(0, 4);
    const categoryResults = {};
    for (const cat of CATEGORIES) {
      const [
        absPower,
        absThermal,
        prevPower,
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
        readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_power_absolute`),
        readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_thermal_absolute`),
        readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_cost_last_power`),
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
      const curPower = absPower != null ? absPower : 0;
      const curThermal = absThermal != null ? absThermal : 0;
      const baseCost = prevCost != null ? prevCost : 0;
      const deltaPower = prevPower !== null && curPower > prevPower ? curPower - prevPower : 0;
      const deltaCost = deltaPower * pricing.effectivePriceEurPerKwh;
      const nextCost = roundTo(baseCost + deltaCost, 6);
      let cStartToday = startCostToday != null ? startCostToday : nextCost;
      let cStartMonth = startCostMonth != null ? startCostMonth : nextCost;
      let cStartYear = startCostYear != null ? startCostYear : nextCost;
      let pStartToday = startPowerToday != null ? startPowerToday : curPower;
      let pStartMonth = startPowerMonth != null ? startPowerMonth : curPower;
      let pStartYear = startPowerYear != null ? startPowerYear : curPower;
      let tStartToday = startThermalToday != null ? startThermalToday : curThermal;
      let tStartMonth = startThermalMonth != null ? startThermalMonth : curThermal;
      let tStartYear = startThermalYear != null ? startThermalYear : curThermal;
      let history = parseHistory(historyState);
      let historyChanged = false;
      if (!lastDateStr) {
        history = [{ date: todayStr, cost: nextCost, power: curPower, thermal: curThermal }];
        historyChanged = true;
      } else if (isNewDay) {
        cStartToday = baseCost;
        pStartToday = prevPower != null ? prevPower : curPower;
        tStartToday = curThermal;
        if (isNewMonth) {
          cStartMonth = baseCost;
          pStartMonth = prevPower != null ? prevPower : curPower;
          tStartMonth = curThermal;
        }
        if (isNewYear) {
          cStartYear = baseCost;
          pStartYear = prevPower != null ? prevPower : curPower;
          tStartYear = curThermal;
        }
        history.push({
          date: todayStr,
          cost: cStartToday,
          power: pStartToday,
          thermal: tStartToday
        });
        if (history.length > 7) {
          history = history.slice(history.length - 7);
        }
        historyChanged = true;
      } else if (history.length === 0) {
        history = [{ date: todayStr, cost: cStartToday, power: pStartToday, thermal: tStartToday }];
        historyChanged = true;
      }
      await Promise.all([
        adapter.setStateChangedAsync(`${COST_BUCKET_PREFIX}.${cat}_cost_absolute`, {
          val: nextCost,
          ack: true
        }),
        adapter.setStateChangedAsync(`${COST_BUCKET_PREFIX}.${cat}_cost_last_power`, {
          val: curPower,
          ack: true
        }),
        adapter.setStateChangedAsync(`${COST_BUCKET_PREFIX}.${cat}_cost_start_today`, {
          val: cStartToday,
          ack: true
        }),
        adapter.setStateChangedAsync(`${COST_BUCKET_PREFIX}.${cat}_cost_start_month`, {
          val: cStartMonth,
          ack: true
        }),
        adapter.setStateChangedAsync(`${COST_BUCKET_PREFIX}.${cat}_cost_start_year`, {
          val: cStartYear,
          ack: true
        }),
        adapter.setStateChangedAsync(`${COST_BUCKET_PREFIX}.${cat}_cost_power_start_today`, {
          val: pStartToday,
          ack: true
        }),
        adapter.setStateChangedAsync(`${COST_BUCKET_PREFIX}.${cat}_cost_power_start_month`, {
          val: pStartMonth,
          ack: true
        }),
        adapter.setStateChangedAsync(`${COST_BUCKET_PREFIX}.${cat}_cost_power_start_year`, {
          val: pStartYear,
          ack: true
        }),
        adapter.setStateChangedAsync(`${COST_BUCKET_PREFIX}.${cat}_cost_thermal_start_today`, {
          val: tStartToday,
          ack: true
        }),
        adapter.setStateChangedAsync(`${COST_BUCKET_PREFIX}.${cat}_cost_thermal_start_month`, {
          val: tStartMonth,
          ack: true
        }),
        adapter.setStateChangedAsync(`${COST_BUCKET_PREFIX}.${cat}_cost_thermal_start_year`, {
          val: tStartYear,
          ack: true
        }),
        ...historyChanged ? [
          adapter.setStateChangedAsync(`${COST_BUCKET_PREFIX}.${cat}_cost_history_7d`, {
            val: JSON.stringify(history),
            ack: true
          })
        ] : []
      ]);
      const oldest7d = (_a = history[0]) != null ? _a : { cost: cStartToday, power: pStartToday, thermal: tStartToday };
      categoryResults[cat] = {
        today: buildMetrics(nextCost - cStartToday, curPower - pStartToday, curThermal - tStartToday),
        "7d": buildMetrics(nextCost - oldest7d.cost, curPower - oldest7d.power, curThermal - oldest7d.thermal),
        month: buildMetrics(nextCost - cStartMonth, curPower - pStartMonth, curThermal - tStartMonth),
        year: buildMetrics(nextCost - cStartYear, curPower - pStartYear, curThermal - tStartYear)
      };
    }
    if (!lastDateStr || isNewDay) {
      await adapter.setStateChangedAsync(`${COST_BUCKET_PREFIX}.cost_last_date`, { val: todayStr, ack: true });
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
    const writes = [];
    if (dpCostToday) {
      writes.push(
        adapter.setStateChangedAsync(dpCostToday, { val: categoryResults.Total.today.costEur, ack: true })
      );
    }
    if (dpCostMonth) {
      writes.push(
        adapter.setStateChangedAsync(dpCostMonth, { val: categoryResults.Total.month.costEur, ack: true })
      );
    }
    if (dpCostYear) {
      writes.push(
        adapter.setStateChangedAsync(dpCostYear, { val: categoryResults.Total.year.costEur, ack: true })
      );
    }
    if (dpHeatToday) {
      writes.push(
        adapter.setStateChangedAsync(dpHeatToday, {
          val: (_b = categoryResults.Total.today.heatCostCtPerKwh) != null ? _b : 0,
          ack: true
        })
      );
    }
    if (dpHeatMonth) {
      writes.push(
        adapter.setStateChangedAsync(dpHeatMonth, {
          val: (_c = categoryResults.Total.month.heatCostCtPerKwh) != null ? _c : 0,
          ack: true
        })
      );
    }
    if (dpSummary) {
      writes.push(adapter.setStateChangedAsync(dpSummary, { val: JSON.stringify(summary), ack: true }));
    }
    await Promise.all(writes);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`[Cost] Error processing time-weighted energy costs: ${msg}`, "error", adapter);
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  processCostData
});
//# sourceMappingURL=costManager.js.map
