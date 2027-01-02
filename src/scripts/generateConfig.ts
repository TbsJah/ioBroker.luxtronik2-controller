import * as fs from 'node:fs';
import * as path from 'node:path';
import { ACTIONS_MAPPING } from '../mapping/actions';
import { INFO_MAPPING } from '../mapping/info';
import { SETTINGS_MAPPING } from '../mapping/settings';
import { TABLESINFO_MAPPING } from '../mapping/tablesInfo';
import { TABLESSETTINGS_MAPPING } from '../mapping/tablesSettings';
import { validateMappings, type MappingValidationResult } from '../mappingValidator';
import type { StateDefinition } from '../stateMapping';

/** Generisches JSON-Objekt für `admin/jsonConfig.json`-Knoten. */
type JsonRecord = Record<string, unknown>;

const FULL_WIDTH = { xs: 12, sm: 12, md: 12, lg: 12, xl: 12 } as const;
const LAYOUT_VERSION_LABEL = '6-Tab-Layout (v2)';

const SYSTEM_ICON =
	"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath fill='currentColor' d='M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z'/%3E%3C/svg%3E";

/** Bekannte Legacy-Tab-Schlüssel der früheren 14-Tab-Struktur (alle übrigen gelten als Nutzerergänzungen). */
const KNOWN_LEGACY_TAB_KEYS = new Set<string>([
	'connectionTab',
	'idleTab',
	'hupTab',
	'zipTab',
	'pvTab',
	'cycleOptimizationTab',
	'copTab',
	'modbusTab',
	'historyTab',
	'customValuesTab',
	'objectsSettings',
	'notifications',
	'tab_updates',
	'backupTab',
]);

/** Ergebnisstruktur einer Konsistenzprüfung der generierten Admin-Konfiguration. */
export interface GeneratedConfigConsistencyResult {
	/** True, wenn alle UI-Defaults, Register-Checkboxen und Optionen konsistent sind */
	ok: boolean;
	/** Gefundene Konsistenzfehler (verhindern das Schreiben von `admin/jsonConfig.json`) */
	errors: string[];
	/** Optionale Hinweise */
	warnings: string[];
}

/** Ergebnis eines vollständigen Generator-Laufs (`runGenerateConfig`). */
export interface GenerateConfigRunResult {
	/** True, wenn Validierung, Konsistenzprüfung und (falls aktiv) Schreiben erfolgreich waren */
	ok: boolean;
	/** True, wenn tatsächlich auf die Platte geschrieben wurde (false bei `--check` oder identischem Inhalt) */
	written: boolean;
	/** True, wenn von Legacy-14-Tabs auf 6-Tab-Layout migriert wurde */
	migratedFromLegacy: boolean;
	/** Ergebnis der Mapping-Integritätsprüfung */
	mappingValidation: MappingValidationResult;
	/** Ergebnis der UI-/Default-Konsistenzprüfung */
	consistency: GeneratedConfigConsistencyResult;
	/** Fehlerursache bei Abbruch */
	error?: string;
}

const ALL_MAPPINGS: Record<string, StateDefinition> = {
	...INFO_MAPPING,
	...SETTINGS_MAPPING,
	...ACTIONS_MAPPING,
	...TABLESINFO_MAPPING,
	...TABLESSETTINGS_MAPPING,
};

/**
 * Prüft, ob ein unbekannter Wert ein einfaches JSON-Objekt (`Record<string, unknown>`) ist.
 *
 * @param val - Zu prüfender Wert.
 * @returns True bei nicht-null Objekt ohne Array.
 */
function isJsonRecord(val: unknown): val is JsonRecord {
	return typeof val === 'object' && val !== null && !Array.isArray(val);
}

/**
 * Liest den `items`-Unterbaum eines optionalen Tabs fehlertolerant aus (schützt Legacy-Migration bei unvollständigen Tabs).
 *
 * @param container - Elternobjekt mit Tab-Definitionen.
 * @param key - Tab-Schlüssel.
 * @returns Klon der enthaltenen `items` oder leeres Objekt.
 */
function getTabItems(container: JsonRecord, key: string): JsonRecord {
	const tab = container[key];
	if (isJsonRecord(tab) && isJsonRecord(tab.items)) {
		return { ...tab.items };
	}
	return {};
}

/**
 * Liest das optionale Icon eines Tabs sicher aus.
 *
 * @param container - Elternobjekt mit Tab-Definitionen.
 * @param key - Tab-Schlüssel.
 * @param fallback - Fallback-Icon, falls das Tab fehlt.
 * @returns Icon-String oder Fallback.
 */
function getTabIcon(container: JsonRecord, key: string, fallback = SYSTEM_ICON): string {
	const tab = container[key];
	if (isJsonRecord(tab) && typeof tab.icon === 'string' && tab.icon.trim() !== '') {
		return tab.icon;
	}
	return fallback;
}

/**
 * Erzeugt eine normalisierte Kategorie-ID aus einem Ordnerpfad (z. B. `"Information.01_Temperatures"` -> `"information_01_temperatures"`).
 *
 * @param folder - Ordnerpfad aus der State-Definition.
 * @returns Normalisierte Kategorie-ID in Kleinbuchstaben.
 */
function getCategoryId(folder: string): string {
	return folder.replace(/[^a-zA-Z0-9]/g, '_').toLowerCase();
}

/**
 * Extrahiert ein zweisprachiges Label-Objekt `{ en, de }` aus einem String oder Sprachobjekt.
 *
 * @param name - Rohname aus der State-Definition.
 * @returns Objekt mit englischem und deutschem Label.
 */
function getLocalizedLabel(name: string | { en: string; de?: string }): { en: string; de: string } {
	if (typeof name === 'string') {
		return { en: name, de: name };
	}
	const en = name.en || name.de || '';
	const de = name.de || en;
	return { en, de };
}

/**
 * Erstellt ein einklappbares Panel für die ioBroker-`jsonConfig`-Oberfläche.
 *
 * @param label - Beschriftung des Panels.
 * @param items - Enthaltene UI-Elemente.
 * @param extra - Optionale Zusatzattribute für das Panel.
 * @returns Konfiguriertes Panel-Objekt.
 */
function makeCollapsablePanel(
	label: string | Record<string, string>,
	items: JsonRecord,
	extra: JsonRecord = {},
): JsonRecord {
	return {
		type: 'panel',
		label,
		collapsable: true,
		...FULL_WIDTH,
		...extra,
		items,
	};
}

/**
 * Blendet ein UI-Element außerhalb des Expertenmodus (`data.expert_mode`) aus.
 *
 * @param item - Ziel-UI-Element.
 */
function markExpertOnly(item: unknown): void {
	if (!isJsonRecord(item)) {
		return;
	}
	if (!item.hidden) {
		item.hidden = '!data.expert_mode';
	} else if (typeof item.hidden === 'string' && !item.hidden.includes('data.expert_mode')) {
		item.hidden = `!data.expert_mode || (${item.hidden})`;
	}
}

/**
 * Stellt sicher, dass die Option `simulation` im Betriebsmodus-Dropdown mit allen 11 ioBroker-Sprachen vorhanden ist.
 *
 * @param connectionItems - Elemente des Connection-Tabs.
 */
function ensureSimulationOption(connectionItems: JsonRecord | undefined): void {
	if (!connectionItems || !isJsonRecord(connectionItems.operation_mode)) {
		return;
	}
	const opModeOptions = connectionItems.operation_mode.options;
	if (!Array.isArray(opModeOptions)) {
		return;
	}
	const simLabel = {
		en: 'Simulation / Dry-Run (calculate rules, block all hardware writes)',
		de: 'Simulation / Dry-Run (Regeln berechnen, alle Hardware-Befehle blockieren)',
		ru: 'Симуляция / Пробный запуск (расчёт правил, блокировка всех записей в оборудование)',
		pt: 'Simulação / Dry-Run (calcular regras, bloquear todas as gravações de hardware)',
		nl: 'Simulatie / Dry-Run (regels berekenen, alle hardware-schrijfbewerkingen blokkeren)',
		fr: 'Simulation / Dry-Run (calculer les règles, bloquer toutes les écritures matérielles)',
		it: 'Simulazione / Dry-Run (calcola regole, blocca tutte le scritture hardware)',
		es: 'Simulación / Dry-Run (calcular reglas, bloquear todas las escrituras de hardware)',
		pl: 'Symulacja / Dry-Run (obliczaj reguły, blokuj wszystkie zapisy sprzętowe)',
		uk: 'Симуляція / Пробний запуск (розрахунок правил, блокування всіх записів в обладнання)',
		'zh-cn': '模拟 / 试运行（计算规则，阻止所有硬件写入）',
	};
	const existing = opModeOptions.find(o => isJsonRecord(o) && o.value === 'simulation');
	if (isJsonRecord(existing)) {
		existing.label = simLabel;
	} else {
		opModeOptions.push({ value: 'simulation', label: simLabel });
	}
}

const expertModeCheckbox: JsonRecord = {
	type: 'checkbox',
	label: {
		en: 'Expert mode (show advanced registers, protection timers, factors & custom values)',
		de: 'Expertenmodus (erweiterte Register, Schutzzeiten, Faktoren & Custom-Werte anzeigen)',
	},
	help: {
		en: 'Default on first start: Off (Beginner mode). Operating mode and safety warnings always remain visible.',
		de: 'Standard beim ersten Start: Aus (Einsteigermodus). Betriebsmodus und Sicherheitswarnungen bleiben immer sichtbar.',
	},
	default: false,
	xs: 12,
	sm: 12,
	md: 8,
	lg: 8,
	xl: 8,
};

const validateConfigButton: JsonRecord = {
	type: 'sendTo',
	command: 'validateConfig',
	useNative: true,
	variant: 'contained',
	label: {
		en: 'Validate configuration & sensors',
		de: 'Konfiguration & Sensoren prüfen',
	},
	help: {
		en: 'Checks foreign sensors (existence, type, unit, quality flag q=0, freshness), threshold logic, custom naming collisions, and native TCP writes (published to config_validation_json).',
		de: 'Prüft Fremd-Sensoren (Existenz, Typ, Einheit, Qualitätsflag q=0, Frische), Schwellwerte, Custom-Kollisionen und native TCP-Schreibzugriffe (Ausgabe auch in config_validation_json).',
	},
	xs: 12,
	sm: 12,
	md: 4,
	lg: 4,
	xl: 4,
};

