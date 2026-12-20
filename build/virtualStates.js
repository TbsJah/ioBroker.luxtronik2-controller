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
var virtualStates_exports = {};
__export(virtualStates_exports, {
  calculateTemperatureSpread: () => calculateTemperatureSpread,
  calculateTotalEnergy: () => calculateTotalEnergy,
  calculateTotalThermalEnergy: () => calculateTotalThermalEnergy,
  clearVirtualStatesState: () => clearVirtualStatesState,
  invalidateTimerTableCache: () => invalidateTimerTableCache,
  updateCustomStates: () => updateCustomStates,
  updateErrorHistory: () => updateErrorHistory,
  updateOutageHistory: () => updateOutageHistory,
  updateStatusStrings: () => updateStatusStrings,
  updateSystemInfos: () => updateSystemInfos,
  updateTimerTables: () => updateTimerTables
});
module.exports = __toCommonJS(virtualStates_exports);
var import_codes = require("./codes");
var import_convert = require("./convert");
var import_costManager = require("./costManager");
var import_logger = require("./logger");
var import_objectManager = require("./objectManager");
var import_stateMapping = require("./stateMapping");
const SUM_ZERO_RESET_CONFIRM_POLLS = 3;
const MIN_TELEMETRY_MAX_AGE_MS = 5 * 6e4;
const MAX_TELEMETRY_MAX_AGE_MS = 15 * 6e4;
const STRICT_NUMBER_REGEX = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/;
const sumZeroDropStreaks = /* @__PURE__ */ new WeakMap();
const timerTableJsonCache = /* @__PURE__ */ new WeakMap();
function getSumZeroStreakMap(adapter) {
  let map = sumZeroDropStreaks.get(adapter);
  if (!map) {
    map = /* @__PURE__ */ new Map();
    sumZeroDropStreaks.set(adapter, map);
  }
  return map;
}
function getTimerCacheMap(adapter, signature) {
  let entry = timerTableJsonCache.get(adapter);
  if (!entry || entry.signature !== signature) {
    entry = {
      signature,
      payloads: /* @__PURE__ */ new Map()
    };
    timerTableJsonCache.set(adapter, entry);
  }
  return entry.payloads;
}
function invalidateTimerTableCache(adapter) {
  timerTableJsonCache.delete(adapter);
}
function clearVirtualStatesState(adapter) {
  sumZeroDropStreaks.delete(adapter);
  timerTableJsonCache.delete(adapter);
}
function resolveLuxId(key, fallback) {
  const id = (0, import_stateMapping.getLuxIdByKey)(key);
  return id >= 0 ? id : fallback;
}
function getMaxTelemetryAgeMs(adapter) {
  const cfg = adapter.config;
  const rawInterval = cfg.interval;
  const intervalSec = typeof rawInterval === "number" && Number.isFinite(rawInterval) && rawInterval > 0 ? rawInterval : 45;
  return Math.min(MAX_TELEMETRY_MAX_AGE_MS, Math.max(MIN_TELEMETRY_MAX_AGE_MS, Math.round(intervalSec * 5 * 1e3)));
}
async function hasFreshTelemetryPoll(adapter, maxAgeMs, nowMs) {
  try {
    const lastUpdate = await adapter.getStateAsync("info.lastUpdate");
    if (!lastUpdate || !(0, import_costManager.hasConfirmedState)(lastUpdate) || !(0, import_costManager.hasGoodStateQuality)(lastUpdate)) {
      return false;
    }
    let pollMs = null;
    if (typeof lastUpdate.val === "number" && Number.isFinite(lastUpdate.val) && lastUpdate.val > 0) {
      pollMs = lastUpdate.val;
    } else if (typeof lastUpdate.val === "string") {
      const parsed = Date.parse(lastUpdate.val);
      if (Number.isFinite(parsed) && parsed > 0) {
        pollMs = parsed;
      }
    }
    return pollMs !== null && nowMs - pollMs <= maxAgeMs;
  } catch {
    return false;
  }
}
function parseStrictFinite(val) {
  if (typeof val === "number") {
    return Number.isFinite(val) ? val : null;
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (trimmed === "" || !STRICT_NUMBER_REGEX.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed.replace(",", "."));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}
function readValidatedFiniteNumber(state, maxAgeMs, nowMs) {
  if (!state || state.val === null || state.val === void 0 || state.val === "" || !(0, import_costManager.hasGoodStateQuality)(state) || !(0, import_costManager.hasConfirmedState)(state) || !(0, import_costManager.isStateFresh)(state, maxAgeMs, nowMs)) {
    return null;
  }
  return parseStrictFinite(state.val);
}
function readValidatedNonNegative(state, maxAgeMs, nowMs) {
  const num = readValidatedFiniteNumber(state, maxAgeMs, nowMs);
  return num !== null && num >= 0 ? num : null;
}
function formatSecondsToHHMM(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return "00:00";
  }
  const clamped = Math.min(86400, Math.floor(seconds));
  const h = Math.floor(clamped / 3600).toString().padStart(2, "0");
  const m = Math.floor(clamped % 3600 / 60).toString().padStart(2, "0");
  return `${h}:${m}`;
}
function isCreatedStateAvailable(adapter, dp) {
  if (!dp) {
    return false;
  }
  const createdStates = adapter.createdStates;
  if (!createdStates || createdStates.size === 0) {
    return true;
  }
  return createdStates.has(dp);
}
async function calculateSum(adapter, sourceId1, sourceId2, targetId, logName, rawValues, rawIndex1, rawIndex2, factor = 0.1) {
  var _a;
  if (!targetId) {
    return;
  }
  try {
    const nowMs = Date.now();
    const maxAgeMs = getMaxTelemetryAgeMs(adapter);
    const [hasFreshPoll, state1, state2, currentState] = await Promise.all([
      hasFreshTelemetryPoll(adapter, maxAgeMs, nowMs),
      adapter.getStateAsync(sourceId1),
      adapter.getStateAsync(sourceId2),
      adapter.getStateAsync(targetId)
    ]);
    const effectiveMaxAgeMs = hasFreshPoll ? 0 : maxAgeMs;
    let val1 = readValidatedNonNegative(state1, effectiveMaxAgeMs, nowMs);
    let val2 = readValidatedNonNegative(state2, effectiveMaxAgeMs, nowMs);
    const config = adapter.config;
    const rawParamsCache = adapter.currentRawParams;
    const includeZwe = config.include_zwe_in_heating_energy === true;
    const zweKwh = includeZwe && rawParamsCache && typeof rawParamsCache[1059] === "number" && Number.isFinite(rawParamsCache[1059]) && rawParamsCache[1059] > 0 ? Math.round(rawParamsCache[1059] / 10 * 100) / 100 : 0;
    if (rawValues && rawIndex1 !== void 0 && val1 === null) {
      const rawVal1 = rawValues[rawIndex1];
      if (typeof rawVal1 === "number" && Number.isFinite(rawVal1) && rawVal1 >= 0) {
        val1 = rawVal1 * factor;
        if (zweKwh > 0 && (rawIndex1 === 151 || rawIndex1 === 1136)) {
          val1 += zweKwh;
        }
      }
    }
    if (rawValues && rawIndex2 !== void 0 && val2 === null) {
      const rawVal2 = rawValues[rawIndex2];
      if (typeof rawVal2 === "number" && Number.isFinite(rawVal2) && rawVal2 >= 0) {
        val2 = rawVal2 * factor;
      }
    }
    const streaks = getSumZeroStreakMap(adapter);
    if (val1 === null || val2 === null) {
      streaks.delete(targetId);
      await adapter.setStateChangedAsync(targetId, { val: null, ack: true });
      (0, import_logger.writeLog)(
        `[VirtualStates] ${logName} marked unknown (null): missing, bad-quality, unconfirmed, or stale operand.`,
        "debug",
        adapter
      );
      return;
    }
    const newSum = Math.round((val1 + val2) * 100) / 100;
    const currentVal = readValidatedNonNegative(currentState, 0, nowMs);
    if (currentVal !== null && newSum < currentVal) {
      if (newSum === 0) {
        const nextStreak = ((_a = streaks.get(targetId)) != null ? _a : 0) + 1;
        if (nextStreak < SUM_ZERO_RESET_CONFIRM_POLLS) {
          streaks.set(targetId, nextStreak);
          (0, import_logger.writeLog)(
            `Ignored transient zero drop for ${logName} (${currentVal} -> 0 kWh, ${nextStreak}/${SUM_ZERO_RESET_CONFIRM_POLLS}).`,
            "debug",
            adapter
          );
          return;
        }
        streaks.delete(targetId);
        (0, import_logger.writeLog)(
          `Confirmed zero meter reset for ${logName} (${currentVal} -> 0 kWh). Updating total.`,
          "info",
          adapter
        );
      } else {
        streaks.delete(targetId);
        (0, import_logger.writeLog)(
          `Detected meter reset or adjustment for ${logName} (${currentVal} -> ${newSum} kWh). Updating total.`,
          "info",
          adapter
        );
      }
    } else {
      streaks.delete(targetId);
    }
    await adapter.setStateChangedAsync(targetId, { val: newSum, ack: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Error calculating ${logName}: ${msg}`, "error", adapter);
  }
}
async function calculateTotalThermalEnergy(adapter, rawValues) {
  await calculateSum(
    adapter,
    (0, import_stateMapping.getDpPath)("thermalenergy_heating"),
    (0, import_stateMapping.getDpPath)("thermalenergy_warmwater"),
    (0, import_stateMapping.getDpPath)("thermalenergy_total"),
    "Total Thermal Energy",
    rawValues,
    151,
    152,
    0.1
  );
}
async function calculateTotalEnergy(adapter, rawParams) {
  await calculateSum(
    adapter,
    (0, import_stateMapping.getDpPath)("energy_heating"),
    (0, import_stateMapping.getDpPath)("energy_warmwater"),
    (0, import_stateMapping.getDpPath)("energy_total"),
    "Total Energy",
    rawParams,
    1136,
    1137,
    0.01
  );
}
async function updateHistory(adapter, rawValues, timeStartIndex, codeStartIndex, targetStateId, domain, lang) {
  var _a;
  try {
    const rawEntries = [];
    for (let i = 0; i < 5; i++) {
      const code = rawValues[codeStartIndex + i];
      const timestamp = rawValues[timeStartIndex + i];
      if (typeof timestamp !== "number" || !Number.isFinite(timestamp) || timestamp <= 0 || timestamp > import_convert.MAX_INT32_UNIX_SECONDS) {
        continue;
      }
      const formattedTs = (0, import_convert.formatUnixTimestamp)(timestamp, {
        reference: "device_utc",
        language: lang,
        includeSeconds: true,
        includeReferenceLabel: false,
        zeroMeansReset: true
      });
      if (formattedTs.kind !== "value" || !formattedTs.isoUtc || formattedTs.unixSeconds === null) {
        continue;
      }
      const resolved = (0, import_codes.resolveCode)(domain, code, lang);
      const normalizedCode = (_a = resolved.code) != null ? _a : -1;
      rawEntries.push({
        domain,
        recordType: "history",
        eventKey: (0, import_codes.buildCodeEventKey)(domain, normalizedCode, formattedTs.unixSeconds),
        code: normalizedCode,
        known: resolved.known,
        beschreibung: resolved.label,
        datum: `${formattedTs.text} UTC`,
        isoUtc: formattedTs.isoUtc,
        timeReference: "device_utc",
        timestamp: formattedTs.unixSeconds
      });
    }
    rawEntries.sort((a, b) => b.timestamp - a.timestamp || a.eventKey.localeCompare(b.eventKey));
    const cleanList = rawEntries.map((entry, idx) => ({
      index: idx + 1,
      ...entry
    }));
    const jsonStr = JSON.stringify(cleanList);
    const result = await adapter.setStateChangedAsync(targetStateId, { val: jsonStr, ack: true });
    if (result) {
      (0, import_logger.writeLog)(`History for ${targetStateId} updated from raw data.`, "debug", adapter);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Error updating history: ${msg}`, "error", adapter);
  }
}
async function updateErrorHistory(adapter, rawValues) {
  const cfg = adapter.config;
  const lang = (0, import_codes.normalizeCodeLanguage)(cfg.language);
  const dpPath = (0, import_stateMapping.getDpPath)("Fehlerspeicher");
  if (dpPath) {
    await updateHistory(adapter, rawValues, 95, 100, dpPath, "error", lang);
  }
}
async function updateOutageHistory(adapter, rawValues) {
  const cfg = adapter.config;
  const lang = (0, import_codes.normalizeCodeLanguage)(cfg.language);
  const dpPath = (0, import_stateMapping.getDpPath)("Abschaltungen");
  if (dpPath) {
    await updateHistory(adapter, rawValues, 111, 106, dpPath, "outage", lang);
  }
}
async function calculateTemperatureSpread(adapter) {
  try {
    const vorlaufPath = (0, import_stateMapping.getDpPath)("temperature_supply");
    const ruecklaufPath = (0, import_stateMapping.getDpPath)("temperature_return");
    const targetSpreadPath = (0, import_stateMapping.getDpPath)("spreizung_vorlauf_ruecklauf");
    if (!vorlaufPath || !ruecklaufPath || !targetSpreadPath) {
      return;
    }
    const nowMs = Date.now();
    const maxAgeMs = getMaxTelemetryAgeMs(adapter);
    const [hasFreshPoll, vorlaufState, ruecklaufState] = await Promise.all([
      hasFreshTelemetryPoll(adapter, maxAgeMs, nowMs),
      adapter.getStateAsync(vorlaufPath),
      adapter.getStateAsync(ruecklaufPath)
    ]);
    const effectiveMaxAgeMs = hasFreshPoll ? 0 : maxAgeMs;
    const supplyVal = readValidatedFiniteNumber(vorlaufState, effectiveMaxAgeMs, nowMs);
    const returnVal = readValidatedFiniteNumber(ruecklaufState, effectiveMaxAgeMs, nowMs);
    if (supplyVal === null || returnVal === null) {
      await adapter.setStateChangedAsync(targetSpreadPath, { val: null, ack: true });
      (0, import_logger.writeLog)(
        "[VirtualStates] Temperature spread marked unknown (null): supply or return sensor missing, bad-quality, unconfirmed, or stale.",
        "debug",
        adapter
      );
      return;
    }
    const spreizung = parseFloat((supplyVal - returnVal).toFixed(2));
    await adapter.setStateChangedAsync(targetSpreadPath, { val: spreizung, ack: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Error calculating temperature spread: ${msg}`, "error", adapter);
  }
}
async function updateStatusStrings(adapter, rawValues, rawParams) {
  var _a, _b, _c, _d, _e, _f, _g, _h, _i, _j, _k, _l, _m, _n;
  try {
    const cfg = adapter.config;
    const lang = (0, import_codes.normalizeCodeLanguage)(cfg.language);
    let zeitSec = rawValues[120];
    const codeZ1 = rawValues[117];
    const codeZ3 = rawValues[119];
    const isModernFirmware = (codeZ1 === void 0 || codeZ1 === 0) && (codeZ3 === void 0 || codeZ3 === 0);
    if (isModernFirmware && (zeitSec === void 0 || zeitSec === 0)) {
      const bzState = await adapter.getStateAsync((0, import_stateMapping.getDpPath)("WP_BZ_akt"));
      if (bzState && typeof bzState.lc === "number" && Number.isFinite(bzState.lc) && bzState.lc > 0) {
        zeitSec = Math.max(0, Math.floor((Date.now() - bzState.lc) / 1e3));
      } else {
        zeitSec = 0;
      }
    }
    const safeZeitSec = typeof zeitSec === "number" && Number.isFinite(zeitSec) && zeitSec >= 0 ? Math.floor(zeitSec) : 0;
    const h = Math.floor(safeZeitSec / 3600);
    const m = Math.floor(safeZeitSec % 3600 / 60);
    const s = safeZeitSec % 60;
    const zeitStringDuration = `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
    const hText = lang === "de" ? h === 1 ? "Stunde" : "Stunden" : h === 1 ? "hour" : "hours";
    const mText = lang === "de" ? m === 1 ? "Minute" : "Minuten" : m === 1 ? "minute" : "minutes";
    const sText = lang === "de" ? s === 1 ? "Sekunde" : "Sekunden" : s === 1 ? "second" : "seconds";
    const zeitStringText = `${h} ${hText} ${m} ${mText} ${s} ${sText}`;
    const Absenkung = ((_a = rawParams[(0, import_stateMapping.getLuxIdByKey)("deltaHeatingReduction")]) != null ? _a : 0) / 10;
    const AbsenkungMax = ((_b = rawParams[(0, import_stateMapping.getLuxIdByKey)("thresholdTemperatureSetBack")]) != null ? _b : 0) / 10;
    const R\u00FCcklaufSollMin = ((_c = rawParams[(0, import_stateMapping.getLuxIdByKey)("returnTemperatureTargetMin")]) != null ? _c : 150) / 10;
    const BetriebsartHeizung = (_d = rawParams[(0, import_stateMapping.getLuxIdByKey)("heating_operation_mode")]) != null ? _d : 0;
    const Au\u00DFentemperatur = ((_e = rawValues[(0, import_stateMapping.getLuxIdByKey)("temperature_outside")]) != null ? _e : 0) / 10;
    const HeatingLimit = (_f = rawParams[(0, import_stateMapping.getLuxIdByKey)("heatingLimit")]) != null ? _f : 0;
    const opStateHeatingVal = rawValues[(0, import_stateMapping.getLuxIdByKey)("opStateHeating")];
    const Mitteltemperatur = ((_g = rawValues[(0, import_stateMapping.getLuxIdByKey)("Mitteltemperatur")]) != null ? _g : 150) / 10;
    const thresholdHeatingLimit = ((_h = rawParams[(0, import_stateMapping.getLuxIdByKey)("thresholdHeatingLimit")]) != null ? _h : 150) / 10;
    const temperature_target_return = ((_i = rawValues[(0, import_stateMapping.getLuxIdByKey)("temperature_target_return")]) != null ? _i : 150) / 10;
    const Parallelverschiebung = ((_j = rawParams[(0, import_stateMapping.getLuxIdByKey)("heating_temperature")]) != null ? _j : 0) / 10;
    const isAtHeatingLimit = HeatingLimit === 1 && Mitteltemperatur >= thresholdHeatingLimit;
    const heatingResolved = (0, import_codes.resolveCode)("heating_state", opStateHeatingVal, lang);
    let heatingStr = heatingResolved.label;
    if (opStateHeatingVal === 2) {
      heatingStr += ` (Target ${R\u00FCcklaufSollMin} \xB0C)`;
    } else if (opStateHeatingVal === 4) {
      heatingStr += ` (Target 20 \xB0C)`;
    } else if (opStateHeatingVal === 0 || opStateHeatingVal === 1) {
      if (isAtHeatingLimit) {
        if (Au\u00DFentemperatur < 10) {
          const textFrost = lang === "de" ? "Frostschutz" : "Frost protection";
          heatingStr = `${textFrost} ${temperature_target_return} \xB0C`;
        } else {
          const text = lang === "de" ? "Heizgrenze" : "Heating limit";
          heatingStr = `${text} ${temperature_target_return} \xB0C`;
        }
      } else if (opStateHeatingVal === 0) {
        if (Absenkung !== 0) {
          const vorzeichen = Absenkung > 0 ? "-" : "+";
          heatingStr = `${(0, import_codes.resolveCode)("heating_state", 0, lang).label} ${vorzeichen}${Math.abs(Absenkung)} \xB0C`;
        } else {
          heatingStr = lang === "de" ? "Normal (Zeitprogramm)" : "Normal (Timer)";
        }
      } else if (opStateHeatingVal === 1) {
        heatingStr = (0, import_codes.resolveCode)("heating_state", 1, lang).label;
        if (BetriebsartHeizung === 0 && Au\u00DFentemperatur < AbsenkungMax) {
          const textNormal = lang === "de" ? " da AT" : " because outside temp";
          heatingStr += `${textNormal} < ${AbsenkungMax} \xB0C`;
        }
      }
      if (Parallelverschiebung !== 0 && !isAtHeatingLimit) {
        const vorzeichen = Parallelverschiebung > 0 ? "+" : "";
        heatingStr += ` (Offset ${vorzeichen}${Parallelverschiebung} \xB0C)`;
      }
    }
    const dpHeating = (0, import_stateMapping.getDpPath)("opStateHeatingString");
    if (isCreatedStateAvailable(adapter, dpHeating)) {
      await adapter.setStateChangedAsync(dpHeating, { val: heatingStr, ack: true });
    }
    let stateStr = lang === "de" ? "Unbekannt" : "Unknown";
    let extStateStr = lang === "de" ? "Unbekannt" : "Unknown";
    if (!isModernFirmware) {
      const codeZ2 = rawValues[118];
      const z1Resolved = (0, import_codes.resolveCode)("state_line_1", codeZ1, lang);
      const z2Resolved = (0, import_codes.resolveCode)("state_line_2", codeZ2, lang);
      const z3Resolved = (0, import_codes.resolveCode)("state_line_3", codeZ3, lang);
      if (codeZ1 === 3) {
        const activeFault = (0, import_codes.resolveCode)("error", codeZ3, lang);
        stateStr = activeFault.known ? activeFault.label : `${z1Resolved.label}: ${activeFault.label}`;
        extStateStr = `${z1Resolved.label} (${(_k = activeFault.code) != null ? _k : "?"})`;
      } else {
        stateStr = z3Resolved.label;
        if (z1Resolved.known) {
          const textZ2 = z2Resolved.known ? z2Resolved.label : "";
          extStateStr = `${z1Resolved.label} ${textZ2} ${zeitStringDuration}`.trim();
        }
      }
    } else {
      const bzMapEn = {
        0: "Heating operation",
        1: "Hot water",
        2: "Swimming pool / Photovoltaics",
        3: "Lock time",
        4: "Defrosting",
        5: "No demand",
        6: "Ext. heat source",
        7: "Cooling"
      };
      const bzMapDe = {
        0: "Heizbetrieb",
        1: "Warmwasser",
        2: "Schwimmbad / PV",
        3: "EVU-Sperre",
        4: "Abtauen",
        5: "Kein Bedarf",
        6: "Zweiter Erzeuger",
        7: "K\xFChlbetrieb"
      };
      const bzMap = lang === "de" ? bzMapDe : bzMapEn;
      const currentStateCode2 = (_l = rawValues[(0, import_stateMapping.getLuxIdByKey)("WP_BZ_akt")]) != null ? _l : 5;
      stateStr = bzMap[currentStateCode2] || `Status ${currentStateCode2}`;
      const modeDuration = formatDurationDetailed(zeitSec || 0, lang);
      const sinceWord = lang === "de" ? "seit" : "since";
      extStateStr = `${stateStr} ${sinceWord} ${modeDuration.text}`;
      const dpDuration = (0, import_stateMapping.getDpPath)("heatpump_duration");
      if (dpDuration && adapter.createdStates.has(dpDuration)) {
        await adapter.setStateChangedAsync(dpDuration, zeitStringDuration, true);
      }
    }
    const dpExtState = (0, import_stateMapping.getDpPath)("heatpump_extendet_state_string");
    if (isCreatedStateAvailable(adapter, dpExtState)) {
      await adapter.setStateChangedAsync(dpExtState, { val: stateStr, ack: true });
    }
    const dpState = (0, import_stateMapping.getDpPath)("heatpump_state_string");
    if (isCreatedStateAvailable(adapter, dpState)) {
      await adapter.setStateChangedAsync(dpState, { val: extStateStr, ack: true });
    }
    const vd1Idx = (0, import_stateMapping.getLuxIdByKey)("VD1out");
    const vd1Raw = vd1Idx >= 0 ? rawValues[vd1Idx] : void 0;
    const vd1On = vd1Raw === 1 || String(vd1Raw).toLowerCase() === "true";
    const vd1Path = (0, import_stateMapping.getDpPath)("VD1out");
    const vd1State = vd1Path ? await adapter.getStateAsync(vd1Path) : null;
    const vd1LcSec = vd1State && typeof vd1State.lc === "number" && vd1State.lc > 0 ? Math.max(0, Math.floor((Date.now() - vd1State.lc) / 1e3)) : 0;
    const wpEinIdx = (0, import_stateMapping.getLuxIdByKey)("Time_WPein_akt");
    const wpEinSec = wpEinIdx >= 0 && typeof rawValues[wpEinIdx] === "number" && rawValues[wpEinIdx] > 0 ? rawValues[wpEinIdx] : 0;
    const compSec = vd1On ? Math.max(vd1LcSec, wpEinSec) : vd1LcSec;
    const compFmt = formatDurationDetailed(compSec, lang);
    const compPrefix = lang === "de" ? vd1On ? "Verdichter l\xE4uft seit" : "Verdichter aus seit" : vd1On ? "Compressor running since" : "Compressor idle since";
    const dpCompDur = (0, import_stateMapping.getDpPath)("compressor_runtime_current");
    if (isCreatedStateAvailable(adapter, dpCompDur)) {
      await adapter.setStateChangedAsync(dpCompDur, { val: vd1On ? compFmt.compact : "00:00:00", ack: true });
    }
    const dpCompStr = (0, import_stateMapping.getDpPath)("compressor_runtime_string");
    if (isCreatedStateAvailable(adapter, dpCompStr)) {
      await adapter.setStateChangedAsync(dpCompStr, { val: `${compPrefix} ${compFmt.text}`, ack: true });
    }
    const hotWaterBoilerValve = (_m = rawValues[resolveLuxId("BUPout", 38)]) != null ? _m : 0;
    const opStateHotWaterOriginal = rawValues[124];
    let hotWaterStr = lang === "de" ? "Unbekannt" : "Unknown";
    if (opStateHotWaterOriginal === 0) {
      hotWaterStr = lang === "de" ? "Sperrzeit" : "Lock time";
    } else if (opStateHotWaterOriginal === 1 && hotWaterBoilerValve === 1) {
      hotWaterStr = lang === "de" ? "Aufheizen" : "Heating up";
    } else if (opStateHotWaterOriginal === 1 && hotWaterBoilerValve === 0) {
      hotWaterStr = "Temp. OK";
    } else if (opStateHotWaterOriginal === 3) {
      hotWaterStr = lang === "de" ? "Aus" : "Off";
    } else {
      hotWaterStr = `Unknown [${opStateHotWaterOriginal != null ? opStateHotWaterOriginal : "?"}/${hotWaterBoilerValve}]`;
    }
    const dpHotWater = (0, import_stateMapping.getDpPath)("opStateHotWaterString");
    if (isCreatedStateAvailable(adapter, dpHotWater)) {
      await adapter.setStateChangedAsync(dpHotWater, { val: hotWaterStr, ack: true });
    }
    const coolingOpMode = rawParams[(0, import_stateMapping.getLuxIdByKey)("cooling_operation_mode")];
    const coolingReleaseTemp = ((_n = rawParams[resolveLuxId("cooling_release_temperature", 110)]) != null ? _n : 0) / 10;
    const rawFreigabe = rawValues[resolveLuxId("ID_WEB_FreigabKuehl", 146)];
    const isReleased = rawFreigabe === 1 || String(rawFreigabe).toLowerCase() === "true";
    const currentStateCode = rawValues[(0, import_stateMapping.getLuxIdByKey)("WP_BZ_akt")];
    let coolingStr = lang === "de" ? "Unbekannt" : "Unknown";
    if (coolingOpMode === 0) {
      coolingStr = lang === "de" ? "Aus" : "Off";
    } else if (coolingOpMode === 1) {
      if (currentStateCode === 7) {
        coolingStr = lang === "de" ? `K\xFChlen seit ${zeitStringText}` : `Cooling since ${zeitStringText}`;
      } else if (coolingReleaseTemp > Au\u00DFentemperatur) {
        const textKuehlgrenze = lang === "de" ? "K\xFChlgrenze" : "Cooling limit";
        coolingStr = `${textKuehlgrenze} (${coolingReleaseTemp.toFixed(1)} \xB0C)`;
      } else if (!isReleased) {
        coolingStr = lang === "de" ? "Wartet auf Timer-Freigabe" : "Waiting for timer release";
      } else {
        coolingStr = lang === "de" ? "Keine Anforderung / Bereit" : "No demand / Ready";
      }
    }
    const dpCooling = (0, import_stateMapping.getDpPath)("opStateCoolingString");
    if (isCreatedStateAvailable(adapter, dpCooling)) {
      await adapter.setStateChangedAsync(dpCooling, { val: coolingStr, ack: true });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Error updating status strings: ${msg}`, "error", adapter);
  }
}
async function updateTimerTables(adapter, rawParams) {
  try {
    const effectiveRawParams = rawParams && rawParams.length > 0 ? rawParams : adapter.currentRawParams;
    const hasRawSnapshot = Boolean(effectiveRawParams && effectiveRawParams.length > 0);
    const createdStates = adapter.createdStates;
    const configs = [
      { target: "heatingOperationTimerTableWeek", prefix: "HZ_MoSo_", end: "End", slots: 3 },
      { target: "heatingOperationTimerTable52MonFri", prefix: "HZ_MoFr_", end: "Ende", slots: 3 },
      { target: "heatingOperationTimerTable52SatSun", prefix: "HZ_SaSo_", end: "Ende", slots: 3 },
      { target: "heatingOperationTimerTableDayMonday", prefix: "HZ_Montag_", end: "Ende", slots: 3 },
      { target: "heatingOperationTimerTableDayTuesday", prefix: "HZ_Dienstag_", end: "Ende", slots: 3 },
      { target: "heatingOperationTimerTableDayWednesday", prefix: "HZ_Mittwoch_", end: "Ende", slots: 3 },
      { target: "heatingOperationTimerTableDayThursday", prefix: "HZ_Donnerstag_", end: "Ende", slots: 3 },
      { target: "heatingOperationTimerTableDayFriday", prefix: "HZ_Freitag_", end: "Ende", slots: 3 },
      { target: "heatingOperationTimerTableDaySaturday", prefix: "HZ_Samstag_", end: "Ende", slots: 3 },
      { target: "heatingOperationTimerTableDaySunday", prefix: "HZ_Sonntag_", end: "Ende", slots: 3 },
      { target: "hotWaterTableWeek", prefix: "WW_MoSo_", end: "End", slots: 5 },
      { target: "hotWaterTable52MonFri", prefix: "WW_MoFr_", end: "Ende", slots: 5 },
      { target: "hotWaterTable52SatSun", prefix: "WW_SaSo_", end: "Ende", slots: 5 },
      { target: "hotWaterTableDayMonday", prefix: "WW_Montag_", end: "Ende", slots: 5 },
      { target: "hotWaterTableDayTuesday", prefix: "WW_Dienstag_", end: "Ende", slots: 5 },
      { target: "hotWaterTableDayWednesday", prefix: "WW_Mittwoch_", end: "Ende", slots: 5 },
      { target: "hotWaterTableDayThursday", prefix: "WW_Donnerstag_", end: "Ende", slots: 5 },
      { target: "hotWaterTableDayFriday", prefix: "WW_Freitag_", end: "Ende", slots: 5 },
      { target: "hotWaterTableDaySaturday", prefix: "WW_Samstag_", end: "Ende", slots: 5 },
      { target: "hotWaterTableDaySunday", prefix: "WW_Sonntag_", end: "Ende", slots: 5 },
      { target: "hotWaterCircPumpTimerTableWeek", prefix: "Zirkulation_MoSo_", end: "End", slots: 5 },
      { target: "hotWaterCircPumpTimerTable52MonFri", prefix: "Zirkulation_MoFr_", end: "Ende", slots: 5 },
      { target: "hotWaterCircPumpTimerTable52SatSun", prefix: "Zirkulation_SaSo_", end: "Ende", slots: 5 },
      { target: "hotWaterCircPumpTimerTableDayMonday", prefix: "Zirkulation_Montag_", end: "Ende", slots: 5 },
      { target: "hotWaterCircPumpTimerTableDayTuesday", prefix: "Zirkulation_Dienstag_", end: "Ende", slots: 5 },
      {
        target: "hotWaterCircPumpTimerTableDayWednesday",
        prefix: "Zirkulation_Mittwoch_",
        end: "Ende",
        slots: 5
      },
      {
        target: "hotWaterCircPumpTimerTableDayThursday",
        prefix: "Zirkulation_Donnerstag_",
        end: "Ende",
        slots: 5
      },
      { target: "hotWaterCircPumpTimerTableDayFriday", prefix: "Zirkulation_Freitag_", end: "Ende", slots: 5 },
      { target: "hotWaterCircPumpTimerTableDaySaturday", prefix: "Zirkulation_Samstag_", end: "Ende", slots: 5 },
      { target: "hotWaterCircPumpTimerTableDaySunday", prefix: "Zirkulation_Sonntag_", end: "Ende", slots: 5 }
    ];
    const activeTablePaths = configs.map((c) => (0, import_stateMapping.getDpPath)(c.target)).filter(
      (p) => Boolean(p) && (!createdStates || createdStates.size === 0 || createdStates.has(p))
    );
    const cacheSignature = `${hasRawSnapshot ? "raw" : "state"}|${activeTablePaths.join(",")}`;
    const jsonCache = getTimerCacheMap(adapter, cacheSignature);
    const fallbackTimeCache = /* @__PURE__ */ new Map();
    const getTime = async (key) => {
      if (hasRawSnapshot && effectiveRawParams) {
        const luxIdx = (0, import_stateMapping.getLuxIdByKey)(key);
        if (luxIdx !== void 0 && luxIdx >= 0 && effectiveRawParams[luxIdx] !== void 0) {
          return formatSecondsToHHMM(effectiveRawParams[luxIdx]);
        }
      }
      if (fallbackTimeCache.has(key)) {
        return fallbackTimeCache.get(key) || "00:00";
      }
      try {
        const dpPath = (0, import_stateMapping.getDpPath)(key);
        if (!dpPath) {
          return "00:00";
        }
        const state = await adapter.getStateAsync(dpPath);
        if (state && (0, import_costManager.hasGoodStateQuality)(state) && (0, import_costManager.hasConfirmedState)(state)) {
          if (typeof state.val === "number" && Number.isFinite(state.val)) {
            const formatted = formatSecondsToHHMM(state.val);
            fallbackTimeCache.set(key, formatted);
            return formatted;
          }
          if (typeof state.val === "string") {
            const sec = (0, import_convert.timeStringToSeconds)(state.val, false);
            if (Number.isFinite(sec)) {
              const formatted = formatSecondsToHHMM(sec);
              fallbackTimeCache.set(key, formatted);
              return formatted;
            }
          }
        }
        return "00:00";
      } catch {
        return "00:00";
      }
    };
    const processTable = async (targetKey, prefix, endStr, slots) => {
      try {
        const targetPath = (0, import_stateMapping.getDpPath)(targetKey);
        if (!targetPath) {
          return;
        }
        if (createdStates && createdStates.size > 0 && !createdStates.has(targetPath)) {
          return;
        }
        const table = [];
        for (let i = 1; i <= slots; i++) {
          const [onTime, offTime] = await Promise.all([
            getTime(`${prefix}Start${i}`),
            getTime(`${prefix}${endStr}${i}`)
          ]);
          table.push({ on: onTime, off: offTime });
        }
        const jsonStr = JSON.stringify(table, null, 2);
        if (jsonCache.get(targetPath) === jsonStr) {
          return;
        }
        await adapter.setStateChangedAsync(targetPath, { val: jsonStr, ack: true });
        jsonCache.set(targetPath, jsonStr);
      } catch (tableErr) {
        const msg = tableErr instanceof Error ? tableErr.message : String(tableErr);
        (0, import_logger.writeLog)(`[VirtualStates] Failed updating timer table '${targetKey}': ${msg}`, "debug", adapter);
      }
    };
    await Promise.all(configs.map((cfg) => processTable(cfg.target, cfg.prefix, cfg.end, cfg.slots)));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Error generating JSON timer tables: ${msg}`, "error", adapter);
  }
}
async function updateCustomStates(adapter, rawValues, rawParams) {
  const cfg = adapter.config;
  const lang = (0, import_codes.normalizeCodeLanguage)(cfg.language);
  const validatedStates = (0, import_objectManager.getValidatedCustomStates)(cfg.custom_states);
  for (const entry of validatedStates) {
    try {
      const { config: custom, luxId, stateId, parsedFactor } = entry;
      const rawArray = custom.source === "parameter" ? rawParams : rawValues;
      const rawVal = rawArray[luxId];
      if (rawVal === void 0) {
        continue;
      }
      let finalVal;
      if (custom.type === "number") {
        const numericRaw = Number(rawVal);
        const factor = parsedFactor != null ? parsedFactor : 1;
        finalVal = Number.isFinite(numericRaw) ? Math.round(numericRaw * factor * 1e4) / 1e4 : null;
      } else if (custom.type === "boolean") {
        finalVal = rawVal === 1 || String(rawVal).toLowerCase() === "true";
      } else if (custom.type === "datetime") {
        const formatted = (0, import_convert.formatUnixTimestamp)(rawVal, {
          reference: "device_utc",
          language: lang,
          includeSeconds: true,
          includeReferenceLabel: true,
          zeroMeansReset: true
        });
        finalVal = formatted.text;
      } else {
        finalVal = String(rawVal);
      }
      await adapter.setStateChangedAsync(stateId, { val: finalVal, ack: true });
    } catch (entryErr) {
      const msg = entryErr instanceof Error ? entryErr.message : String(entryErr);
      (0, import_logger.writeLog)(`[VirtualStates] Error updating custom state '${entry.stateId}': ${msg}`, "warn", adapter);
    }
  }
}
async function setChangedSystemState(adapter, key, value) {
  const dp = (0, import_stateMapping.getDpPath)(key);
  if (dp) {
    await adapter.setStateChangedAsync(dp, { val: value, ack: true });
  }
}
function createFirmwareString(buf) {
  if (!buf || !Array.isArray(buf)) {
    return "Unknown";
  }
  const str = buf.filter((v) => typeof v === "number" && Number.isFinite(v) && v !== 0).map((v) => String.fromCharCode(v)).join("").trim();
  return str || "Unknown";
}
function int2ipAddress(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "0.0.0.0";
  }
  const part1 = value & 255;
  const part2 = value >>> 8 & 255;
  const part3 = value >>> 16 & 255;
  const part4 = value >>> 24 & 255;
  return `${part4}.${part3}.${part2}.${part1}`;
}
async function updateSystemInfos(adapter, rawValues) {
  try {
    const cfg = adapter.config;
    const lang = (0, import_codes.normalizeCodeLanguage)(cfg.language);
    const firmwareBuf = rawValues.slice(81, 91);
    const firmwareString = createFirmwareString(firmwareBuf);
    adapter.systemFirmware = firmwareString;
    await setChangedSystemState(adapter, "firmware", firmwareString);
    const ipAddress = int2ipAddress(rawValues[91]);
    await setChangedSystemState(adapter, "ip_address", ipAddress);
    const subnet = int2ipAddress(rawValues[92]);
    await setChangedSystemState(adapter, "subnet", subnet);
    const broadcastAddress = int2ipAddress(rawValues[93]);
    await setChangedSystemState(adapter, "broadcast_address", broadcastAddress);
    const gateway = int2ipAddress(rawValues[94]);
    await setChangedSystemState(adapter, "standard_gateway", gateway);
    const hpTypeIndex = rawValues[78];
    const hpTypeString = (0, import_codes.resolveCode)("hp_type", hpTypeIndex, lang).label;
    await setChangedSystemState(adapter, "heatpump_type", hpTypeString);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Error updating system information: ${msg}`, "error", adapter);
  }
}
function formatDurationDetailed(totalSeconds, lang) {
  const safeSec = Number.isFinite(totalSeconds) && totalSeconds > 0 ? Math.floor(totalSeconds) : 0;
  const d = Math.floor(safeSec / 86400);
  const h = Math.floor(safeSec % 86400 / 3600);
  const m = Math.floor(safeSec % 3600 / 60);
  const s = safeSec % 60;
  const hms = `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  const compact = d > 0 ? `${d}d ${hms}` : hms;
  const dText = lang === "de" ? d === 1 ? "Tag" : "Tage" : d === 1 ? "day" : "days";
  const hText = lang === "de" ? h === 1 ? "Stunde" : "Stunden" : h === 1 ? "hour" : "hours";
  const mText = lang === "de" ? m === 1 ? "Minute" : "Minuten" : m === 1 ? "minute" : "minutes";
  const sText = lang === "de" ? s === 1 ? "Sekunde" : "Sekunden" : s === 1 ? "second" : "seconds";
  const parts = [];
  if (d > 0) {
    parts.push(`${d} ${dText}`);
  }
  parts.push(`${h} ${hText}`, `${m} ${mText}`, `${s} ${sText}`);
  return { compact, text: parts.join(" ") };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  calculateTemperatureSpread,
  calculateTotalEnergy,
  calculateTotalThermalEnergy,
  clearVirtualStatesState,
  invalidateTimerTableCache,
  updateCustomStates,
  updateErrorHistory,
  updateOutageHistory,
  updateStatusStrings,
  updateSystemInfos,
  updateTimerTables
});
//# sourceMappingURL=virtualStates.js.map
