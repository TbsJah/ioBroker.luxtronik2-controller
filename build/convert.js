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
  dateStringToUnixSeconds: () => dateStringToUnixSeconds,
  formatTimerSecondsToTime: () => formatTimerSecondsToTime,
  timeStringToSeconds: () => timeStringToSeconds
});
module.exports = __toCommonJS(convert_exports);
function timeStringToSeconds(timeStr, allowDuration = false) {
  if (typeof timeStr !== "string") {
    return NaN;
  }
  const trimmed = timeStr.trim();
  const pattern = allowDuration ? /^(\d{1,4}):(\d{2})(?::(\d{2}))?$/ : /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;
  const timeMatch = trimmed.match(pattern);
  if (!timeMatch) {
    return NaN;
  }
  const h = Number(timeMatch[1]);
  const m = Number(timeMatch[2]);
  const s = timeMatch[3] !== void 0 ? Number(timeMatch[3]) : 0;
  if (!Number.isInteger(h) || !Number.isInteger(m) || !Number.isInteger(s)) {
    return NaN;
  }
  if (m < 0 || m > 59 || s < 0 || s > 59) {
    return NaN;
  }
  if (allowDuration) {
    if (h < 0 || h > 9999) {
      return NaN;
    }
    return h * 3600 + m * 60 + s;
  }
  if (h < 0 || h > 24) {
    return NaN;
  }
  if (h === 24 && (m !== 0 || s !== 0)) {
    return NaN;
  }
  return h * 3600 + m * 60 + s;
}
function buildValidatedUtcSeconds(year, month, day, hour = 0, minute = 0, second = 0) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day) || !Number.isInteger(hour) || !Number.isInteger(minute) || !Number.isInteger(second)) {
    return NaN;
  }
  if (year < 1970 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) {
    return NaN;
  }
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
    return NaN;
  }
  const ms = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(ms);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day || check.getUTCHours() !== hour || check.getUTCMinutes() !== minute || check.getUTCSeconds() !== second) {
    return NaN;
  }
  const seconds = Math.floor(ms / 1e3);
  return seconds >= 0 && seconds <= 2147483647 ? seconds : NaN;
}
function dateStringToUnixSeconds(dateVal) {
  if (typeof dateVal === "number") {
    if (!Number.isFinite(dateVal) || dateVal < 0) {
      return NaN;
    }
    const seconds = dateVal > 1e11 ? Math.floor(dateVal / 1e3) : Math.floor(dateVal);
    return seconds <= 2147483647 ? seconds : NaN;
  }
  if (typeof dateVal !== "string") {
    return NaN;
  }
  const trimmed = dateVal.trim();
  if (trimmed === "") {
    return NaN;
  }
  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num < 0) {
      return NaN;
    }
    const seconds = num > 1e11 ? Math.floor(num / 1e3) : Math.floor(num);
    return seconds <= 2147483647 ? seconds : NaN;
  }
  const isoLocalMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (isoLocalMatch) {
    return buildValidatedUtcSeconds(
      Number(isoLocalMatch[1]),
      Number(isoLocalMatch[2]),
      Number(isoLocalMatch[3]),
      isoLocalMatch[4] !== void 0 ? Number(isoLocalMatch[4]) : 0,
      isoLocalMatch[5] !== void 0 ? Number(isoLocalMatch[5]) : 0,
      isoLocalMatch[6] !== void 0 ? Number(isoLocalMatch[6]) : 0
    );
  }
  const deMatch = trimmed.match(/^(\d{2})\.(\d{2})\.(\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (deMatch) {
    return buildValidatedUtcSeconds(
      Number(deMatch[3]),
      Number(deMatch[2]),
      Number(deMatch[1]),
      deMatch[4] !== void 0 ? Number(deMatch[4]) : 0,
      deMatch[5] !== void 0 ? Number(deMatch[5]) : 0,
      deMatch[6] !== void 0 ? Number(deMatch[6]) : 0
    );
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(trimmed)) {
    const datePart = trimmed.substring(0, 10).split("-").map(Number);
    if (Number.isNaN(buildValidatedUtcSeconds(datePart[0], datePart[1], datePart[2]))) {
      return NaN;
    }
    const parsedMs = Date.parse(trimmed);
    if (!Number.isFinite(parsedMs) || parsedMs < 0) {
      return NaN;
    }
    const seconds = Math.floor(parsedMs / 1e3);
    return seconds <= 2147483647 ? seconds : NaN;
  }
  return NaN;
}
function formatTimerSecondsToTime(totalSeconds) {
  const numeric = Number(totalSeconds);
  const safeSeconds = Number.isFinite(numeric) ? Math.max(0, Math.floor(numeric)) : 0;
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor(safeSeconds % 3600 / 60);
  const seconds = safeSeconds % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  dateStringToUnixSeconds,
  formatTimerSecondsToTime,
  timeStringToSeconds
});
//# sourceMappingURL=convert.js.map