const topToolbarDivider: JsonRecord = {
	type: 'divider',
	color: 'primary',
	style: { marginBottom: '12px', marginTop: '4px' },
	...FULL_WIDTH,
};

/**
 * Platziert Expertenmodus-Checkbox und Validierungs-Button konsistent am oberen Rand des Connection-Tabs.
 *
 * @param connectionItems - Bisherige Elemente des Connection-Tabs.
 * @returns Neu geordnete Elemente mit vorangestellter Toolbar.
 */
function placeTopToolbar(connectionItems: JsonRecord): JsonRecord {
	const rest: JsonRecord = {};
	for (const [k, v] of Object.entries(connectionItems)) {
		if (k === 'expert_mode' || k === 'validate_config_btn' || k === 'divider_top_toolbar') {
			continue;
		}
		rest[k] = v;
	}
	return {
		expert_mode: expertModeCheckbox,
		validate_config_btn: validateConfigButton,
		divider_top_toolbar: topToolbarDivider,
		...rest,
	};
}

const pvGridSeparateImportCheckbox: JsonRecord = {
	type: 'checkbox',
	label: {
		en: 'Meter uses a separate datapoint for grid import (export & import in two states)',
		de: 'Zähler nutzt einen separaten Datenpunkt für Netzbezug (Einspeisung & Bezug getrennt)',
	},
	help: {
		en: 'Leave unchecked for bidirectional +/- meters. Enable only if your main grid datapoint stays at 0 during grid import.',
		de: 'Bei Zweirichtungszählern (+/-) deaktiviert lassen. Nur aktivieren, wenn der obere Wert bei Netzbezug auf 0 bleibt.',
	},
	default: false,
	hidden: '!data.pv_active',
	...FULL_WIDTH,
};

const pvBatterySeparateDischargeCheckbox: JsonRecord = {
	type: 'checkbox',
	label: {
		en: 'Battery uses a separate datapoint for discharging (charge & discharge in two states)',
		de: 'Batterie nutzt einen separaten Datenpunkt für Entladung (Laden & Entladen getrennt)',
	},
	help: {
		en: 'Leave unchecked for bidirectional +/- battery sensors. Enable only if your battery datapoint stays at 0 during discharge.',
		de: 'Bei +/- Batteriesensoren deaktiviert lassen. Nur aktivieren, wenn der obere Wert beim Entladen auf 0 bleibt.',
	},
	default: false,
	hidden: '!data.pv_active || !data.pv_battery_active',
	...FULL_WIDTH,
};

const pvQualityInfoText: JsonRecord = {
	type: 'staticText',
	text: {
		en: '<b>Telemetry Quality & Recovery:</b> PV surplus control evaluates a modeled power balance (grid + battery + optional WP compensation) strictly in W/kW. Sensors with bad ioBroker quality (<code>q !== 0</code>), missing timestamps, deletion (<code>null</code>), or age above <code>pv_sensor_max_age_sec</code> cancel pending start timers immediately. Partial activations and failed setpoint reverts are exposed in <code>Information.17_PV_Surplus.pv_status_json</code> (<code>phase: "recovery_required"</code>).',
		de: '<b>Sensorqualität & Recovery:</b> Die PV-Überschusssteuerung berechnet eine modellierte Leistungsbilanz (Netz + Batterie + optionale WP-Kompensation) in W/kW. Sensoren mit Fehlerqualität (<code>q !== 0</code>), fehlendem Zeitstempel, Löschung (<code>null</code>) oder Veralterung über <code>pv_sensor_max_age_sec</code> brechen laufende Starttimer sofort ab. Teil-Aktivierungen und fehlgeschlagene Rücknahmen erscheinen in <code>Information.17_PV_Surplus.pv_status_json</code> (<code>phase: "recovery_required"</code>).',
	},
	hidden: '!data.pv_active',
	style: { marginTop: '8px', marginBottom: '12px', fontSize: '13px' },
	...FULL_WIDTH,
};

const pvProductionDivider: JsonRecord = {
	type: 'divider',
	color: 'primary',
	hidden: '!data.pv_active',
	style: { marginBottom: '12px', marginTop: '12px' },
	...FULL_WIDTH,
};

const pvProductionDpField: JsonRecord = {
	type: 'objectId',
	label: {
		en: 'Optional: Current PV generation datapoint (display only)',
		de: 'Optional: Aktuelle PV-Erzeugung (nur Anzeige im PV-Cockpit)',
	},
	help: {
		en: 'Purely optional display value for the PV Cockpit widget and live preview. Does not affect the surplus calculation. Leave empty to hide.',
		de: 'Rein optionaler Anzeigewert für das PV-Überschuss-Cockpit und die Vorschau. Beeinflusst die Überschussberechnung nicht. Leer lassen zum Ausblenden.',
	},
	hidden: '!data.pv_active',
	xs: 12,
	sm: 8,
	md: 8,
	lg: 8,
	xl: 8,
};

const pvProductionUnitField: JsonRecord = {
	type: 'select',
	label: {
		en: 'Unit of PV generation',
		de: 'Einheit der PV-Erzeugung',
	},
	default: 'W',
	options: [
		{ label: 'Watt (W)', value: 'W' },
		{ label: 'Kilowatt (kW)', value: 'kW' },
	],
	hidden: '!data.pv_active || !data.pv_production_dp',
	xs: 12,
	sm: 4,
	md: 4,
	lg: 4,
	xl: 4,
};

const pvPreviewHeader: JsonRecord = {
	type: 'header',
	text: {
		en: 'Live PV Balance Preview',
		de: 'Live-Vorschau der PV-Überschussbilanz',
	},
	size: 4,
	hidden: '!data.pv_active',
	...FULL_WIDTH,
};

const pvPreviewImage: JsonRecord = {
	type: 'imageSendTo',
	command: 'getPvPreview',
	jsonData:
		'{"pv_active":"${data.pv_active}","pv_feed_in_dp":"${data.pv_feed_in_dp}","pv_feed_in_unit":"${data.pv_feed_in_unit}","pv_feed_in_sign":"${data.pv_feed_in_sign}","pv_grid_import_dp":"${data.pv_grid_import_dp}","pv_battery_active":"${data.pv_battery_active}","pv_battery_dp":"${data.pv_battery_dp}","pv_battery_unit":"${data.pv_battery_unit}","pv_battery_sign":"${data.pv_battery_sign}","pv_battery_discharge_dp":"${data.pv_battery_discharge_dp}","pv_wp_power_active":"${data.pv_wp_power_active}","pv_wp_power_dp":"${data.pv_wp_power_dp}","pv_wp_power_unit":"${data.pv_wp_power_unit}","pv_production_dp":"${data.pv_production_dp}","pv_production_unit":"${data.pv_production_unit}","pv_threshold_start":"${data.pv_threshold_start}","pv_threshold_stop":"${data.pv_threshold_stop}","language":"${data.language}"}',
	hidden: '!data.pv_active',
	width: '100%',
	...FULL_WIDTH,
};

const pvValidateButton: JsonRecord = {
	...validateConfigButton,
	label: {
		en: 'Check PV sensors & configuration',
		de: 'PV-Sensoren & Konfiguration prüfen',
	},
	hidden: '!data.pv_active',
	xs: 12,
	sm: 6,
	md: 5,
	lg: 4,
	xl: 4,
};

/**
 * Erzeugt dynamisch die Objekt-Kategorie-Panels und Modbus-Holding-/SHI-/Coil-Checkboxen aus `ALL_MAPPINGS`.
 *
 * @returns Generierte `objectsPanel`- und `modbusPanel`-Definitionen.
 */
