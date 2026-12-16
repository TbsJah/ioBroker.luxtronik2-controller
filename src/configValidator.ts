import { readValidatedNumberState, type SensorValidationFailureReason } from './actionHandlers';
import { writeLog } from './logger';
import { type CustomStateConfig, sanitizeName } from './objectManager';
import { getDpPath } from './stateMapping';
import type { LuxtronikAdapter } from './types';

/** State-ID für den strukturierten Konfigurations- und Kanal-Diagnosebericht (JSON). */
export const CONFIG_VALIDATION_STATE_ID = 'Information.12_SystemInfo.config_validation_json';

const STRICT_NUMBER_REGEX = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/;
const STRICT_FRACTION_REGEX = /^([+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+))\s*\/\s*([+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+))$/;

/** Instanzisolierter Cache für den zuletzt erzeugten Konfigurations-Prüfbericht */
const lastValidationReportByAdapter = new WeakMap<LuxtronikAdapter, ConfigValidationReport>();

/** Schweregrad eines Validierungsergebnisses. */
export type ValidationSeverity = 'ok' | 'warn' | 'error';

/** Effektiver Schreib- bzw. Ausführungsweg einer einzelnen Steuerungsoperation. */
export type EffectiveChannelRoute = 'modbus' | 'tcp' | 'actor' | 'blocked' | 'simulation' | 'readonly';

/** Erwartete physikalische Einheit für die gemeinsame Einheitenprüfung. */
export type ExpectedSensorUnit = 'W' | 'kW' | 'kWh';

/** Ein einzelnes Ergebnis bzw. ein Hinweis der Konfigurationsvalidierung. */
export interface ValidationFinding {
	/** Schweregrad des Hinweises */
	severity: ValidationSeverity;
	/** Kategorie des geprüften Bereichs */
	category: string;
	/** Detailnachricht zur Validierung */
	message: string;
	/** Optionaler Konfigurations-Feldname zur gezielten Zuordnung im Admin */
	field?: string;
	/** Optionaler konkreter Korrekturvorschlag */
	suggestion?: string;
}

/** Strukturierte Kanal- und Operationsbewertung für Diagnosekarten. */
export interface ChannelOperationStatus {
	/** Fachlicher Schlüssel der Operation (z. B. `heating_offset`, `dhw_target`, `zip`, `error_reset`) */
	operation: string;
	/** Effektiver Schreibpfad gemäß aktueller Konfiguration und Protokollunterstützung */
	effectiveRoute: EffectiveChannelRoute;
	/** Ob Modbus für diese Operation in der Konfiguration aktiviert ist */
	modbusConfigured: boolean;
	/** Ob der aktuelle Modbus-Manager diese Operation/Adresse tatsächlich unterstützt */
	modbusSupported: boolean;
	/** Ob die Modbus-Verbindung aktuell als verfügbar gemeldet wird */
	modbusAvailable: boolean;
	/** Erkannte Modbus-Protokollversion (`legacy`, `shi` oder `unknown`) */
	protocolVersion: string;
	/** Menschenlesbare Erläuterung der Routingentscheidung */
	note: string;
}

/** Strukturierter Gesamtreport der Konfigurationsvalidierung. */
export interface ConfigValidationReport {
	/** Gibt an, ob die Konfiguration ohne schwerwiegende Fehler ist */
	ok: boolean;
	/** Anzahl der festgestellten Fehler */
	errors: number;
	/** Anzahl der festgestellten Warnungen */
	warnings: number;
	/** Liste aller Einzelfunde inkl. optionalem Feldbezug und Korrekturvorschlag */
	findings: ValidationFinding[];
	/** Aufstellung aller aktiven Funktionen mit geschätztem nativen TCP-/EEPROM-Schreibrouting */
	eepromItems: string[];
	/** Zusammenfassender Klartext für Ausgabedialoge */
	summaryText: string;
	/** Erstellungszeitpunkt des Berichts in Unix-Millisekunden */
	timestamp: number;
	/** Geprüfter Betriebsmodus (`readonly`, `native`, `modbus`, `simulation`) */
	operationMode: string;
	/** Anzahl der geprüften Fremdsensoren */
	checkedSensors: number;
	/** Strukturierte Bewertung der tatsächlich unterstützten Schreibkanäle je Operation */
	channels: ChannelOperationStatus[];
	/** Hinweis zur Einordnung der EEPROM-Analyse als reine Routing-Einschätzung */
	eepromAssessmentNote: string;
}

/** Qualitäts- und Messstatus eines einzelnen Sensors in der PV-Live-Vorschau. */
export interface PvPreviewSensorStatus {
	/** Konfigurierte Objekt-ID des Sensors (oder leer) */
	oid: string;
	/** Ob der Sensor operativ gültig (vorhanden, gute Qualität, bestätigt, frisch, gültige Zahl) ist */
	valid: boolean;
	/** Berechnete Leistung in Watt (0 bei ungültigem/deaktiviertem Sensor) */
	watts: number;
	/** Rohtext für die Vorschauanzeige */
	rawText: string;
	/** Optionaler strukturierter Ablehnungsgrund bei ungültigem Messwert */
	failureReason?: SensorValidationFailureReason | 'unreadable';
	/** Optionales ioBroker-Qualitätskennzeichen */
	quality?: number;
	/** Optionales Messwertalter in Sekunden */
	ageSec?: number | null;
}

/** Ergebnis der Live-SVG-Vorschau für die PV-Überschussbilanz. */
export interface PvPreviewResult {
	/** Generierter SVG-Quelltext */
	svg: string;
	/** Base64-kodierte SVG-Data-URI für `imageSendTo` */
	base64DataUri: string;
	/** Berechnete Netto-Netzleistung in Watt (+ Einspeisung, - Bezug) */
	netGridW: number;
	/** Berechnete Netto-Batterieleistung in Watt (+ Laden, - Entladen) */
	netBatteryW: number;
	/** Berücksichtigte Wärmepumpen-Leistung in Watt */
	wpPowerW: number;
	/** Optionale aktuelle PV-Erzeugung in Watt oder null */
	pvProductionW: number | null;
	/** Realer Überschuss ohne WP-Kompensation in Watt */
	realSurplusW: number;
	/** Gesamter berechneter Überschuss inkl. WP-Kompensation in Watt */
	totalSurplusW: number;
	/** Liste festgestellter Warnungen zu Qualität, Frische, Einheiten oder Schwellen */
	warnings: string[];
	/** Ob die Pflichtsensoren für eine operative PV-Entscheidung derzeit gültig sind */
	operationalValid: boolean;
	/** Konkreter Blockadegrund, falls Pflichtsensoren fehlerhaft, veraltet oder unbestätigt sind */
	blockedReason?: string;
	/** Detailstatus der geprüften PV-Sensoren */
	sensors: Record<
		'grid' | 'gridImport' | 'battery' | 'batteryDischarge' | 'wpPower' | 'production',
		PvPreviewSensorStatus
	>;
}

/** Interne Spezifikation für die Prüfung eines einzelnen Fremdsensors. */
interface SensorCheckSpec {
	/** Kategorie des zugehörigen Moduls */
	category: string;
	/** Anzeigename des Sensors */
	label: string;
	/** Konfigurations-Feldname für den Feldbezug */
	field: string;
	/** ioBroker-Objekt-ID des Fremdsensors */
	oid: string;
	/** Erwarteter Datentyp */
	expectedType: 'number' | 'boolean';
	/** Optional erwartete physikalische Einheit */
	expectedUnit?: ExpectedSensorUnit;
	/** Ob der State beschreibbar sein muss */
	requireWritable?: boolean;
	/** Maximal zulässiges Messwertalter in Sekunden */
	maxAgeSec?: number;
	/** Ob ein unveränderter 0-Wert im Leerlauf nicht als veraltet gewertet wird */
	ignoreStaleWhenZero?: boolean;
}

/** Minimale Sicht auf den optionalen ModbusManager für gezielte Operationsprüfungen. */
interface ModbusCapabilityView {
	/** Aktuelle Verbindungsverfügbarkeit */
	isAvailable?: boolean;
	/** Erkannte Protokollversion (`legacy` oder `shi`) */
	protocolVersion?: string;
	/** Prüft, ob ein Register/Coil im aktuellen Protokoll beschreibbar ist */
	supportsWrite?: (register: number, isCoil?: boolean) => boolean;
}

/** Ergebnis beim strikten Auslesen eines numerischen Konfigurationsfelds. */
interface StrictConfigNumberResult {
	/** Endgültiger numerischer Wert (geparst oder Fallback) */
	value: number;
	/** Ob ein explizit gesetzter Wert ungültig war und ein Finding ausgelöst hat */
	invalid: boolean;
}

/**
 * Bereinigt einen Konfigurationsstring und filtert leere sowie Platzhalterwerte (`"undefined"`, `"null"`).
 *
 * @param val - Rohwert aus der Konfiguration.
 * @returns Bereinigter String oder leerer String.
 */
function cleanStr(val: unknown): string {
	if (typeof val !== 'string') {
		return '';
	}
	const trimmed = val.trim();
	if (trimmed === '' || trimmed === 'undefined' || trimmed === 'null') {
		return '';
	}
	return trimmed;
}

/**
 * Konvertiert einen booleschen Konfigurationswert sicher in `boolean`.
 *
 * @param val - Rohwert aus der Konfiguration.
 * @returns Interpretierter Boolean-Wert.
 */
function cleanBool(val: unknown): boolean {
	if (typeof val === 'boolean') {
		return val;
	}
	if (typeof val === 'number') {
		return val === 1;
	}
	const s = cleanStr(val).toLowerCase();
	return s === 'true' || s === '1';
}

/**
 * Parst eine vollständige endliche Zahl (mit Punkt oder Komma) ohne tolerierten Resttext.
 *
 * @param val - Zu parsender Wert.
 * @returns Endliche Zahl oder null bei leerer/ungültiger Eingabe.
 */
function parseStrictFiniteNumber(val: unknown): number | null {
	if (typeof val === 'number') {
		return Number.isFinite(val) ? val : null;
	}
	if (typeof val === 'string') {
		const trimmed = val.trim();
		if (!trimmed || !STRICT_NUMBER_REGEX.test(trimmed)) {
			return null;
		}
		const parsed = Number(trimmed.replace(',', '.'));
		return Number.isFinite(parsed) ? parsed : null;
	}
	return null;
}

/**
 * Prüft, ob ein Konfigurationsfeld explizit belegt wurde (nicht `undefined`, `null` oder Leerstring).
 *
 * @param val - Rohwert aus der Konfiguration.
 * @returns true, wenn ein Wert angegeben wurde.
 */
function hasExplicitConfigValue(val: unknown): boolean {
	if (val === undefined || val === null) {
		return false;
	}
	if (typeof val === 'string') {
		const trimmed = val.trim();
		return trimmed !== '' && trimmed !== 'undefined' && trimmed !== 'null';
	}
	return true;
}

/**
 * Liest ein numerisches Konfigurationsfeld strikt aus und meldet explizit ungültige Eingaben
 * inkl. Feldbezug und Korrekturvorschlag statt sie still durch den Standardwert zu ersetzen.
 *
 * @param cfg - Zusammengeführtes Konfigurationsobjekt.
 * @param field - Name des Konfigurationsfelds.
 * @param fallback - Fallback-Wert für weitere Folgeprüfungen.
 * @param options - Kontext für Meldung, Kategorie, Sprache und Vorschlag.
 * @param options.category - Kategorie für das Validierungs-Finding.
 * @param options.labelDe - Deutsche Feldbezeichnung.
 * @param options.labelEn - Englische Feldbezeichnung.
 * @param options.isDe - true für deutsche Meldungen.
 * @param options.findings - Zielliste für erzeugte Findings.
 * @param options.suggestionDe - Optionaler deutscher Korrekturvorschlag.
 * @param options.suggestionEn - Optionaler englischer Korrekturvorschlag.
 * @returns Ergebnisobjekt mit nutzbarem Zahlenwert und Ungültigkeitsflag.
 */
