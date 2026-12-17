/** Unterstütztes Farbschema für die SVG-Heizkurvenvorschau. */
export type HeatCurveSvgTheme = 'auto' | 'light' | 'dark';

/** Unterstützte Beschriftungssprache für die SVG-Heizkurvenvorschau. */
export type HeatCurveSvgLanguage = 'de' | 'en';

/**
 * Gemeinsame Achsen-, Grenzen- und Einheitenkonvention für die Backend-Vorschau (`svgGenerator.ts`)
 * und den Web-Heizkurven-Tuner (`<luxtronik-heatcurve-tuner>`).
 */
export const HEAT_CURVE_CONVENTIONS = {
	outsideMinC: -20,
	outsideMaxC: 20,
	defaultBasePointC: 21.7,
	defaultEndPointC: 23.0,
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
	temperatureUnit: '°C',
	deltaUnit: 'K',
	maxGridLinesY: 16,
} as const;

/** Optionale Live-Overlays und Darstellungsoptionen für `generateHeatCurveSVG()`. */
export interface HeatCurveSvgOptions {
	/** Optionale Parallelverschiebung (Offset) in Kelvin (zeichnet zweite gestrichelte Kurve) */
	offsetK?: number | null;
	/** Optionale Heizgrenze in °C (zeichnet vertikale Grenzlinie) */
	heatingLimitC?: number | null;
	/** Aktuelle Außentemperatur in °C (erforderlich zur Platzierung von RL-Ist-/RL-Soll-Markern) */
	outsideTempC?: number | null;
	/** Aktuelle reale Rücklauf-Isttemperatur in °C */
	actualReturnTempC?: number | null;
	/** Aktuelle reale Rücklauf-Solltemperatur in °C */
	targetReturnTempC?: number | null;
	/** Farbschema (`'auto'` nutzt `prefers-color-scheme`, `'light'` oder `'dark'`; Standard: `'auto'`) */
	theme?: HeatCurveSvgTheme;
	/** Ausgabesprache (`'de'` oder `'en'`; Standard: `'de'`) */
	language?: HeatCurveSvgLanguage;
}

/**
 * Escapet dynamische Texte sicher für SVG-/XML-Textknoten.
 *
 * @param text - Zu escapender Text.
 * @returns XML-sicherer String.
 */