function buildMappingDrivenPanels(): { objectsPanel: JsonRecord; modbusPanel: JsonRecord } {
	const panels: Record<string, JsonRecord> = {};
	const modbusHoldings: JsonRecord = {};
	const modbusShiHoldings: JsonRecord = {};
	const modbusShiInputs: JsonRecord = {};
	const modbusCoils: JsonRecord = {};

	for (const [key, def] of Object.entries(ALL_MAPPINGS)) {
		const parts = def.folder.split('.');
		const mainCategory = parts.length > 1 ? `${parts[0]}.${parts[1]}` : parts[0];
		const catId = getCategoryId(mainCategory);
		const panelKey = `panel_${catId}`;
		const displayCategory = mainCategory.replace(/_/g, ' ');

		if (!panels[panelKey]) {
			panels[panelKey] = {
				type: 'panel',
				label: { en: displayCategory, de: displayCategory },
				collapsable: true,
				...FULL_WIDTH,
				items: {
					[`sync_category_${catId}`]: {
						type: 'checkbox',
						label: {
							en: `🌟 Enable entire category: ${displayCategory}`,
							de: `🌟 Komplette Kategorie aktivieren: ${displayCategory}`,
						},
						default: true,
						...FULL_WIDTH,
					},
					[`divider_${catId}`]: {
						type: 'divider',
						color: 'primary',
						style: { marginBottom: '15px', marginTop: '5px' },
						...FULL_WIDTH,
					},
				},
			};
		}

		const localized = getLocalizedLabel(def.name);
		const suffixEn = def.required ? ' (System critical)' : '';
		const suffixDe = def.required ? ' (Systemrelevant)' : '';
		const panelItems = panels[panelKey].items as JsonRecord;

		panelItems[`sync_${key}`] = {
			type: 'checkbox',
			label: { en: `${localized.en}${suffixEn}`, de: `${localized.de}${suffixDe}` },
			default: true,
			disabled: def.required ? true : `!data.sync_category_${catId}`,
			xs: 12,
			sm: 6,
			md: 3,
			lg: 3,
			xl: 3,
		};

		// Abgeleitete Bitmasken-Booleans (z. B. VD1/VD2/ZWE1-3 aus Input 10000) teilen sich den configKey mit dem Basis-State
		if (def.modbus && def.modbus.shiBitMask === undefined) {
			const isCoil = def.modbus.type === 'coil';
			const isDirectShi = def.folder === 'Modbus_SHI';
			const isDirectShiInput = isDirectShi && def.modbus.shiType === 'input';
			const regType = isCoil ? 'Coil' : 'Holding';
			const protoSuffix =
				def.modbus.protocolSupport === 'shi_only'
					? ' · SHI only'
					: def.modbus.protocolSupport === 'legacy_and_shi' && def.modbus.shiRegister !== undefined
						? ` · SHI ${def.modbus.shiRegister}`
						: ' · Legacy';
			const labelEn = isDirectShiInput
				? `${localized.en} · Read-only`
				: isDirectShi
					? `${localized.en} · RAM`
					: `${localized.en} (${regType} ${def.modbus.register}${protoSuffix})`;
			const labelDe = isDirectShiInput
				? `${localized.de} · Nur lesen`
				: isDirectShi
					? `${localized.de} · RAM`
					: `${localized.de} (${regType} ${def.modbus.register}${protoSuffix})`;

			const checkboxItem: JsonRecord = {
				type: 'checkbox',
				label: {
					en: labelEn,
					de: labelDe,
				},
				default: false,
				disabled: '!data.modbus_active',
				hidden: '!data.expert_mode',
				xs: 12,
				sm: 6,
				md: 4,
				lg: 3,
				xl: 3,
			};

			if (isCoil) {
				modbusCoils[def.modbus.configKey] = checkboxItem;
			} else if (isDirectShiInput) {
				modbusShiInputs[def.modbus.configKey] = checkboxItem;
			} else if (isDirectShi) {
				modbusShiHoldings[def.modbus.configKey] = checkboxItem;
			} else {
				modbusHoldings[def.modbus.configKey] = checkboxItem;
			}
		}
	}

	const objectsPanel = makeCollapsablePanel(
		{ en: 'Datapoints / Objects', de: 'Datenpunkte / Objekte' },
		{
			info_text: {
				type: 'staticText',
				text: {
					en: 'Select which datapoints should be created and updated in ioBroker. System-critical datapoints (greyed out) are always created automatically. Action execution confirmations are published to <code>Actions.action_last_result_json</code>; manager diagnostics live under <code>Information.12_SystemInfo.*_status_json</code>.',
					de: 'Wähle hier aus, welche Datenpunkte in ioBroker erzeugt und aktualisiert werden sollen. Systemkritische Datenpunkte (ausgegraut) werden automatisch immer erzeugt. Aktionsbestätigungen werden in <code>Actions.action_last_result_json</code> veröffentlicht; Manager-Diagnosen liegen unter <code>Information.12_SystemInfo.*_status_json</code>.',
				},
				...FULL_WIDTH,
			},
			filter_visibility: {
				type: 'checkbox',
				label: {
					en: 'Automatically hide unsupported hardware parameters',
					de: 'Nicht unterstützte Hardware-Parameter automatisch ausblenden',
				},
				help: {
					en: 'Disable this option if datapoints (e.g. Cooling or Mixing Circuits) are missing even though they are supported by your heat pump.',
					de: 'Deaktiviere diese Option, falls Datenpunkte (z. B. Kühlung oder Mischkreise) fehlen, obwohl deine Wärmepumpe sie unterstützt.',
				},
				default: true,
				hidden: '!data.expert_mode',
				...FULL_WIDTH,
			},
			include_zwe_in_heating_energy: {
				type: 'checkbox',
				label: {
					en: 'Include ZWE energy (P1059) in heating & total energy counters',
					de: 'ZWE-Energie (P1059) in Heizungs- & Gesamt-Energiezähler einrechnen',
				},
				help: {
					en: 'Matches the Luxtronik WebUI energy monitor by adding the electric backup heater counter (P1059) to heating and total electrical/thermal energy. Note: Toggling this option causes a one-time offset shift in SQL/InfluxDB histories.',
					de: 'Gleicht die Werte an den Luxtronik-WebUI-Energiemonitor an, indem der Heizstab-Zähler (P1059) zu Heizungs- und Gesamt-Strom-/Wärmemenge addiert wird. Hinweis: Ein Umstellen verursacht einen einmaligen Sprung in bestehenden SQL-/InfluxDB-Historien.',
				},
				default: false,
				...FULL_WIDTH,
			},
			...panels,
		},
	);

	const modbusPanel = makeCollapsablePanel(
		{ en: 'Modbus (Hybrid)', de: 'Modbus (Hybrid)' },
		{
			modbusInfo: {
				type: 'staticText',
				text: {
					en: '<b>Hybrid Mode: Modbus TCP (Legacy 0..23 & V3.9x SHI 10000+)</b><br>Use Modbus TCP to write volatile setpoints directly into RAM without wearing EEPROM flash memory. Sensor data continues to be read via native port 8889. Direct V3.9x SHI registers (<code>Modbus_SHI.*</code>) cover both RAM Holding writes (heating, DHW, MK1 cooling, power limit, blocks, ZIP/extra DHW) and read-only SHI Input registers (minimum power <code>10302</code>, VD/ZWE status bits <code>10000</code>, cooling status, MK1 flow temperatures, and 32-bit cooling energy). <b>Safety:</b> Enable <i>Modbus writes only (no EEPROM writes)</i> below to strictly block all native TCP/EEPROM writes (CMD 3002 on port 8889) while keeping native sensor reads active. Multi-register SHI writes roll back automatically on partial errors and report recovery status in <code>Information.12_SystemInfo.modbus_status_json</code>.',
					de: '<b>Hybrid-Modus: Modbus TCP (Legacy 0..23 & V3.9x SHI 10000+)</b><br>Nutze Modbus TCP, um flüchtige Sollwerte direkt in den Arbeitsspeicher zu schreiben, ohne den EEPROM-Flashspeicher zu belasten. Sensordaten werden weiterhin über den nativen Port 8889 gelesen. Direkte V3.9x-SHI-Register (<code>Modbus_SHI.*</code>) umfassen sowohl RAM-Holding-Vorgaben (Heizen, Warmwasser, Kühlen MK1, Leistungsbegrenzung, Sperren, ZIP/Extra-WW) als auch reine SHI-Input-Register (Mindestleistung <code>10302</code>, VD-/ZWE-Status-Bits <code>10000</code>, Kühlstatus, MK1-Temperaturen und 32-Bit-Kühlenergie). <b>Sicherheit:</b> Mit der Option <i>Nur Modbus-Schreibzugriffe (ohne EEPROM-Eingriff)</i> bleiben native Lesezugriffe über Port 8889 voll aktiv, während sämtliche nativen EEPROM-Schreibbefehle (CMD 3002) strikt blockiert werden. Mehrstufige SHI-Writes führen bei Teilfehlern automatisch ein Rollback aus und melden den Recovery-Status in <code>Information.12_SystemInfo.modbus_status_json</code>.',
				},
				style: { marginBottom: '14px', fontSize: '14px' },
				...FULL_WIDTH,
			},
			modbusWatchdogWarning: {
				type: 'staticText',
				text: {
					en: '⚠️ <b>Important for V3.9x SHI & external EMS (e.g. evcc, § 14a EnWG, custom scripts):</b> On Luxtronik V3.9x SHI, <b>any</b> Modbus read or write (even cyclic polling of unrelated registers) resets the heat pump’s internal 10-minute SHI watchdog timeout. If another system writes SHI setpoints/limits and hangs, periodic Modbus polling by this adapter will keep those stale values alive and prevent the heat pump’s fallback safety! When running an external Modbus controller in parallel, disable cyclic Modbus polling below or keep Modbus disabled here (read-only via native port 8889).',
					de: '⚠️ <b>Wichtig für V3.9x SHI & externe Steuerungen (z. B. evcc, § 14a EnWG, eigene Skripte):</b> Bei Luxtronik V3.9x SHI setzt <b>jeder</b> Modbus-Zugriff (auch reines zyklisches Lesen anderer Register!) den internen 10-Minuten-Timeout der Wärmepumpe zurück. Schreibt ein zweites System SHI-Vorgaben und hängt sich auf, hält ein zyklisch lesender Adapter diese Vorgaben am Leben und verhindert die Rückfallsicherung der Wärmepumpe! Deaktiviere im Parallelbetrieb mit einer externen Modbus-Steuerung daher unten das zyklische Modbus-Lesen oder schalte Modbus in diesem Adapter komplett ab (reines Lesen über Port 8889).',
				},
				hidden: '!data.modbus_active',
				style: {
					marginTop: '0px',
					marginBottom: '16px',
					fontSize: '13px',
					backgroundColor: '#fff3e0',
					color: '#e65100',
					padding: '12px',
					borderRadius: '5px',
					borderLeft: '5px solid #ff9800',
				},
				...FULL_WIDTH,
			},
			modbus_active: {
				type: 'checkbox',
				label: { en: 'Enable Modbus TCP', de: 'Modbus TCP aktivieren' },
				default: false,
				xs: 12,
				sm: 6,
				md: 4,
				lg: 4,
				xl: 4,
			},
			modbus_poll_enabled: {
				type: 'checkbox',
				label: {
					en: 'Enable cyclic Modbus polling (uncheck when using an external Modbus EMS)',
					de: 'Zyklisches Modbus-Lesen aktivieren (bei externer Modbus-Steuerung deaktivieren)',
				},
				help: {
					en: 'When unchecked, no periodic Modbus read requests are sent (protects the 10-minute SHI watchdog of external controllers like evcc), while explicit Modbus writes remain possible.',
					de: 'Ist diese Option deaktiviert, sendet der Adapter keine zyklischen Modbus-Leseanfragen (schützt den 10-Minuten-SHI-Watchdog externer Steuerungen wie evcc); explizite Schreibbefehle bleiben weiterhin möglich.',
				},
				default: true,
				disabled: '!data.modbus_active',
				hidden: '!data.modbus_active',
				xs: 12,
				sm: 12,
				md: 8,
				lg: 8,
				xl: 8,
			},
			modbus_no_eeprom_writes: {
				type: 'checkbox',
				label: {
					en: 'Modbus writes only — strictly block all native TCP/EEPROM writes (Port 8889 / CMD 3002)',
					de: 'Nur Modbus-Schreibzugriffe — keine EEPROM-Eingriffe über Port 8889 (CMD 3002 blockieren)',
				},
				help: {
					en: 'Native port 8889 remains active for reading all sensors and parameters, while ALL native TCP/EEPROM writes (CMD 3002) are strictly blocked without fallback. Only volatile Modbus TCP RAM writes (including Modbus_SHI.*) are permitted.',
					de: 'Der native Port 8889 bleibt zum Lesen aller Sensoren und Parameter aktiv, aber SÄMTLICHE nativen TCP-/EEPROM-Schreibbefehle (CMD 3002) werden ohne Rückfall strikt blockiert. Es sind ausschließlich flüchtige Modbus-TCP-Schreibzugriffe im RAM (inkl. Modbus_SHI.*) zulässig.',
				},
				default: false,
				disabled: '!data.modbus_active',
				hidden: '!data.modbus_active',
				...FULL_WIDTH,
			},
			modbusExpertHint: {
				type: 'staticText',
				text: {
					en: 'Enable Expert Mode above to customize Modbus port and individual Holding, V3.9x SHI (Holding & Input), and Coil registers.',
					de: 'Aktiviere oben den Expertenmodus, um den Modbus-Port sowie einzelne Holding-, V3.9x-SHI- (Holding & Input) und Coil-Register anzupassen.',
				},
				hidden: '!data.modbus_active || data.expert_mode',
				...FULL_WIDTH,
			},
			modbus_port: {
				type: 'number',
				label: { en: 'Modbus Port', de: 'Modbus Port' },
				default: 502,
				min: 1,
				max: 65535,
				disabled: '!data.modbus_active',
				hidden: '!data.expert_mode',
				xs: 12,
				sm: 6,
				md: 4,
				lg: 4,
				xl: 4,
			},
			divider_modbus_holdings: {
				type: 'divider',
				color: 'primary',
				hidden: '!data.expert_mode',
				style: { marginBottom: '15px', marginTop: '15px' },
				...FULL_WIDTH,
			},
			headerModbusHoldings: {
				type: 'header',
				text: { en: 'Select Holding Registers (Parameters)', de: 'Holding-Register (Parameter) auswählen' },
				size: 4,
				hidden: '!data.expert_mode',
				...FULL_WIDTH,
			},
			...modbusHoldings,
			divider_modbus_shi: {
				type: 'divider',
				color: 'primary',
				hidden: '!data.expert_mode',
				style: { marginBottom: '15px', marginTop: '15px' },
				...FULL_WIDTH,
			},
			headerModbusShi: {
				type: 'header',
				text: {
					en: 'V3.9x Smart Home Interface (SHI) – Direct RAM Holding Registers (10000+, 1:1 Pass-Through)',
					de: 'V3.9x Smart Home Interface (SHI) – Direkte RAM-Holding-Register (10000+, 1:1 Durchreichen)',
				},
				size: 4,
				hidden: '!data.expert_mode',
				...FULL_WIDTH,
			},
			...modbusShiHoldings,
			divider_modbus_shi_inputs: {
				type: 'divider',
				color: 'primary',
				hidden: '!data.expert_mode',
				style: { marginBottom: '15px', marginTop: '15px' },
				...FULL_WIDTH,
			},
			headerModbusShiInputs: {
				type: 'header',
				text: {
					en: 'V3.9x Smart Home Interface (SHI) – Input Registers (FC04, Read-Only: Min. Power, Status Bits & Cooling)',
					de: 'V3.9x Smart Home Interface (SHI) – Input-Register (FC04, nur lesen: Mindestleistung, Status-Bits & Kühlung)',
				},
				size: 4,
				hidden: '!data.expert_mode',
				...FULL_WIDTH,
			},
			...modbusShiInputs,
			divider_modbus_coils: {
				type: 'divider',
				color: 'primary',
				hidden: '!data.expert_mode',
				style: { marginBottom: '15px', marginTop: '15px' },
				...FULL_WIDTH,
			},
			headerModbusCoils: {
				type: 'header',
				text: { en: 'Select Coils (Switches)', de: 'Coils (Schalter) auswählen' },
				size: 4,
				hidden: '!data.expert_mode',
				...FULL_WIDTH,
			},
			...modbusCoils,
		},
		{ disabled: "data.operation_mode === 'readonly'" },
	);

	return { objectsPanel, modbusPanel };
}