function readStrictConfigNumber(
	cfg: Record<string, unknown>,
	field: string,
	fallback: number,
	options: {
		category: string;
		labelDe: string;
		labelEn: string;
		isDe: boolean;
		findings: ValidationFinding[];
		suggestionDe?: string;
		suggestionEn?: string;
	},
): StrictConfigNumberResult {
	const raw = cfg[field];
	if (!hasExplicitConfigValue(raw)) {
		return { value: fallback, invalid: false };
	}

	const parsed = parseStrictFiniteNumber(raw);
	if (parsed !== null) {
		return { value: parsed, invalid: false };
	}

	const suggestion = options.isDe
		? (options.suggestionDe ?? `Gültige Zahl eingeben (z. B. ${fallback}).`)
		: (options.suggestionEn ?? `Enter a valid number (e.g. ${fallback}).`);

	options.findings.push({
		severity: 'error',
		category: options.category,
		field,
		suggestion,
		message: options.isDe
			? `${options.labelDe} (${field}): Ungültiger Zahlenwert '${String(raw)}'. ${suggestion}`
			: `${options.labelEn} (${field}): Invalid numeric value '${String(raw)}'. ${suggestion}`,
	});
	return { value: fallback, invalid: true };
}

/**
 * Parst einen benutzerdefinierten Umrechnungsfaktor vollständig (Dezimalzahl oder einfacher Bruch wie `1/3600`).
 * Lehnt Resttext, Mehrfachbrüche, Division durch 0 und `0` strikt ab.
 *
 * @param raw - Roher Faktorwert aus `custom_states[].factor`.
 * @returns Gültiger endlicher Faktor ungleich 0 oder null bei ungültiger Eingabe.
 */
export function parseStrictCustomFactor(raw: unknown): number | null {
	if (typeof raw === 'number') {
		return Number.isFinite(raw) && raw !== 0 ? raw : null;
	}
	if (typeof raw !== 'string') {
		return null;
	}
	const trimmed = raw.trim();
	if (!trimmed) {
		return null;
	}

	const simple = parseStrictFiniteNumber(trimmed);
	if (simple !== null) {
		return simple !== 0 ? simple : null;
	}

	const frac = trimmed.match(STRICT_FRACTION_REGEX);
	if (!frac) {
		return null;
	}
	const num = Number(frac[1].replace(',', '.'));
	const den = Number(frac[2].replace(',', '.'));
	if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) {
		return null;
	}
	const res = num / den;
	return Number.isFinite(res) && res !== 0 ? res : null;
}

/**
 * Prüft, ob ein nicht-nativer Wert eindeutig als Boolean interpretiert werden kann.
 *
 * @param val - Zu prüfender State-Wert.
 * @returns true für `0`, `1`, `'0'`, `'1'`, `'true'`, `'false'`.
 */
function isCoercibleBooleanValue(val: unknown): boolean {
	if (val === 0 || val === 1) {
		return true;
	}
	if (typeof val === 'string') {
		const norm = val.trim().toLowerCase();
		return norm === 'true' || norm === 'false' || norm === '0' || norm === '1';
	}
	return false;
}

/**
 * Maskiert Sonderzeichen für sichere SVG-/XML-Textausgaben.
 *
 * @param text - Unbehandelter Text.
 * @returns XML-sicher maskierter String.
 */
