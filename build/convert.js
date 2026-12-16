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
var convert_exports = {};
__export(convert_exports, {
  MAX_INT32_UNIX_SECONDS: () => MAX_INT32_UNIX_SECONDS,
  TIMESTAMP_CONVENTIONS: () => TIMESTAMP_CONVENTIONS,
  UNIX_MS_THRESHOLD: () => UNIX_MS_THRESHOLD,
  clockTimeToSeconds: () => clockTimeToSeconds,
  convertEnergyUnit: () => convertEnergyUnit,
  convertPowerUnit: () => convertPowerUnit,
  dateStringToUnixSeconds: () => dateStringToUnixSeconds,
  durationStringToSeconds: () => durationStringToSeconds,
  formatClockSeconds: () => formatClockSeconds,
  formatDurationSeconds: () => formatDurationSeconds,
  formatTimerSecondsToTime: () => formatTimerSecondsToTime,
  formatUnixTimestamp: () => formatUnixTimestamp,
  localDateStringToUnixSeconds: () => localDateStringToUnixSeconds,
  normalizeUnixTimestampMs: () => normalizeUnixTimestampMs,
  normalizeUnixTimestampSeconds: () => normalizeUnixTimestampSeconds,
  parseEnergyUnit: () => parseEnergyUnit,
  parsePowerUnit: () => parsePowerUnit,
  timeStringToSeconds: () => timeStringToSeconds,
  utcDateStringToUnixSeconds: () => utcDateStringToUnixSeconds
});
module.exports = __toCommonJS(convert_exports);
const MAX_INT32_UNIX_SECONDS = 2147483647;
const UNIX_MS_THRESHOLD = 1e11;
const TIMESTAMP_CONVENTIONS = {
  luxtronikParamUnit: "unix_seconds_int32",
  iobrokerStateUnit: "unix_milliseconds_utc",
  displayRule: "Always distinguish device time (controller clock/UTC) from browser/host local time; never treat 0, missing, and invalid values identically."
};
const STRICT_NUMBER_REGEX = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/;
const ISO_OFFSET_DATETIME_REGEX = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|([+-])(\d{2}):(\d{2}))$/;
const POWER_UNIT_TO_WATTS = {
  W: 1,
  kW: 1e3,
  MW: 1e6
};
const ENERGY_UNIT_TO_WH = {
  Wh: 1,
  kWh: 1e3,
  MWh: 1e6
};
function parseStrictFiniteNumber(raw) {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed || !STRICT_NUMBER_REGEX.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed.replace(",", "."));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}
function isMissingValue(raw) {
  if (raw === null || raw === void 0) {
    return true;
  }
  return typeof raw === "string" && raw.trim() === "";
}
function clockTimeToSeconds(timeStr) {
  if (typeof timeStr !== "string") {
    return NaN;
  }
  const trimmed = timeStr.trim();
  const timeMatch = trimmed.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!timeMatch) {
    return NaN;
  }
  const h = Number(timeMatch[1]);
  const m = Number(timeMatch[2]);
  const s = timeMatch[3] !== void 0 ? Number(timeMatch[3]) : 0;
  if (!Number.isInteger(h) || !Number.isInteger(m) || !Number.isInteger(s)) {
    return NaN;
  }
  if (h < 0 || h > 24 || m < 0 || m > 59 || s < 0 || s > 59) {
    return NaN;
  }
  if (h === 24 && (m !== 0 || s !== 0)) {
    return NaN;
  }
  return h * 3600 + m * 60 + s;
}
function durationStringToSeconds(durationStr) {
  if (typeof durationStr !== "string") {
    return NaN;
  }
  const trimmed = durationStr.trim();
  const durationMatch = trimmed.match(/^(\d{1,4}):(\d{2})(?::(\d{2}))?$/);
  if (!durationMatch) {
    return NaN;
  }
  const h = Number(durationMatch[1]);
  const m = Number(durationMatch[2]);
  const s = durationMatch[3] !== void 0 ? Number(durationMatch[3]) : 0;
  if (!Number.isInteger(h) || !Number.isInteger(m) || !Number.isInteger(s)) {
    return NaN;
  }
  if (h < 0 || h > 9999 || m < 0 || m > 59 || s < 0 || s > 59) {
    return NaN;
  }
  return h * 3600 + m * 60 + s;
}
function timeStringToSeconds(timeStr, allowDuration = false) {
  return allowDuration ? durationStringToSeconds(timeStr) : clockTimeToSeconds(timeStr);
}
function hasValidCalendarComponents(year, month, day, hour = 0, minute = 0, second = 0) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day) || !Number.isInteger(hour) || !Number.isInteger(minute) || !Number.isInteger(second)) {
    return false;
  }
  if (year < 1970 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
    return false;
  }
  const check = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day && check.getUTCHours() === hour && check.getUTCMinutes() === minute && check.getUTCSeconds() === second;
}
function buildValidatedUtcSeconds(year, month, day, hour = 0, minute = 0, second = 0) {
  if (!hasValidCalendarComponents(year, month, day, hour, minute, second)) {
    return NaN;
  }
  const ms = Date.UTC(year, month - 1, day, hour, minute, second);
  const seconds = Math.floor(ms / 1e3);
  return seconds >= 0 && seconds <= MAX_INT32_UNIX_SECONDS ? seconds : NaN;
}
function buildValidatedLocalSeconds(year, month, day, hour = 0, minute = 0, second = 0) {
  if (!hasValidCalendarComponents(year, month, day, hour, minute, second)) {
    return NaN;
  }
  const dt = new Date(year, month - 1, day, hour, minute, second, 0);
  if (dt.getFullYear() !== year || dt.getMonth() !== month - 1 || dt.getDate() !== day || dt.getHours() !== hour || dt.getMinutes() !== minute || dt.getSeconds() !== second) {
    return NaN;
  }
  const ms = dt.getTime();
  if (!Number.isFinite(ms) || ms < 0) {
    return NaN;
  }
  const seconds = Math.floor(ms / 1e3);
  return seconds >= 0 && seconds <= MAX_INT32_UNIX_SECONDS ? seconds : NaN;
}
function normalizeUnixTimestampSeconds(raw, enforceInt32 = true) {
  let numeric;
  if (typeof raw === "number") {
    numeric = raw;
  } else if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      return null;
    }
    numeric = Number(trimmed);
  } else {
    return null;
  }
  if (!Number.isFinite(numeric) || numeric < 0) {
    return null;
  }
  const seconds = numeric > UNIX_MS_THRESHOLD ? Math.floor(numeric / 1e3) : Math.floor(numeric);
  if (!Number.isFinite(seconds) || seconds < 0) {
    return null;
  }
  if (enforceInt32 && seconds > MAX_INT32_UNIX_SECONDS) {
    return null;
  }
  return seconds;
}
function normalizeUnixTimestampMs(raw) {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 0) {
      return null;
    }
    return raw > UNIX_MS_THRESHOLD ? Math.floor(raw) : Math.floor(raw * 1e3);
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) {
      return null;
    }
    if (/^\d+$/.test(trimmed)) {
      const num = Number(trimmed);
      if (!Number.isFinite(num) || num < 0) {
        return null;
      }
      return num > UNIX_MS_THRESHOLD ? Math.floor(num) : Math.floor(num * 1e3);
    }
    const secs = dateStringToUnixSeconds(trimmed, "utc");
    return Number.isFinite(secs) ? secs * 1e3 : null;
  }
  return null;
}
function parseDateToUnixSeconds(dateVal, timezoneMode) {
  const numericSeconds = normalizeUnixTimestampSeconds(dateVal, true);
  if (numericSeconds !== null) {
    return numericSeconds;
  }
  if (typeof dateVal !== "string") {
    return NaN;
  }
  const trimmed = dateVal.trim();
  if (trimmed === "") {
    return NaN;
  }
  const buildNaive = timezoneMode === "local" ? buildValidatedLocalSeconds : buildValidatedUtcSeconds;
  const isoNaiveMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (isoNaiveMatch) {
    return buildNaive(
      Number(isoNaiveMatch[1]),
      Number(isoNaiveMatch[2]),
      Number(isoNaiveMatch[3]),
      isoNaiveMatch[4] !== void 0 ? Number(isoNaiveMatch[4]) : 0,
      isoNaiveMatch[5] !== void 0 ? Number(isoNaiveMatch[5]) : 0,
      isoNaiveMatch[6] !== void 0 ? Number(isoNaiveMatch[6]) : 0
    );
  }
  const deMatch = trimmed.match(/^(\d{2})\.(\d{2})\.(\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (deMatch) {
    return buildNaive(
      Number(deMatch[3]),
      Number(deMatch[2]),
      Number(deMatch[1]),
      deMatch[4] !== void 0 ? Number(deMatch[4]) : 0,
      deMatch[5] !== void 0 ? Number(deMatch[5]) : 0,
      deMatch[6] !== void 0 ? Number(deMatch[6]) : 0
    );
  }
  const isoOffsetMatch = trimmed.match(ISO_OFFSET_DATETIME_REGEX);
  if (isoOffsetMatch) {
    const year = Number(isoOffsetMatch[1]);
    const month = Number(isoOffsetMatch[2]);
    const day = Number(isoOffsetMatch[3]);
    const hour = Number(isoOffsetMatch[4]);
    const minute = Number(isoOffsetMatch[5]);
    const second = isoOffsetMatch[6] !== void 0 ? Number(isoOffsetMatch[6]) : 0;
    if (!hasValidCalendarComponents(year, month, day, hour, minute, second)) {
      return NaN;
    }
    if (isoOffsetMatch[8] !== "Z") {
      const offHours = Number(isoOffsetMatch[10]);
      const offMinutes = Number(isoOffsetMatch[11]);
      if (offHours < 0 || offHours > 23 || offMinutes < 0 || offMinutes > 59) {
        return NaN;
      }
    }
    const parsedMs = Date.parse(trimmed);
    if (!Number.isFinite(parsedMs) || parsedMs < 0) {
      return NaN;
    }
    const seconds = Math.floor(parsedMs / 1e3);
    return seconds >= 0 && seconds <= MAX_INT32_UNIX_SECONDS ? seconds : NaN;
  }
  return NaN;
}
function utcDateStringToUnixSeconds(dateVal) {
  return parseDateToUnixSeconds(dateVal, "utc");
}
function localDateStringToUnixSeconds(dateVal) {
  return parseDateToUnixSeconds(dateVal, "local");
}
function dateStringToUnixSeconds(dateVal, timezoneMode = "utc") {
  return parseDateToUnixSeconds(dateVal, timezoneMode);
}
function formatPositiveSeconds(totalSeconds, includeSeconds) {
  const safeSeconds = Math.floor(totalSeconds);
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor(safeSeconds % 3600 / 60);
  const seconds = safeSeconds % 60;
  const hh = String(hours).padStart(2, "0");
  const mm = String(minutes).padStart(2, "0");
  return includeSeconds ? `${hh}:${mm}:${String(seconds).padStart(2, "0")}` : `${hh}:${mm}`;
}
function formatClockSeconds(rawSeconds, options = {}) {
  var _a, _b, _c;
  const isDe = options.language === "de";
  const includeSeconds = options.includeSeconds !== false;
  if (isMissingValue(rawSeconds)) {
    return {
      kind: "missing",
      seconds: null,
      text: (_a = options.missingText) != null ? _a : "\u2013"
    };
  }
  const num = parseStrictFiniteNumber(rawSeconds);
  if (num === null || num < 0 || num > 86400) {
    return {
      kind: "invalid",
      seconds: null,
      text: (_b = options.invalidText) != null ? _b : isDe ? "Ung\xFCltig" : "Invalid"
    };
  }
  const wholeSeconds = Math.floor(num);
  if (wholeSeconds === 0 && options.zeroMeansReset === true) {
    return {
      kind: "reset",
      seconds: 0,
      text: (_c = options.resetText) != null ? _c : isDe ? "Zur\xFCckgesetzt (00:00)" : "Reset (00:00)"
    };
  }
  return {
    kind: "value",
    seconds: wholeSeconds,
    text: formatPositiveSeconds(wholeSeconds, includeSeconds)
  };
}
function formatDurationSeconds(rawSeconds, options = {}) {
  var _a, _b, _c;
  const isDe = options.language === "de";
  const includeSeconds = options.includeSeconds !== false;
  if (isMissingValue(rawSeconds)) {
    return {
      kind: "missing",
      seconds: null,
      text: (_a = options.missingText) != null ? _a : "\u2013"
    };
  }
  const num = parseStrictFiniteNumber(rawSeconds);
  if (num === null || num < 0) {
    return {
      kind: "invalid",
      seconds: null,
      text: (_b = options.invalidText) != null ? _b : isDe ? "Ung\xFCltig" : "Invalid"
    };
  }
  const wholeSeconds = Math.floor(num);
  if (wholeSeconds === 0 && options.zeroMeansReset === true) {
    return {
      kind: "reset",
      seconds: 0,
      text: (_c = options.resetText) != null ? _c : isDe ? "Aus / Reset (0s)" : "Off / Reset (0s)"
    };
  }
  return {
    kind: "value",
    seconds: wholeSeconds,
    text: formatPositiveSeconds(wholeSeconds, includeSeconds)
  };
}
function formatUnixTimestamp(rawTimestamp, options = {}) {
  var _a;
  const reference = (_a = options.reference) != null ? _a : "device_utc";
  const isDe = options.language === "de";
  const includeSeconds = options.includeSeconds !== false;
  const includeReferenceLabel = options.includeReferenceLabel !== false;
  const zeroMeansReset = options.zeroMeansReset !== false;
  if (isMissingValue(rawTimestamp)) {
    return {
      kind: "missing",
      unixSeconds: null,
      unixMs: null,
      reference,
      isoUtc: null,
      text: "\u2013"
    };
  }
  const unixSeconds = dateStringToUnixSeconds(rawTimestamp, reference === "device_utc" ? "utc" : "local");
  if (!Number.isFinite(unixSeconds)) {
    return {
      kind: "invalid",
      unixSeconds: null,
      unixMs: null,
      reference,
      isoUtc: null,
      text: isDe ? "Ung\xFCltig" : "Invalid"
    };
  }
  if (unixSeconds === 0 && zeroMeansReset) {
    return {
      kind: "reset",
      unixSeconds: 0,
      unixMs: 0,
      reference,
      isoUtc: null,
      text: isDe ? "Deaktiviert (0)" : "Disabled (0)"
    };
  }
  const unixMs = unixSeconds * 1e3;
  const dt = new Date(unixMs);
  const useUtc = reference === "device_utc";
  const y = useUtc ? dt.getUTCFullYear() : dt.getFullYear();
  const m = String((useUtc ? dt.getUTCMonth() : dt.getMonth()) + 1).padStart(2, "0");
  const d = String(useUtc ? dt.getUTCDate() : dt.getDate()).padStart(2, "0");
  const hh = String(useUtc ? dt.getUTCHours() : dt.getHours()).padStart(2, "0");
  const mm = String(useUtc ? dt.getUTCMinutes() : dt.getMinutes()).padStart(2, "0");
  const ss = String(useUtc ? dt.getUTCSeconds() : dt.getSeconds()).padStart(2, "0");
  const datePart = `${y}-${m}-${d}`;
  const timePart = includeSeconds ? `${hh}:${mm}:${ss}` : `${hh}:${mm}`;
  const refLabel = !includeReferenceLabel ? "" : reference === "device_utc" ? isDe ? " (Ger\xE4tezeit/UTC)" : " (Device/UTC)" : reference === "browser_local" ? isDe ? " (Browserzeit)" : " (Browser local)" : isDe ? " (Lokalzeit)" : " (Local)";
  return {
    kind: "value",
    unixSeconds,
    unixMs,
    reference,
    isoUtc: dt.toISOString(),
    text: `${datePart} ${timePart}${refLabel}`
  };
}
function formatTimerSecondsToTime(totalSeconds, options) {
  if (options == null ? void 0 : options.distinguishSpecialStates) {
    return formatDurationSeconds(totalSeconds, {
      language: options.language,
      includeSeconds: true,
      zeroMeansReset: options.zeroMeansReset
    }).text;
  }
  const numeric = Number(totalSeconds);
  const safeSeconds = Number.isFinite(numeric) ? Math.max(0, Math.floor(numeric)) : 0;
  return formatPositiveSeconds(safeSeconds, true);
}
function parsePowerUnit(rawUnit) {
  if (typeof rawUnit !== "string") {
    return null;
  }
  const norm = rawUnit.trim().toLowerCase();
  if (norm === "w" || norm === "watt" || norm === "watts") {
    return "W";
  }
  if (norm === "kw" || norm === "kilowatt" || norm === "kilowatts") {
    return "kW";
  }
  if (norm === "mw" || norm === "megawatt" || norm === "megawatts") {
    return "MW";
  }
  return null;
}
function parseEnergyUnit(rawUnit) {
  if (typeof rawUnit !== "string") {
    return null;
  }
  const norm = rawUnit.trim().toLowerCase();
  if (norm === "wh") {
    return "Wh";
  }
  if (norm === "kwh") {
    return "kWh";
  }
  if (norm === "mwh") {
    return "MWh";
  }
  return null;
}
function convertPowerUnit(rawValue, fromUnit, toUnit = "W") {
  const num = parseStrictFiniteNumber(rawValue);
  const fromFactor = POWER_UNIT_TO_WATTS[fromUnit];
  const toFactor = POWER_UNIT_TO_WATTS[toUnit];
  if (num === null || !fromFactor || !toFactor) {
    return null;
  }
  const result = num * fromFactor / toFactor;
  return Number.isFinite(result) ? result : null;
}
function convertEnergyUnit(rawValue, fromUnit, toUnit = "kWh") {
  const num = parseStrictFiniteNumber(rawValue);
  const fromFactor = ENERGY_UNIT_TO_WH[fromUnit];
  const toFactor = ENERGY_UNIT_TO_WH[toUnit];
  if (num === null || !fromFactor || !toFactor) {
    return null;
  }
  const result = num * fromFactor / toFactor;
  return Number.isFinite(result) ? result : null;
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  MAX_INT32_UNIX_SECONDS,
  TIMESTAMP_CONVENTIONS,
  UNIX_MS_THRESHOLD,
  clockTimeToSeconds,
  convertEnergyUnit,
  convertPowerUnit,
  dateStringToUnixSeconds,
  durationStringToSeconds,
  formatClockSeconds,
  formatDurationSeconds,
  formatTimerSecondsToTime,
  formatUnixTimestamp,
  localDateStringToUnixSeconds,
  normalizeUnixTimestampMs,
  normalizeUnixTimestampSeconds,
  parseEnergyUnit,
  parsePowerUnit,
  timeStringToSeconds,
  utcDateStringToUnixSeconds
});
//# sourceMappingURL=convert.js.map