/**
 * Erzeugt das Effizienz-/COP- & Kosten-Panel inkl. W01-Einheiten- und Qualitäts-Hinweisen.
 *
 * @returns Konfiguriertes COP-Panel.
 */
function buildCopPanel(): JsonRecord {
	return makeCollapsablePanel(
		{ en: 'Efficiency / COP', de: 'Effizienz / COP' },
		{
			infoCop: {
				type: 'staticText',
				text: {
					en: 'Calculate the Coefficient of Performance (COP / JAZ) over various timeframes (today, 7d, month, year) and live efficiency. Live power outputs (<code>live_thermal_power</code>, <code>live_electrical_power</code>) are strictly published in <b>Watts (W)</b>; telemetry method, freshness, and quality diagnostics are exposed in <code>Information.16_Efficiency.Live.live_quality_json</code> and <code>lifetime_jaz_since</code>.',
					de: 'Berechne die Arbeitszahl (COP / JAZ) über verschiedene Zeiträume (Heute, 7 Tage, Monat, Jahr) sowie die Live-Effizienz. Live-Leistungswerte (<code>live_thermal_power</code>, <code>live_electrical_power</code>) werden durchgängig in <b>Watt (W)</b> geführt; Messmethode, Alter und Qualitätsdiagnose erscheinen in <code>Information.16_Efficiency.Live.live_quality_json</code> sowie <code>lifetime_jaz_since</code>.',
				},
				style: { marginBottom: '20px', fontSize: '14px' },
				...FULL_WIDTH,
			},
			cop_calculation_active: {
				type: 'checkbox',
				label: { en: 'Enable COP / Efficiency calculation', de: 'COP / Effizienz-Berechnung aktivieren' },
				default: false,
				...FULL_WIDTH,
			},
			divider_cop1: {
				type: 'divider',
				color: 'primary',
				style: { marginBottom: '15px', marginTop: '15px' },
				...FULL_WIDTH,
			},
			headerPower: {
				type: 'header',
				text: { en: '1. Electrical Energy (Power Consumption)', de: '1. Elektrische Energie (Stromverbrauch)' },
				size: 4,
				...FULL_WIDTH,
			},
			cop_source_power: {
				type: 'select',
				label: { en: 'Data source for power consumption', de: 'Datenquelle für Stromverbrauch' },
				default: 'internal',
				disabled: '!data.cop_calculation_active',
				options: [
					{ label: 'Internal (Luxtronik estimates)', value: 'internal' },
					{ label: 'External Object ID (e.g. Shelly)', value: 'external' },
				],
				xs: 12,
				sm: 12,
				md: 6,
				lg: 6,
				xl: 6,
			},
			cop_oid_power_total: {
				type: 'objectId',
				label: { en: 'Select External Meter OID (Total kWh)', de: 'Externen Zähler OID wählen (Gesamt kWh)' },
				hidden: "data.cop_source_power !== 'external'",
				disabled: '!data.cop_calculation_active',
				xs: 12,
				sm: 12,
				md: 6,
				lg: 6,
				xl: 6,
			},
			headerThermal: {
				type: 'header',
				text: { en: '2. Thermal Energy (Heat Generation)', de: '2. Thermische Energie (Wärmeerzeugung)' },
				size: 4,
				style: { marginTop: '20px' },
				...FULL_WIDTH,
			},
			cop_source_thermal: {
				type: 'select',
				label: { en: 'Data source for thermal generation', de: 'Datenquelle für Wärmeerzeugung' },
				default: 'internal',
				disabled: '!data.cop_calculation_active',
				options: [
					{ label: 'Internal (Luxtronik meters)', value: 'internal' },
					{ label: 'External Object ID (e.g. M-Bus meter)', value: 'external' },
				],
				xs: 12,
				sm: 12,
				md: 6,
				lg: 6,
				xl: 6,
			},
			cop_oid_thermal_total: {
				type: 'objectId',
				label: { en: 'Select External Heat Meter OID (Total kWh)', de: 'Externen WMZ OID wählen (Gesamt kWh)' },
				hidden: "data.cop_source_thermal !== 'external'",
				disabled: '!data.cop_calculation_active',
				xs: 12,
				sm: 12,
				md: 6,
				lg: 6,
				xl: 6,
			},
			divider_cop_cost: {
				type: 'divider',
				color: 'primary',
				style: { marginBottom: '15px', marginTop: '20px' },
				...FULL_WIDTH,
			},
			headerCosts: {
				type: 'header',
				text: { en: '3. Energy & Heat Cost Calculation', de: '3. Strom- & Wärmekostenberechnung' },
				size: 4,
				...FULL_WIDTH,
			},
			cop_cost_active: {
				type: 'checkbox',
				label: {
					en: 'Enable time-weighted electricity & heat cost calculation',
					de: 'Zeitgewichtete Strom- & Wärmekostenberechnung aktivieren',
				},
				default: false,
				disabled: '!data.cop_calculation_active',
				...FULL_WIDTH,
			},
			cop_price_source: {
				type: 'select',
				label: { en: 'Electricity tariff source', de: 'Strompreis-Quelle' },
				default: 'fixed',
				hidden: '!data.cop_cost_active',
				disabled: '!data.cop_calculation_active',
				options: [
					{
						label: {
							en: 'Fixed tariff (€/kWh)',
							de: 'Fester Arbeitspreis (€/kWh)',
							ru: 'Фиксированный тариф (€/кВт·ч)',
							pt: 'Tarifa fixa (€/kWh)',
							nl: 'Vast tarief (€/kWh)',
							fr: 'Tarif fixe (€/kWh)',
							it: 'Tariffa fissa (€/kWh)',
							es: 'Tarifa fija (€/kWh)',
							pl: 'Stała taryfa (€/kWh)',
							uk: 'Фіксований тариф (€/кВт·год)',
							'zh-cn': '固定电价 (€/kWh)',
						},
						value: 'fixed',
					},
					{
						label: {
							en: 'Dynamic tariff datapoint (e.g. Tibber / aWATTar)',
							de: 'Dynamischer Strompreis-Datenpunkt (z. B. Tibber / aWATTar)',
							ru: 'Динамический тариф (точка данных, напр. Tibber / aWATTar)',
							pt: 'Ponto de dados de tarifa dinâmica (ex.: Tibber / aWATTar)',
							nl: 'Dynamisch tarief-datapunt (bijv. Tibber / aWATTar)',
							fr: 'Point de données de tarif dynamique (ex. Tibber / aWATTar)',
							it: 'Datapoint tariffa dinamica (es. Tibber / aWATTar)',
							es: 'Punto de datos de tarifa dinámica (p. ej. Tibber / aWATTar)',
							pl: 'Punkt danych taryfy dynamicznej (np. Tibber / aWATTar)',
							uk: 'Динамічний тариф (точка даних, напр. Tibber / aWATTar)',
							'zh-cn': '动态电价数据点（例如 Tibber / aWATTar）',
						},
						value: 'external',
					},
				],
				xs: 12,
				sm: 6,
				md: 4,
				lg: 4,
				xl: 4,
			},
			cop_price_fixed_eur: {
				type: 'number',
				label: { en: 'Fixed / fallback tariff (€/kWh)', de: 'Fix- / Fallback-Strompreis (€/kWh)' },
				help: {
					en: 'Also used as fallback if the dynamic tariff sensor is unavailable or reports bad quality (q !== 0).',
					de: 'Dient bei dynamischem Tarif gleichzeitig als Fallback, falls der Preis-Datenpunkt ausfällt oder Fehlerqualität (q !== 0) meldet.',
				},
				default: 0.32,
				min: 0,
				max: 5,
				step: 0.005,
				hidden: '!data.cop_cost_active',
				disabled: '!data.cop_calculation_active',
				xs: 12,
				sm: 6,
				md: 4,
				lg: 4,
				xl: 4,
			},
			cop_price_unit: {
				type: 'select',
				label: { en: 'Unit of dynamic price datapoint', de: 'Einheit des dynamischen Preis-Datenpunkts' },
				default: 'eur',
				hidden: "!data.cop_cost_active || data.cop_price_source !== 'external'",
				disabled: '!data.cop_calculation_active',
				options: [
					{ label: '€/kWh (z. B. 0.285)', value: 'eur' },
					{ label: 'ct/kWh (z. B. 28.5)', value: 'ct' },
				],
				xs: 12,
				sm: 6,
				md: 4,
				lg: 4,
				xl: 4,
			},
			cop_price_oid: {
				type: 'objectId',
				label: { en: 'Dynamic electricity price OID', de: 'Dynamischer Strompreis OID' },
				hidden: "!data.cop_cost_active || data.cop_price_source !== 'external'",
				disabled: '!data.cop_calculation_active',
				xs: 12,
				sm: 12,
				md: 8,
				lg: 8,
				xl: 8,
			},
			cop_pv_use_feed_in_tariff: {
				type: 'checkbox',
				label: {
					en: 'Value PV self-consumption using foregone feed-in tariff (instead of grid price)',
					de: 'PV-Eigenverbrauch mit entgangener Einspeisevergütung bewerten (statt Netzpreis)',
				},
				default: false,
				hidden: '!data.cop_cost_active',
				disabled: '!data.cop_calculation_active',
				xs: 12,
				sm: 8,
				md: 8,
				lg: 8,
				xl: 8,
			},
			cop_pv_feed_in_tariff_eur: {
				type: 'number',
				label: { en: 'Feed-in tariff (€/kWh)', de: 'Einspeisevergütung (€/kWh)' },
				default: 0.082,
				min: 0,
				max: 1,
				step: 0.001,
				hidden: '!data.cop_cost_active || !data.cop_pv_use_feed_in_tariff',
				disabled: '!data.cop_calculation_active',
				xs: 12,
				sm: 4,
				md: 4,
				lg: 4,
				xl: 4,
			},
		},
	);
}