function escapeXml(text: string): string {
	const amp = '&';
	return text
		.replace(/&/g, `${amp}amp;`)
		.replace(/</g, `${amp}lt;`)
		.replace(/>/g, `${amp}gt;`)
		.replace(/"/g, `${amp}quot;`)
		.replace(/'/g, `${amp}#39;`);
}

/**
 * Normalisiert eine Einheitenangabe aus `obj.common.unit` für robuste Vergleiche.
 *
 * @param unit - Rohe Einheitenangabe.
 * @returns Kleingeschriebene, getrimmte Einheit ohne Leerzeichen.
 */
function normalizeUnit(unit: unknown): string {
	return typeof unit === 'string' ? unit.trim().toLowerCase().replace(/\s+/g, '') : '';
}

/**
 * Erkennt Einheitenkonflikte zwischen erwarteter Konfigurationseinheit und tatsächlicher ioBroker-Objekteinheit.
 *
 * @param expectedUnit - Konfigurierte bzw. erwartete Einheit (`W`, `kW`, `kWh`).
 * @param rawObjUnit - Rohe Einheit aus `obj.common.unit`.
 * @param isDe - true für deutsche Meldungen.
 * @returns Meldung und Korrekturvorschlag bei Konflikt oder null.
 */
function detectUnitConflict(
	expectedUnit: ExpectedSensorUnit | undefined,
	rawObjUnit: unknown,
	isDe: boolean,
): { message: string; suggestion: string } | null {
	if (!expectedUnit) {
		return null;
	}
	const objUnit = normalizeUnit(rawObjUnit);
	if (!objUnit) {
		return null;
	}

	const displayUnit = String(rawObjUnit).trim();
	if (expectedUnit === 'W' && (objUnit === 'kw' || objUnit === 'kwh' || objUnit === 'mw' || objUnit === 'mwh')) {
		return {
			message: isDe
				? `Einheit im Objekt ist '${displayUnit}', konfiguriert ist 'W' (Faktor 1000 prüfen!).`
				: `Object unit is '${displayUnit}', configured as 'W' (check factor 1000!).`,
			suggestion: isDe
				? "Einheit in der Adapter-Konfiguration auf 'kW' umstellen oder passenden Watt-Datenpunkt wählen."
				: "Change the configured unit to 'kW' or select a Watt datapoint.",
		};
	}

	if (expectedUnit === 'kW' && (objUnit === 'w' || objUnit === 'wh' || objUnit === 'mw' || objUnit === 'mwh')) {
		return {
			message: isDe
				? `Einheit im Objekt ist '${displayUnit}', konfiguriert ist 'kW' (Faktor 1000 prüfen!).`
				: `Object unit is '${displayUnit}', configured as 'kW' (check factor 1000!).`,
			suggestion: isDe
				? "Einheit in der Adapter-Konfiguration auf 'W' umstellen oder passenden kW-Datenpunkt wählen."
				: "Change the configured unit to 'W' or select a kW datapoint.",
		};
	}

	if (expectedUnit === 'kWh' && (objUnit === 'wh' || objUnit === 'w' || objUnit === 'kw' || objUnit === 'mwh')) {
		return {
			message: isDe
				? `Einheit '${displayUnit}' weicht von erwarteten 'kWh' ab.`
				: `Unit '${displayUnit}' differs from expected 'kWh'.`,
			suggestion: isDe
				? 'Zähler-Datenpunkt mit Einheit kWh wählen oder Umrechnung prüfen.'
				: 'Select an energy counter datapoint in kWh or verify unit scaling.',
		};
	}

	return null;
}

/**
 * Formatiert einen Ablehnungsgrund aus `readValidatedNumberState()` verständlich für Hinweise und Vorschauen.
 *
 * @param reason - Strukturierter Ablehnungsgrund.
 * @param detail - Technische Detailangabe.
 * @param isDe - true für deutsche Texte.
 * @returns Verständlicher Kurztext.
 */
function formatValidationFailure(reason: SensorValidationFailureReason, detail: string, isDe: boolean): string {
	switch (reason) {
		case 'missing':
			return isDe ? 'kein aktueller Wert (null/leer)' : 'no current value (null/empty)';
		case 'bad_quality':
			return isDe ? `schlechte Sensorqualität (${detail})` : `bad sensor quality (${detail})`;
		case 'unconfirmed':
			return isDe ? 'Wert ist unbestätigt (ack=false)' : 'value is unconfirmed (ack=false)';
		case 'stale':
			return isDe ? `Messwert veraltet (${detail})` : `stale value (${detail})`;
		case 'invalid_timestamp':
			return isDe ? `ungültiger Zeitstempel (${detail})` : `invalid timestamp (${detail})`;
		case 'invalid_type':
		case 'invalid_number':
			return isDe ? `ungültige Zahl (${detail})` : `invalid number (${detail})`;
		case 'out_of_range':
			return isDe ? `außerhalb des zulässigen Bereichs (${detail})` : `value out of range (${detail})`;
	}
}

/**
 * Prüft einen einzelnen Fremd-Datenpunkt mithilfe des gemeinsamen Messwertlesers auf Existenz,
 * Datentyp, tatsächlichen Wert, Schreibbarkeit, Einheit, Qualitätsflag (`q`), Bestätigung (`ack`) und Frische.
 *
 * @param adapter - Die laufende Adapter-Instanz.
 * @param spec - Prüf-Spezifikation für den Datenpunkt.
 * @param isDe - true für deutsche Meldungen.
 * @returns Liste gefundener Hinweise/Fehler für diesen Sensor.
 */
async function checkForeignSensor(
	adapter: LuxtronikAdapter,
	spec: SensorCheckSpec,
	isDe: boolean,
): Promise<ValidationFinding[]> {
	const findings: ValidationFinding[] = [];
	const oid = spec.oid.trim();
	if (!oid) {
		return findings;
	}

	let obj: ioBroker.Object | null | undefined;
	try {
		obj = await adapter.getForeignObjectAsync(oid);
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		findings.push({
			severity: 'error',
			category: spec.category,
			field: spec.field,
			message: isDe
				? `${spec.label} (${oid}): Objekt konnte nicht gelesen werden (${msg}).`
				: `${spec.label} (${oid}): Failed to read object (${msg}).`,
		});
		return findings;
	}

	if (!obj || obj.type !== 'state') {
		findings.push({
			severity: 'error',
			category: spec.category,
			field: spec.field,
			suggestion: isDe
				? 'Gültige State-Objekt-ID über den Objekt-Browser auswählen.'
				: 'Select an existing state object ID via the object browser.',
			message: isDe
				? `${spec.label} (${oid}): Datenpunkt existiert nicht oder ist kein State.`
				: `${spec.label} (${oid}): Datapoint does not exist or is not a state.`,
		});
		return findings;
	}

	const common = (obj.common || {}) as Record<string, unknown>;
	const objType = typeof common.type === 'string' ? common.type : '';
	if (objType && objType !== spec.expectedType && objType !== 'mixed') {
		findings.push({
			severity: 'warn',
			category: spec.category,
			field: spec.field,
			message: isDe
				? `${spec.label} (${oid}): Typ ist '${objType}', erwartet '${spec.expectedType}'.`
				: `${spec.label} (${oid}): Type is '${objType}', expected '${spec.expectedType}'.`,
		});
	}

	if (spec.requireWritable && common.write === false) {
		findings.push({
			severity: 'error',
			category: spec.category,
			field: spec.field,
			suggestion: isDe
				? 'Einen beschreibbaren Aktor-Datenpunkt (write=true) wählen.'
				: 'Select a writable actuator datapoint (write=true).',
			message: isDe
				? `${spec.label} (${oid}): Datenpunkt ist schreibgeschützt (write=false).`
				: `${spec.label} (${oid}): Datapoint is read-only (write=false).`,
		});
	}

	const unitConflict = detectUnitConflict(spec.expectedUnit, common.unit, isDe);
	if (unitConflict) {
		findings.push({
			severity: 'warn',
			category: spec.category,
			field: spec.field,
			suggestion: unitConflict.suggestion,
			message: `${spec.label} (${oid}): ${unitConflict.message}`,
		});
	}

	try {
		const st = await adapter.getForeignStateAsync(oid);
		if (!st || st.val === null || st.val === undefined || st.val === '') {
			findings.push({
				severity: 'warn',
				category: spec.category,
				field: spec.field,
				message: isDe
					? `${spec.label} (${oid}): Liefert aktuell keinen Wert (null/leer).`
					: `${spec.label} (${oid}): Currently has no value (null/empty).`,
			});
			return findings;
		}

		if (st.q !== undefined && st.q !== null && st.q !== 0) {
			const qText = typeof st.q === 'number' && Number.isFinite(st.q) ? `0x${st.q.toString(16)}` : String(st.q);
			findings.push({
				severity: 'warn',
				category: spec.category,
				field: spec.field,
				message: isDe
					? `${spec.label} (${oid}): Qualitätskennzeichen meldet Fehler/Störung (q=${qText}).`
					: `${spec.label} (${oid}): Quality flag indicates uncertain/bad value (q=${qText}).`,
			});
		}

		if (st.ack === false) {
			findings.push({
				severity: 'warn',
				category: spec.category,
				field: spec.field,
				message: isDe
					? `${spec.label} (${oid}): Aktueller Wert ist unbestätigt (ack=false).`
					: `${spec.label} (${oid}): Current value is unconfirmed (ack=false).`,
			});
		}

		let numeric = NaN;
		if (spec.expectedType === 'number') {
			// Qualitäts- und ACK-Hinweise wurden bereits oben separat erfasst; hier Wert & Zeitstempel prüfen
			const numRes = readValidatedNumberState(
				{ ...st, q: 0, ack: true },
				{
					requireAck: false,
					maxAgeMs: undefined,
				},
			);
			if (!numRes.ok) {
				findings.push({
					severity: 'error',
					category: spec.category,
					field: spec.field,
					message: isDe
						? `${spec.label} (${oid}): Aktueller Wert '${String(st.val)}' ist keine gültige Zahl (${numRes.detail}).`
						: `${spec.label} (${oid}): Current value '${String(st.val)}' is not a valid number (${numRes.detail}).`,
				});
			} else {
				numeric = numRes.value;
			}
		} else if (spec.expectedType === 'boolean') {
			if (typeof st.val !== 'boolean') {
				if (isCoercibleBooleanValue(st.val)) {
					findings.push({
						severity: 'warn',
						category: spec.category,
						field: spec.field,
						message: isDe
							? `${spec.label} (${oid}): Aktueller Wert '${String(st.val)}' ist kein nativer Boolean (erwartet true/false).`
							: `${spec.label} (${oid}): Current value '${String(st.val)}' is not a native boolean (expected true/false).`,
					});
				} else {
					findings.push({
						severity: 'error',
						category: spec.category,
						field: spec.field,
						message: isDe
							? `${spec.label} (${oid}): Aktueller Wert '${String(st.val)}' ist kein gültiger Boolean-Wert.`
							: `${spec.label} (${oid}): Current value '${String(st.val)}' is not a valid boolean value.`,
					});
				}
			}
		}

		if (spec.maxAgeSec && typeof st.ts === 'number' && Number.isFinite(st.ts) && st.ts > 0) {
			const ageSec = Math.max(0, Math.round((Date.now() - st.ts) / 1000));
			const isIdleZero =
				spec.ignoreStaleWhenZero === true && Number.isFinite(numeric) && Math.abs(numeric) < 0.001;
			if (ageSec > spec.maxAgeSec && !isIdleZero) {
				findings.push({
					severity: 'warn',
					category: spec.category,
					field: spec.field,
					message: isDe
						? `${spec.label} (${oid}): Messwert ist ${ageSec} s alt (Limit: ${spec.maxAgeSec} s).`
						: `${spec.label} (${oid}): Value is ${ageSec} s old (limit: ${spec.maxAgeSec} s).`,
				});
			}
		}
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		findings.push({
			severity: 'warn',
			category: spec.category,
			field: spec.field,
			message: isDe
				? `${spec.label} (${oid}): Aktueller State nicht lesbar (${msg}).`
				: `${spec.label} (${oid}): Could not read current state (${msg}).`,
		});
	}

	return findings;
}

/**
 * Bewertet die tatsächlich unterstützten Schreibkanäle je Operation statt pauschal nur „Modbus aktiv“ zu prüfen.
 * Berücksichtigt `operation_mode`, `modbus_active`, `modbusManager.isAvailable`, `protocolVersion` (Legacy vs. SHI)
 * sowie `supportsWrite(register, isCoil)`.
 *
 * @param adapter - Die laufende Adapter-Instanz.
 * @param cfg - Zusammengeführtes Konfigurationsobjekt (inkl. ggf. ungespeicherter Änderungen).
 * @param isDe - true für deutsche Meldungen.
 * @param findings - Zielliste für Kanal-Warnungen/Fehler.
 * @returns Strukturierte Operationsbewertungen für Diagnose und EEPROM-Routinganalyse.
 */
function evaluateChannelCapabilities(
	adapter: LuxtronikAdapter,
	cfg: Record<string, unknown>,
	isDe: boolean,
	findings: ValidationFinding[],
): {
	channels: ChannelOperationStatus[];
	hasModbusHz: boolean;
	hasModbusWw: boolean;
	hasModbusZip: boolean;
	hasModbusErrorReset: boolean;
	isShiReady: boolean;
} {
	const opMode = cleanStr(cfg.operation_mode) || 'readonly';
	const isReadOnly = opMode === 'readonly';
	const isSimulation = opMode === 'simulation';
	const isModbusMode = opMode === 'modbus';
	const modbusActiveCfg = cleanBool(cfg.modbus_active);

	const modbusMgr = adapter.modbusManager as ModbusCapabilityView | undefined;
	const modbusAvailable = Boolean(modbusMgr?.isAvailable);
	const protocolVersion = cleanStr(modbusMgr?.protocolVersion) || 'unknown';
	const supportsWrite = (register: number, isCoil = false): boolean => {
		if (!modbusMgr) {
			return false;
		}
		if (typeof modbusMgr.supportsWrite === 'function') {
			return modbusMgr.supportsWrite(register, isCoil);
		}
		return modbusAvailable;
	};

	const modbusUsable = isModbusMode && modbusActiveCfg && modbusAvailable;
	const isShiReady = modbusUsable && protocolVersion === 'shi';

	if (isModbusMode && !modbusActiveCfg) {
		findings.push({
			severity: 'warn',
			category: 'Modbus',
			field: 'modbus_active',
			suggestion: isDe
				? 'Modbus TCP im Verbindungspanel aktivieren oder Betriebsmodus auf Nativ umstellen.'
				: 'Enable Modbus TCP in the connection panel or switch operating mode to Native.',
			message: isDe
				? 'Betriebsmodus steht auf "Modbus", aber "Modbus TCP aktivieren" ist ausgeschaltet – Schreibbefehle weichen auf natives TCP aus oder werden blockiert.'
				: 'Operating mode is set to "Modbus", but "Enable Modbus TCP" is disabled — writes will fall back to native TCP or be blocked.',
		});
	} else if (isModbusMode && modbusActiveCfg && modbusMgr && !modbusAvailable) {
		findings.push({
			severity: 'warn',
			category: 'Modbus',
			field: 'modbus_port',
			suggestion: isDe
				? 'Modbus-TCP-Verbindung, Port (Standard 502) und Freigabe in der Wärmepumpen-Steuerung prüfen.'
				: 'Verify Modbus TCP connectivity, port (default 502), and heat pump controller settings.',
			message: isDe
				? 'Modbus TCP ist konfiguriert, aber derzeit nicht verfügbar (offline/Handshake fehlgeschlagen). Unterstützte Schreibkanäle fallen ggf. auf natives TCP zurück; Modbus-exklusive Aktionen (z. B. Fehler-Reset) sind gesperrt.'
				: 'Modbus TCP is configured, but currently unavailable (offline/handshake failed). Supported writes may fall back to native TCP; Modbus-only actions (e.g. error reset) are blocked.',
		});
	}

	const checkRegisterOp = (spec: {
		operation: string;
		labelDe: string;
		labelEn: string;
		configKey: string;
		register: number;
		isCoil: boolean;
		nativeFallbackAllowed: boolean;
		altRoute?: EffectiveChannelRoute;
	}): { status: ChannelOperationStatus; usable: boolean } => {
		const modbusConfigured = isModbusMode && modbusActiveCfg && cleanBool(cfg[spec.configKey]);
		const modbusSupported = modbusConfigured && modbusAvailable && supportsWrite(spec.register, spec.isCoil);

		if (
			modbusConfigured &&
			modbusAvailable &&
			typeof modbusMgr?.supportsWrite === 'function' &&
			!modbusMgr.supportsWrite(spec.register, spec.isCoil)
		) {
			findings.push({
				severity: 'warn',
				category: 'Modbus',
				field: spec.configKey,
				suggestion: isDe
					? spec.nativeFallbackAllowed
						? `Option '${spec.configKey}' deaktivieren oder Firmware-/Protokollunterstützung (${protocolVersion}) prüfen.`
						: `Diese Aktion steht im Protokoll '${protocolVersion}' nicht über Modbus zur Verfügung.`
					: spec.nativeFallbackAllowed
						? `Disable '${spec.configKey}' or check firmware/protocol support (${protocolVersion}).`
						: `This action is not supported via Modbus in protocol '${protocolVersion}'.`,
				message: isDe
					? `${spec.labelDe} (${spec.configKey}, ${spec.isCoil ? 'Coil' : 'Holding'} ${spec.register}): Im aktuellen Modbus-Protokoll '${protocolVersion}' nicht unterstützt (${spec.nativeFallbackAllowed ? 'Fallback auf natives TCP' : 'Aktion blockiert'}).`
					: `${spec.labelEn} (${spec.configKey}, ${spec.isCoil ? 'Coil' : 'Holding'} ${spec.register}): Not supported by active Modbus protocol '${protocolVersion}' (${spec.nativeFallbackAllowed ? 'falls back to native TCP' : 'action blocked'}).`,
			});
		}

		let effectiveRoute: EffectiveChannelRoute;
		let note: string;
		if (isReadOnly) {
			effectiveRoute = 'readonly';
			note = isDe ? 'Read-Only aktiv – keine Schreibzugriffe' : 'Read-only active — writes disabled';
		} else if (isSimulation) {
			effectiveRoute = 'simulation';
			note = isDe
				? 'Simulationsmodus – Schreibzugriffe nur protokolliert'
				: 'Simulation mode — writes logged only';
		} else if (modbusSupported) {
			effectiveRoute = 'modbus';
			note = isDe ? `Über Modbus (${protocolVersion}) unterstützt` : `Supported via Modbus (${protocolVersion})`;
		} else if (spec.altRoute) {
			effectiveRoute = spec.altRoute;
			note =
				spec.altRoute === 'actor'
					? isDe
						? 'Externer Aktor konfiguriert'
						: 'External relay actor configured'
					: isDe
						? 'Kein unterstützter Modbus-Kanal verfügbar (blockiert)'
						: 'No supported Modbus channel available (blocked)';
		} else if (spec.nativeFallbackAllowed) {
			effectiveRoute = 'tcp';
			note = isDe
				? 'Schreibt voraussichtlich über natives TCP (Port 8889)'
				: 'Estimated to write via native TCP (Port 8889)';
		} else {
			effectiveRoute = 'blocked';
			note = isDe
				? 'Nur über unterstützten Modbus-Kanal erlaubt – derzeit blockiert'
				: 'Allowed only via a supported Modbus channel — currently blocked';
		}

		return {
			usable: modbusSupported,
			status: {
				operation: spec.operation,
				effectiveRoute,
				modbusConfigured,
				modbusSupported,
				modbusAvailable,
				protocolVersion,
				note,
			},
		};
	};

	const hzOp = checkRegisterOp({
		operation: 'heating_offset',
		labelDe: 'Heizung Parallelverschiebung',
		labelEn: 'Heating offset',
		configKey: 'sync_modbus_holding_23',
		register: 23,
		isCoil: false,
		nativeFallbackAllowed: true,
	});
	const wwOp = checkRegisterOp({
		operation: 'dhw_target',
		labelDe: 'Warmwasser-Sollwert',
		labelEn: 'DHW target temperature',
		configKey: 'sync_modbus_holding_5',
		register: 5,
		isCoil: false,
		nativeFallbackAllowed: true,
	});

	const zipMode = cleanStr(cfg.zip_control_mode) || 'controller';
	const zipOp = checkRegisterOp({
		operation: 'zip_pump',
		labelDe: 'Zirkulationspumpe ZIP',
		labelEn: 'Circulation pump ZIP',
		configKey: 'sync_modbus_coil_7',
		register: 7,
		isCoil: true,
		nativeFallbackAllowed: zipMode !== 'actor',
		altRoute: zipMode === 'actor' ? 'actor' : undefined,
	});

	// B01: Fehler-Reset darf niemals über einen nativen TCP-Platzhalter laufen
	const resetOp = checkRegisterOp({
		operation: 'error_reset',
		labelDe: 'Gerätefehler-Reset',
		labelEn: 'Device error reset',
		configKey: 'sync_modbus_coil_6',
		register: 6,
		isCoil: true,
		nativeFallbackAllowed: false,
	});

	return {
		channels: [hzOp.status, wwOp.status, zipOp.status, resetOp.status],
		hasModbusHz: hzOp.usable,
		hasModbusWw: wwOp.usable,
		hasModbusZip: zipOp.usable,
		hasModbusErrorReset: resetOp.usable,
		isShiReady,
	};
}

/**
 * Speichert den strukturierten Validierungsbericht im Instanz-Cache und publiziert ihn best-effort
 * für Diagnose-Webkomponenten.
 *
 * @param adapter - Die laufende Adapter-Instanz.
 * @param report - Der erzeugte Konfigurations-Prüfbericht.
 */
async function publishValidationReport(adapter: LuxtronikAdapter, report: ConfigValidationReport): Promise<void> {
	lastValidationReportByAdapter.set(adapter, report);

	if (typeof adapter.setStateAsync !== 'function') {
		return;
	}

	try {
		if (typeof adapter.setObjectNotExistsAsync === 'function') {
			await adapter.setObjectNotExistsAsync(CONFIG_VALIDATION_STATE_ID, {
				type: 'state',
				common: {
					name: {
						en: 'Configuration & channel validation report (JSON)',
						de: 'Konfigurations- & Kanal-Prüfbericht (JSON)',
					},
					type: 'string',
					role: 'json',
					read: true,
					write: false,
				},
				native: {},
			});
		}
		await adapter.setStateAsync(CONFIG_VALIDATION_STATE_ID, {
			val: JSON.stringify({
				ok: report.ok,
				errors: report.errors,
				warnings: report.warnings,
				timestamp: report.timestamp,
				operationMode: report.operationMode,
				checkedSensors: report.checkedSensors,
				findings: report.findings,
				channels: report.channels,
				eepromItems: report.eepromItems,
				eepromAssessmentNote: report.eepromAssessmentNote,
			}),
			ack: true,
		});
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`[ConfigValidator] Could not publish validation diagnostics state: ${msg}`, 'debug', adapter);
	}
}

/**
 * Liefert den zuletzt erzeugten strukturierten Konfigurations-Prüfbericht einer Adapter-Instanz.
 *
 * @param adapter - Die laufende Adapter-Instanz.
 * @returns Letzter `ConfigValidationReport` oder null.
 */
export function getLastConfigValidationReport(adapter: LuxtronikAdapter): ConfigValidationReport | null {
	return lastValidationReportByAdapter.get(adapter) ?? null;
}

/**
 * Validiert die aktuelle (ggf. noch ungespeicherte) Adapter-Konfiguration auf Sensor-Existenz,
 * Datentypen, Einheiten, Qualität, Bestätigung, Frische, Schwellwert-Logik, Zahlen-/Faktor-Gültigkeit,
 * Custom-Kollisionen, unterstützte Modbus-Operationen sowie geschätztes EEPROM-Schreibrouting.
 *
 * @param adapter - Die laufende Adapter-Instanz.
 * @param incomingConfig - Optional aus der Admin-UI übergebene Konfiguration (`useNative: true`).
 * @returns Strukturierter Prüfbericht inkl. Kanalbewertung und formatiertem Dialogtext.
 */
export async function validateAdapterConfig(
	adapter: LuxtronikAdapter,
	incomingConfig?: Record<string, unknown>,
): Promise<ConfigValidationReport> {
	const cfg: Record<string, unknown> = {
		...(adapter.config as unknown as Record<string, unknown>),
		...(incomingConfig && typeof incomingConfig === 'object' ? incomingConfig : {}),
	};
	const isDe = cleanStr(cfg.language) === 'de';
	const findings: ValidationFinding[] = [];
	const eepromItems: string[] = [];

	// 1. Verbindung & Intervall
	const host = cleanStr(cfg.host);
	if (!host) {
		findings.push({
			severity: 'error',
			category: isDe ? 'Verbindung' : 'Connection',
			field: 'host',
			suggestion: isDe
				? 'IP-Adresse oder Hostnamen der Luxtronik-Steuerung eintragen.'
				: 'Enter the IP address or hostname of the Luxtronik controller.',
			message: isDe ? 'Keine IP-Adresse / kein Hostname konfiguriert.' : 'No heat pump IP/host configured.',
		});
	}

	const intervalRes = readStrictConfigNumber(cfg, 'interval', 45, {
		category: isDe ? 'Verbindung' : 'Connection',
		labelDe: 'Abfrageintervall',
		labelEn: 'Polling interval',
		isDe,
		findings,
		suggestionDe: 'Ganzzahl zwischen 10 und 3600 Sekunden eingeben (Standard: 45).',
		suggestionEn: 'Enter a number between 10 and 3600 seconds (default: 45).',
	});
	if (!intervalRes.invalid && (intervalRes.value < 10 || intervalRes.value > 3600)) {
		findings.push({
			severity: 'warn',
			category: isDe ? 'Verbindung' : 'Connection',
			field: 'interval',
			suggestion: isDe ? 'Wert zwischen 10 und 3600 s wählen.' : 'Choose a value between 10 and 3600 s.',
			message: isDe
				? `Abfrageintervall (${intervalRes.value} s) liegt außerhalb von 10–3600 s und wird intern begrenzt.`
				: `Polling interval (${intervalRes.value} s) is outside 10–3600 s and will be clamped automatically.`,
		});
	}

	const opMode = cleanStr(cfg.operation_mode) || 'readonly';
	const isReadOnly = opMode === 'readonly';
	const isSimulation = opMode === 'simulation';
	const isModbusMode = opMode === 'modbus';

	if (isModbusMode && cleanBool(cfg.modbus_active)) {
		const modbusPortRes = readStrictConfigNumber(cfg, 'modbus_port', 502, {
			category: 'Modbus',
			labelDe: 'Modbus Port',
			labelEn: 'Modbus port',
			isDe,
			findings,
			suggestionDe: 'Gültigen TCP-Port zwischen 1 und 65535 eingeben (Standard: 502).',
			suggestionEn: 'Enter a valid TCP port between 1 and 65535 (default: 502).',
		});
		if (
			!modbusPortRes.invalid &&
			(!Number.isInteger(modbusPortRes.value) || modbusPortRes.value < 1 || modbusPortRes.value > 65535)
		) {
			findings.push({
				severity: 'error',
				category: 'Modbus',
				field: 'modbus_port',
				suggestion: isDe ? 'Standardport 502 verwenden.' : 'Use standard port 502.',
				message: isDe
					? `Modbus Port (${modbusPortRes.value}) ist kein gültiger TCP-Port (1–65535).`
					: `Modbus port (${modbusPortRes.value}) is not a valid TCP port (1–65535).`,
			});
		}
	}

	// Kanal- und Operationsfähigkeiten gezielt bewerten
	const channelEval = evaluateChannelCapabilities(adapter, cfg, isDe, findings);

	// Prüfen, ob Verdichter aktuell steht (vermeidet Fehlwarnungen bei unveränderten 0-W-Zählern im Leerlauf)
	let isCompressorRunning = true;
	try {
		const vdState = await adapter.getStateAsync(getDpPath('VD1out'));
		if (vdState && (vdState.val === 0 || vdState.val === false || vdState.val === '0')) {
			isCompressorRunning = false;
		}
	} catch {
		// Standardmäßig true annehmen
	}

	// 2. HUP-Spannungen & Regelgrenzen
	if (!isReadOnly && cleanBool(cfg.hup_optimierung_aktiv)) {
		const minHzRes = readStrictConfigNumber(cfg, 'sync_heating_system_circ_pump_voltage_minimal_heating', 3, {
			category: 'HUP',
			labelDe: 'HUP Heizen Minimalspannung',
			labelEn: 'HUP Heating minimal voltage',
			isDe,
			findings,
		});
		const maxHzRes = readStrictConfigNumber(cfg, 'sync_heating_system_circ_pump_voltage_nominal_heating', 7, {
			category: 'HUP',
			labelDe: 'HUP Heizen Nominalspannung',
			labelEn: 'HUP Heating nominal voltage',
			isDe,
			findings,
		});
		if (!minHzRes.invalid && !maxHzRes.invalid && minHzRes.value >= maxHzRes.value) {
			findings.push({
				severity: 'error',
				category: 'HUP',
				field: 'sync_heating_system_circ_pump_voltage_minimal_heating',
				suggestion: isDe
					? 'Minimalspannung kleiner als Nominalspannung setzen.'
					: 'Set minimal voltage lower than nominal voltage.',
				message: isDe
					? `HUP Heizen: Minimalspannung (${minHzRes.value} V) muss kleiner als Nominalspannung (${maxHzRes.value} V) sein.`
					: `HUP Heating: Minimal voltage (${minHzRes.value} V) must be smaller than nominal voltage (${maxHzRes.value} V).`,
			});
		}

		const minWwRes = readStrictConfigNumber(cfg, 'sync_heating_system_circ_pump_voltage_minimal_water', 3, {
			category: 'HUP',
			labelDe: 'HUP Warmwasser Minimalspannung',
			labelEn: 'HUP Hot Water minimal voltage',
			isDe,
			findings,
		});
		const maxWwRes = readStrictConfigNumber(cfg, 'sync_heating_system_circ_pump_voltage_nominal_water', 10, {
			category: 'HUP',
			labelDe: 'HUP Warmwasser Nominalspannung',
			labelEn: 'HUP Hot Water nominal voltage',
			isDe,
			findings,
		});
		if (!minWwRes.invalid && !maxWwRes.invalid && minWwRes.value >= maxWwRes.value) {
			findings.push({
				severity: 'error',
				category: 'HUP',
				field: 'sync_heating_system_circ_pump_voltage_minimal_water',
				suggestion: isDe
					? 'Minimalspannung kleiner als Nominalspannung setzen.'
					: 'Set minimal voltage lower than nominal voltage.',
				message: isDe
					? `HUP Warmwasser: Minimalspannung (${minWwRes.value} V) muss kleiner als Nominalspannung (${maxWwRes.value} V) sein.`
					: `HUP Hot Water: Minimal voltage (${minWwRes.value} V) must be smaller than nominal voltage (${maxWwRes.value} V).`,
			});
		}

		const spreadMinRes = readStrictConfigNumber(cfg, 'hup_spreizung_min', 6.5, {
			category: 'HUP',
			labelDe: 'HUP Spreizung Minimum',
			labelEn: 'HUP spread minimum',
			isDe,
			findings,
		});
		const spreadMaxRes = readStrictConfigNumber(cfg, 'hup_spreizung_max', 7.5, {
			category: 'HUP',
			labelDe: 'HUP Spreizung Maximum',
			labelEn: 'HUP spread maximum',
			isDe,
			findings,
		});
		if (!spreadMinRes.invalid && !spreadMaxRes.invalid && spreadMinRes.value >= spreadMaxRes.value) {
			findings.push({
				severity: 'error',
				category: 'HUP',
				field: 'hup_spreizung_min',
				suggestion: isDe
					? 'Unteres Spreizungslimit kleiner als oberes Limit wählen (z. B. 6,5 / 7,5 K).'
					: 'Set minimum spread lower than maximum spread (e.g. 6.5 / 7.5 K).',
				message: isDe
					? `HUP Spreizung: Minimum (${spreadMinRes.value} K) muss kleiner als Maximum (${spreadMaxRes.value} K) sein.`
					: `HUP spread: Minimum (${spreadMinRes.value} K) must be smaller than maximum (${spreadMaxRes.value} K).`,
			});
		}

		const voltLimMinRes = readStrictConfigNumber(cfg, 'hup_voltage_limit_min', 3.0, {
			category: 'HUP',
			labelDe: 'HUP Spannungsgrenze Minimum',
			labelEn: 'HUP voltage limit minimum',
			isDe,
			findings,
		});
		const voltLimMaxRes = readStrictConfigNumber(cfg, 'hup_voltage_limit_max', 10.0, {
			category: 'HUP',
			labelDe: 'HUP Spannungsgrenze Maximum',
			labelEn: 'HUP voltage limit maximum',
			isDe,
			findings,
		});
		if (!voltLimMinRes.invalid && !voltLimMaxRes.invalid && voltLimMinRes.value >= voltLimMaxRes.value) {
			findings.push({
				severity: 'error',
				category: 'HUP',
				field: 'hup_voltage_limit_min',
				suggestion: isDe
					? 'Minimale Spannungsgrenze kleiner als maximale Grenze setzen.'
					: 'Set minimum voltage limit lower than maximum voltage limit.',
				message: isDe
					? `HUP Spannungsgrenzen: Minimum (${voltLimMinRes.value} V) muss kleiner als Maximum (${voltLimMaxRes.value} V) sein.`
					: `HUP voltage limits: Minimum (${voltLimMinRes.value} V) must be smaller than maximum (${voltLimMaxRes.value} V).`,
			});
		}

		const hupStepRes = readStrictConfigNumber(cfg, 'hup_voltage_step', 0.25, {
			category: 'HUP',
			labelDe: 'HUP Schrittweite',
			labelEn: 'HUP voltage step',
			isDe,
			findings,
		});
		if (!hupStepRes.invalid && hupStepRes.value <= 0) {
			findings.push({
				severity: 'error',
				category: 'HUP',
				field: 'hup_voltage_step',
				suggestion: isDe
					? 'Positive Schrittweite setzen (z. B. 0,25 V).'
					: 'Set a positive step (e.g. 0.25 V).',
				message: isDe
					? `HUP Schrittweite (${hupStepRes.value} V) muss größer als 0 sein.`
					: `HUP voltage step (${hupStepRes.value} V) must be greater than 0.`,
			});
		}

		const hupIntervalRes = readStrictConfigNumber(cfg, 'hup_interval_min', 10, {
			category: 'HUP',
			labelDe: 'HUP Prüfintervall',
			labelEn: 'HUP check interval',
			isDe,
			findings,
		});
		if (!hupIntervalRes.invalid && hupIntervalRes.value < 1) {
			findings.push({
				severity: 'warn',
				category: 'HUP',
				field: 'hup_interval_min',
				suggestion: isDe
					? 'Mindestens 1 Minute wählen (empfohlen: 10 min).'
					: 'Use at least 1 min (recommended: 10 min).',
				message: isDe
					? `HUP Prüfintervall (${hupIntervalRes.value} min) ist zu klein und wird intern auf mindestens 1 min begrenzt.`
					: `HUP interval (${hupIntervalRes.value} min) is too small and will be clamped to at least 1 min.`,
			});
		}
	}

	// 3. PV-Logik & Sensoren
	const sensorChecks: SensorCheckSpec[] = [];
	if (!isReadOnly && cleanBool(cfg.pv_active)) {
		const startWRes = readStrictConfigNumber(cfg, 'pv_threshold_start', 2000, {
			category: 'PV',
			labelDe: 'PV-Startschwelle',
			labelEn: 'PV start threshold',
			isDe,
			findings,
		});
		const stopWRes = readStrictConfigNumber(cfg, 'pv_threshold_stop', 0, {
			category: 'PV',
			labelDe: 'PV-Stoppschwelle',
			labelEn: 'PV stop threshold',
			isDe,
			findings,
		});
		if (!startWRes.invalid && !stopWRes.invalid && startWRes.value <= stopWRes.value) {
			findings.push({
				severity: 'error',
				category: 'PV',
				field: 'pv_threshold_start',
				suggestion: isDe
					? 'Startschwelle deutlich höher als Stoppschwelle setzen (Hysterese).'
					: 'Set start threshold higher than stop threshold (hysteresis).',
				message: isDe
					? `PV-Startschwelle (${startWRes.value} W) muss größer als Stoppschwelle (${stopWRes.value} W) sein.`
					: `PV start threshold (${startWRes.value} W) must be greater than stop threshold (${stopWRes.value} W).`,
			});
		}

		const boostWwRes = readStrictConfigNumber(cfg, 'pv_boost_ww', 0, {
			category: 'PV',
			labelDe: 'PV WW-Boost',
			labelEn: 'PV DHW boost',
			isDe,
			findings,
		});
		const boostHzRes = readStrictConfigNumber(cfg, 'pv_boost_hz', 0, {
			category: 'PV',
			labelDe: 'PV Heizungs-Boost',
			labelEn: 'PV heating boost',
			isDe,
			findings,
		});
		if (!boostWwRes.invalid && !boostHzRes.invalid && boostWwRes.value <= 0 && boostHzRes.value <= 0) {
			findings.push({
				severity: 'warn',
				category: 'PV',
				field: 'pv_boost_ww',
				suggestion: isDe
					? 'Mindestens WW-Boost oder Heizungs-Boost größer 0 K konfigurieren.'
					: 'Configure either DHW boost or heating boost above 0 K.',
				message: isDe
					? 'PV-Überschuss ist aktiv, aber sowohl WW-Boost als auch Heizungs-Boost stehen auf 0 K.'
					: 'PV surplus is enabled, but both DHW boost and heating boost are set to 0 K.',
			});
		}

		const maxAgeRes = readStrictConfigNumber(cfg, 'pv_sensor_max_age_sec', 300, {
			category: 'PV',
			labelDe: 'PV Sensor-Maximalalter',
			labelEn: 'PV sensor max age',
			isDe,
			findings,
		});
		const maxAgeSec = Math.max(5, maxAgeRes.value);

		const gridUnit: ExpectedSensorUnit = cleanStr(cfg.pv_feed_in_unit) === 'kW' ? 'kW' : 'W';
		const batUnit: ExpectedSensorUnit = cleanStr(cfg.pv_battery_unit) === 'kW' ? 'kW' : 'W';
		const wpUnit: ExpectedSensorUnit = cleanStr(cfg.pv_wp_power_unit) === 'kW' ? 'kW' : 'W';
		const prodUnit: ExpectedSensorUnit = cleanStr(cfg.pv_production_unit) === 'kW' ? 'kW' : 'W';

		const gridDp = cleanStr(cfg.pv_feed_in_dp);
		const gridImportDp = cleanStr(cfg.pv_grid_import_dp);
		if (!gridDp) {
			findings.push({
				severity: 'error',
				category: 'PV',
				field: 'pv_feed_in_dp',
				suggestion: isDe
					? 'Netz-Einspeise-/Salden-Datenpunkt im PV-Panel auswählen.'
					: 'Select a grid export/balance datapoint in the PV panel.',
				message: isDe
					? 'PV-Überschuss ist aktiv, aber kein Netz-Datenpunkt ausgewählt.'
					: 'PV surplus is enabled, but no grid datapoint is selected.',
			});
		} else {
			sensorChecks.push({
				category: 'PV',
				label: isDe ? 'Netz-Datenpunkt' : 'Grid datapoint',
				field: 'pv_feed_in_dp',
				oid: gridDp,
				expectedType: 'number',
				expectedUnit: gridUnit,
				maxAgeSec,
				ignoreStaleWhenZero: Boolean(gridImportDp),
			});
		}

		if (gridImportDp) {
			sensorChecks.push({
				category: 'PV',
				label: isDe ? 'Separater Netzbezug' : 'Separate grid import',
				field: 'pv_grid_import_dp',
				oid: gridImportDp,
				expectedType: 'number',
				expectedUnit: gridUnit,
				maxAgeSec,
				ignoreStaleWhenZero: true,
			});
		}

		if (cleanBool(cfg.pv_battery_active)) {
			const batDp = cleanStr(cfg.pv_battery_dp);
			if (!batDp) {
				findings.push({
					severity: 'warn',
					category: 'PV',
					field: 'pv_battery_dp',
					message: isDe
						? 'Batterie-Berücksichtigung ist aktiv, aber kein Batterie-Datenpunkt gewählt.'
						: 'Battery integration is enabled, but no battery datapoint is selected.',
				});
			} else {
				sensorChecks.push({
					category: 'PV',
					label: isDe ? 'Batterie-Leistung' : 'Battery power',
					field: 'pv_battery_dp',
					oid: batDp,
					expectedType: 'number',
					expectedUnit: batUnit,
					maxAgeSec,
					ignoreStaleWhenZero: true,
				});
			}

			const batDisDp = cleanStr(cfg.pv_battery_discharge_dp);
			if (batDisDp) {
				sensorChecks.push({
					category: 'PV',
					label: isDe ? 'Batterie-Entladung' : 'Battery discharge',
					field: 'pv_battery_discharge_dp',
					oid: batDisDp,
					expectedType: 'number',
					expectedUnit: batUnit,
					maxAgeSec,
					ignoreStaleWhenZero: true,
				});
			}
		}

		if (cleanBool(cfg.pv_wp_power_active)) {
			const wpDp = cleanStr(cfg.pv_wp_power_dp);
			if (!wpDp) {
				findings.push({
					severity: 'warn',
					category: 'PV',
					field: 'pv_wp_power_dp',
					message: isDe
						? 'WP-Leistungskompensation ist aktiv, aber kein WP-Leistungsdatenpunkt gewählt.'
						: 'Heat pump power compensation is enabled, but no WP power datapoint is selected.',
				});
			} else {
				sensorChecks.push({
					category: 'PV',
					label: isDe ? 'WP-Leistung' : 'Heat pump power',
					field: 'pv_wp_power_dp',
					oid: wpDp,
					expectedType: 'number',
					expectedUnit: wpUnit,
					maxAgeSec,
					ignoreStaleWhenZero: !isCompressorRunning,
				});
			}
		}

		const prodDp = cleanStr(cfg.pv_production_dp);
		if (prodDp) {
			sensorChecks.push({
				category: 'PV',
				label: isDe ? 'Aktuelle PV-Erzeugung (Anzeige)' : 'Current PV production (display)',
				field: 'pv_production_dp',
				oid: prodDp,
				expectedType: 'number',
				expectedUnit: prodUnit,
			});
		}

		if (cleanBool(cfg.pv_sunset_cutoff_active)) {
			try {
				const sysConfig = await adapter.getForeignObjectAsync('system.config');
				const sysCommon = (sysConfig?.common || {}) as Record<string, unknown>;
				const lat = parseStrictFiniteNumber(sysCommon.latitude);
				const lon = parseStrictFiniteNumber(sysCommon.longitude);
				if (lat === null || lon === null || (lat === 0 && lon === 0)) {
					findings.push({
						severity: 'warn',
						category: 'PV',
						field: 'pv_sunset_cutoff_active',
						suggestion: isDe
							? 'Breiten- und Längengrad in den ioBroker-Systemeinstellungen (system.config) hinterlegen.'
							: 'Configure latitude and longitude in ioBroker system settings (system.config).',
						message: isDe
							? 'Sonnenuntergangs-/Nachtsperre aktiv, aber in system.config fehlen Geokoordinaten (Breiten-/Längengrad).'
							: 'Sunset cutoff / night lock is enabled, but system.config has no valid latitude/longitude.',
					});
				}
			} catch {
				// ignorieren
			}
		}
	}

	// 4. COP-Sensoren & dynamischer Strompreis
	if (cleanBool(cfg.cop_calculation_active)) {
		if (cleanStr(cfg.cop_source_power) === 'external') {
			const oid = cleanStr(cfg.cop_oid_power_total);
			if (!oid) {
				findings.push({
					severity: 'error',
					category: 'COP',
					field: 'cop_oid_power_total',
					message: isDe
						? 'COP-Stromquelle steht auf "Extern", aber keine Stromzähler-OID ist eingetragen.'
						: 'COP power source is set to "External", but no meter OID is configured.',
				});
			} else {
				sensorChecks.push({
					category: 'COP',
					label: isDe ? 'Externer Stromzähler' : 'External power meter',
					field: 'cop_oid_power_total',
					oid,
					expectedType: 'number',
					expectedUnit: 'kWh',
				});
			}
		}
		if (cleanStr(cfg.cop_source_thermal) === 'external') {
			const oid = cleanStr(cfg.cop_oid_thermal_total);
			if (!oid) {
				findings.push({
					severity: 'error',
					category: 'COP',
					field: 'cop_oid_thermal_total',
					message: isDe
						? 'COP-Wärmequelle steht auf "Extern", aber keine WMZ-OID ist eingetragen.'
						: 'COP thermal source is set to "External", but no heat meter OID is configured.',
				});
			} else {
				sensorChecks.push({
					category: 'COP',
					label: isDe ? 'Externer Wärmemengenzähler' : 'External heat meter',
					field: 'cop_oid_thermal_total',
					oid,
					expectedType: 'number',
					expectedUnit: 'kWh',
				});
			}
		}
		if (cleanBool(cfg.cop_cost_active)) {
			const fixedPriceRes = readStrictConfigNumber(cfg, 'cop_price_fixed_eur', 0.32, {
				category: 'COP',
				labelDe: 'Fix-/Fallback-Strompreis',
				labelEn: 'Fixed/fallback electricity price',
				isDe,
				findings,
				suggestionDe: 'Nicht-negativen Preis in €/kWh eingeben (z. B. 0,32).',
				suggestionEn: 'Enter a non-negative price in €/kWh (e.g. 0.32).',
			});
			if (!fixedPriceRes.invalid && fixedPriceRes.value < 0) {
				findings.push({
					severity: 'error',
					category: 'COP',
					field: 'cop_price_fixed_eur',
					suggestion: isDe ? 'Wert ≥ 0 €/kWh eingeben.' : 'Enter a value ≥ 0 €/kWh.',
					message: isDe
						? `Fix-Strompreis (${fixedPriceRes.value} €/kWh) darf nicht negativ sein.`
						: `Fixed electricity price (${fixedPriceRes.value} €/kWh) must not be negative.`,
				});
			}

			if (cleanBool(cfg.cop_pv_use_feed_in_tariff)) {
				const feedInRes = readStrictConfigNumber(cfg, 'cop_pv_feed_in_tariff_eur', 0.082, {
					category: 'COP',
					labelDe: 'PV-Einspeisevergütung',
					labelEn: 'PV feed-in tariff',
					isDe,
					findings,
				});
				if (!feedInRes.invalid && feedInRes.value < 0) {
					findings.push({
						severity: 'error',
						category: 'COP',
						field: 'cop_pv_feed_in_tariff_eur',
						suggestion: isDe ? 'Wert ≥ 0 €/kWh eingeben.' : 'Enter a value ≥ 0 €/kWh.',
						message: isDe
							? `Einspeisevergütung (${feedInRes.value} €/kWh) darf nicht negativ sein.`
							: `Feed-in tariff (${feedInRes.value} €/kWh) must not be negative.`,
					});
				}
			}

			if (cleanStr(cfg.cop_price_source) === 'external') {
				const oid = cleanStr(cfg.cop_price_oid);
				if (!oid) {
					findings.push({
						severity: 'error',
						category: 'COP',
						field: 'cop_price_oid',
						message: isDe
							? 'Dynamischer Strompreis ist aktiviert, aber keine Preis-OID eingetragen.'
							: 'Dynamic electricity price is enabled, but no price OID is configured.',
					});
				} else {
					sensorChecks.push({
						category: 'COP',
						label: isDe ? 'Dynamischer Strompreis' : 'Dynamic electricity price',
						field: 'cop_price_oid',
						oid,
						expectedType: 'number',
					});
				}
			}
		}
	}

	// 5. ZIP-Aktoren, Modbus-ZIP & Bewegungsmelder
	if (!isReadOnly && cleanBool(cfg.zip_optimierung_aktiv)) {
		const zipMode = cleanStr(cfg.zip_control_mode) || 'controller';
		const actors = Array.isArray(cfg.actors) ? (cfg.actors as Array<Record<string, unknown>>) : [];
		const validActors = actors.filter(a => cleanStr(a?.zip_external_relay_id) !== '');

		if (zipMode === 'actor' && validActors.length === 0) {
			findings.push({
				severity: 'error',
				category: 'ZIP',
				field: 'actors',
				message: isDe
					? 'ZIP-Modus steht auf "Externer Aktor", aber kein Relais-Datenpunkt ist konfiguriert.'
					: 'ZIP mode is set to "External actor", but no relay datapoint is configured.',
			});
		}

		if (zipMode === 'modbus' && (!isModbusMode || !cleanBool(cfg.sync_modbus_coil_7))) {
			findings.push({
				severity: 'warn',
				category: 'ZIP',
				field: 'sync_modbus_coil_7',
				suggestion: isDe
					? 'Betriebsmodus auf "Modbus" stellen und Coil 7 (ZIP / 10070) aktivieren.'
					: 'Switch operating mode to "Modbus" and enable Coil 7 (ZIP / 10070).',
				message: isDe
					? 'ZIP-Modus steht auf "Modbus", aber der Betriebsmodus ist nicht "Modbus" oder Coil 7 (ZIP / 10070) ist nicht aktiviert.'
					: 'ZIP mode is set to "Modbus", but operating mode is not "Modbus" or Coil 7 (ZIP / 10070) is disabled.',
			});
		}

		for (const actor of validActors) {
			const relayOid = cleanStr(actor.zip_external_relay_id);
			sensorChecks.push({
				category: 'ZIP',
				label: `Relais '${cleanStr(actor.name) || relayOid}'`,
				field: 'actors',
				oid: relayOid,
				expectedType: 'boolean',
				requireWritable: true,
			});
		}

		if (cleanBool(cfg.motion_sensors_aktiv) && Array.isArray(cfg.motionSensors)) {
			for (const sensor of cfg.motionSensors as Array<Record<string, unknown>>) {
				const oid = cleanStr(sensor?.oid);
				if (oid) {
					sensorChecks.push({
						category: 'ZIP',
						label: `${isDe ? 'Bewegungsmelder' : 'Motion sensor'} '${cleanStr(sensor.name) || oid}'`,
						field: 'motionSensors',
						oid,
						expectedType: 'boolean',
					});
				}
			}
		}
	}

	// 6. Heizkreisläufe
	if (cleanBool(cfg.heating_circuits_enabled)) {
		const totalFlowDp = cleanStr(cfg.hc_total_flow_dp);
		if (totalFlowDp) {
			sensorChecks.push({
				category: isDe ? 'Heizkreise' : 'Heating Circuits',
				label: isDe ? 'Gesamtdurchfluss-Sensor' : 'Total flow sensor',
				field: 'hc_total_flow_dp',
				oid: totalFlowDp,
				expectedType: 'number',
			});
		}
		if (Array.isArray(cfg.heating_manifolds)) {
			for (const m of cfg.heating_manifolds as Array<Record<string, unknown>>) {
				const mName = cleanStr(m?.name) || 'Manifold';
				const sDp = cleanStr(m?.supplyDp);
				const fDp = cleanStr(m?.flowDp);
				if (sDp) {
					sensorChecks.push({
						category: isDe ? 'Heizkreise' : 'Heating Circuits',
						label: `${mName} (${isDe ? 'Vorlauf' : 'Supply'})`,
						field: 'heating_manifolds',
						oid: sDp,
						expectedType: 'number',
					});
				}
				if (fDp) {
					sensorChecks.push({
						category: isDe ? 'Heizkreise' : 'Heating Circuits',
						label: `${mName} (${isDe ? 'Durchfluss' : 'Flow'})`,
						field: 'heating_manifolds',
						oid: fDp,
						expectedType: 'number',
					});
				}
			}
		}
		if (Array.isArray(cfg.heating_circuits)) {
			for (const c of cfg.heating_circuits as Array<Record<string, unknown>>) {
				if (!c || c.enabled === false) {
					continue;
				}
				const cName = cleanStr(c.name) || 'Circuit';
				const rDp = cleanStr(c.returnDp);
				if (rDp) {
					sensorChecks.push({
						category: isDe ? 'Heizkreise' : 'Heating Circuits',
						label: `${cName} (${isDe ? 'Rücklauf' : 'Return'})`,
						field: 'heating_circuits',
						oid: rDp,
						expectedType: 'number',
					});
				}
				const rmDp = cleanStr(c.roomTempDp);
				if (rmDp) {
					sensorChecks.push({
						category: isDe ? 'Heizkreise' : 'Heating Circuits',
						label: `${cName} (${isDe ? 'Raum' : 'Room'})`,
						field: 'heating_circuits',
						oid: rmDp,
						expectedType: 'number',
					});
				}
			}
		}
	}

	// 7. History-Autokonfiguration prüfen
	if (cleanBool(cfg.history_auto_config)) {
		const historyInstance = cleanStr(cfg.history_instance);
		if (!historyInstance) {
			findings.push({
				severity: 'warn',
				category: 'History',
				field: 'history_instance',
				message: isDe
					? 'History-Autokonfiguration ist aktiviert, aber keine Ziel-Instanz (z. B. influxdb.0 / history.0) ausgewählt.'
					: 'History auto-configuration is enabled, but no target instance (e.g. influxdb.0 / history.0) is selected.',
			});
		} else {
			try {
				const instObj = await adapter.getForeignObjectAsync(`system.adapter.${historyInstance}`);
				if (!instObj || String(instObj.type) !== 'instance') {
					findings.push({
						severity: 'error',
						category: 'History',
						field: 'history_instance',
						message: isDe
							? `Gewählte History-Instanz '${historyInstance}' existiert nicht (system.adapter.${historyInstance} nicht gefunden).`
							: `Selected history instance '${historyInstance}' does not exist (system.adapter.${historyInstance} not found).`,
					});
				}
			} catch {
				// ignorieren
			}
		}
	}

	// 8. Custom-Namenskollisionen & Faktor-/Index-Validierung
	if (Array.isArray(cfg.custom_states)) {
		const seenCustom = new Map<string, string>();
		const customEntries = cfg.custom_states as CustomStateConfig[];
		for (let i = 0; i < customEntries.length; i++) {
			const rawEntry = customEntries[i];
			if (!rawEntry?.active) {
				continue;
			}
			if (rawEntry.name) {
				const clean = sanitizeName(rawEntry.name);
				if (!clean) {
					findings.push({
						severity: 'warn',
						category: 'Custom',
						field: `custom_states[${i}].name`,
						message: isDe
							? `Custom-Datenpunkt '${rawEntry.name}' ergibt nach Bereinigung eine leere ID.`
							: `Custom datapoint '${rawEntry.name}' results in an empty sanitized ID.`,
					});
				} else {
					const prev = seenCustom.get(clean);
					if (prev) {
						findings.push({
							severity: 'error',
							category: 'Custom',
							field: `custom_states[${i}].name`,
							suggestion: isDe
								? 'Eindeutigen Namen für jeden Custom-Datenpunkt vergeben.'
								: 'Assign a unique name to each custom datapoint.',
							message: isDe
								? `Namenskollision: '${rawEntry.name}' und '${prev}' führen beide auf 'Custom.${clean}'.`
								: `Naming collision: '${rawEntry.name}' and '${prev}' both resolve to 'Custom.${clean}'.`,
						});
					} else {
						seenCustom.set(clean, rawEntry.name);
					}
				}
			}

			const rawFactor = (rawEntry as unknown as Record<string, unknown>).factor;
			if (hasExplicitConfigValue(rawFactor) && parseStrictCustomFactor(rawFactor) === null) {
				const suggestion = isDe
					? "Gültige Zahl ungleich 0 oder Bruch eingeben (z. B. '0.1', '0,1' oder '1/3600')."
					: "Enter a valid non-zero number or fraction (e.g. '0.1' or '1/3600').";
				findings.push({
					severity: 'error',
					category: 'Custom',
					field: `custom_states[${i}].factor`,
					suggestion,
					message: isDe
						? `Custom-Datenpunkt '${rawEntry.name || `#${i + 1}`}': Ungültiger Umrechnungsfaktor '${String(rawFactor)}'. ${suggestion}`
						: `Custom datapoint '${rawEntry.name || `#${i + 1}`}': Invalid conversion factor '${String(rawFactor)}'. ${suggestion}`,
				});
			}

			const rawIndex = (rawEntry as unknown as Record<string, unknown>).index;
			if (hasExplicitConfigValue(rawIndex)) {
				const parsedIdx = parseStrictFiniteNumber(rawIndex);
				if (parsedIdx === null || !Number.isInteger(parsedIdx) || parsedIdx < 0) {
					const suggestion = isDe
						? 'Nicht-negative Ganzzahl als Register-Index angeben (z. B. 10).'
						: 'Provide a non-negative integer register index (e.g. 10).';
					findings.push({
						severity: 'error',
						category: 'Custom',
						field: `custom_states[${i}].index`,
						suggestion,
						message: isDe
							? `Custom-Datenpunkt '${rawEntry.name || `#${i + 1}`}': Ungültiger Index '${String(rawIndex)}'. ${suggestion}`
							: `Custom datapoint '${rawEntry.name || `#${i + 1}`}': Invalid index '${String(rawIndex)}'. ${suggestion}`,
					});
				}
			}
		}
	}

	// Alle Sensorprüfungen parallel ausführen
	const sensorResults = await Promise.all(sensorChecks.map(spec => checkForeignSensor(adapter, spec, isDe)));
	for (const list of sensorResults) {
		findings.push(...list);
	}

	// 9. Geschätzte Routing-Analyse für native TCP-/EEPROM-Schreibzugriffe (keine Hersteller-Lebensdauergarantie)
	if (!isReadOnly && !isSimulation) {
		const { hasModbusHz, hasModbusWw, hasModbusZip, isShiReady } = channelEval;

		if (cleanBool(cfg.pv_active)) {
			const boostWw = parseStrictFiniteNumber(cfg.pv_boost_ww) ?? 0;
			const boostHz = parseStrictFiniteNumber(cfg.pv_boost_hz) ?? 0;
			if (boostWw > 0 && !hasModbusWw) {
				eepromItems.push(
					isDe
						? 'PV-Boost Warmwasser (Holding 5 / 10006 aktuell nicht über unterstützten Modbus-Kanal aktiv → geschätzter nativer TCP-Write)'
						: 'PV Boost Hot Water (Holding 5 / 10006 not active via supported Modbus channel → estimated native TCP write)',
				);
			}
			if (boostHz > 0 && !hasModbusHz) {
				eepromItems.push(
					isDe
						? 'PV-Boost Heizung-Offset (Holding 23 / 10002 aktuell nicht über unterstützten Modbus-Kanal aktiv → geschätzter nativer TCP-Write)'
						: 'PV Boost Heating Offset (Holding 23 / 10002 not active via supported Modbus channel → estimated native TCP write)',
				);
			}
		}

		if (cleanBool(cfg.regelung_aktiv)) {
			if (!hasModbusHz || !hasModbusWw) {
				eepromItems.push(
					isDe
						? 'Takt-Optimierung (schreibt Parallelverschiebung / WW-Soll nativ über TCP, solange Holding 5 & 23 nicht über Modbus unterstützt sind)'
						: 'Cycle Optimization (writes heating offset / DHW target via native TCP unless Holding 5 & 23 are supported via Modbus)',
				);
			}
		}

		if (cleanBool(cfg.hup_optimierung_aktiv)) {
			eepromItems.push(
				isDe
					? 'HUP-Spannungsoptimierung (P0867/P0868 – Routing immer über natives TCP)'
					: 'HUP voltage optimization (P0867/P0868 – always routed via native TCP)',
			);
		}

		if (cleanBool(cfg.zip_optimierung_aktiv)) {
			const zipMode = cleanStr(cfg.zip_control_mode) || 'controller';
			if (zipMode === 'controller' || (zipMode === 'modbus' && !hasModbusZip)) {
				eepromItems.push(
					isDe
						? 'ZIP-Steuerung über internen Luxtronik-Regler (schreibt Zeittabellen / Entlüftung über natives TCP)'
						: 'ZIP control via internal Luxtronik controller (writes timer tables / deaeration via native TCP)',
				);
			}
		}

		if (cleanBool(cfg.idle_defaults_aktiv) && !isShiReady) {
			eepromItems.push(
				isDe
					? 'Leerlauf-Vorgabewerte (Endpunkt, Fußpunkt, Hysteresen ohne aktiven SHI-Bypass → natives TCP)'
					: 'Idle defaults (curve endpoints and hystereses without active SHI bypass → native TCP)',
			);
		}
	}

	const eepromAssessmentNote = isDe
		? 'Hinweis: Die EEPROM-/Routing-Auswertung basiert auf der aktuellen Adapter-Konfiguration und erkannten Modbus-Fähigkeiten; sie ist eine technische Einschätzung und keine Hersteller-Lebensdauergarantie.'
		: 'Note: The EEPROM/routing assessment reflects current adapter configuration and detected Modbus capabilities; it is a technical routing estimate, not a manufacturer flash-lifetime guarantee.';

	const errors = findings.filter(f => f.severity === 'error').length;
	const warnings = findings.filter(f => f.severity === 'warn').length;
	const ok = errors === 0;

	const lines: string[] = [];
	if (errors === 0 && warnings === 0) {
		lines.push(
			isDe
				? `✅ Konfiguration geprüft: Keine Fehler oder Warnungen (${sensorChecks.length} Sensoren überprüft).`
				: `✅ Configuration validated: No errors or warnings (${sensorChecks.length} sensors checked).`,
		);
	} else {
		lines.push(
			isDe
				? `Prüfergebnis: ${errors} Fehler, ${warnings} Warnung(en) (${sensorChecks.length} Sensoren überprüft):`
				: `Validation result: ${errors} error(s), ${warnings} warning(s) (${sensorChecks.length} sensors checked):`,
		);
		for (const f of findings) {
			const icon = f.severity === 'error' ? '❌' : '⚠️';
			lines.push(`${icon} [${f.category}] ${f.message}`);
		}
	}

	lines.push('');
	if (isReadOnly) {
		lines.push(
			isDe
				? '🔒 Betriebsmodus Read-Only: Keine EEPROM- oder Modbus-Schreibzugriffe aktiv.'
				: '🔒 Read-Only mode: No EEPROM or Modbus hardware writes active.',
		);
	} else if (isSimulation) {
		lines.push(
			isDe
				? '🧪 Simulationsmodus (Dry-Run): Alle Hardware-Schreibzugriffe werden blockiert und im Entscheidungsprotokoll geloggt.'
				: '🧪 Simulation mode (Dry-Run): All hardware writes are blocked and logged to the decision log.',
		);
	} else if (eepromItems.length === 0) {
		lines.push(
			isDe
				? '🛡️ Routing-Einschätzung: Alle aktiven Regelungen sind aktuell auf Modbus-RAM oder externe Aktoren geroutet (keine Hersteller-Lebensdauergarantie).'
				: '🛡️ Routing estimate: All active controls are currently routed to Modbus RAM or external relays (not a manufacturer lifetime guarantee).',
		);
	} else {
		lines.push(
			isDe
				? 'ℹ️ Routing-Einschätzung – folgende aktive Einstellungen schreiben voraussichtlich nativ über TCP/Port 8889 (potenzieller EEPROM-Zugriff):'
				: 'ℹ️ Routing estimate — the following active settings are estimated to write via native TCP/Port 8889 (potential EEPROM writes):',
		);
		for (const item of eepromItems) {
			lines.push(`• ${item}`);
		}
	}

	const report: ConfigValidationReport = {
		ok,
		errors,
		warnings,
		findings,
		eepromItems,
		summaryText: lines.join('\n'),
		timestamp: Date.now(),
		operationMode: opMode,
		checkedSensors: sensorChecks.length,
		channels: channelEval.channels,
		eepromAssessmentNote,
	};

	await publishValidationReport(adapter, report);
	return report;
}

/**
 * Erzeugt eine Live-SVG-Vorschau der PV-Überschussberechnung anhand der im Admin gewählten
 * Datenpunkte, Einheiten und Vorzeichen (`imageSendTo`-kompatibel analog zu `getHeatCurve`).
 * Nutzt denselben strikten Qualitäts- (`q === 0`), Bestätigungs- (`ack`), Frische- und Einheitenleser
 * wie die operative Validierung und kennzeichnet fehlerhafte Pflichtsensoren explizit als blockiert.
 *
 * @param adapter - Die laufende Adapter-Instanz.
 * @param incomingParams - Parameter aus dem `jsonData`-Block der Admin-UI.
 * @returns Berechnete PV-Bilanz samt SVG-String, Base64-Data-URI und Sensor-Qualitätsstatus.
 */
export async function generatePvPreviewSvg(
	adapter: LuxtronikAdapter,
	incomingParams: Record<string, unknown> = {},
): Promise<PvPreviewResult> {
	const cfg: Record<string, unknown> = {
		...(adapter.config as unknown as Record<string, unknown>),
		...incomingParams,
	};
	const isDe = cleanStr(cfg.language) === 'de' || adapter.config.language === 'de';
	const warnings: string[] = [];
	const now = Date.now();

	const parsedMaxAge = parseStrictFiniteNumber(cfg.pv_sensor_max_age_sec);
	if (hasExplicitConfigValue(cfg.pv_sensor_max_age_sec) && parsedMaxAge === null) {
		warnings.push(
			isDe
				? `Sensor-Maximalalter '${String(cfg.pv_sensor_max_age_sec)}' ungültig`
				: `Invalid sensor max age '${String(cfg.pv_sensor_max_age_sec)}'`,
		);
	}
	const maxAgeSec = Math.max(5, parsedMaxAge ?? 300);
	const maxAgeMs = maxAgeSec * 1000;

	let isCompressorRunning = true;
	try {
		const vdState = await adapter.getStateAsync(getDpPath('VD1out'));
		if (vdState && (vdState.val === 0 || vdState.val === false || vdState.val === '0')) {
			isCompressorRunning = false;
		}
	} catch {
		// Standardmäßig true annehmen
	}

	const readSensorWatts = async (
		oid: string,
		unitSetting: ExpectedSensorUnit,
		signSetting: string | null,
		absOnly: boolean,
		label: string,
		options: { enforceFreshness?: boolean; ignoreStaleWhenZero?: boolean } = {},
	): Promise<PvPreviewSensorStatus> => {
		if (!oid) {
			return { oid: '', watts: 0, rawText: '–', valid: false };
		}
		try {
			const [st, obj] = await Promise.all([
				adapter.getForeignStateAsync(oid),
				adapter.getForeignObjectAsync(oid),
			]);

			const baseValidation = readValidatedNumberState(st, {
				requireAck: true,
				now,
			});

			if (!baseValidation.ok) {
				const reasonText = formatValidationFailure(baseValidation.reason, baseValidation.detail, isDe);
				warnings.push(`${label}: ${reasonText}`);
				return {
					oid,
					watts: 0,
					rawText: st?.val === null || st?.val === undefined ? 'null' : String(st.val),
					valid: false,
					failureReason: baseValidation.reason,
					quality: typeof st?.q === 'number' ? st.q : undefined,
				};
			}

			const rawNum = baseValidation.value;
			const ageSec = baseValidation.ageMs !== null ? Math.max(0, Math.round(baseValidation.ageMs / 1000)) : null;

			if (options.enforceFreshness && baseValidation.ageMs !== null && baseValidation.ageMs > maxAgeMs) {
				const isIdleZero = options.ignoreStaleWhenZero === true && Math.abs(rawNum) < 0.001;
				if (!isIdleZero) {
					warnings.push(
						isDe
							? `${label}: Messwert veraltet (${ageSec} s > ${maxAgeSec} s)`
							: `${label}: stale value (${ageSec} s > ${maxAgeSec} s)`,
					);
					return {
						oid,
						watts: 0,
						rawText: `${rawNum} ${unitSetting} (${ageSec}s)`,
						valid: false,
						failureReason: 'stale',
						quality: baseValidation.quality,
						ageSec,
					};
				}
			}

			const unitConflict = detectUnitConflict(
				unitSetting,
				(obj?.common as Record<string, unknown> | undefined)?.unit,
				isDe,
			);
			if (unitConflict) {
				warnings.push(`${label}: ${unitConflict.message}`);
			}

			const isKw = unitSetting === 'kW';
			let watts = isKw ? rawNum * 1000 : rawNum;
			if (absOnly) {
				watts = Math.abs(watts);
			} else if (signSetting === 'negative') {
				watts = -watts;
			}

			return {
				oid,
				watts: Math.round(watts),
				rawText: `${rawNum} ${unitSetting}`,
				valid: true,
				quality: baseValidation.quality,
				ageSec,
			};
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			writeLog(`[ConfigValidator] PV preview read failed for '${oid}': ${msg}`, 'debug', adapter);
			warnings.push(isDe ? `${label}: nicht lesbar` : `${label}: unreadable`);
			return { oid, watts: 0, rawText: 'err', valid: false, failureReason: 'unreadable' };
		}
	};

	const gridDp = cleanStr(cfg.pv_feed_in_dp);
	const gridImpDp = cleanStr(cfg.pv_grid_import_dp);
	const batActive = cleanBool(cfg.pv_battery_active);
	const batDp = batActive ? cleanStr(cfg.pv_battery_dp) : '';
	const batDisDp = batActive ? cleanStr(cfg.pv_battery_discharge_dp) : '';
	const wpActive = cleanBool(cfg.pv_wp_power_active);
	const wpDp = wpActive ? cleanStr(cfg.pv_wp_power_dp) : '';
	const prodDp = cleanStr(cfg.pv_production_dp);

	const gridUnit: ExpectedSensorUnit = cleanStr(cfg.pv_feed_in_unit) === 'kW' ? 'kW' : 'W';
	const gridSign = cleanStr(cfg.pv_feed_in_sign) === 'negative' ? 'negative' : 'positive';
	const batUnit: ExpectedSensorUnit = cleanStr(cfg.pv_battery_unit) === 'kW' ? 'kW' : 'W';
	const batSign = cleanStr(cfg.pv_battery_sign) === 'negative' ? 'negative' : 'positive';
	const wpUnit: ExpectedSensorUnit = cleanStr(cfg.pv_wp_power_unit) === 'kW' ? 'kW' : 'W';
	const prodUnit: ExpectedSensorUnit = cleanStr(cfg.pv_production_unit) === 'kW' ? 'kW' : 'W';

	const [gridRes, gridImpRes, batRes, batDisRes, wpRes, prodRes] = await Promise.all([
		readSensorWatts(gridDp, gridUnit, gridSign, false, isDe ? 'Netz' : 'Grid', {
			enforceFreshness: true,
			ignoreStaleWhenZero: Boolean(gridImpDp),
		}),
		readSensorWatts(gridImpDp, gridUnit, null, true, isDe ? 'Netzbezug' : 'Grid import', {
			enforceFreshness: true,
			ignoreStaleWhenZero: true,
		}),
		readSensorWatts(batDp, batUnit, batSign, false, isDe ? 'Batterie' : 'Battery', {
			enforceFreshness: true,
			ignoreStaleWhenZero: true,
		}),
		readSensorWatts(batDisDp, batUnit, null, true, isDe ? 'Bat.-Entladung' : 'Bat. discharge', {
			enforceFreshness: true,
			ignoreStaleWhenZero: true,
		}),
		readSensorWatts(wpDp, wpUnit, null, false, 'WP', {
			enforceFreshness: true,
			ignoreStaleWhenZero: !isCompressorRunning,
		}),
		readSensorWatts(prodDp, prodUnit, null, true, isDe ? 'PV-Erzeugung' : 'PV production'),
	]);

	const netGridW = gridRes.watts - gridImpRes.watts;
	const netBatteryW = batRes.watts - batDisRes.watts;
	const wpPowerW = wpRes.watts > 0 ? wpRes.watts : 0;
	const pvProductionW = prodDp && prodRes.valid ? prodRes.watts : null;
	const realSurplusW = netGridW + netBatteryW;
	const totalSurplusW = realSurplusW + wpPowerW;

	const parsedStart = parseStrictFiniteNumber(cfg.pv_threshold_start);
	const parsedStop = parseStrictFiniteNumber(cfg.pv_threshold_stop);
	if (hasExplicitConfigValue(cfg.pv_threshold_start) && parsedStart === null) {
		warnings.push(
			isDe
				? `Startschwelle '${String(cfg.pv_threshold_start)}' ungültig`
				: `Invalid start threshold '${String(cfg.pv_threshold_start)}'`,
		);
	}
	if (hasExplicitConfigValue(cfg.pv_threshold_stop) && parsedStop === null) {
		warnings.push(
			isDe
				? `Stoppschwelle '${String(cfg.pv_threshold_stop)}' ungültig`
				: `Invalid stop threshold '${String(cfg.pv_threshold_stop)}'`,
		);
	}
	const startW = parsedStart ?? 2000;
	const stopW = parsedStop ?? 0;
	if (startW <= stopW) {
		warnings.push(
			isDe ? `Start (${startW} W) <= Stopp (${stopW} W)!` : `Start (${startW} W) <= Stop (${stopW} W)!`,
		);
	}

	let operationalValid = true;
	let blockedReason: string | undefined;
	if (!gridDp) {
		operationalValid = false;
		blockedReason = isDe ? 'Kein Netz-Datenpunkt gewählt' : 'No grid datapoint selected';
	} else if (!gridRes.valid) {
		operationalValid = false;
		blockedReason = isDe
			? `Blockiert: Netz-Sensor ungültig (${gridRes.failureReason ?? 'unbekannt'})`
			: `Blocked: Grid sensor invalid (${gridRes.failureReason ?? 'unknown'})`;
	} else if (gridImpDp && !gridImpRes.valid) {
		operationalValid = false;
		blockedReason = isDe
			? `Blockiert: Netzbezug-Sensor ungültig (${gridImpRes.failureReason ?? 'unbekannt'})`
			: `Blocked: Grid import sensor invalid (${gridImpRes.failureReason ?? 'unknown'})`;
	} else if (batActive && batDp && !batRes.valid) {
		operationalValid = false;
		blockedReason = isDe
			? `Blockiert: Batterie-Sensor ungültig (${batRes.failureReason ?? 'unbekannt'})`
			: `Blocked: Battery sensor invalid (${batRes.failureReason ?? 'unknown'})`;
	} else if (wpActive && wpDp && !wpRes.valid) {
		operationalValid = false;
		blockedReason = isDe
			? `Blockiert: WP-Leistungssensor ungültig (${wpRes.failureReason ?? 'unbekannt'})`
			: `Blocked: WP power sensor invalid (${wpRes.failureReason ?? 'unknown'})`;
	}

	const fmtW = (w: number, signed = true): string => `${signed && w > 0 ? '+' : ''}${Math.round(w)} W`;
	const colorFor = (w: number): string => (w > 0 ? '#22c55e' : w < 0 ? '#ef4444' : '#94a3b8');

	const statusText = !operationalValid
		? (blockedReason ?? (isDe ? 'Blockiert: Sensordaten ungültig' : 'Blocked: Sensor data invalid'))
		: totalSurplusW >= startW
			? isDe
				? `Startschwelle erreicht (${fmtW(totalSurplusW, false)} ≥ ${startW} W)`
				: `Start threshold reached (${fmtW(totalSurplusW, false)} ≥ ${startW} W)`
			: totalSurplusW <= stopW
				? isDe
					? `Unter Stoppschwelle (${fmtW(totalSurplusW, false)} ≤ ${stopW} W)`
					: `Below stop threshold (${fmtW(totalSurplusW, false)} ≤ ${stopW} W)`
				: isDe
					? `Wartet: ${fmtW(totalSurplusW, false)} von ${startW} W benötigt`
					: `Waiting: ${fmtW(totalSurplusW, false)} of ${startW} W needed`;

	const statusColor = !operationalValid
		? '#ef4444'
		: totalSurplusW >= startW
			? '#22c55e'
			: totalSurplusW <= stopW
				? '#ef4444'
				: '#eab308';
	const warnLine = warnings.length > 0 ? `⚠ ${warnings.slice(0, 2).join(' · ')}` : '';
	const prodInfo =
		pvProductionW !== null
			? isDe
				? ` · PV-Erzeugung: ${fmtW(pvProductionW, false)}`
				: ` · PV production: ${fmtW(pvProductionW, false)}`
			: '';

	const title = isDe
		? 'PV-Live-Bilanzvorschau (mit aktuellen Vorzeichen & Einheiten)'
		: 'PV Live Balance Preview (with selected signs & units)';
	const lblGrid = isDe ? 'Netz (+Einsp. / -Bezug)' : 'Grid (+Export / -Import)';
	const lblBat = isDe ? 'Batterie (+Laden / -Entl.)' : 'Battery (+Chg / -Disch)';
	const lblWp = isDe ? 'WP-Kompensation' : 'WP Compensation';
	const lblTotal = isDe ? 'Berechneter Überschuss' : 'Calculated Surplus';

	const gridDisplay = gridRes.valid ? fmtW(netGridW) : '–';
	const batDisplay = batActive ? (batRes.valid ? fmtW(netBatteryW) : '–') : '–';
	const wpDisplay = wpActive ? (wpRes.valid ? fmtW(wpPowerW, false) : '–') : '–';
	const totalDisplay = operationalValid ? fmtW(totalSurplusW) : '–';
	const realDisplay = operationalValid
		? isDe
			? `Ohne WP: ${fmtW(realSurplusW)}`
			: `Excl. WP: ${fmtW(realSurplusW)}`
		: isDe
			? 'Operativ blockiert'
			: 'Operationally blocked';

	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 156" width="720" height="156">
  <rect x="1" y="1" width="718" height="154" rx="10" fill="#141820" stroke="#2c3545" stroke-width="1.5"/>
  <text x="16" y="24" fill="#f1f5f9" font-family="Segoe UI, Arial, sans-serif" font-size="13" font-weight="700">${escapeXml(title)}</text>
  <text x="704" y="24" text-anchor="end" fill="${statusColor}" font-family="Segoe UI, Arial, sans-serif" font-size="12" font-weight="700">${escapeXml(statusText)}</text>

  <g font-family="Segoe UI, Arial, sans-serif">
    <rect x="16" y="38" width="160" height="72" rx="8" fill="#1c2330" stroke="${gridRes.valid ? '#2c3545' : '#ef4444'}"/>
    <text x="26" y="56" fill="#94a3b8" font-size="10.5">${escapeXml(lblGrid)}</text>
    <text x="26" y="81" fill="${gridRes.valid ? colorFor(netGridW) : '#ef4444'}" font-size="18" font-weight="700">${escapeXml(gridDisplay)}</text>
    <text x="26" y="100" fill="#64748b" font-size="10">Raw: ${escapeXml(gridRes.rawText)}</text>

    <text x="184" y="79" text-anchor="middle" fill="#64748b" font-size="16" font-weight="700">+</text>

    <rect x="192" y="38" width="160" height="72" rx="8" fill="#1c2330" stroke="${!batActive || batRes.valid ? '#2c3545' : '#ef4444'}"/>
    <text x="202" y="56" fill="#94a3b8" font-size="10.5">${escapeXml(lblBat)}</text>
    <text x="202" y="81" fill="${batActive ? (batRes.valid ? colorFor(netBatteryW) : '#ef4444') : '#64748b'}" font-size="18" font-weight="700">${escapeXml(batDisplay)}</text>
    <text x="202" y="100" fill="#64748b" font-size="10">${escapeXml(batActive ? `Raw: ${batRes.rawText}` : isDe ? 'inaktiv' : 'disabled')}</text>

    <text x="360" y="79" text-anchor="middle" fill="#64748b" font-size="16" font-weight="700">+</text>

    <rect x="368" y="38" width="152" height="72" rx="8" fill="#1c2330" stroke="${!wpActive || wpRes.valid ? '#2c3545' : '#ef4444'}"/>
    <text x="378" y="56" fill="#94a3b8" font-size="10.5">${escapeXml(lblWp)}</text>
    <text x="378" y="81" fill="${wpActive ? (wpRes.valid ? '#38bdf8' : '#ef4444') : '#64748b'}" font-size="18" font-weight="700">${escapeXml(wpDisplay)}</text>
    <text x="378" y="100" fill="#64748b" font-size="10">${escapeXml(wpActive ? `Raw: ${wpRes.rawText}` : isDe ? 'inaktiv' : 'disabled')}</text>

    <text x="529" y="79" text-anchor="middle" fill="#eab308" font-size="18" font-weight="700">=</text>

    <rect x="538" y="38" width="166" height="72" rx="8" fill="#1e241b" stroke="${operationalValid ? '#eab308' : '#ef4444'}" stroke-opacity="0.7"/>
    <text x="548" y="56" fill="#fde047" font-size="10.5" font-weight="600">${escapeXml(lblTotal)}</text>
    <text x="548" y="81" fill="${statusColor}" font-size="19" font-weight="700">${escapeXml(totalDisplay)}</text>
    <text x="548" y="100" fill="#94a3b8" font-size="10">${escapeXml(realDisplay)}</text>
  </g>

  <text x="16" y="138" fill="${warnLine ? '#f59e0b' : '#94a3b8'}" font-family="Segoe UI, Arial, sans-serif" font-size="11">${escapeXml(
		warnLine ||
			(isDe
				? `Schwellen: Stopp ${stopW} W · Start ${startW} W · Vorzeichen Netz='${gridSign}', Batterie='${batSign}'${prodInfo}`
				: `Thresholds: Stop ${stopW} W · Start ${startW} W · Signs grid='${gridSign}', battery='${batSign}'${prodInfo}`),
  )}</text>
</svg>`;

	const base64DataUri = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;

	return {
		svg,
		base64DataUri,
		netGridW,
		netBatteryW,
		wpPowerW,
		pvProductionW,
		realSurplusW,
		totalSurplusW,
		warnings,
		operationalValid,
		blockedReason,
		sensors: {
			grid: gridRes,
			gridImport: gridImpRes,
			battery: batRes,
			batteryDischarge: batDisRes,
			wpPower: wpRes,
			production: prodRes,
		},
	};
}
