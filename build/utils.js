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
var utils_exports = {};
__export(utils_exports, {
  delay: () => delay,
  getNumber: () => getNumber
});
module.exports = __toCommonJS(utils_exports);
function getNumber(state, fallback = 0) {
  if (typeof (state == null ? void 0 : state.val) === "number") {
    return Number.isFinite(state.val) ? state.val : fallback;
  }
  if (typeof (state == null ? void 0 : state.val) === "string") {
    const trimmed = state.val.trim().replace(",", ".");
    if (trimmed !== "") {
      const parsed = Number(trimmed);
      return Number.isFinite(parsed) ? parsed : fallback;
    }
  }
  return fallback;
}
function delay(adapter, ms) {
  return new Promise((resolve) => {
    const handle = adapter.setTimeout(() => resolve(), ms);
    if (handle === void 0) {
      resolve();
    }
  });
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  delay,
  getNumber
});
//# sourceMappingURL=utils.js.map