/**
 * Erzeugt das Heizkreis- & Abgleich-Panel inkl. Qualitäts-, Snapshot-Hinweisen
 * und abwärtskompatibler `titleCheckbox`-Unterstützung (Admin >= 8.3.19) für Heizkreise.
 *
 * @returns Konfiguriertes Heizkreis-Panel.
 */
function buildHeatingCircuitsPanel(): JsonRecord {
	return makeCollapsablePanel(
		{ en: 'Heating Circuits (Balancing)', de: 'Heizkreise (Thermischer Abgleich)' },
		{
			infoHeatingCircuits: {
				type: 'staticText',
				text: {
					en: 'Optional hydraulic and thermal balancing assistant. Configure optional manifolds (e.g. Ground Floor / Upper Floor) with dedicated supply sensors, assign return sensors per circuit, and enter circuit lengths, flow rates, and optional room sensors. External sensors are checked for quality (<code>q === 0</code>) and deletion; validated snapshots are captured during stable heating cycles and exposed via <code>circuits_summary_json</code>.',
					de: 'Optionaler Assistent für den hydraulischen und thermischen Abgleich. Konfiguriere optionale Heizkreisverteiler (z. B. EG / OG) mit eigenen Vorlaufsensoren, weise Rücklaufsensoren je Heizkreis zu und hinterlege Kreislängen, Durchflüsse sowie optionale Raumsensoren. Fremdsensoren werden auf Qualität (<code>q === 0</code>) und Löschung geprüft; validierte Snapshots werden während stabiler Heiztakte in <code>circuits_summary_json</code> erfasst.',
				},
				style: { marginBottom: '16px', fontSize: '14px' },
				...FULL_WIDTH,
			},
			heating_circuits_enabled: {
				type: 'checkbox',
				label: {
					en: 'Enable heating circuit monitoring & balancing',
					de: 'Heizkreis-Überwachung & thermischen Abgleich aktivieren',
				},
				default: false,
				...FULL_WIDTH,
			},
			hc_stabilize_minutes: {
				type: 'number',
				label: {
					en: 'Min. stabilization time (min)',
					de: 'Min. Stabilisierungszeit (Min.)',
				},
				help: {
					en: 'Automatically extended if the calculated loop transit time is longer.',
					de: 'Wird automatisch verlängert, falls die berechnete Kreislauf-Durchlaufzeit länger ist.',
				},
				default: 15,
				min: 5,
				max: 60,
				hidden: '!data.expert_mode || (!data.heating_circuits_enabled)',
				xs: 12,
				sm: 6,
				md: 3,
				lg: 3,
				xl: 3,
			},
			hc_target_spread: {
				type: 'number',
				label: {
					en: 'Target spread ΔT (K)',
					de: 'Ziel-Spreizung ΔT (K)',
				},
				default: 5,
				min: 2,
				max: 12,
				step: 0.5,
				hidden: '!data.heating_circuits_enabled',
				xs: 12,
				sm: 6,
				md: 3,
				lg: 3,
				xl: 3,
			},
			hc_pipe_inner_diameter_mm: {
				type: 'select',
				label: {
					en: 'Standard pipe cross-section',
					de: 'Standard-Rohrquerschnitt',
				},
				help: {
					en: 'Used with circuit length and flow rate to calculate water volume, transit time, and flow velocity.',
					de: 'Wird zusammen mit Kreislänge und Durchfluss zur Berechnung von Wasservolumen, Durchlaufzeit und Strömungsgeschwindigkeit verwendet.',
				},
				default: 12,
				options: [
					{ label: '14 × 2.0 mm (ID 10 mm · 0.079 l/m)', value: 10 },
					{ label: '16 × 2.0 mm (ID 12 mm · 0.113 l/m)', value: 12 },
					{ label: '17 × 2.0 mm (ID 13 mm · 0.133 l/m)', value: 13 },
					{ label: '20 × 2.0 mm (ID 16 mm · 0.201 l/m)', value: 16 },
				],
				hidden: '!data.expert_mode || (!data.heating_circuits_enabled)',
				xs: 12,
				sm: 6,
				md: 3,
				lg: 3,
				xl: 3,
			},
			hc_total_flow_lpm: {
				type: 'number',
				label: {
					en: 'Total flow rate (l/min, optional)',
					de: 'Gesamtdurchfluss (l/min, optional)',
				},
				help: {
					en: 'Leave at 0 to automatically sum the flow rates entered per heating circuit.',
					de: 'Auf 0 belassen, um die eingetragenen Durchflüsse der einzelnen Heizkreise automatisch zu summieren.',
				},
				default: 0,
				min: 0,
				max: 80,
				step: 0.5,
				hidden: '!data.expert_mode || (!data.heating_circuits_enabled)',
				xs: 12,
				sm: 6,
				md: 3,
				lg: 3,
				xl: 3,
			},
			hc_total_flow_dp: {
				type: 'objectId',
				label: {
					en: 'Live total flow sensor (l/min, optional)',
					de: 'Live-Gesamtdurchfluss-Sensor (l/min, optional)',
				},
				hidden: '!data.expert_mode || (!data.heating_circuits_enabled)',
				xs: 12,
				sm: 12,
				md: 6,
				lg: 6,
				xl: 6,
			},
			headerManifolds: {
				type: 'header',
				text: {
					en: 'Heating Manifolds (e.g. Ground Floor / Upper Floor, optional)',
					de: 'Heizkreisverteiler (z. B. EG / OG, optional)',
				},
				size: 4,
				hidden: '!data.expert_mode || (!data.heating_circuits_enabled)',
				...FULL_WIDTH,
			},
			heating_manifolds: {
				type: 'table',
				label: {
					en: 'Manifolds with dedicated supply sensors',
					de: 'Verteiler mit eigenen Vorlaufsensoren',
				},
				hidden: '!data.expert_mode || (!data.heating_circuits_enabled)',
				...FULL_WIDTH,
				items: [
					{
						type: 'text',
						attr: 'name',
						title: { en: 'Manifold name (e.g. EG, OG)', de: 'Verteilername (z. B. EG, OG)' },
						width: '180px',
					},
					{
						type: 'objectId',
						attr: 'supplyDp',
						title: { en: 'Supply sensor (objectId)', de: 'Vorlaufsensor (Object-ID)' },
						width: '280px',
					},
					{
						type: 'number',
						attr: 'offset',
						title: { en: 'Offset (K)', de: 'Offset (K)' },
						default: 0,
						step: 0.1,
						width: '95px',
					},
					{
						type: 'objectId',
						attr: 'flowDp',
						title: {
							en: 'Manifold flow sensor (l/min, optional)',
							de: 'Verteiler-Durchflusssensor (l/min, optional)',
						},
						width: '260px',
					},
				],
			},
			headerCircuitsList: {
				type: 'header',
				text: {
					en: 'Heating Circuits',
					de: 'Heizkreise',
				},
				size: 4,
				hidden: '!data.heating_circuits_enabled',
				...FULL_WIDTH,
			},
			heating_circuits: {
				type: 'accordion',
				label: {
					en: 'Heating circuits',
					de: 'Heizkreise',
				},
				titleAttr: 'name',
				titleCheckbox: 'enabled',
				hidden: '!data.heating_circuits_enabled',
				...FULL_WIDTH,
				items: [
					{
						type: 'checkbox',
						attr: 'enabled',
						label: { en: 'Active', de: 'Aktiv' },
						default: true,
						xs: 6,
						sm: 3,
						md: 2,
						lg: 2,
						xl: 2,
					},
					{
						type: 'text',
						attr: 'manifold',
						label: { en: 'Manifold (e.g. EG, OG)', de: 'Verteiler (z. B. EG, OG)' },
						xs: 6,
						sm: 4,
						md: 2,
						lg: 2,
						xl: 2,
					},
					{
						type: 'text',
						attr: 'name',
						label: { en: 'Circuit / Room', de: 'Heizkreis / Raum' },
						xs: 12,
						sm: 5,
						md: 3,
						lg: 3,
						xl: 3,
					},
					{
						type: 'objectId',
						attr: 'returnDp',
						label: { en: 'Return temperature sensor', de: 'Rücklauftemperatursensor' },
						xs: 12,
						sm: 12,
						md: 5,
						lg: 5,
						xl: 5,
					},
					{
						type: 'number',
						attr: 'offset',
						label: { en: 'Sensor offset (K)', de: 'Sensor-Offset (K)' },
						default: 0,
						step: 0.1,
						xs: 6,
						sm: 4,
						md: 2,
						lg: 2,
						xl: 2,
					},
					{
						type: 'number',
						attr: 'lengthM',
						label: { en: 'Circuit length (m)', de: 'Kreislänge (m)' },
						default: 0,
						min: 0,
						max: 250,
						xs: 6,
						sm: 4,
						md: 2,
						lg: 2,
						xl: 2,
					},
					{
						type: 'number',
						attr: 'currentFlowLpm',
						label: { en: 'Flow rate (l/min)', de: 'Durchfluss (l/min)' },
						default: 0,
						min: 0,
						max: 10,
						step: 0.1,
						xs: 6,
						sm: 4,
						md: 2,
						lg: 2,
						xl: 2,
					},
					{
						type: 'objectId',
						attr: 'roomTempDp',
						label: { en: 'Room temperature sensor (optional)', de: 'Raumtemperatursensor (optional)' },
						xs: 12,
						sm: 8,
						md: 4,
						lg: 4,
						xl: 4,
					},
					{
						type: 'number',
						attr: 'roomTarget',
						label: { en: 'Room target (°C)', de: 'Raum-Soll (°C)' },
						default: 0,
						min: 0,
						max: 28,
						step: 0.5,
						xs: 6,
						sm: 4,
						md: 2,
						lg: 2,
						xl: 2,
					},
				],
			},
		},
	);
}

