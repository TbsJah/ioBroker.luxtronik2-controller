import * as fs from 'node:fs';
import * as path from 'node:path';
import { ACTIONS_MAPPING } from '../mapping/actions';
import { INFO_MAPPING } from '../mapping/info';
import { SETTINGS_MAPPING } from '../mapping/settings';
import { TABLESINFO_MAPPING } from '../mapping/tablesInfo';
import { TABLESSETTINGS_MAPPING } from '../mapping/tablesSettings';

const FULL_WIDTH = { xs: 12, sm: 12, md: 12, lg: 12, xl: 12 };

const SYSTEM_ICON =
	"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath fill='currentColor' d='M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z'/%3E%3C/svg%3E";

const allMappings = {
	...INFO_MAPPING,
	...SETTINGS_MAPPING,
	...ACTIONS_MAPPING,
	...TABLESINFO_MAPPING,
	...TABLESSETTINGS_MAPPING,
};

// Hilfsfunktion: Macht aus "Information.01_Temperatures" -> "information_01_temperatures"
function getCategoryId(folder: string): string {
	return folder.replace(/[^a-zA-Z0-9]/g, '_').toLowerCase();
}

function makeCollapsablePanel(
	label: string | Record<string, string>,
	items: Record<string, any>,
	extra: Record<string, any> = {},
): Record<string, any> {
	return {
		type: 'panel',
		label,
		collapsable: true,
		...FULL_WIDTH,
		...extra,
		items,
	};
}

// =========================================================
// 1. DATENPUNKTE / OBJEKTE AUTOMATISCH GENERIEREN
// =========================================================
const panels: Record<string, any> = {};

for (const [key, def] of Object.entries(allMappings)) {
	const parts = def.folder.split('.');
	const mainCategory = parts.length > 1 ? `${parts[0]}.${parts[1]}` : parts[0];
	const catId = getCategoryId(mainCategory);
	const panelKey = `panel_${catId}`;

	if (!panels[panelKey]) {
		panels[panelKey] = {
			type: 'panel',
			label: { en: mainCategory.replace(/_/g, ' '), de: mainCategory.replace(/_/g, ' ') },
			collapsable: true,
			...FULL_WIDTH,
			items: {},
		};

		panels[panelKey].items[`sync_category_${catId}`] = {
			type: 'checkbox',
			label: {
				en: `🌟 Enable entire category: ${mainCategory.replace(/_/g, ' ')}`,
				de: `🌟 Komplette Kategorie aktivieren: ${mainCategory.replace(/_/g, ' ')}`,
			},
			default: true,
			...FULL_WIDTH,
		};

		panels[panelKey].items[`divider_${catId}`] = {
			type: 'divider',
			color: 'primary',
			style: { marginBottom: '15px', marginTop: '5px' },
			...FULL_WIDTH,
		};
	}

	let nameEn = typeof def.name === 'string' ? def.name : def.name.en;
	let nameDe = typeof def.name === 'string' ? def.name : def.name.de || def.name.en;

	if (def.required) {
		nameEn += ' (System critical)';
		nameDe += ' (Systemrelevant)';
	}

	panels[panelKey].items[`sync_${key}`] = {
		type: 'checkbox',
		label: { en: nameEn, de: nameDe },
		default: true,
		disabled: def.required ? true : `!data.sync_category_${catId}`,
		xs: 12,
		sm: 6,
		md: 3,
		lg: 3,
		xl: 3,
	};
}

