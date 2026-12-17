import type { StateDefinition } from '../stateMapping';

/** Versionierte Schemakennung für abgeleitete Zeitprogramm-JSON-States (`Information.11_Tables.*`). */
export const TIMER_TABLE_SCHEMA_VERSION = 2;

/**
 * Gemeinsame Hilfsfunktion für schreibgeschützte, durch `virtualStates.ts` abgeleitete Zeitprogramm-JSONs.
 *
 * @param folder Ziel-Ordnerpfad für den Datenpunkt (z. B. `Information.11_Tables.Heating`).
 * @param name Anzeigename des Datenpunkts.
 * @param visiIndex Optionaler Sichtbarkeits-Index (CMD 3005) zur Bindung an Hardware-Sichtbarkeit.
 * @returns Die fertige `StateDefinition` für das abgeleitete Zeitprogramm-JSON.
 */
function derivedTimerTable(folder: string, name: string, visiIndex?: number): StateDefinition {
	return {
		folder,
		name,
		role: 'json',
		type: 'json',
		write: false,
		isVirtual: true,
		isDerivedJson: true,
		capability: 'virtual',
		writePersistence: 'none',
		dataSource: 'parameter',
		def: '[]',
		...(visiIndex !== undefined ? { visiIndex } : {}),
	};
}

export const TABLESINFO_MAPPING: Record<string, StateDefinition> = {
	// 11_Tables – Heating (abgeleitete, schreibgeschützte JSON-Ansichten)
	heatingOperationTimerTable52MonFri: derivedTimerTable(
		'Information.11_Tables.Heating',
		'Heating timer table Mo-Fr (5+2)',
	),
	heatingOperationTimerTable52SatSun: derivedTimerTable(
		'Information.11_Tables.Heating',
		'Heating timer table Sa-Su (5+2)',
	),
	heatingOperationTimerTableDayFriday: derivedTimerTable('Information.11_Tables.Heating', 'Heating timer table Fr'),
	heatingOperationTimerTableDayMonday: derivedTimerTable('Information.11_Tables.Heating', 'Heating timer table Mo'),
	heatingOperationTimerTableDaySaturday: derivedTimerTable('Information.11_Tables.Heating', 'Heating timer table Sa'),
	heatingOperationTimerTableDaySunday: derivedTimerTable('Information.11_Tables.Heating', 'Heating timer table Su'),
	heatingOperationTimerTableDayThursday: derivedTimerTable('Information.11_Tables.Heating', 'Heating timer table Th'),
	heatingOperationTimerTableDayTuesday: derivedTimerTable('Information.11_Tables.Heating', 'Heating timer table Tu'),
	heatingOperationTimerTableDayWednesday: derivedTimerTable(
		'Information.11_Tables.Heating',
		'Heating timer table We',
	),
	heatingOperationTimerTableWeek: derivedTimerTable(
		'Information.11_Tables.Heating',
		'Heating timer table Week (Mo-Su)',
	),

	// 11_Tables – HotWater
	hotWaterTable52MonFri: derivedTimerTable('Information.11_Tables.HotWater', 'Hot water timer table Mo-Fr (5+2)'),
	hotWaterTable52SatSun: derivedTimerTable('Information.11_Tables.HotWater', 'Hot water timer table Sa-Su (5+2)'),
	hotWaterTableDayFriday: derivedTimerTable('Information.11_Tables.HotWater', 'Hot water timer table Fr'),
	hotWaterTableDayMonday: derivedTimerTable('Information.11_Tables.HotWater', 'Hot water timer table Mo'),
	hotWaterTableDaySaturday: derivedTimerTable('Information.11_Tables.HotWater', 'Hot water timer table Sa'),
	hotWaterTableDaySunday: derivedTimerTable('Information.11_Tables.HotWater', 'Hot water timer table Su'),
	hotWaterTableDayThursday: derivedTimerTable('Information.11_Tables.HotWater', 'Hot water timer table Th'),
	hotWaterTableDayTuesday: derivedTimerTable('Information.11_Tables.HotWater', 'Hot water timer table Tu'),
	hotWaterTableDayWednesday: derivedTimerTable('Information.11_Tables.HotWater', 'Hot water timer table We'),
	hotWaterTableWeek: derivedTimerTable('Information.11_Tables.HotWater', 'Hot water timer table Week (Mo-Su)'),

	// 11_Tables – Circulation (an Zirkulations-Visi 59 gebunden)
	hotWaterCircPumpTimerTable52MonFri: derivedTimerTable(
		'Information.11_Tables.Circulation',
		'Circulation timer table Mo-Fr (5+2)',
		59,
	),
	hotWaterCircPumpTimerTable52SatSun: derivedTimerTable(
		'Information.11_Tables.Circulation',
		'Circulation timer table Sa-Su (5+2)',
		59,
	),
	hotWaterCircPumpTimerTableDayFriday: derivedTimerTable(
		'Information.11_Tables.Circulation',
		'Circulation timer table Fr',
		59,
	),
	hotWaterCircPumpTimerTableDayMonday: derivedTimerTable(
		'Information.11_Tables.Circulation',
		'Circulation timer table Mo',
		59,
	),
	hotWaterCircPumpTimerTableDaySaturday: derivedTimerTable(
		'Information.11_Tables.Circulation',
		'Circulation timer table Sa',
		59,
	),
	hotWaterCircPumpTimerTableDaySunday: derivedTimerTable(
		'Information.11_Tables.Circulation',
		'Circulation timer table Su',
		59,
	),
	hotWaterCircPumpTimerTableDayThursday: derivedTimerTable(
		'Information.11_Tables.Circulation',
		'Circulation timer table Th',
		59,
	),
	hotWaterCircPumpTimerTableDayTuesday: derivedTimerTable(
		'Information.11_Tables.Circulation',
		'Circulation timer table Tu',
		59,
	),
	hotWaterCircPumpTimerTableDayWednesday: derivedTimerTable(
		'Information.11_Tables.Circulation',
		'Circulation timer table We',
		59,
	),
	hotWaterCircPumpTimerTableWeek: derivedTimerTable(
		'Information.11_Tables.Circulation',
		'Circulation timer table Week (Mo-Su)',
		59,
	),
};