/**
 * Aktualisiert den Modbus-Hinweis im ZIP-Panel (Legacy Coil 7 vs. V3.9x SHI Holding 10070 + 5s Read-Back).
 *
 * @param zipItems - Vorhandene UI-Elemente des ZIP-Panels.
 * @returns Aktualisierte UI-Elemente für das ZIP-Panel.
 */
function applyZipPanelEnhancements(zipItems: JsonRecord | undefined): JsonRecord | undefined {
	if (!zipItems) {
		return zipItems;
	}
	const rebuilt: JsonRecord = { ...zipItems };
	if (isJsonRecord(rebuilt.infoModbus)) {
		rebuilt.infoModbus = {
			...rebuilt.infoModbus,
			text: {
				en: 'ℹ️ <b>Hybrid:</b> The pump is controlled wear-free via Modbus (Legacy Coil 7 / V3.9x SHI Holding <code>10070</code>). Physical output <code>ZIPout</code> stays separate from the request register; after ~5 s the adapter reads back <code>10070</code> and compares it against <code>ZIPout</code> so requests rejected by the controller (e.g. during an active ZIP pause time) are detected cleanly.',
				de: 'ℹ️ <b>Hybrid:</b> Die Pumpe wird verschleißfrei über Modbus gesteuert (Legacy Coil 7 / V3.9x SHI Holding <code>10070</code>). Der echte Ausgang <code>ZIPout</code> bleibt strikt vom Anforderungsregister getrennt; nach ca. 5 s liest der Adapter <code>10070</code> zurück und vergleicht mit <code>ZIPout</code>, sodass von der Wärmepumpe abgewiesene Anforderungen (z. B. während einer aktiven ZIP-Pausenzeit) sauber erkannt werden.',
			},
		};
	}
	return rebuilt;
}

/**
 * Aktualisiert und erweitert die UI-Elemente des PV-Panels (getrennter Netzbezug/Entladung, Qualitäts-/Recovery-Info, Live-Vorschau, Validierungsbutton).
 *
 * @param pvItems - Vorhandene UI-Elemente des PV-Panels.
 * @returns Aktualisierte UI-Elemente für das PV-Panel.
 */
function applyPvPanelEnhancements(pvItems: JsonRecord | undefined): JsonRecord | undefined {
	if (!pvItems) {
		return pvItems;
	}

	const managedKeys = new Set<string>([
		'pv_grid_separate_import',
		'pv_battery_separate_discharge',
		'pv_quality_recovery_info',
		'divider_pv_production',
		'pv_production_dp',
		'pv_production_unit',
		'headerPvPreview',
		'pv_preview_svg',
		'validate_config_btn_pv',
	]);

	const rebuilt: JsonRecord = {};

	for (const [key, rawVal] of Object.entries(pvItems)) {
		if (managedKeys.has(key)) {
			continue;
		}
		const item = isJsonRecord(rawVal) ? { ...rawVal } : rawVal;

		if (key === 'pv_feed_in_dp' && isJsonRecord(item)) {
			item.label = {
				en: 'Grid power / feed-in datapoint (bidirectional or export only)',
				de: 'Netzleistung / Einspeisung (Zweirichtungszähler oder nur Einspeisung)',
			};
			item.help = {
				en: 'For bidirectional +/- meters, leave the separate grid import option below unchecked.',
				de: 'Bei einem Zweirichtungszähler (+/-) bleibt die separate Netzbezugs-Option darunter aus.',
			};
			rebuilt[key] = item;
			continue;
		}

		if (key === 'pv_grid_import_dp' && isJsonRecord(item)) {
			rebuilt.pv_grid_separate_import = pvGridSeparateImportCheckbox;
			item.label = {
				en: 'Separate grid import datapoint (power drawn from grid, same unit)',
				de: 'Separater Netzbezug-Datenpunkt (Bezug aus dem Netz, gleiche Einheit)',
			};
			item.help = {
				en: 'Only needed if your main grid datapoint stays at 0 during import. If left empty, grid import is assumed to be included in the main datapoint (or 0 W).',
				de: 'Nur nötig, wenn der obere Netz-Datenpunkt bei Bezug auf 0 bleibt. Bleibt das Feld leer, wird nur der obere Datenpunkt ausgewertet.',
			};
			item.hidden = '!data.pv_active || (!data.pv_grid_separate_import && !data.pv_grid_import_dp)';
			item.xs = 12;
			item.sm = 12;
			item.md = 6;
			item.lg = 6;
			item.xl = 6;
			rebuilt[key] = item;
			continue;
		}

		if (key === 'pv_battery_dp' && isJsonRecord(item)) {
			item.label = {
				en: 'Battery power / charge datapoint (bidirectional or charge only)',
				de: 'Batterieleistung / Ladung (Zweirichtungswert oder nur Ladung)',
			};
			rebuilt[key] = item;
			continue;
		}

		if (key === 'pv_battery_discharge_dp' && isJsonRecord(item)) {
			rebuilt.pv_battery_separate_discharge = pvBatterySeparateDischargeCheckbox;
			item.label = {
				en: 'Separate battery discharge datapoint (power discharged from battery, same unit)',
				de: 'Separater Batterieentladung-Datenpunkt (Abgabe aus der Batterie, gleiche Einheit)',
			};
			item.help = {
				en: 'Only needed if your battery datapoint stays at 0 during discharge. If left empty, only the main battery datapoint is evaluated.',
				de: 'Nur nötig, wenn der obere Batterie-Datenpunkt beim Entladen auf 0 bleibt. Bleibt das Feld leer, wird nur der obere Datenpunkt ausgewertet.',
			};
			item.hidden =
				'!data.pv_active || !data.pv_battery_active || (!data.pv_battery_separate_discharge && !data.pv_battery_discharge_dp)';
			item.xs = 12;
			item.sm = 12;
			item.md = 6;
			item.lg = 6;
			item.xl = 6;
			rebuilt[key] = item;
			continue;
		}

		rebuilt[key] = item;
	}

	rebuilt.pv_quality_recovery_info = pvQualityInfoText;
	rebuilt.divider_pv_production = pvProductionDivider;
	rebuilt.pv_production_dp = pvProductionDpField;
	rebuilt.pv_production_unit = pvProductionUnitField;
	rebuilt.headerPvPreview = pvPreviewHeader;
	rebuilt.pv_preview_svg = pvPreviewImage;
	rebuilt.validate_config_btn_pv = pvValidateButton;

	for (const key of ['pv_sensor_max_age_sec', 'pv_delay_start', 'pv_delay_stop', 'pv_sunset_buffer']) {
		markExpertOnly(rebuilt[key]);
	}

	return rebuilt;
}

/**
 * Aktualisiert die manuellen DTA-Download-Aktionen im Backup-Panel inkl. `dta_backup_status_json`-Hinweis.
 *
 * @param backupItems - Vorhandene UI-Elemente des Backup-Panels.
 * @returns Aktualisierte UI-Elemente für das Backup-Panel.
 */
