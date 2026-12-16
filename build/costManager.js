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
  COST_PENDING_TX_JOURNAL_ID: () => COST_PENDING_TX_JOURNAL_ID,
  COST_TRACKING_SINCE_ID: () => COST_TRACKING_SINCE_ID,
  getStateAgeMs: () => getStateAgeMs,
  hasConfirmedState: () => hasConfirmedState,
  hasGoodStateQuality: () => hasGoodStateQuality,
  isStateConfirmedAndFresh: () => isStateConfirmedAndFresh,
  isStateFresh: () => isStateFresh,
  processCostData: () => processCostData
});
module.exports = __toCommonJS(costManager_exports);
var import_logger = require("./logger");
var import_pvManager = require("./pvManager");
var import_stateMapping = require("./stateMapping");
const COST_PENDING_TX_JOURNAL_ID = "hidden.cop_buckets.cost_pending_tx_json";
const COST_TRACKING_SINCE_ID = "hidden.cop_buckets.cost_tracking_since";
const CATEGORIES = ["Total", "Heating", "HotWater", "Cooling"];
const COST_BUCKET_PREFIX = "hidden.cop_buckets";
const MIN_PLAUSIBLE_PRICE_EUR = -2;
const MAX_PLAUSIBLE_PRICE_EUR = 5;
const QUARTER_HOURLY_PRICE_MAX_AGE_MS = 60 * 60 * 1e3;
const HOURLY_PRICE_MAX_AGE_MS = 2 * 60 * 60 * 1e3;
const DAILY_PRICE_MAX_AGE_MS = 26 * 60 * 60 * 1e3;
const DEFAULT_EXTERNAL_PRICE_MAX_AGE_MS = 24 * 60 * 60 * 1e3;
const MS_PER_DAY = 864e5;
const STRICT_NUMBER_REGEX = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/;
const HOURLY_TARIFF_OID_HINT_REGEX = /(?:tibber|awattar|epex|entsoe|nordpool|spot|hourly|stunde|strompreis_aktuell|current_price|price_now)/i;
const ensuredObjectsByAdapter = /* @__PURE__ */ new WeakSet();
const idleCacheByAdapter = /* @__PURE__ */ new WeakMap();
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
function isStateConfirmedAndFresh(state, maxAgeMs, nowMs = Date.now()) {
  return hasConfirmedState(state) && isStateFresh(state, maxAgeMs, nowMs);
}
function parseNumber(val, fallback) {
  if (typeof val === "number" && Number.isFinite(val)) {
    return val;
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (trimmed !== "" && STRICT_NUMBER_REGEX.test(trimmed)) {
      const parsed = Number(trimmed.replace(",", "."));
      if (Number.isFinite(parsed)) {
        return parsed;
      }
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
function countInclusiveCalendarDays(startDate, endDate) {
  const startMs = parseCalendarDateUtcMs(startDate);
  const endMs = parseCalendarDateUtcMs(endDate);
  if (startMs === null || endMs === null || endMs < startMs) {
    return 1;
  }
  return Math.round((endMs - startMs) / MS_PER_DAY) + 1;
}
function resolveExternalPriceAgePolicy(cfg, oid) {
  if (cfg.cop_price_max_age_hours !== void 0 && cfg.cop_price_max_age_hours !== null && cfg.cop_price_max_age_hours !== "") {
    const hours = parseNumber(cfg.cop_price_max_age_hours, 24);
    if (hours <= 0) {
      return { profile: "static", maxAgeMs: 0 };
    }
    return { profile: "custom", maxAgeMs: Math.round(hours * 36e5) };
  }
  const rawProfile = typeof cfg.cop_price_profile === "string" ? cfg.cop_price_profile.trim().toLowerCase() : "";
  if (rawProfile === "quarter_hourly" || rawProfile === "15min") {
    return { profile: "quarter_hourly", maxAgeMs: QUARTER_HOURLY_PRICE_MAX_AGE_MS };
  }
  if (rawProfile === "hourly") {
    return { profile: "hourly", maxAgeMs: HOURLY_PRICE_MAX_AGE_MS };
  }
  if (rawProfile === "daily") {
    return { profile: "daily", maxAgeMs: DAILY_PRICE_MAX_AGE_MS };
  }
  if (rawProfile === "static" || rawProfile === "fixed") {
    return { profile: "static", maxAgeMs: 0 };
  }
  if (oid && HOURLY_TARIFF_OID_HINT_REGEX.test(oid)) {
    return { profile: "hourly", maxAgeMs: HOURLY_PRICE_MAX_AGE_MS };
  }
  return { profile: "daily", maxAgeMs: DEFAULT_EXTERNAL_PRICE_MAX_AGE_MS };
}
async function detectTariffUnitWarning(adapter, oid, configuredUnit) {
  var _a;
  if (!oid || typeof adapter.getForeignObjectAsync !== "function") {
    return void 0;
  }
  try {
    const obj = await adapter.getForeignObjectAsync(oid);
    const rawUnit = (_a = obj == null ? void 0 : obj.common) == null ? void 0 : _a.unit;
    if (typeof rawUnit !== "string" || rawUnit.trim() === "") {
      return void 0;
    }
    const norm = rawUnit.trim().toLowerCase();
    const looksLikeCent = norm.includes("ct") || norm.includes("cent");
    const looksLikeEur = norm.includes("\u20AC") || norm.includes("eur");
    if (configuredUnit === "eur" && looksLikeCent && !looksLikeEur) {
      return `External tariff '${oid}' reports unit '${rawUnit.trim()}', but adapter expects \u20AC/kWh.`;
    }
    if (configuredUnit === "ct" && looksLikeEur && !looksLikeCent) {
      return `External tariff '${oid}' reports unit '${rawUnit.trim()}', but adapter expects ct/kWh.`;
    }
  } catch {
  }
  return void 0;
}
async function readStateNumber(adapter, id) {
  const st = await adapter.getStateAsync(id);
  if (!st || !hasGoodStateQuality(st) || !hasConfirmedState(st) || st.val === null || st.val === void 0 || st.val === "") {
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
    }),
    adapter.setObjectNotExistsAsync(COST_PENDING_TX_JOURNAL_ID, {
      type: "state",
      common: { name: "Pending cost booking journal", type: "string", role: "json", read: true, write: false },
      native: {}
    }),
    adapter.setObjectNotExistsAsync(COST_TRACKING_SINCE_ID, {
      type: "state",
      common: { name: "Cost bucket tracking start date", type: "string", role: "date", read: true, write: false },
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
async function ensureCostTrackingStartDate(adapter, todayStr, lastDateStr) {
  const existing = await adapter.getStateAsync(COST_TRACKING_SINCE_ID);
  if (typeof (existing == null ? void 0 : existing.val) === "string") {
    const trimmed = existing.val.trim();
    if (trimmed === "unknown") {
      return null;
    }
    if (parseCalendarDateUtcMs(trimmed) !== null) {
      return trimmed;
    }
  }
  if (lastDateStr && parseCalendarDateUtcMs(lastDateStr) !== null && lastDateStr !== todayStr) {
    await adapter.setState(COST_TRACKING_SINCE_ID, { val: "unknown", ack: true });
    return null;
  }
  const totalCostAbs = await readStateNumber(adapter, `${COST_BUCKET_PREFIX}.Total_cost_absolute`);
  if (totalCostAbs !== null && Math.abs(totalCostAbs) > 0) {
    await adapter.setState(COST_TRACKING_SINCE_ID, { val: "unknown", ack: true });
    return null;
  }
  await adapter.setState(COST_TRACKING_SINCE_ID, { val: todayStr, ack: true });
  return todayStr;
}
async function recoverInterruptedCostJournal(adapter) {
  let journalState;
  try {
    journalState = await adapter.getStateAsync(COST_PENDING_TX_JOURNAL_ID);
  } catch {
    return false;
  }
  if (!journalState || typeof journalState.val !== "string" || journalState.val.trim() === "") {
    return false;
  }
  let parsed;
  try {
    parsed = JSON.parse(journalState.val);
  } catch {
    (0, import_logger.writeLog)("[Cost] Clearing corrupted pending cost booking journal.", "warn", adapter);
    await adapter.setState(COST_PENDING_TX_JOURNAL_ID, { val: "", ack: true }).catch(() => void 0);
    idleCacheByAdapter.delete(adapter);
    return true;
  }
  const journal = parsed;
  if (journal.version !== 1 || !Array.isArray(journal.entries) || journal.entries.length === 0) {
    await adapter.setState(COST_PENDING_TX_JOURNAL_ID, { val: "", ack: true }).catch(() => void 0);
    idleCacheByAdapter.delete(adapter);
    return true;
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
      "[Cost] Recovery journal found already-committed transaction; clearing stale journal.",
      "info",
      adapter
    );
    await adapter.setState(COST_PENDING_TX_JOURNAL_ID, { val: "", ack: true }).catch(() => void 0);
    idleCacheByAdapter.delete(adapter);
    return true;
  }
  (0, import_logger.writeLog)(
    `[Cost] Recovering interrupted cost transaction (${journal.entries.length} state(s), status=${String(journal.status)}).`,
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
      (0, import_logger.writeLog)(`[Cost] Journal recovery failed for state '${entry.id}': ${rbMsg}`, "error", adapter);
      remainingFailed.unshift(entry);
    }
  }
  if (remainingFailed.length === 0) {
    await adapter.setState(COST_PENDING_TX_JOURNAL_ID, { val: "", ack: true }).catch(() => void 0);
    (0, import_logger.writeLog)("[Cost] Interrupted cost transaction recovered cleanly.", "info", adapter);
  } else {
    const nextJournal = {
      version: 1,
      startedAt: typeof journal.startedAt === "number" ? journal.startedAt : Date.now(),
      status: "rollback_incomplete",
      entries: remainingFailed
    };
    await adapter.setState(COST_PENDING_TX_JOURNAL_ID, { val: JSON.stringify(nextJournal), ack: true }).catch(() => void 0);
  }
  idleCacheByAdapter.delete(adapter);
  return true;
}
async function resolveCurrentPricing(adapter) {
  const cfg = adapter.config;
  const source = cfg.cop_price_source === "external" ? "external" : "fixed";
  const priceUnit = cfg.cop_price_unit === "ct" ? "ct" : "eur";
  const fixedPriceEur = Math.max(0, parseNumber(cfg.cop_price_fixed_eur, 0.32));
  const feedInTariffEur = Math.max(0, parseNumber(cfg.cop_pv_feed_in_tariff_eur, 0.082));
  const pvTariffActive = cfg.cop_pv_use_feed_in_tariff === true;
  const oid = typeof cfg.cop_price_oid === "string" ? cfg.cop_price_oid.trim() : "";
  const agePolicy = source === "external" ? resolveExternalPriceAgePolicy(cfg, oid) : { profile: "static", maxAgeMs: 0 };
  let gridPriceEur = fixedPriceEur;
  let usedFallbackPrice = false;
  let priceFallbackReason = "none";
  let priceAgeSec = null;
  let unitWarning;
  if (source === "external") {
    if (!oid) {
      usedFallbackPrice = true;
      priceFallbackReason = "missing_oid";
    } else {
      try {
        const [st, detectedUnitWarning] = await Promise.all([
          adapter.getForeignStateAsync(oid),
          detectTariffUnitWarning(adapter, oid, priceUnit)
        ]);
        unitWarning = detectedUnitWarning;
        if (unitWarning) {
          (0, import_logger.writeLog)(`[Cost] ${unitWarning}`, "warn", adapter);
        }
        const ageMs = getStateAgeMs(st);
        priceAgeSec = ageMs !== null ? Math.round(ageMs / 1e3) : null;
        if (!st || st.val === null || st.val === void 0 || st.val === "") {
          usedFallbackPrice = true;
          priceFallbackReason = "missing_state";
          (0, import_logger.writeLog)(
            `[Cost] External tariff '${oid}' has no value. Using fixed fallback price.`,
            "warn",
            adapter
          );
        } else if (!hasGoodStateQuality(st)) {
          usedFallbackPrice = true;
          priceFallbackReason = "bad_quality";
          (0, import_logger.writeLog)(
            `[Cost] Ignoring external tariff '${oid}' due to bad quality flag (q=${String(st.q)}). Using fixed fallback price.`,
            "warn",
            adapter
          );
        } else if (!hasConfirmedState(st)) {
          usedFallbackPrice = true;
          priceFallbackReason = "unconfirmed";
          (0, import_logger.writeLog)(
            `[Cost] Ignoring unconfirmed external tariff '${oid}' (ack=false). Using fixed fallback price.`,
            "warn",
            adapter
          );
        } else if (!isStateFresh(st, agePolicy.maxAgeMs)) {
          usedFallbackPrice = true;
          priceFallbackReason = "stale";
          const ageMin = Math.round((ageMs != null ? ageMs : 0) / 6e4);
          (0, import_logger.writeLog)(
            `[Cost] Ignoring stale external tariff '${oid}' (age ${ageMin} min > ${Math.round(agePolicy.maxAgeMs / 6e4)} min, profile=${agePolicy.profile}). Using fixed fallback price.`,
            "warn",
            adapter
          );
        } else {
          const raw = parseNumber(st.val, NaN);
          const normalizedEur = priceUnit === "ct" ? raw / 100 : raw;
          if (Number.isFinite(normalizedEur) && normalizedEur >= MIN_PLAUSIBLE_PRICE_EUR && normalizedEur <= MAX_PLAUSIBLE_PRICE_EUR) {
            gridPriceEur = normalizedEur;
          } else {
            usedFallbackPrice = true;
            priceFallbackReason = "invalid_or_implausible";
            (0, import_logger.writeLog)(
              `[Cost] External tariff '${oid}' value '${String(st.val)}' (${priceUnit}) is invalid or outside [${MIN_PLAUSIBLE_PRICE_EUR}, ${MAX_PLAUSIBLE_PRICE_EUR}] \u20AC/kWh. Using fixed fallback price.`,
              "warn",
              adapter
            );
          }
        }
      } catch {
        usedFallbackPrice = true;
        priceFallbackReason = "read_error";
      }
    }
  }
  let currentPvShare = 0;
  let pvShareStatus = "inactive";
  let pvShareAttribution = "inactive";
  let pvShareMethod = "inactive";
  let usedFallbackPvShare = false;
  if (pvTariffActive) {
    const pvSnap = (0, import_pvManager.getPvStatusSnapshot)(adapter);
    if (pvSnap.enabled && pvSnap.sensors.mandatoryFresh) {
      if (pvSnap.surplus.netGridW >= 0) {
        currentPvShare = 1;
        pvShareStatus = "measured";
        pvShareAttribution = "modeled";
        pvShareMethod = "net_grid_balance";
      } else if (pvSnap.sensors.wpConfigured && pvSnap.surplus.wpPowerW > 50) {
        const gridImportW = Math.abs(pvSnap.surplus.netGridW);
        const gridShare = Math.min(1, gridImportW / pvSnap.surplus.wpPowerW);
        currentPvShare = roundTo(Math.max(0, 1 - gridShare), 3);
        pvShareStatus = "measured";
        pvShareAttribution = "modeled";
        pvShareMethod = "grid_import_wp_ratio";
      } else {
        currentPvShare = 0;
        pvShareStatus = "unknown_fallback";
        pvShareAttribution = "unknown_fallback";
        pvShareMethod = "fallback_grid_only";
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
      pvShareAttribution = "unknown_fallback";
      pvShareMethod = "fallback_grid_only";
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
  const roundedGridPrice = roundTo(gridPriceEur, 4);
  const roundedEffectivePrice = roundTo(effectivePriceEur, 4);
  return {
    source,
    priceUnit,
    priceProfile: agePolicy.profile,
    priceMaxAgeSec: Math.round(agePolicy.maxAgeMs / 1e3),
    priceAgeSec,
    gridPriceEurPerKwh: roundedGridPrice,
    fallbackPriceEurPerKwh: roundTo(fixedPriceEur, 4),
    feedInTariffEurPerKwh: roundTo(feedInTariffEur, 4),
    pvTariffActive,
    currentPvShare: roundTo(currentPvShare, 3),
    pvShareStatus,
    pvShareAttribution,
    pvShareMethod,
    pvShareMeasuredDirectly: false,
    usedFallbackPvShare,
    effectivePriceEurPerKwh: roundedEffectivePrice,
    usedFallbackPrice,
    priceFallbackReason,
    isNegativePrice: roundedGridPrice < 0,
    isNegativeEffectivePrice: roundedEffectivePrice < 0,
    ...unitWarning ? { unitWarning } : {}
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
    const byDate = /* @__PURE__ */ new Map();
    for (const item of parsed) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        continue;
      }
      const e = item;
      if (typeof e.date === "string" && parseCalendarDateUtcMs(e.date) !== null && typeof e.cost === "number" && Number.isFinite(e.cost) && typeof e.power === "number" && Number.isFinite(e.power) && e.power >= 0 && typeof e.thermal === "number" && Number.isFinite(e.thermal) && e.thermal >= 0) {
        const cleanDate = e.date.trim();
        if (!byDate.has(cleanDate)) {
          byDate.set(cleanDate, {
            date: cleanDate,
            cost: e.cost,
            power: e.power,
            thermal: e.thermal
          });
        }
      }
    }
    return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  } catch {
    return [];
  }
}
function buildCoverageSummary(now, todayStr, trackingSince, oldest7dDate, missingMeterCategories) {
  const monthStartStr = `${todayStr.slice(0, 7)}-01`;
  const yearStartStr = `${todayStr.slice(0, 4)}-01-01`;
  const expectedMonthDays = now.getDate();
  const expectedYearDays = countInclusiveCalendarDays(yearStartStr, todayStr);
  const effectiveMonthStart = trackingSince && trackingSince > monthStartStr ? trackingSince : monthStartStr;
  const effectiveYearStart = trackingSince && trackingSince > yearStartStr ? trackingSince : yearStartStr;
  const covered7dDays = Math.min(7, countInclusiveCalendarDays(oldest7dDate, todayStr));
  const coveredMonthDays = Math.min(expectedMonthDays, countInclusiveCalendarDays(effectiveMonthStart, todayStr));
  const coveredYearDays = Math.min(expectedYearDays, countInclusiveCalendarDays(effectiveYearStart, todayStr));
  return {
    trackingSince,
    trackingSinceKnown: trackingSince !== null,
    evaluationDate: todayStr,
    missingMeterCategories,
    periods: {
      today: {
        windowStartDate: todayStr,
        windowEndDate: todayStr,
        coveredDays: 1,
        expectedDays: 1,
        coverageRatio: 1
      },
      "7d": {
        windowStartDate: oldest7dDate,
        windowEndDate: todayStr,
        coveredDays: covered7dDays,
        expectedDays: 7,
        coverageRatio: roundTo(covered7dDays / 7, 3)
      },
      month: {
        windowStartDate: effectiveMonthStart,
        windowEndDate: todayStr,
        coveredDays: coveredMonthDays,
        expectedDays: expectedMonthDays,
        coverageRatio: roundTo(coveredMonthDays / Math.max(1, expectedMonthDays), 3)
      },
      year: {
        windowStartDate: effectiveYearStart,
        windowEndDate: todayStr,
        coveredDays: coveredYearDays,
        expectedDays: expectedYearDays,
        coverageRatio: roundTo(coveredYearDays / Math.max(1, expectedYearDays), 3)
      }
    }
  };
}
async function executeCostWritesWithJournalAndRollback(adapter, plannedWrites) {
  const dataWrites = plannedWrites.filter((w) => w.phase === "data" && w.prevVal !== w.nextVal);
  const refWrites = plannedWrites.filter((w) => w.phase === "reference" && w.prevVal !== w.nextVal);
  const orderedWrites = [...dataWrites, ...refWrites];
  if (orderedWrites.length === 0) {
    return;
  }
  const journalEntries = orderedWrites.map((w) => ({
    id: w.id,
    prevVal: w.prevVal,
    nextVal: w.nextVal
  }));
  const journal = {
    version: 1,
    startedAt: Date.now(),
    status: "pending",
    entries: journalEntries
  };
  await adapter.setState(COST_PENDING_TX_JOURNAL_ID, { val: JSON.stringify(journal), ack: true });
  const appliedWrites = [];
  try {
    for (const write of orderedWrites) {
      await adapter.setState(write.id, { val: write.nextVal, ack: true });
      appliedWrites.push({ id: write.id, prevVal: write.prevVal, nextVal: write.nextVal });
    }
    try {
      await adapter.setState(COST_PENDING_TX_JOURNAL_ID, { val: "", ack: true });
    } catch (clearErr) {
      const clearMsg = clearErr instanceof Error ? clearErr.message : String(clearErr);
      (0, import_logger.writeLog)(`[Cost] Could not clear completed cost booking journal: ${clearMsg}`, "warn", adapter);
    }
  } catch (err) {
    const failedRollbacks = [];
    for (let i = appliedWrites.length - 1; i >= 0; i--) {
      const entry = appliedWrites[i];
      try {
        await adapter.setState(entry.id, { val: entry.prevVal, ack: true });
      } catch (rbErr) {
        const rbMsg = rbErr instanceof Error ? rbErr.message : String(rbErr);
        (0, import_logger.writeLog)(`[Cost] Best-effort rollback failed for state '${entry.id}': ${rbMsg}`, "error", adapter);
        failedRollbacks.unshift(entry);
      }
    }
    if (failedRollbacks.length === 0) {
      await adapter.setState(COST_PENDING_TX_JOURNAL_ID, { val: "", ack: true }).catch(() => void 0);
    } else {
      const incompleteJournal = {
        version: 1,
        startedAt: journal.startedAt,
        status: "rollback_incomplete",
        entries: failedRollbacks
      };
      await adapter.setState(COST_PENDING_TX_JOURNAL_ID, { val: JSON.stringify(incompleteJournal), ack: true }).catch(() => void 0);
    }
    throw err;
  }
}
async function processCostData(adapter) {
  var _a, _b, _c, _d, _e, _f, _g, _h;
  const cfg = adapter.config;
  if (cfg.cop_calculation_active !== true || cfg.cop_cost_active !== true) {
    return;
  }
  try {
    await ensureCostBucketObjects(adapter);
    const recovered = await recoverInterruptedCostJournal(adapter);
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
    const missingMeterCategories = [];
    for (let i = 0; i < CATEGORIES.length; i++) {
      const cat = CATEGORIES[i];
      const powerVal = absValues[i * 2];
      const thermalVal = absValues[i * 2 + 1];
      absByCategory[cat] = {
        power: powerVal,
        thermal: thermalVal
      };
      if (powerVal === null || thermalVal === null) {
        missingMeterCategories.push(cat);
      }
    }
    const pricingKey = [
      pricing.source,
      pricing.priceUnit,
      pricing.priceProfile,
      pricing.priceMaxAgeSec,
      pricing.gridPriceEurPerKwh,
      pricing.fallbackPriceEurPerKwh,
      pricing.feedInTariffEurPerKwh,
      pricing.pvTariffActive,
      pricing.currentPvShare,
      pricing.pvShareStatus,
      pricing.pvShareAttribution,
      pricing.pvShareMethod,
      pricing.effectivePriceEurPerKwh,
      pricing.usedFallbackPrice,
      pricing.priceFallbackReason,
      (_a = pricing.unitWarning) != null ? _a : ""
    ].join("|");
    const metersKey = CATEGORIES.map(
      (c) => {
        var _a2, _b2;
        return `${(_a2 = absByCategory[c].power) != null ? _a2 : "null"}:${(_b2 = absByCategory[c].thermal) != null ? _b2 : "null"}`;
      }
    ).join("|");
    const prevCache = idleCacheByAdapter.get(adapter);
    if (!recovered && prevCache && lastDateStr === todayStr && prevCache.lastDateStr === todayStr && prevCache.pricingKey === pricingKey && prevCache.metersKey === metersKey) {
      return;
    }
    const trackingSince = await ensureCostTrackingStartDate(adapter, todayStr, lastDateStr);
    const isNewDay = Boolean(lastDateStr) && lastDateStr !== todayStr;
    const isNewMonth = isNewDay && lastDateStr.slice(0, 7) !== todayStr.slice(0, 7);
    const isNewYear = isNewDay && lastDateStr.slice(0, 4) !== todayStr.slice(0, 4);
    const categoryResults = {};
    const plannedWrites = [];
    let totalOldest7dDate = todayStr;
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
      const effectivePower = (_b = rawPower != null ? rawPower : prevPower) != null ? _b : 0;
      const effectiveThermal = (_c = rawThermal != null ? rawThermal : prevThermal) != null ? _c : 0;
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
      const recentHistory = history.filter((e) => e.date >= cutoff7dStr && e.date <= todayStr);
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
      const oldest7d = (_d = history[0]) != null ? _d : {
        date: todayStr,
        cost: cStartToday,
        power: pStartToday,
        thermal: tStartToday
      };
      if (cat === "Total") {
        totalOldest7dDate = oldest7d.date;
      }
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
    const coverage = buildCoverageSummary(now, todayStr, trackingSince, totalOldest7dDate, missingMeterCategories);
    const summary = {
      enabled: true,
      updatedAt: Date.now(),
      currency: "\u20AC",
      pricing,
      coverage,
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
      { dp: dpHeatToday, nextVal: (_e = categoryResults.Total.today.heatCostCtPerKwh) != null ? _e : 0 },
      { dp: dpHeatMonth, nextVal: (_f = categoryResults.Total.month.heatCostCtPerKwh) != null ? _f : 0 },
      { dp: dpSummary, nextVal: JSON.stringify(summary) }
    ];
    const activeOutputs = outputSpecs.filter(
      (o) => isTargetStateAvailable(adapter, o.dp)
    );
    const prevOutputStates = await Promise.all(activeOutputs.map((o) => adapter.getStateAsync(o.dp)));
    for (let i = 0; i < activeOutputs.length; i++) {
      plannedWrites.push({
        id: activeOutputs[i].dp,
        prevVal: (_h = (_g = prevOutputStates[i]) == null ? void 0 : _g.val) != null ? _h : null,
        nextVal: activeOutputs[i].nextVal,
        phase: "data"
      });
    }
    await executeCostWritesWithJournalAndRollback(adapter, plannedWrites);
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
  COST_PENDING_TX_JOURNAL_ID,
  COST_TRACKING_SINCE_ID,
  getStateAgeMs,
  hasConfirmedState,
  hasGoodStateQuality,
  isStateConfirmedAndFresh,
  isStateFresh,
  processCostData
});
//# sourceMappingURL=costManager.js.map