function escapeXml(text: string): string {
	const amp = String.fromCharCode(38);
	return text
		.replace(/&/g, `${amp}amp;`)
		.replace(/</g, `${amp}lt;`)
		.replace(/>/g, `${amp}gt;`)
		.replace(/"/g, `${amp}quot;`)
		.replace(/'/g, `${amp}#39;`);
}

/**
 * Formatiert eine Zahl sprachabhängig mit fester Nachkommastellenanzahl.
 *
 * @param value - Zu formatierende Zahl.
 * @param digits - Anzahl Nachkommastellen.
 * @param lang - Zielsprache (`'de'` nutzt Komma, `'en'` nutzt Punkt).
 * @returns Formatierter Zahlenstring.
 */
function formatDecimal(value: number, digits: number, lang: HeatCurveSvgLanguage): string {
	const fixed = value.toFixed(digits);
	return lang === 'de' ? fixed.replace('.', ',') : fixed;
}

/**
 * Prüft und begrenzt einen Kurven-Stützpunkt auf sinnvolle physikalische Grenzen (`5..90 °C`).
 *
 * @param raw - Roher Eingabewert.
 * @param fallback - Standardwert bei `NaN`/`Infinity`.
 * @returns Begrenzter Wert und Flag, ob gekappt werden musste.
 */
function sanitizeSetpoint(raw: number, fallback: number): { value: number; clamped: boolean } {
	if (typeof raw !== 'number' || !Number.isFinite(raw)) {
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

/**
 * Validiert einen optionalen numerischen Mess- oder Parameterwert innerhalb eines plausiblen Bereichs.
 *
 * @param raw - Optionaler Rohwert.
 * @param min - Zulässige Untergrenze.
 * @param max - Zulässige Obergrenze.
 * @returns Validierte Zahl oder null.
 */
function sanitizeOptionalMetric(raw: number | null | undefined, min: number, max: number): number | null {
	if (typeof raw !== 'number' || !Number.isFinite(raw)) {
		return null;
	}
	if (raw < min || raw > max) {
		return null;
	}
	return Math.round(raw * 100) / 100;
}

/**
 * Berechnet eine begrenzte, gut lesbare Y-Achsen-Skala, sodass auch bei großen Kurven
 * niemals mehr als `HEAT_CURVE_CONVENTIONS.maxGridLinesY` Rasterlinien entstehen.
 *
 * @param minVal - Kleinster darzustellender Temperaturwert in °C.
 * @param maxVal - Größter darzustellender Temperaturwert in °C.
 * @returns Skalengrenzen (`minY`, `maxY`) und Schrittweite (`yStep`).
 */
function computeBoundedYScale(minVal: number, maxVal: number): { minY: number; maxY: number; yStep: number } {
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

/**
 * Erzeugt das theme-fähige CSS-Stylesheet für Light-, Dark- und Auto-Modus (`prefers-color-scheme`).
 *
 * @param theme - Gewünschtes Farbschema (`'auto'`, `'light'` oder `'dark'`).
 * @returns Inline-`<style>`-Block für das SVG.
 */
function buildThemeStyles(theme: HeatCurveSvgTheme): string {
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

	const rootBlock = theme === 'dark' ? darkVars : lightVars;
	const mediaBlock = theme === 'auto' ? `@media (prefers-color-scheme: dark) { svg { ${darkVars} } }` : '';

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

/**
 * Generiert eine theme-fähige SVG-Vektorgrafik der vereinfachten linearen Heizkurven-Referenz
 * basierend auf Fußpunkt (+20 °C) und Endpunkt (-20 °C) sowie optionalen Live-Overlays
 * (Parallelverschiebung, Heizgrenze, reale Rücklauf-Ist-/Sollpunkte).
 *
 * @param fusspunkt - Der gewünschte Rücklauf-Sollwert bei +20 °C Außentemperatur.
 * @param endpunkt - Der gewünschte Rücklauf-Sollwert bei -20 °C Außentemperatur.
 * @param options - Optionale Overlays (Offset, Heizgrenze, Live-Punkte), Theme und Sprache.
 * @returns Ein String mit dem vollständigen SVG-XML-Code.
 */
export function generateHeatCurveSVG(fusspunkt: number, endpunkt: number, options: HeatCurveSvgOptions = {}): string {
	const lang: HeatCurveSvgLanguage = options.language === 'en' ? 'en' : 'de';
	const theme: HeatCurveSvgTheme = options.theme === 'light' || options.theme === 'dark' ? options.theme : 'auto';
	const isDe = lang === 'de';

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
		HEAT_CURVE_CONVENTIONS.maxOffsetK,
	);
	const hasActiveOffset = offsetK !== null && Math.abs(offsetK) >= 0.05;

	const heatingLimitC = sanitizeOptionalMetric(
		options.heatingLimitC,
		HEAT_CURVE_CONVENTIONS.minHeatingLimitC,
		HEAT_CURVE_CONVENTIONS.maxHeatingLimitC,
	);

	const outsideTempC = sanitizeOptionalMetric(
		options.outsideTempC,
		HEAT_CURVE_CONVENTIONS.minMeasuredTempC,
		HEAT_CURVE_CONVENTIONS.maxMeasuredTempC,
	);
	const actualReturnTempC = sanitizeOptionalMetric(
		options.actualReturnTempC,
		HEAT_CURVE_CONVENTIONS.minMeasuredTempC,
		HEAT_CURVE_CONVENTIONS.maxMeasuredTempC,
	);
	const targetReturnTempC = sanitizeOptionalMetric(
		options.targetReturnTempC,
		HEAT_CURVE_CONVENTIONS.minMeasuredTempC,
		HEAT_CURVE_CONVENTIONS.maxMeasuredTempC,
	);

	const width = 800;
	const height = 430;
	const padding = { top: 56, right: 44, bottom: 72, left: 62 };
	const innerWidth = width - padding.left - padding.right;
	const innerHeight = height - padding.top - padding.bottom;
	const plotBottom = height - padding.bottom;
	const plotRight = width - padding.right;

	// Alle darzustellenden Y-Werte für eine begrenzte, konsistente Y-Skala berücksichtigen
	const yCandidates: number[] = [safeFp, safeEp];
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

	const getX = (tAussen: number): number => padding.left + ((tAussen - xMin) / xSpan) * innerWidth;
	const getY = (tSoll: number): number => plotBottom - ((tSoll - minY) / ySpan) * innerHeight;
	const calcRlSoll = (tAussen: number): number => safeFp + ((safeEp - safeFp) / xSpan) * (xMax - tAussen);

	const parts: string[] = [];
	parts.push(buildThemeStyles(theme));
	parts.push(`<rect class="hc-bg" x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="8" />`);

	// Titel / Kennzeichnung der vereinfachten Referenzkurve
	const subtitle = isDe
		? 'Lineare Referenzkurve (Vorschau – ohne gerätespezifische Hysterese/Absenkung)'
		: 'Linear reference curve (preview — excludes controller-specific hysteresis/setback)';
	parts.push(`<text class="hc-subtitle" x="${padding.left}" y="22">${escapeXml(subtitle)}</text>`);

	const statusHints: string[] = [];
	if (wasClamped) {
		statusHints.push(
			isDe
				? `Werte auf ${HEAT_CURVE_CONVENTIONS.minSetpointC}–${HEAT_CURVE_CONVENTIONS.maxSetpointC} °C begrenzt`
				: `Values clamped to ${HEAT_CURVE_CONVENTIONS.minSetpointC}–${HEAT_CURVE_CONVENTIONS.maxSetpointC} °C`,
		);
	}
	if (isInverted) {
		statusHints.push(
			isDe ? 'Hinweis: Endpunkt < Fußpunkt (invertiert)' : 'Note: End point < base point (inverted)',
		);
	} else if (isFlat) {
		statusHints.push(isDe ? 'Konstante Kurve (Steigung 0)' : 'Flat curve (slope 0)');
	}
	if (statusHints.length > 0) {
		parts.push(
			`<text class="hc-warn-text" x="${plotRight}" y="22" text-anchor="end">${escapeXml(statusHints.join(' · '))}</text>`,
		);
	}

	// Optionale Heizgrenze (Bereich oberhalb der Heizgrenze schattieren + gepunktete Linie)
	if (heatingLimitC !== null && heatingLimitC >= xMin && heatingLimitC <= xMax) {
		const limitX = getX(heatingLimitC);
		const shadeWidth = Math.max(0, plotRight - limitX);
		if (shadeWidth > 0) {
			parts.push(
				`<rect class="hc-limit-shade" x="${limitX.toFixed(1)}" y="${padding.top}" width="${shadeWidth.toFixed(1)}" height="${innerHeight}" />`,
			);
		}
		parts.push(
			`<line class="hc-limit-line" x1="${limitX.toFixed(1)}" y1="${padding.top}" x2="${limitX.toFixed(1)}" y2="${plotBottom}" />`,
		);
		const limitAnchor = limitX > plotRight - 130 ? 'end' : 'start';
		const limitTextX = limitAnchor === 'end' ? limitX - 6 : limitX + 6;
		const limitLabel = isDe
			? `Heizgrenze ${formatDecimal(heatingLimitC, 1, lang)} °C`
			: `Heating limit ${formatDecimal(heatingLimitC, 1, lang)} °C`;
		parts.push(
			`<text class="hc-limit-label" x="${limitTextX.toFixed(1)}" y="${padding.top + 14}" text-anchor="${limitAnchor}">${escapeXml(limitLabel)}</text>`,
		);
	}

	// Vertikale Rasterlinien (Außentemperatur -20..+20 °C)
	for (let t = xMin; t <= xMax; t += 5) {
		const x = getX(t);
		const isMain = t % 10 === 0;
		parts.push(
			`<line class="${isMain ? 'hc-grid-main' : 'hc-grid-sub'}" x1="${x.toFixed(1)}" y1="${padding.top}" x2="${x.toFixed(1)}" y2="${plotBottom}" />`,
		);
		if (isMain) {
			parts.push(
				`<text class="hc-axis-label" x="${x.toFixed(1)}" y="${plotBottom + 20}" text-anchor="middle">${t} °C</text>`,
			);
		}
	}
	parts.push(
		`<text class="hc-axis-title" x="${width / 2}" y="${plotBottom + 40}" text-anchor="middle">${escapeXml(
			isDe ? 'Außentemperatur (°C)' : 'Outside temperature (°C)',
		)}</text>`,
	);

	// Horizontale Rasterlinien (Rücklauf-Soll, strikt begrenzt)
	for (let t = minY; t <= maxY; t += yStep) {
		const y = getY(t);
		parts.push(
			`<line class="hc-grid-main" x1="${padding.left}" y1="${y.toFixed(1)}" x2="${plotRight}" y2="${y.toFixed(1)}" />`,
		);
		parts.push(
			`<text class="hc-axis-label" x="${padding.left - 12}" y="${(y + 4).toFixed(1)}" text-anchor="end">${t}</text>`,
		);
	}
	parts.push(
		`<text class="hc-axis-title" x="18" y="${padding.top + innerHeight / 2}" text-anchor="middle" transform="rotate(-90, 18, ${padding.top + innerHeight / 2})">${escapeXml(
			isDe ? 'Rücklauf Soll (°C)' : 'Return target (°C)',
		)}</text>`,
	);

	// Basis-Referenzkurve
	const leftX = getX(xMin);
	const leftY = getY(safeEp);
	const rightX = getX(xMax);
	const rightY = getY(safeFp);
	parts.push(
		`<line class="hc-curve" x1="${leftX.toFixed(1)}" y1="${leftY.toFixed(1)}" x2="${rightX.toFixed(1)}" y2="${rightY.toFixed(1)}" />`,
	);

	// Optionale verschobene Kurve bei aktiver Parallelverschiebung (Offset)
	if (hasActiveOffset) {
		const offLeftY = getY(safeEp + offsetK);
		const offRightY = getY(safeFp + offsetK);
		parts.push(
			`<line class="hc-offset-curve" x1="${leftX.toFixed(1)}" y1="${offLeftY.toFixed(1)}" x2="${rightX.toFixed(1)}" y2="${offRightY.toFixed(1)}" />`,
		);
	}

	// Datenpunkte je Grad Außentemperatur (mit Tooltip)
	for (let t = xMin; t <= xMax; t += 1) {
		const rl = calcRlSoll(t);
		const cx = getX(t);
		const cy = getY(rl);
		const baseTip = isDe
			? `Außen: ${t} °C | Referenz RL-Soll: ${formatDecimal(rl, 2, lang)} °C`
			: `Outside: ${t} °C | Reference return target: ${formatDecimal(rl, 2, lang)} °C`;
		const offsetTip = hasActiveOffset
			? isDe
				? ` | Mit Offset (${offsetK > 0 ? '+' : ''}${formatDecimal(offsetK, 1, lang)} K): ${formatDecimal(rl + offsetK, 2, lang)} °C`
				: ` | With offset (${offsetK > 0 ? '+' : ''}${formatDecimal(offsetK, 1, lang)} K): ${formatDecimal(rl + offsetK, 2, lang)} °C`
			: '';
		parts.push(
			`<circle class="hc-point" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3.2"><title>${escapeXml(baseTip + offsetTip)}</title></circle>`,
		);
	}

	// Optionale reale Messpunkte (RL-Soll als Raute, RL-Ist als Quadrat — form- und textkodiert)
	if (outsideTempC !== null && (actualReturnTempC !== null || targetReturnTempC !== null)) {
		const clampedOut = Math.max(xMin, Math.min(xMax, outsideTempC));
		const mx = getX(clampedOut);
		const labelAnchor = mx > plotRight - 150 ? 'end' : 'start';
		const labelDx = labelAnchor === 'end' ? -10 : 10;

		if (targetReturnTempC !== null) {
			const my = getY(targetReturnTempC);
			const targetText = isDe
				? `RL-Soll: ${formatDecimal(targetReturnTempC, 1, lang)} °C`
				: `Target: ${formatDecimal(targetReturnTempC, 1, lang)} °C`;
			const targetTip = isDe
				? `Realer RL-Soll bei ${formatDecimal(outsideTempC, 1, lang)} °C Außen: ${formatDecimal(targetReturnTempC, 1, lang)} °C`
				: `Actual return target at ${formatDecimal(outsideTempC, 1, lang)} °C outside: ${formatDecimal(targetReturnTempC, 1, lang)} °C`;
			parts.push(
				`<polygon class="hc-marker-target" points="${mx.toFixed(1)},${(my - 6).toFixed(1)} ${(mx + 6).toFixed(1)},${my.toFixed(1)} ${mx.toFixed(1)},${(my + 6).toFixed(1)} ${(mx - 6).toFixed(1)},${my.toFixed(1)}"><title>${escapeXml(targetTip)}</title></polygon>`,
			);
			parts.push(
				`<text class="hc-marker-text" x="${(mx + labelDx).toFixed(1)}" y="${(my - 8).toFixed(1)}" text-anchor="${labelAnchor}">${escapeXml(targetText)}</text>`,
			);
		}

		if (actualReturnTempC !== null) {
			const my = getY(actualReturnTempC);
			const actualText = isDe
				? `RL-Ist: ${formatDecimal(actualReturnTempC, 1, lang)} °C`
				: `Actual: ${formatDecimal(actualReturnTempC, 1, lang)} °C`;
			const actualTip = isDe
				? `Realer RL-Ist bei ${formatDecimal(outsideTempC, 1, lang)} °C Außen: ${formatDecimal(actualReturnTempC, 1, lang)} °C`
				: `Actual return temp at ${formatDecimal(outsideTempC, 1, lang)} °C outside: ${formatDecimal(actualReturnTempC, 1, lang)} °C`;
			const textDy = targetReturnTempC !== null && Math.abs(actualReturnTempC - targetReturnTempC) < 2 ? 16 : -8;
			parts.push(
				`<rect class="hc-marker-actual" x="${(mx - 5).toFixed(1)}" y="${(my - 5).toFixed(1)}" width="10" height="10" rx="1.5"><title>${escapeXml(actualTip)}</title></rect>`,
			);
			parts.push(
				`<text class="hc-marker-text" x="${(mx + labelDx).toFixed(1)}" y="${(my + textDy).toFixed(1)}" text-anchor="${labelAnchor}">${escapeXml(actualText)}</text>`,
			);
		}
	}

	// Beschriftung für Endpunkt und Fußpunkt (Kollisionen am oberen/unteren Rand vermeiden)
	const leftLabelY = Math.max(padding.top + 16, Math.min(plotBottom - 8, leftY - 12));
	const rightLabelY = Math.max(padding.top + 16, Math.min(plotBottom - 8, rightY - 12));
	const epLabel = isDe
		? `Endpunkt (-20 °C): ${formatDecimal(safeEp, 1, lang)} °C`
		: `End point (-20 °C): ${formatDecimal(safeEp, 1, lang)} °C`;
	const fpLabel = isDe
		? `Fußpunkt (+20 °C): ${formatDecimal(safeFp, 1, lang)} °C`
		: `Base point (+20 °C): ${formatDecimal(safeFp, 1, lang)} °C`;

	parts.push(
		`<text class="hc-endpoint-label" x="${(leftX + 10).toFixed(1)}" y="${leftLabelY.toFixed(1)}" text-anchor="start">${escapeXml(epLabel)}</text>`,
	);
	parts.push(
		`<text class="hc-endpoint-label" x="${(rightX - 10).toFixed(1)}" y="${rightLabelY.toFixed(1)}" text-anchor="end">${escapeXml(fpLabel)}</text>`,
	);

	// Klare Text- und Symbol-Legende am unteren Rand (kein alleiniger Farbbezug)
	const legendY = height - 14;
	let legendX = padding.left;
	parts.push(
		`<line class="hc-curve" x1="${legendX}" y1="${legendY - 4}" x2="${legendX + 18}" y2="${legendY - 4}" />`,
	);
	parts.push(
		`<text class="hc-legend-text" x="${legendX + 24}" y="${legendY}">${escapeXml(
			isDe ? 'Referenzkurve' : 'Reference curve',
		)}</text>`,
	);
	legendX += isDe ? 132 : 138;

	if (hasActiveOffset) {
		const sign = offsetK > 0 ? '+' : '';
		parts.push(
			`<line class="hc-offset-curve" x1="${legendX}" y1="${legendY - 4}" x2="${legendX + 18}" y2="${legendY - 4}" />`,
		);
		parts.push(
			`<text class="hc-legend-text" x="${legendX + 24}" y="${legendY}">${escapeXml(
				`Offset ${sign}${formatDecimal(offsetK, 1, lang)} K`,
			)}</text>`,
		);
		legendX += 130;
	}

	if (outsideTempC !== null && targetReturnTempC !== null) {
		parts.push(
			`<polygon class="hc-marker-target" points="${legendX + 6},${legendY - 9} ${legendX + 11},${legendY - 4} ${legendX + 6},${legendY + 1} ${legendX + 1},${legendY - 4}" />`,
		);
		parts.push(
			`<text class="hc-legend-text" x="${legendX + 17}" y="${legendY}">${escapeXml(
				isDe ? 'RL-Soll (live)' : 'Return target (live)',
			)}</text>`,
		);
		legendX += isDe ? 112 : 140;
	}

	if (outsideTempC !== null && actualReturnTempC !== null) {
		parts.push(
			`<rect class="hc-marker-actual" x="${legendX}" y="${legendY - 9}" width="10" height="10" rx="1.5" />`,
		);
		parts.push(
			`<text class="hc-legend-text" x="${legendX + 16}" y="${legendY}">${escapeXml(
				isDe ? 'RL-Ist (live)' : 'Return actual (live)',
			)}</text>`,
		);
	}

	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" height="100%" role="img" aria-label="${escapeXml(
		isDe ? 'Heizkurven-Referenzvorschau' : 'Heating curve reference preview',
	)}">
	${parts.join('\n\t')}
</svg>`;
}