function applyBackupPanelEnhancements(backupItems: JsonRecord | undefined): JsonRecord | undefined {
	if (!backupItems) {
		return backupItems;
	}

	const managedKeys = new Set<string>(['backupInfo', 'runDtaBackupBtn', 'linkNewProc', 'linkProcLog', 'linkProcDta']);
	const rebuilt: JsonRecord = {};
	let insertedHeaderBlock = false;

	const appendBackupActions = (): void => {
		insertedHeaderBlock = true;
		rebuilt.backupInfo = {
			type: 'staticText',
			text: {
				en: "You can download the heat pump's internal logs (.dta) via the adapter or directly from its web interface.<br><br>💡 <b>Tip:</b> For graphical analysis on your PC, you can use <a href='https://dtaluchs.de/' target='_blank' rel='noopener noreferrer'>DTA-Luchs</a> or <a href='https://sourceforge.net/projects/opendta/' target='_blank' rel='noopener noreferrer'>OpenDTA</a>.<br><br>• <b>Save DTA via Adapter now (Recommended):</b> Downloads the DTA file server-side (automatic fallback <code>/NewProc</code> → <code>/procdta</code> → <code>/proclog</code>) to <code>0_userdata.0/luxtronik_backups</code> — avoids browser security warnings and records status/errors in <code>Information.12_SystemInfo.dta_backup_status_json</code>.<br>• <b>Live DTA (/NewProc):</b> Direct browser download (case-sensitive).<br>• <b>Existing DTA (/procdta):</b> Direct browser download of the last auto-saved log (not available on all firmwares).",
				de: "Du kannst die internen Diagnose-Logs (.dta) deiner Wärmepumpe über den Adapter oder direkt über deren Weboberfläche herunterladen.<br><br>💡 <b>Tipp:</b> Zur grafischen Auswertung eignen sich <a href='https://dtaluchs.de/' target='_blank' rel='noopener noreferrer'>DTA-Luchs</a> oder <a href='https://sourceforge.net/projects/opendta/' target='_blank' rel='noopener noreferrer'>OpenDTA</a>.<br><br>• <b>DTA jetzt über Adapter sichern (Empfohlen):</b> Lädt die Datei serverseitig herunter (automatischer Fallback <code>/NewProc</code> → <code>/procdta</code> → <code>/proclog</code>) und speichert sie in <code>0_userdata.0/luxtronik_backups</code> – umgeht Browser-Warnungen und protokolliert Status/Fehler in <code>Information.12_SystemInfo.dta_backup_status_json</code>.<br>• <b>Live DTA (/NewProc):</b> Direkter Browser-Download (Groß-/Kleinschreibung beachten).<br>• <b>Vorhandene DTA (/procdta):</b> Direkter Browser-Download des zuletzt gespeicherten Logs (je nach Firmware ggf. nicht vorhanden).",
			},
			style: {
				marginBottom: '20px',
				fontSize: '14px',
			},
			...FULL_WIDTH,
		};
		rebuilt.runDtaBackupBtn = {
			type: 'sendTo',
			command: 'runDtaBackup',
			variant: 'contained',
			color: 'primary',
			label: {
				en: 'Save DTA via Adapter now',
				de: 'DTA jetzt über Adapter sichern',
			},
			help: {
				en: 'Saves the current DTA file directly to 0_userdata.0/luxtronik_backups (no browser HTTP warning).',
				de: 'Speichert die aktuelle DTA-Datei direkt in 0_userdata.0/luxtronik_backups (ohne Browser-HTTP-Warnung).',
			},
			xs: 12,
			sm: 12,
			md: 4,
			lg: 4,
			xl: 4,
		};
		rebuilt.linkNewProc = {
			type: 'staticLink',
			label: {
				en: 'Live DTA (/NewProc)',
				de: 'Live DTA (/NewProc)',
			},
			href: 'http://${data.host}/NewProc',
			button: true,
			variant: 'outlined',
			color: 'primary',
			xs: 12,
			sm: 6,
			md: 4,
			lg: 4,
			xl: 4,
		};
		rebuilt.linkProcDta = {
			type: 'staticLink',
			label: {
				en: 'Existing DTA (/procdta)',
				de: 'Vorhandene DTA (/procdta)',
			},
			href: 'http://${data.host}/procdta',
			button: true,
			variant: 'outlined',
			color: 'primary',
			xs: 12,
			sm: 6,
			md: 4,
			lg: 4,
			xl: 4,
		};
	};

	for (const [key, val] of Object.entries(backupItems)) {
		if (managedKeys.has(key)) {
			continue;
		}
		rebuilt[key] = val;
		if (key === 'headerBackup') {
			appendBackupActions();
		}
	}

	if (!insertedHeaderBlock) {
		appendBackupActions();
	}

	return rebuilt;
}

/**
 * Erzeugt die aktualisierte `jsonConfig`-Struktur rein funktional aus einer bestehenden Konfiguration.
 * Unterstützt unvollständige Legacy-Layouts und erhält unbekannte Nutzer-Tabs sowie Nutzer-Panels vollständig.
 *
 * @param inputConfig - Geladene Rohkonfiguration aus `admin/jsonConfig.json`.
 * @returns Aktualisierte `jsonConfig`-Struktur sowie Migrations-Flag.
 */
export function buildGeneratedJsonConfig(inputConfig: JsonRecord): {
	config: JsonRecord;
	migratedFromLegacy: boolean;
} {
	const currentConfig = JSON.parse(JSON.stringify(inputConfig)) as JsonRecord;
	const old = isJsonRecord(currentConfig.items) ? currentConfig.items : {};
	const isLegacyLayout = Boolean(old.idleTab || old.modbusTab || old.objectsSettings);

	const { objectsPanel, modbusPanel } = buildMappingDrivenPanels();
	const copPanel = buildCopPanel();
	const heatingCircuitsPanel = buildHeatingCircuitsPanel();

	if (isLegacyLayout) {
		const legacyConnection = getTabItems(old, 'connectionTab');
		const connectionItems: JsonRecord = {};
		for (const [key, val] of Object.entries(legacyConnection)) {
			connectionItems[key] = val;
			if (key === 'infoModeModbus') {
				connectionItems.panel_modbus = modbusPanel;
			}
		}
		if (!connectionItems.panel_modbus) {
			connectionItems.panel_modbus = modbusPanel;
		}
		ensureSimulationOption(connectionItems);
		const orderedConnectionItems = placeTopToolbar(connectionItems);

		const zipItems = applyZipPanelEnhancements(getTabItems(old, 'zipTab')) ?? {};
		const pvItems = applyPvPanelEnhancements(getTabItems(old, 'pvTab')) ?? {};
		const customValuesPanel = makeCollapsablePanel('Custom values', getTabItems(old, 'customValuesTab'));
		markExpertOnly(customValuesPanel);
		const backupItems = getTabItems(old, 'backupTab');

		const nextItems: JsonRecord = {
			connectionTab: {
				type: 'panel',
				label: 'Connection',
				icon: getTabIcon(old, 'connectionTab'),
				items: orderedConnectionItems,
			},
			controlTab: {
				type: 'panel',
				disabled: "data.operation_mode === 'readonly'",
				label: 'Control & Pumps',
				icon: getTabIcon(old, 'hupTab'),
				items: {
					panel_idle: makeCollapsablePanel('Idle Defaults', getTabItems(old, 'idleTab')),
					panel_hup: makeCollapsablePanel('HUP control', getTabItems(old, 'hupTab')),
					panel_zip: makeCollapsablePanel('Circulation pump', zipItems),
				},
			},
			automationTab: {
				type: 'panel',
				disabled: "data.operation_mode === 'readonly'",
				label: 'Automation & PV',
				icon: getTabIcon(old, 'pvTab'),
				items: {
					panel_pv: makeCollapsablePanel('PV / Surplus', pvItems),
					panel_cycle_optimization: makeCollapsablePanel(
						'Cycle Optimization',
						getTabItems(old, 'cycleOptimizationTab'),
					),
				},
			},
			analyticsTab: {
				type: 'panel',
				label: 'Analytics & Circuits',
				icon: getTabIcon(old, 'copTab'),
				items: {
					panel_cop: copPanel,
					panel_heating_circuits: heatingCircuitsPanel,
				},
			},
			dataTab: {
				type: 'panel',
				label: 'Data & History',
				icon: getTabIcon(old, 'historyTab'),
				items: {
					panel_history: makeCollapsablePanel(
						'History & Charts (InfluxDB / SQL)',
						getTabItems(old, 'historyTab'),
					),
					panel_custom_values: customValuesPanel,
					panel_objects_settings: objectsPanel,
				},
			},
			systemTab: {
				type: 'panel',
				label: 'System & Maintenance',
				icon: SYSTEM_ICON,
				items: {
					panel_notifications: makeCollapsablePanel('Notifications', getTabItems(old, 'notifications')),
					panel_updates: makeCollapsablePanel('Updates', getTabItems(old, 'tab_updates')),
					panel_backup: makeCollapsablePanel(
						'Backup & Diagnostics',
						applyBackupPanelEnhancements(backupItems) ?? backupItems,
					),
				},
			},
		};

		// Unbekannte Nutzer-Tabs aus dem Legacy-Layout ausdrücklich erhalten!
		for (const [tabKey, tabDef] of Object.entries(old)) {
			if (!KNOWN_LEGACY_TAB_KEYS.has(tabKey) && !(tabKey in nextItems)) {
				nextItems[tabKey] = tabDef;
			}
		}

		currentConfig.items = nextItems;
		return { config: currentConfig, migratedFromLegacy: true };
	}

	// Regulärer Build-Lauf im 6-Tab-Layout: nur dynamische Panels patchen, unbekannte Tabs & Nutzer-Panels erhalten!
	if (isJsonRecord(old.connectionTab) && isJsonRecord(old.connectionTab.items)) {
		const connItems = old.connectionTab.items;
		ensureSimulationOption(connItems);

		if (connItems.panel_modbus) {
			connItems.panel_modbus = modbusPanel;
		} else {
			const rebuilt: JsonRecord = {};
			for (const [k, v] of Object.entries(connItems)) {
				rebuilt[k] = v;
				if (k === 'infoModeModbus') {
					rebuilt.panel_modbus = modbusPanel;
				}
			}
			if (!rebuilt.panel_modbus) {
				rebuilt.panel_modbus = modbusPanel;
			}
			old.connectionTab.items = rebuilt;
		}

		old.connectionTab.items = placeTopToolbar(old.connectionTab.items as JsonRecord);
	}

	if (
		isJsonRecord(old.controlTab) &&
		isJsonRecord(old.controlTab.items) &&
		isJsonRecord(old.controlTab.items.panel_zip) &&
		isJsonRecord(old.controlTab.items.panel_zip.items)
	) {
		old.controlTab.items.panel_zip.items = applyZipPanelEnhancements(old.controlTab.items.panel_zip.items);
	}

	if (
		isJsonRecord(old.automationTab) &&
		isJsonRecord(old.automationTab.items) &&
		isJsonRecord(old.automationTab.items.panel_pv) &&
		isJsonRecord(old.automationTab.items.panel_pv.items)
	) {
		old.automationTab.items.panel_pv.items = applyPvPanelEnhancements(old.automationTab.items.panel_pv.items);
	}

	if (isJsonRecord(old.dataTab) && isJsonRecord(old.dataTab.items)) {
		markExpertOnly(old.dataTab.items.panel_custom_values);
		old.dataTab.items.panel_objects_settings = objectsPanel;
	}

	if (isJsonRecord(old.analyticsTab) && isJsonRecord(old.analyticsTab.items)) {
		old.analyticsTab.items.panel_cop = copPanel;
		old.analyticsTab.items.panel_heating_circuits = heatingCircuitsPanel;
	}

	if (
		isJsonRecord(old.systemTab) &&
		isJsonRecord(old.systemTab.items) &&
		isJsonRecord(old.systemTab.items.panel_backup) &&
		isJsonRecord(old.systemTab.items.panel_backup.items)
	) {
		old.systemTab.items.panel_backup.items = applyBackupPanelEnhancements(old.systemTab.items.panel_backup.items);
	}

	currentConfig.items = old;
	return { config: currentConfig, migratedFromLegacy: false };
}