const objectsPanel = makeCollapsablePanel(
	{ en: 'Datapoints / Objects', de: 'Datenpunkte / Objekte' },
	{
		info_text: {
			type: 'staticText',
			text: {
				en: 'Select which datapoints should be created and updated...',
				de: 'Wähle hier aus, welche Datenpunkte in ioBroker erzeugt und aktualisiert werden sollen. Systemkritische Datenpunkte (ausgegraut) werden automatisch immer erzeugt.',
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
			...FULL_WIDTH,
		},
		...panels,
	},
);

// =========================================================
// 2. MODBUS PANEL AUTOMATISCH GENERIEREN
// =========================================================
const modbusHoldings: Record<string, any> = {};
const modbusCoils: Record<string, any> = {};

for (const [, def] of Object.entries(allMappings)) {
	if (def.modbus) {
		const nameEn = typeof def.name === 'string' ? def.name : def.name.en;
		const nameDe = typeof def.name === 'string' ? def.name : def.name.de || def.name.en;
		const isCoil = def.modbus.type === 'coil';
		const regType = isCoil ? 'Coil' : 'Holding';

		const checkboxItem = {
			type: 'checkbox',
			label: {
				en: `${nameEn} (${regType} ${def.modbus.register})`,
				de: `${nameDe} (${regType} ${def.modbus.register})`,
			},
			default: false,
			disabled: '!data.modbus_active',
			xs: 12,
			sm: 6,
			md: 4,
			lg: 3,
			xl: 3,
		};

		if (isCoil) {
			modbusCoils[def.modbus.configKey] = checkboxItem;
		} else {
			modbusHoldings[def.modbus.configKey] = checkboxItem;
		}
	}
}

const modbusPanel = makeCollapsablePanel(
	{ en: 'Modbus (Hybrid)', de: 'Modbus (Hybrid)' },
	{
		modbusInfo: {
			type: 'staticText',
			text: {
				en: '<b>Hybrid Mode: Modbus TCP</b><br>Use Modbus TCP to write volatile parameters (like target temperatures or SmartGrid) directly into the RAM without causing wear to the EEPROM flash memory. Sensor data is still reliably read via the native port 8889.',
				de: '<b>Hybrid-Modus: Modbus TCP</b><br>Nutze Modbus TCP, um flüchtige Parameter (wie PV-Sollwerte oder SmartGrid) direkt in den Arbeitsspeicher zu schreiben, ohne den EEPROM-Flashspeicher der Anlage zu verschleißen. Sensordaten werden weiterhin detailliert über den nativen Port 8889 gelesen.',
			},
			style: { marginBottom: '20px', fontSize: '14px' },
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
		modbus_port: {
			type: 'number',
			label: { en: 'Modbus Port', de: 'Modbus Port' },
			default: 502,
			disabled: '!data.modbus_active',
			xs: 12,
			sm: 6,
			md: 4,
			lg: 4,
			xl: 4,
		},
		divider_modbus_holdings: {
			type: 'divider',
			color: 'primary',
			style: { marginBottom: '15px', marginTop: '15px' },
			...FULL_WIDTH,
		},
		headerModbusHoldings: {
			type: 'header',
			text: { en: 'Select Holding Registers (Parameters)', de: 'Holding-Register (Parameter) auswählen' },
			size: 4,
			...FULL_WIDTH,
		},
		...modbusHoldings,
		divider_modbus_coils: {
			type: 'divider',
			color: 'primary',
			style: { marginBottom: '15px', marginTop: '15px' },
			...FULL_WIDTH,
		},
		headerModbusCoils: {
			type: 'header',
			text: { en: 'Select Coils (Switches)', de: 'Coils (Schalter) auswählen' },
			size: 4,
			...FULL_WIDTH,
		},
		...modbusCoils,
	},
	{ disabled: "data.operation_mode === 'readonly'" },
);

// =========================================================
// 3. EFFIZIENZ / COP PANEL
// =========================================================
const copPanel = makeCollapsablePanel(
	{ en: 'Efficiency / COP', de: 'Effizienz / COP' },
	{
		infoCop: {
			type: 'staticText',
			text: {
				en: 'Calculate the Coefficient of Performance (COP / JAZ) of your heat pump over various timeframes (24h, 7d, 1m, 1y). You can use the internal heat pump meters or link accurate external smart meters (e.g. Shelly 3EM).',
				de: 'Berechne die Arbeitszahl (COP / JAZ) deiner Wärmepumpe über verschiedene Zeiträume (Heute, 7 Tage, Monat, Jahr). Du kannst dafür die internen Schätzwerte der Anlage nutzen oder hochpräzise externe Zähler (z.B. Shelly 3EM) verlinken.',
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
	},
);

// =========================================================
// 4. HEIZKREISE & THERMISCHER ABGLEICH (VERTEILER + ACCORDION)
// =========================================================
const heatingCircuitsPanel = makeCollapsablePanel('Heating Circuits (Balancing)', {
	infoHeatingCircuits: {
		type: 'staticText',
		text: 'Optional hydraulic and thermal balancing assistant. Configure optional manifolds (e.g. Ground Floor / Upper Floor) with dedicated supply sensors, assign return sensors per circuit, and enter circuit lengths, flow rates, and optional room sensors. Snapshots are automatically captured during stable heating cycles.',
		style: { marginBottom: '16px', fontSize: '14px' },
		...FULL_WIDTH,
	},
	heating_circuits_enabled: {
		type: 'checkbox',
		label: 'Enable heating circuit monitoring & balancing',
		default: false,
		...FULL_WIDTH,
	},
	hc_stabilize_minutes: {
		type: 'number',
		label: 'Min. stabilization time (min)',
		help: 'Automatically extended if the calculated loop transit time is longer.',
		default: 15,
		min: 5,
		max: 60,
		hidden: '!data.heating_circuits_enabled',
		xs: 12,
		sm: 6,
		md: 3,
		lg: 3,
		xl: 3,
	},
	hc_target_spread: {
		type: 'number',
		label: 'Target spread ΔT (K)',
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
		label: 'Standard pipe cross-section',
		help: 'Used with circuit length and flow rate to calculate water volume, transit time, and flow velocity.',
		default: 12,
		options: [
			{ label: '14 × 2.0 mm (ID 10 mm · 0.079 l/m)', value: 10 },
			{ label: '16 × 2.0 mm (ID 12 mm · 0.113 l/m)', value: 12 },
			{ label: '17 × 2.0 mm (ID 13 mm · 0.133 l/m)', value: 13 },
			{ label: '20 × 2.0 mm (ID 16 mm · 0.201 l/m)', value: 16 },
		],
		hidden: '!data.heating_circuits_enabled',
		xs: 12,
		sm: 6,
		md: 3,
		lg: 3,
		xl: 3,
	},
	hc_total_flow_lpm: {
		type: 'number',
		label: 'Total flow rate (l/min, optional)',
		help: 'Leave at 0 to automatically sum the flow rates entered per heating circuit.',
		default: 0,
		min: 0,
		max: 80,
		step: 0.5,
		hidden: '!data.heating_circuits_enabled',
		xs: 12,
		sm: 6,
		md: 3,
		lg: 3,
		xl: 3,
	},
	hc_total_flow_dp: {
		type: 'objectId',
		label: 'Live total flow sensor (l/min, optional)',
		hidden: '!data.heating_circuits_enabled',
		xs: 12,
		sm: 12,
		md: 6,
		lg: 6,
		xl: 6,
	},
	headerManifolds: {
		type: 'header',
		text: 'Heating Manifolds (e.g. Ground Floor / Upper Floor, optional)',
		size: 4,
		hidden: '!data.heating_circuits_enabled',
		...FULL_WIDTH,
	},
	heating_manifolds: {
		type: 'table',
		label: 'Manifolds with dedicated supply sensors',
		hidden: '!data.heating_circuits_enabled',
		...FULL_WIDTH,
		items: [
			{
				type: 'text',
				attr: 'name',
				title: 'Manifold name (e.g. EG, OG)',
				width: '180px',
			},
			{
				type: 'objectId',
				attr: 'supplyDp',
				title: 'Supply sensor (objectId)',
				width: '280px',
			},
			{
				type: 'number',
				attr: 'offset',
				title: 'Offset (K)',
				default: 0,
				step: 0.1,
				width: '95px',
			},
			{
				type: 'objectId',
				attr: 'flowDp',
				title: 'Manifold flow sensor (l/min, optional)',
				width: '260px',
			},
		],
	},
	headerCircuitsList: {
		type: 'header',
		text: 'Heating Circuits',
		size: 4,
		hidden: '!data.heating_circuits_enabled',
		...FULL_WIDTH,
	},
	heating_circuits: {
		type: 'accordion',
		label: 'Heating circuits',
		titleAttr: 'name',
		hidden: '!data.heating_circuits_enabled',
		...FULL_WIDTH,
		items: [
			{
				type: 'checkbox',
				attr: 'enabled',
				label: 'Active',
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
				label: 'Manifold (e.g. EG, OG)',
				xs: 6,
				sm: 4,
				md: 2,
				lg: 2,
				xl: 2,
			},
			{
				type: 'text',
				attr: 'name',
				label: 'Circuit / Room',
				xs: 12,
				sm: 5,
				md: 3,
				lg: 3,
				xl: 3,
			},
			{
				type: 'objectId',
				attr: 'returnDp',
				label: 'Return temperature sensor',
				xs: 12,
				sm: 12,
				md: 5,
				lg: 5,
				xl: 5,
			},
			{
				type: 'number',
				attr: 'offset',
				label: 'Sensor offset (K)',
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
				label: 'Circuit length (m)',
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
				label: 'Flow rate (l/min)',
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
				label: 'Room temperature sensor (optional)',
				xs: 12,
				sm: 8,
				md: 4,
				lg: 4,
				xl: 4,
			},
			{
				type: 'number',
				attr: 'roomTarget',
				label: 'Room target (°C)',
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
});

// =========================================================
// 5. admin/jsonConfig.json MIGRIEREN ODER GEZIELT PATCHEN
// =========================================================
const configPath = path.resolve(process.cwd(), 'admin/jsonConfig.json');

try {
	const currentConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
	const old = currentConfig.items || {};
	const isLegacyLayout = Boolean(old.idleTab || old.modbusTab || old.objectsSettings);

	if (isLegacyLayout) {
		// Einmalige automatische Migration von 14 Haupt-Tabs auf 6 Haupt-Tabs
		const connectionItems: Record<string, any> = {};
		for (const [key, val] of Object.entries(old.connectionTab.items)) {
			connectionItems[key] = val;
			if (key === 'infoModeModbus') {
				connectionItems.panel_modbus = modbusPanel;
			}
		}
		if (!connectionItems.panel_modbus) {
			connectionItems.panel_modbus = modbusPanel;
		}

		currentConfig.items = {
			connectionTab: {
				type: 'panel',
				label: 'Connection',
				icon: old.connectionTab.icon,
				items: connectionItems,
			},
			controlTab: {
				type: 'panel',
				disabled: "data.operation_mode === 'readonly'",
				label: 'Control & Pumps',
				icon: old.hupTab.icon,
				items: {
					panel_idle: makeCollapsablePanel('Idle Defaults', old.idleTab.items),
					panel_hup: makeCollapsablePanel('HUP control', old.hupTab.items),
					panel_zip: makeCollapsablePanel('Circulation pump', old.zipTab.items),
				},
			},
			automationTab: {
				type: 'panel',
				disabled: "data.operation_mode === 'readonly'",
				label: 'Automation & PV',
				icon: old.pvTab.icon,
				items: {
					panel_pv: makeCollapsablePanel('PV / Surplus', old.pvTab.items),
					panel_cycle_optimization: makeCollapsablePanel(
						'Cycle Optimization',
						old.cycleOptimizationTab.items,
					),
				},
			},
			analyticsTab: {
				type: 'panel',
				label: 'Analytics & Circuits',
				icon: old.copTab.icon,
				items: {
					panel_cop: copPanel,
					panel_heating_circuits: heatingCircuitsPanel,
				},
			},
			dataTab: {
				type: 'panel',
				label: 'Data & History',
				icon: old.historyTab.icon,
				items: {
					panel_history: makeCollapsablePanel('History & Charts (InfluxDB / SQL)', old.historyTab.items),
					panel_custom_values: makeCollapsablePanel('Custom values', old.customValuesTab.items),
					panel_objects_settings: objectsPanel,
				},
			},
			systemTab: {
				type: 'panel',
				label: 'System & Maintenance',
				icon: SYSTEM_ICON,
				items: {
					panel_notifications: makeCollapsablePanel('Notifications', old.notifications.items),
					panel_updates: makeCollapsablePanel('Updates', old.tab_updates.items),
					panel_backup: makeCollapsablePanel('Backup & Diagnostics', old.backupTab.items),
				},
			},
		};

		console.log('✅ admin/jsonConfig.json erfolgreich von 14 auf 6 Haupt-Tabs migriert und gepatcht!');
	} else {
		// Regulärer Build-Lauf im neuen 6-Tab-Layout: nur die dynamischen Panels aktualisieren
		if (old.connectionTab?.items) {
			if (old.connectionTab.items.panel_modbus) {
				old.connectionTab.items.panel_modbus = modbusPanel;
			} else {
				const rebuilt: Record<string, any> = {};
				for (const [k, v] of Object.entries(old.connectionTab.items)) {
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
		}

		if (old.dataTab?.items) {
			old.dataTab.items.panel_objects_settings = objectsPanel;
		}
		if (old.analyticsTab?.items) {
			old.analyticsTab.items.panel_cop = copPanel;
			old.analyticsTab.items.panel_heating_circuits = heatingCircuitsPanel;
		}
		console.log('✅ admin/jsonConfig.json erfolgreich im 6-Tab-Layout aktualisiert!');
	}

	fs.writeFileSync(configPath, `${JSON.stringify(currentConfig, null, '\t')}\n`, 'utf8');
} catch (err) {
	console.error('❌ Fehler beim Patchen der jsonConfig.json:', err);
	process.exit(1);
}
