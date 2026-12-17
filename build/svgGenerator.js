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
var svgGenerator_exports = {};
__export(svgGenerator_exports, {
  HEAT_CURVE_CONVENTIONS: () => HEAT_CURVE_CONVENTIONS,
  generateHeatCurveSVG: () => generateHeatCurveSVG
});
module.exports = __toCommonJS(svgGenerator_exports);
const HEAT_CURVE_CONVENTIONS = {
  outsideMinC: -20,
  outsideMaxC: 20,
  defaultBasePointC: 21.7,
  defaultEndPointC: 23,
  minSetpointC: 5,
  maxSetpointC: 90,
  defaultYMinC: 15,
  defaultYMaxC: 45,
  minOffsetK: -15,
  maxOffsetK: 15,
  minHeatingLimitC: -10,
  maxHeatingLimitC: 30,
  minMeasuredTempC: -40,
  maxMeasuredTempC: 95,
  temperatureUnit: "\xB0C",
  deltaUnit: "K",
  maxGridLinesY: 16
};
function escapeXml(text) {
  const amp = String.fromCharCode(38);
  return text.replace(/&/g, `${amp}amp;`).replace(/</g, `${amp}lt;`).replace(/>/g, `${amp}gt;`).replace(/"/g, `${amp}quot;`).replace(/'/g, `${amp}#39;`);
}
function formatDecimal(value, digits, lang) {
  const fixed = value.toFixed(digits);
  return lang === "de" ? fixed.replace(".", ",") : fixed;
}
function sanitizeSetpoint(raw, fallback) {
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return { value: fallback, clamped: false };
  }
  if (raw < HEAT_CURVE_CONVENTIONS.minSetpointC) {
    return { value: HEAT_CURVE_CONVENTIONS.minSetpointC, clamped: true };
  }
  if (raw > HEAT_CURVE_CONVENTIONS.maxSetpointC) {
    return { value: HEAT_CURVE_CONVENTIONS.maxSetpointC, clamped: true };
  }
  return { value: Math.round(raw * 100) / 100, clamped: false };
}
function sanitizeOptionalMetric(raw, min, max) {
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return null;
  }
  if (raw < min || raw > max) {
    return null;
  }
  return Math.round(raw * 100) / 100;
}
function computeBoundedYScale(minVal, maxVal) {
  const minY = Math.max(0, Math.min(HEAT_CURVE_CONVENTIONS.defaultYMinC, Math.floor(minVal / 5) * 5 - 5));
  const maxY = Math.min(100, Math.max(HEAT_CURVE_CONVENTIONS.defaultYMaxC, Math.ceil(maxVal / 5) * 5 + 5));
  const ySpan = Math.max(5, maxY - minY);
  let yStep = 5;
  if (ySpan / yStep > HEAT_CURVE_CONVENTIONS.maxGridLinesY) {
    yStep = 10;
  }
  if (ySpan / yStep > HEAT_CURVE_CONVENTIONS.maxGridLinesY) {
    yStep = 20;
  }
  const alignedMinY = Math.floor(minY / yStep) * yStep;
  const alignedMaxY = Math.ceil(maxY / yStep) * yStep;
  return { minY: alignedMinY, maxY: Math.max(alignedMinY + yStep, alignedMaxY), yStep };
}
function buildThemeStyles(theme) {
  const lightVars = `
		--hc-bg: #ffffff;
		--hc-border: #d0d7de;
		--hc-grid-main: #b8c2cc;
		--hc-grid-sub: #e6ebf1;
		--hc-text: #1f2937;
		--hc-muted: #52606d;
		--hc-curve: #c62828;
		--hc-offset: #6a1b9a;
		--hc-limit: #b45309;
		--hc-limit-shade: rgba(180, 83, 9, 0.08);
		--hc-label: #1565c0;
		--hc-actual: #047857;
		--hc-target: #0284c7;
		--hc-badge-bg: #f3f4f6;
		--hc-warn: #b45309;
	`;
  const darkVars = `
		--hc-bg: #111827;
		--hc-border: #374151;
		--hc-grid-main: #4b5563;
		--hc-grid-sub: #1f2937;
		--hc-text: #f3f4f6;
		--hc-muted: #9ca3af;
		--hc-curve: #f87171;
		--hc-offset: #c084fc;
		--hc-limit: #fbbf24;
		--hc-limit-shade: rgba(251, 191, 36, 0.12);
		--hc-label: #60a5fa;
		--hc-actual: #34d399;
		--hc-target: #38bdf8;
		--hc-badge-bg: #1f2937;
		--hc-warn: #fbbf24;
	`;
  const rootBlock = theme === "dark" ? darkVars : lightVars;
  const mediaBlock = theme === "auto" ? `@media (prefers-color-scheme: dark) { svg { ${darkVars} } }` : "";
  return `<style>
		svg { ${rootBlock} font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif; }
		${mediaBlock}
		.hc-bg { fill: var(--hc-bg); stroke: var(--hc-border); stroke-width: 1; }
		.hc-grid-main { stroke: var(--hc-grid-main); stroke-width: 1.25; }
		.hc-grid-sub { stroke: var(--hc-grid-sub); stroke-width: 1; }
		.hc-axis-label { font-size: 13px; fill: var(--hc-muted); }
		.hc-axis-title { font-size: 14px; font-weight: 600; fill: var(--hc-text); }
		.hc-subtitle { font-size: 12px; fill: var(--hc-muted); }
		.hc-warn-text { font-size: 12px; font-weight: 600; fill: var(--hc-warn); }
		.hc-curve { stroke: var(--hc-curve); stroke-width: 3; stroke-linecap: round; fill: none; }
		.hc-point { fill: var(--hc-curve); cursor: crosshair; }
		.hc-offset-curve { stroke: var(--hc-offset); stroke-width: 2.25; stroke-dasharray: 7 5; stroke-linecap: round; fill: none; }
		.hc-limit-line { stroke: var(--hc-limit); stroke-width: 1.75; stroke-dasharray: 3 4; }
		.hc-limit-shade { fill: var(--hc-limit-shade); }
		.hc-limit-label { font-size: 12px; font-weight: 600; fill: var(--hc-limit); }
		.hc-endpoint-label { font-size: 13px; font-weight: 700; fill: var(--hc-label); }
		.hc-marker-actual { fill: var(--hc-actual); stroke: var(--hc-bg); stroke-width: 1.5; }
		.hc-marker-target { fill: var(--hc-target); stroke: var(--hc-bg); stroke-width: 1.5; }
		.hc-marker-text { font-size: 12px; font-weight: 600; fill: var(--hc-text); }
		.hc-legend-text { font-size: 12px; fill: var(--hc-text); }
	</style>`;
}
function generateHeatCurveSVG(fusspunkt, endpunkt, options = {}) {
  const lang = options.language === "en" ? "en" : "de";
  const theme = options.theme === "light" || options.theme === "dark" ? options.theme : "auto";
  const isDe = lang === "de";
  const fpSanitized = sanitizeSetpoint(fusspunkt, HEAT_CURVE_CONVENTIONS.defaultBasePointC);
  const epSanitized = sanitizeSetpoint(endpunkt, HEAT_CURVE_CONVENTIONS.defaultEndPointC);
  const safeFp = fpSanitized.value;
  const safeEp = epSanitized.value;
  const wasClamped = fpSanitized.clamped || epSanitized.clamped;
  const isInverted = safeEp < safeFp;
  const isFlat = safeEp === safeFp;
  const offsetK = sanitizeOptionalMetric(
    options.offsetK,
    HEAT_CURVE_CONVENTIONS.minOffsetK,
    HEAT_CURVE_CONVENTIONS.maxOffsetK
  );
  const hasActiveOffset = offsetK !== null && Math.abs(offsetK) >= 0.05;
  const heatingLimitC = sanitizeOptionalMetric(
    options.heatingLimitC,
    HEAT_CURVE_CONVENTIONS.minHeatingLimitC,
    HEAT_CURVE_CONVENTIONS.maxHeatingLimitC
  );
  const outsideTempC = sanitizeOptionalMetric(
    options.outsideTempC,
    HEAT_CURVE_CONVENTIONS.minMeasuredTempC,
    HEAT_CURVE_CONVENTIONS.maxMeasuredTempC
  );
  const actualReturnTempC = sanitizeOptionalMetric(
    options.actualReturnTempC,
    HEAT_CURVE_CONVENTIONS.minMeasuredTempC,
    HEAT_CURVE_CONVENTIONS.maxMeasuredTempC
  );
  const targetReturnTempC = sanitizeOptionalMetric(
    options.targetReturnTempC,
    HEAT_CURVE_CONVENTIONS.minMeasuredTempC,
    HEAT_CURVE_CONVENTIONS.maxMeasuredTempC
  );
  const width = 800;
  const height = 430;
  const padding = { top: 56, right: 44, bottom: 72, left: 62 };
  const innerWidth = width - padding.left - padding.right;
  const innerHeight = height - padding.top - padding.bottom;
  const plotBottom = height - padding.bottom;
  const plotRight = width - padding.right;
  const yCandidates = [safeFp, safeEp];
  if (hasActiveOffset) {
    yCandidates.push(safeFp + offsetK, safeEp + offsetK);
  }
  if (outsideTempC !== null) {
    if (actualReturnTempC !== null) {
      yCandidates.push(actualReturnTempC);
    }
    if (targetReturnTempC !== null) {
      yCandidates.push(targetReturnTempC);
    }
  }
  const { minY, maxY, yStep } = computeBoundedYScale(Math.min(...yCandidates), Math.max(...yCandidates));
  const ySpan = Math.max(5, maxY - minY);
  const xMin = HEAT_CURVE_CONVENTIONS.outsideMinC;
  const xMax = HEAT_CURVE_CONVENTIONS.outsideMaxC;
  const xSpan = xMax - xMin;
  const getX = (tAussen) => padding.left + (tAussen - xMin) / xSpan * innerWidth;
  const getY = (tSoll) => plotBottom - (tSoll - minY) / ySpan * innerHeight;
  const calcRlSoll = (tAussen) => safeFp + (safeEp - safeFp) / xSpan * (xMax - tAussen);
  const parts = [];
  parts.push(buildThemeStyles(theme));
  parts.push(`<rect class="hc-bg" x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="8" />`);
  const subtitle = isDe ? "Lineare Referenzkurve (Vorschau \u2013 ohne ger\xE4tespezifische Hysterese/Absenkung)" : "Linear reference curve (preview \u2014 excludes controller-specific hysteresis/setback)";
  parts.push(`<text class="hc-subtitle" x="${padding.left}" y="22">${escapeXml(subtitle)}</text>`);
  const statusHints = [];
  if (wasClamped) {
    statusHints.push(
      isDe ? `Werte auf ${HEAT_CURVE_CONVENTIONS.minSetpointC}\u2013${HEAT_CURVE_CONVENTIONS.maxSetpointC} \xB0C begrenzt` : `Values clamped to ${HEAT_CURVE_CONVENTIONS.minSetpointC}\u2013${HEAT_CURVE_CONVENTIONS.maxSetpointC} \xB0C`
    );
  }
  if (isInverted) {
    statusHints.push(
      isDe ? "Hinweis: Endpunkt < Fu\xDFpunkt (invertiert)" : "Note: End point < base point (inverted)"
    );
  } else if (isFlat) {
    statusHints.push(isDe ? "Konstante Kurve (Steigung 0)" : "Flat curve (slope 0)");
  }
  if (statusHints.length > 0) {
    parts.push(
      `<text class="hc-warn-text" x="${plotRight}" y="22" text-anchor="end">${escapeXml(statusHints.join(" \xB7 "))}</text>`
    );
  }
  if (heatingLimitC !== null && heatingLimitC >= xMin && heatingLimitC <= xMax) {
    const limitX = getX(heatingLimitC);
    const shadeWidth = Math.max(0, plotRight - limitX);
    if (shadeWidth > 0) {
      parts.push(
        `<rect class="hc-limit-shade" x="${limitX.toFixed(1)}" y="${padding.top}" width="${shadeWidth.toFixed(1)}" height="${innerHeight}" />`
      );
    }
    parts.push(
      `<line class="hc-limit-line" x1="${limitX.toFixed(1)}" y1="${padding.top}" x2="${limitX.toFixed(1)}" y2="${plotBottom}" />`
    );
    const limitAnchor = limitX > plotRight - 130 ? "end" : "start";
    const limitTextX = limitAnchor === "end" ? limitX - 6 : limitX + 6;
    const limitLabel = isDe ? `Heizgrenze ${formatDecimal(heatingLimitC, 1, lang)} \xB0C` : `Heating limit ${formatDecimal(heatingLimitC, 1, lang)} \xB0C`;
    parts.push(
      `<text class="hc-limit-label" x="${limitTextX.toFixed(1)}" y="${padding.top + 14}" text-anchor="${limitAnchor}">${escapeXml(limitLabel)}</text>`
    );
  }
  for (let t = xMin; t <= xMax; t += 5) {
    const x = getX(t);
    const isMain = t % 10 === 0;
    parts.push(
      `<line class="${isMain ? "hc-grid-main" : "hc-grid-sub"}" x1="${x.toFixed(1)}" y1="${padding.top}" x2="${x.toFixed(1)}" y2="${plotBottom}" />`
    );
    if (isMain) {
      parts.push(
        `<text class="hc-axis-label" x="${x.toFixed(1)}" y="${plotBottom + 20}" text-anchor="middle">${t} \xB0C</text>`
      );
    }
  }
  parts.push(
    `<text class="hc-axis-title" x="${width / 2}" y="${plotBottom + 40}" text-anchor="middle">${escapeXml(
      isDe ? "Au\xDFentemperatur (\xB0C)" : "Outside temperature (\xB0C)"
    )}</text>`
  );
  for (let t = minY; t <= maxY; t += yStep) {
    const y = getY(t);
    parts.push(
      `<line class="hc-grid-main" x1="${padding.left}" y1="${y.toFixed(1)}" x2="${plotRight}" y2="${y.toFixed(1)}" />`
    );
    parts.push(
      `<text class="hc-axis-label" x="${padding.left - 12}" y="${(y + 4).toFixed(1)}" text-anchor="end">${t}</text>`
    );
  }
  parts.push(
    `<text class="hc-axis-title" x="18" y="${padding.top + innerHeight / 2}" text-anchor="middle" transform="rotate(-90, 18, ${padding.top + innerHeight / 2})">${escapeXml(
      isDe ? "R\xFCcklauf Soll (\xB0C)" : "Return target (\xB0C)"
    )}</text>`
  );
  const leftX = getX(xMin);
  const leftY = getY(safeEp);
  const rightX = getX(xMax);
  const rightY = getY(safeFp);
  parts.push(
    `<line class="hc-curve" x1="${leftX.toFixed(1)}" y1="${leftY.toFixed(1)}" x2="${rightX.toFixed(1)}" y2="${rightY.toFixed(1)}" />`
  );
  if (hasActiveOffset) {
    const offLeftY = getY(safeEp + offsetK);
    const offRightY = getY(safeFp + offsetK);
    parts.push(
      `<line class="hc-offset-curve" x1="${leftX.toFixed(1)}" y1="${offLeftY.toFixed(1)}" x2="${rightX.toFixed(1)}" y2="${offRightY.toFixed(1)}" />`
    );
  }
  for (let t = xMin; t <= xMax; t += 1) {
    const rl = calcRlSoll(t);
    const cx = getX(t);
    const cy = getY(rl);
    const baseTip = isDe ? `Au\xDFen: ${t} \xB0C | Referenz RL-Soll: ${formatDecimal(rl, 2, lang)} \xB0C` : `Outside: ${t} \xB0C | Reference return target: ${formatDecimal(rl, 2, lang)} \xB0C`;
    const offsetTip = hasActiveOffset ? isDe ? ` | Mit Offset (${offsetK > 0 ? "+" : ""}${formatDecimal(offsetK, 1, lang)} K): ${formatDecimal(rl + offsetK, 2, lang)} \xB0C` : ` | With offset (${offsetK > 0 ? "+" : ""}${formatDecimal(offsetK, 1, lang)} K): ${formatDecimal(rl + offsetK, 2, lang)} \xB0C` : "";
    parts.push(
      `<circle class="hc-point" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3.2"><title>${escapeXml(baseTip + offsetTip)}</title></circle>`
    );
  }
  if (outsideTempC !== null && (actualReturnTempC !== null || targetReturnTempC !== null)) {
    const clampedOut = Math.max(xMin, Math.min(xMax, outsideTempC));
    const mx = getX(clampedOut);
    const labelAnchor = mx > plotRight - 150 ? "end" : "start";
    const labelDx = labelAnchor === "end" ? -10 : 10;
    if (targetReturnTempC !== null) {
      const my = getY(targetReturnTempC);
      const targetText = isDe ? `RL-Soll: ${formatDecimal(targetReturnTempC, 1, lang)} \xB0C` : `Target: ${formatDecimal(targetReturnTempC, 1, lang)} \xB0C`;
      const targetTip = isDe ? `Realer RL-Soll bei ${formatDecimal(outsideTempC, 1, lang)} \xB0C Au\xDFen: ${formatDecimal(targetReturnTempC, 1, lang)} \xB0C` : `Actual return target at ${formatDecimal(outsideTempC, 1, lang)} \xB0C outside: ${formatDecimal(targetReturnTempC, 1, lang)} \xB0C`;
      parts.push(
        `<polygon class="hc-marker-target" points="${mx.toFixed(1)},${(my - 6).toFixed(1)} ${(mx + 6).toFixed(1)},${my.toFixed(1)} ${mx.toFixed(1)},${(my + 6).toFixed(1)} ${(mx - 6).toFixed(1)},${my.toFixed(1)}"><title>${escapeXml(targetTip)}</title></polygon>`
      );
      parts.push(
        `<text class="hc-marker-text" x="${(mx + labelDx).toFixed(1)}" y="${(my - 8).toFixed(1)}" text-anchor="${labelAnchor}">${escapeXml(targetText)}</text>`
      );
    }
    if (actualReturnTempC !== null) {
      const my = getY(actualReturnTempC);
      const actualText = isDe ? `RL-Ist: ${formatDecimal(actualReturnTempC, 1, lang)} \xB0C` : `Actual: ${formatDecimal(actualReturnTempC, 1, lang)} \xB0C`;
      const actualTip = isDe ? `Realer RL-Ist bei ${formatDecimal(outsideTempC, 1, lang)} \xB0C Au\xDFen: ${formatDecimal(actualReturnTempC, 1, lang)} \xB0C` : `Actual return temp at ${formatDecimal(outsideTempC, 1, lang)} \xB0C outside: ${formatDecimal(actualReturnTempC, 1, lang)} \xB0C`;
      const textDy = targetReturnTempC !== null && Math.abs(actualReturnTempC - targetReturnTempC) < 2 ? 16 : -8;
      parts.push(
        `<rect class="hc-marker-actual" x="${(mx - 5).toFixed(1)}" y="${(my - 5).toFixed(1)}" width="10" height="10" rx="1.5"><title>${escapeXml(actualTip)}</title></rect>`
      );
      parts.push(
        `<text class="hc-marker-text" x="${(mx + labelDx).toFixed(1)}" y="${(my + textDy).toFixed(1)}" text-anchor="${labelAnchor}">${escapeXml(actualText)}</text>`
      );
    }
  }
  const leftLabelY = Math.max(padding.top + 16, Math.min(plotBottom - 8, leftY - 12));
  const rightLabelY = Math.max(padding.top + 16, Math.min(plotBottom - 8, rightY - 12));
  const epLabel = isDe ? `Endpunkt (-20 \xB0C): ${formatDecimal(safeEp, 1, lang)} \xB0C` : `End point (-20 \xB0C): ${formatDecimal(safeEp, 1, lang)} \xB0C`;
  const fpLabel = isDe ? `Fu\xDFpunkt (+20 \xB0C): ${formatDecimal(safeFp, 1, lang)} \xB0C` : `Base point (+20 \xB0C): ${formatDecimal(safeFp, 1, lang)} \xB0C`;
  parts.push(
    `<text class="hc-endpoint-label" x="${(leftX + 10).toFixed(1)}" y="${leftLabelY.toFixed(1)}" text-anchor="start">${escapeXml(epLabel)}</text>`
  );
  parts.push(
    `<text class="hc-endpoint-label" x="${(rightX - 10).toFixed(1)}" y="${rightLabelY.toFixed(1)}" text-anchor="end">${escapeXml(fpLabel)}</text>`
  );
  const legendY = height - 14;
  let legendX = padding.left;
  parts.push(
    `<line class="hc-curve" x1="${legendX}" y1="${legendY - 4}" x2="${legendX + 18}" y2="${legendY - 4}" />`
  );
  parts.push(
    `<text class="hc-legend-text" x="${legendX + 24}" y="${legendY}">${escapeXml(
      isDe ? "Referenzkurve" : "Reference curve"
    )}</text>`
  );
  legendX += isDe ? 132 : 138;
  if (hasActiveOffset) {
    const sign = offsetK > 0 ? "+" : "";
    parts.push(
      `<line class="hc-offset-curve" x1="${legendX}" y1="${legendY - 4}" x2="${legendX + 18}" y2="${legendY - 4}" />`
    );
    parts.push(
      `<text class="hc-legend-text" x="${legendX + 24}" y="${legendY}">${escapeXml(
        `Offset ${sign}${formatDecimal(offsetK, 1, lang)} K`
      )}</text>`
    );
    legendX += 130;
  }
  if (outsideTempC !== null && targetReturnTempC !== null) {
    parts.push(
      `<polygon class="hc-marker-target" points="${legendX + 6},${legendY - 9} ${legendX + 11},${legendY - 4} ${legendX + 6},${legendY + 1} ${legendX + 1},${legendY - 4}" />`
    );
    parts.push(
      `<text class="hc-legend-text" x="${legendX + 17}" y="${legendY}">${escapeXml(
        isDe ? "RL-Soll (live)" : "Return target (live)"
      )}</text>`
    );
    legendX += isDe ? 112 : 140;
  }
  if (outsideTempC !== null && actualReturnTempC !== null) {
    parts.push(
      `<rect class="hc-marker-actual" x="${legendX}" y="${legendY - 9}" width="10" height="10" rx="1.5" />`
    );
    parts.push(
      `<text class="hc-legend-text" x="${legendX + 16}" y="${legendY}">${escapeXml(
        isDe ? "RL-Ist (live)" : "Return actual (live)"
      )}</text>`
    );
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" height="100%" role="img" aria-label="${escapeXml(
    isDe ? "Heizkurven-Referenzvorschau" : "Heating curve reference preview"
  )}">
	${parts.join("\n	")}
</svg>`;
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  HEAT_CURVE_CONVENTIONS,
  generateHeatCurveSVG
});
//# sourceMappingURL=svgGenerator.js.map