/**
 * Prüft die generierte `jsonConfig`-Struktur gegen das gemeinsame Mapping-Schema sowie UI-Default- und Optionsgrenzen.
 *
 * @param generatedConfig - Die generierte `jsonConfig`-Struktur.
 * @returns Strukturiertes Konsistenzprüfergebnis.
 */
export function validateGeneratedConfigConsistency(generatedConfig: JsonRecord): GeneratedConfigConsistencyResult {
	const errors: string[] = [];
	const warnings: string[] = [];
	const foundFieldKeys = new Set<string>();

	const visitNode = (node: unknown, nodePath: string): void => {
		if (!isJsonRecord(node)) {
			return;
		}

		const nodeType = typeof node.type === 'string' ? node.type : '';

		// Numerische UI-Defaults gegen eigene min/max-Grenzen prüfen
		if (nodeType === 'number' && node.default !== undefined) {
			if (typeof node.default !== 'number' || !Number.isFinite(node.default)) {
				errors.push(`Field '${nodePath}' has non-finite numeric default (${formatConfigValue(node.default)}).`);
			} else {
				if (typeof node.min === 'number' && node.default < node.min) {
					errors.push(`Field '${nodePath}' default (${node.default}) is below min (${node.min}).`);
				}
				if (typeof node.max === 'number' && node.default > node.max) {
					errors.push(`Field '${nodePath}' default (${node.default}) exceeds max (${node.max}).`);
				}
			}
		}

		// Select-Defaults gegen erlaubte Options-Werte prüfen
		if (nodeType === 'select' && node.default !== undefined && Array.isArray(node.options)) {
			const allowedValues = node.options.filter(isJsonRecord).map(opt => opt.value);
			if (allowedValues.length > 0 && !allowedValues.includes(node.default)) {
				errors.push(
					`Select field '${nodePath}' default (${formatConfigValue(node.default)}) is not present in options (${allowedValues.map(formatConfigValue).join(', ')}).`,
				);
			}
		}

		if (isJsonRecord(node.items)) {
			for (const [childKey, childVal] of Object.entries(node.items)) {
				foundFieldKeys.add(childKey);
				visitNode(childVal, `${nodePath}.${childKey}`);
			}
		} else if (Array.isArray(node.items)) {
			for (let i = 0; i < node.items.length; i++) {
				const child = node.items[i];
				if (isJsonRecord(child)) {
					const attr = typeof child.attr === 'string' ? child.attr : String(i);
					visitNode(child, `${nodePath}[${attr}]`);
				}
			}
		}
	};

	visitNode(generatedConfig, 'jsonConfig');

	// Jede Mapping-Definition muss als sync_<key>-Checkbox vorhanden sein
	for (const [key, def] of Object.entries(ALL_MAPPINGS)) {
		const expectedSyncKey = `sync_${key}`;
		if (!foundFieldKeys.has(expectedSyncKey)) {
			errors.push(`Missing object sync checkbox '${expectedSyncKey}' in generated jsonConfig.`);
		}
		if (def.modbus && !foundFieldKeys.has(def.modbus.configKey)) {
			errors.push(`Missing Modbus checkbox '${def.modbus.configKey}' for '${key}' in generated jsonConfig.`);
		}
	}

	return {
		ok: errors.length === 0,
		errors,
		warnings,
	};
}

/**
 * Formatiert einen beliebigen Konfigurationswert sicher als String für Fehlermeldungen.
 *
 * @param val - Zu formatierender Wert.
 * @returns Lesbare String-Darstellung.
 */
function formatConfigValue(val: unknown): string {
	if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean' || val === null) {
		return String(val);
	}
	try {
		return JSON.stringify(val) ?? 'undefined';
	} catch {
		return typeof val;
	}
}

/**
 * Schreibt eine Datei atomar über eine temporäre Zieldatei + JSON-Verifikation + `renameSync`.
 * Überspringt den Schreibvorgang, falls die bestehende Datei bereits exakt denselben Inhalt hat.
 *
 * @param targetPath - Zielpfad von `admin/jsonConfig.json`.
 * @param serialized - Neu serialisierter JSON-Inhalt.
 * @param existingRaw - Bisheriger Dateiinhalt zum Idempotenzvergleich.
 * @returns True, wenn tatsächlich neu geschrieben wurde; false bei unverändertem Inhalt.
 */
function writeFileAtomicIfChanged(targetPath: string, serialized: string, existingRaw: string): boolean {
	// Roundtrip-Prüfung vor jedem Dateisystem-Eingriff
	JSON.parse(serialized);

	if (serialized === existingRaw) {
		return false;
	}

	const tmpPath = `${targetPath}.tmp.${process.pid}.${Date.now()}`;
	try {
		fs.writeFileSync(tmpPath, serialized, 'utf8');
		fs.renameSync(tmpPath, targetPath);
		return true;
	} catch (err: unknown) {
		try {
			if (fs.existsSync(tmpPath)) {
				fs.unlinkSync(tmpPath);
			}
		} catch {
			// Best-effort Cleanup
		}
		throw err;
	}
}

/**
 * Führt Mapping-Prüfung, Generierung, Konsistenzprüfung und atomares Schreiben von `admin/jsonConfig.json` aus.
 * Bricht bei Mapping- oder Konsistenzfehlern strikt VOR dem Schreiben ab.
 *
 * @param options - Optionale Steuerung für Zielpfad, Dry-Run (`dryRun`) und Log-Ausgabe.
 * @param options.configPath - Pfad zur `admin/jsonConfig.json`.
 * @param options.dryRun - Wenn true, wird nicht auf die Platte geschrieben.
 * @param options.silent - Unterdrückt Konsolen-Logs (für Tests).
 * @returns Strukturiertes `GenerateConfigRunResult`.
 */
export function runGenerateConfig(
	options: {
		configPath?: string;
		dryRun?: boolean;
		silent?: boolean;
	} = {},
): GenerateConfigRunResult {
	const targetPath = options.configPath ?? path.resolve(process.cwd(), 'admin/jsonConfig.json');
	const dryRun = options.dryRun === true;
	const logInfo = (msg: string): void => {
		if (!options.silent) {
			console.log(msg);
		}
	};
	const logWarn = (msg: string): void => {
		if (!options.silent) {
			console.warn(msg);
		}
	};
	const logErr = (msg: string): void => {
		if (!options.silent) {
			console.error(msg);
		}
	};

	// 1. Mapping-Integrität prüfen — bei Fehlern STRIKT vor dem Schreiben abbrechen!
	const mappingValidation = validateMappings();
	for (const warn of mappingValidation.warnings) {
		logWarn(`⚠️ [${warn.category}] ${warn.message}`);
	}
	if (!mappingValidation.ok) {
		for (const err of mappingValidation.errors) {
			logErr(`❌ [${err.category}] ${err.message}`);
		}
		return {
			ok: false,
			written: false,
			migratedFromLegacy: false,
			mappingValidation,
			consistency: {
				ok: false,
				errors: ['Aborted before config generation due to mapping errors.'],
				warnings: [],
			},
			error: `Mapping validation failed with ${mappingValidation.errors.length} error(s). Refusing to overwrite ${targetPath}.`,
		};
	}

	if (!fs.existsSync(targetPath)) {
		const missingMsg = `Target configuration file not found: ${targetPath}`;
		logErr(`❌ ${missingMsg}`);
		return {
			ok: false,
			written: false,
			migratedFromLegacy: false,
			mappingValidation,
			consistency: { ok: false, errors: [missingMsg], warnings: [] },
			error: missingMsg,
		};
	}

	try {
		const existingRaw = fs.readFileSync(targetPath, 'utf8');
		const parsedExisting: unknown = JSON.parse(existingRaw);
		if (!isJsonRecord(parsedExisting)) {
			const invalidRootMsg = `Invalid root JSON structure in ${targetPath} (expected object).`;
			logErr(`❌ ${invalidRootMsg}`);
			return {
				ok: false,
				written: false,
				migratedFromLegacy: false,
				mappingValidation,
				consistency: { ok: false, errors: [invalidRootMsg], warnings: [] },
				error: invalidRootMsg,
			};
		}

		const { config: updatedConfig, migratedFromLegacy } = buildGeneratedJsonConfig(parsedExisting);
		const consistency = validateGeneratedConfigConsistency(updatedConfig);

		for (const warn of consistency.warnings) {
			logWarn(`⚠️ [jsonConfig] ${warn}`);
		}
		if (!consistency.ok) {
			for (const err of consistency.errors) {
				logErr(`❌ [jsonConfig] ${err}`);
			}
			return {
				ok: false,
				written: false,
				migratedFromLegacy,
				mappingValidation,
				consistency,
				error: `Generated jsonConfig consistency check failed with ${consistency.errors.length} error(s). Refusing to write ${targetPath}.`,
			};
		}

		const serialized = `${JSON.stringify(updatedConfig, null, '\t')}\n`;
		let written = false;

		if (!dryRun) {
			written = writeFileAtomicIfChanged(targetPath, serialized, existingRaw);
		}

		if (dryRun) {
			logInfo(`✅ [dry-run] admin/jsonConfig.json erfolgreich im ${LAYOUT_VERSION_LABEL} geprüft!`);
		} else if (migratedFromLegacy) {
			logInfo(`✅ admin/jsonConfig.json erfolgreich von 14 auf ${LAYOUT_VERSION_LABEL} migriert und gepatcht!`);
		} else if (written) {
			logInfo(`✅ admin/jsonConfig.json erfolgreich im ${LAYOUT_VERSION_LABEL} aktualisiert!`);
		} else {
			logInfo(`✅ admin/jsonConfig.json ist bereits aktuell (${LAYOUT_VERSION_LABEL}, unverändert).`);
		}

		return {
			ok: true,
			written,
			migratedFromLegacy,
			mappingValidation,
			consistency,
		};
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		logErr(`❌ Fehler beim Patchen der jsonConfig.json: ${msg}`);
		return {
			ok: false,
			written: false,
			migratedFromLegacy: false,
			mappingValidation,
			consistency: { ok: false, errors: [msg], warnings: [] },
			error: msg,
		};
	}
}

if (require.main === module) {
	const dryRun = process.argv.includes('--check') || process.argv.includes('--dry-run');
	const result = runGenerateConfig({ dryRun });
	if (!result.ok) {
		process.exitCode = 1;
	}
}
