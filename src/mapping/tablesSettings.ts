import type { StateDefinition } from '../stateMapping';

/** Unterstützte Schaltuhr-Domänen im Regler. */
export type TimerScheduleDomain = 'HZ' | 'WW' | 'Zirkulation';

/**
 * Einheitliche Beschreibung einer Zeitfenster-Gruppe (Woche, 5+2 oder Einzeltag)
 * für alle 3-Slot- (Heizen) und 5-Slot-Schaltuhren (Warmwasser, Zirkulation).
 */
export interface TimerSlotGroupDef {
	/** Gruppen-Schlüssel im Datenpunktnamen (z. B. `MoSo`, `MoFr`, `SaSo`, `Sonntag`) */
	groupKey: string;
	/** Ziel-Unterordner unter `Settings.07_Tables.<Domain>.Parameter` */
	folder: string;
	/** Kurzbezeichnung im Anzeigenamen (z. B. `Mo-Su`, `Mo-Fr`, `Sa-Su`, `Su`) */
	shortLabel: string;
	/** Gruppen-Index `0..9` (ergibt `groupIndex * slotsPerGroup * 2` als Luxtronik-ID-Offset) */
	groupIndex: number;
	/** Endzeit-Schlüsselteil (`'End'` für `MoSo`, `'Ende'` für 5+2 und Einzeltage) */
	endKeyPart: 'End' | 'Ende';
}

/** Kanonische Gruppenreihenfolge aller Luxtronik-Schaltuhren (identisch für Heizen, WW und Zirkulation). */
export const TIMER_SLOT_GROUPS: ReadonlyArray<TimerSlotGroupDef> = [
	{ groupKey: 'MoSo', folder: 'Mo-Su', shortLabel: 'Mo-Su', groupIndex: 0, endKeyPart: 'End' },
	{ groupKey: 'MoFr', folder: '52_MoFr_SaSu', shortLabel: 'Mo-Fr', groupIndex: 1, endKeyPart: 'Ende' },
	{ groupKey: 'SaSo', folder: '52_MoFr_SaSu', shortLabel: 'Sa-Su', groupIndex: 2, endKeyPart: 'Ende' },
	{ groupKey: 'Sonntag', folder: 'Days.Sunday', shortLabel: 'Su', groupIndex: 3, endKeyPart: 'Ende' },
	{ groupKey: 'Montag', folder: 'Days.Monday', shortLabel: 'Mo', groupIndex: 4, endKeyPart: 'Ende' },
	{ groupKey: 'Dienstag', folder: 'Days.Tuesday', shortLabel: 'Tu', groupIndex: 5, endKeyPart: 'Ende' },
	{ groupKey: 'Mittwoch', folder: 'Days.Wednesday', shortLabel: 'We', groupIndex: 6, endKeyPart: 'Ende' },
	{ groupKey: 'Donnerstag', folder: 'Days.Thursday', shortLabel: 'Th', groupIndex: 7, endKeyPart: 'Ende' },
	{ groupKey: 'Freitag', folder: 'Days.Friday', shortLabel: 'Fr', groupIndex: 8, endKeyPart: 'Ende' },
	{ groupKey: 'Samstag', folder: 'Days.Saturday', shortLabel: 'Sa', groupIndex: 9, endKeyPart: 'Ende' },
];

/**
 * Liefert den kanonischen Mapping-Schlüssel für einen einzelnen Schaltuhr-Slot
 * (vermeidet verteilte `End`/`Ende`-Präfix-Logik in `zipManager.ts` und `virtualStates.ts`).
 *
 * @param domain - Schaltuhr-Domäne (`'HZ'`, `'WW'` oder `'Zirkulation'`).
 * @param groupKey - Gruppen-Schlüssel aus `TIMER_SLOT_GROUPS` (z. B. `'MoSo'`, `'MoFr'`, `'Montag'`).
 * @param slot - 1-basierte Slot-Nummer (`1..3` für `HZ`, `1..5` für `WW`/`Zirkulation`).
 * @param boundary - `'start'` oder `'end'`.
 * @returns Kanonischer State-Schlüssel.
 */
export function getTimerSlotKey(
	domain: TimerScheduleDomain,
	groupKey: string,
	slot: number,
	boundary: 'start' | 'end',
): string {
	const group = TIMER_SLOT_GROUPS.find(g => g.groupKey === groupKey);
	const suffix = boundary === 'start' ? 'Start' : (group?.endKeyPart ?? (groupKey === 'MoSo' ? 'End' : 'Ende'));
	return `${domain}_${groupKey}_${suffix}${slot}`;
}

/**
 * Erzeugt die State-Definitionen für eine 3-Slot- (Heizung) oder 5-Slot-Schaltuhr (Warmwasser/Zirkulation).
 * Alle Slots erhalten ausdrücklich `timeSemantics: 'clock_time'` (`0..86400 s` / `00:00–24:00`),
 * `capability: 'native_only'` und `writePersistence: 'schedule_slot'`.
 *
 * @param options - Parameter für Präfix, Ordner, Label, Slotzahl und Start-ID.
 * @param options.prefix - Schlüssel-Präfix (`'HZ'`, `'WW'` oder `'Zirkulation'`).
 * @param options.domainFolder - Unterordner-Name (`'Heating'`, `'HotWater'` oder `'Circulation'`).
 * @param options.domainLabelEn - Englische Bezeichnung für den Anzeigenamen.
 * @param options.firstLuxId - Erste Luxtronik-Parameter-ID der Sequenz.
 * @param options.slotCount - Anzahl Zeitfenster je Gruppe (`3` für Heizen, `5` für WW/Zirkulation).
 * @param options.requiredMoSo - Markiert die Wochen-Einträge (`MoSo`) optional als Pflicht-Datenpunkte.
 * @param options.visiIndex - Optionaler Sichtbarkeits-Index (CMD 3005).
 * @returns Mapping-Objekt mit allen Start- und Ende-Einträgen.
 */
function buildSlotTimerEntries(options: {
	prefix: TimerScheduleDomain;
	domainFolder: 'Heating' | 'HotWater' | 'Circulation';
	domainLabelEn: 'Heating' | 'Hot water' | 'Circulation';
	firstLuxId: number;
	slotCount: 3 | 5;
	requiredMoSo?: boolean;
	visiIndex?: number;
}): Record<string, StateDefinition> {
	const entries: Record<string, StateDefinition> = {};

	for (const group of TIMER_SLOT_GROUPS) {
		const isMoSo = group.groupKey === 'MoSo';
		const folder = `Settings.07_Tables.${options.domainFolder}.Parameter.${group.folder}`;
		const groupBaseOffset = group.groupIndex * options.slotCount * 2;

		for (let slot = 1; slot <= options.slotCount; slot++) {
			const startLuxId = options.firstLuxId + groupBaseOffset + (slot - 1) * 2;
			const endLuxId = startLuxId + 1;

			const baseDef: Omit<StateDefinition, 'name' | 'luxWriteId'> = {
				folder,
				role: 'text',
				type: 'string',
				isDurationFormat: true,
				timeSemantics: 'clock_time',
				min: 0,
				max: 86400,
				dataSource: 'raw_parameter',
				capability: 'native_only',
				writePersistence: 'schedule_slot',
				write: true,
				...(options.requiredMoSo && isMoSo ? { required: true } : {}),
				...(options.visiIndex !== undefined ? { visiIndex: options.visiIndex } : {}),
			};

			entries[getTimerSlotKey(options.prefix, group.groupKey, slot, 'start')] = {
				...baseDef,
				name: `${options.domainLabelEn} timer start ${slot} (${group.shortLabel})`,
				luxWriteId: String(startLuxId),
			};

			entries[getTimerSlotKey(options.prefix, group.groupKey, slot, 'end')] = {
				...baseDef,
				name: `${options.domainLabelEn} timer end ${slot} (${group.shortLabel})`,
				luxWriteId: String(endLuxId),
			};
		}
	}

	return entries;
}

export const TABLESSETTINGS_MAPPING: Record<string, StateDefinition> = {
	// Timer Tables Selection
	heatingOperationTimerTableSelected: {
		folder: 'Settings.07_Tables',
		name: 'Currently selected heating timer table',
		role: 'level',
		type: 'number',
		write: true,
		min: 0,
		max: 2,
		luxWriteId: '222',
		dataSource: 'raw_parameter',
		capability: 'native_only',
		writePersistence: 'schedule_slot',
		states: {
			en: { 0: 'Week (Mo-Su)', 1: '5+2 (Mo-Fr, Sa-Su)', 2: 'Days (Mo, Tu, ...)' },
			de: { 0: 'Woche (Mo-So)', 1: '5+2 (Mo-Fr, Sa-So)', 2: 'Tage (Mo, Di, ...)' },
		},
	},
	hotWaterCircPumpTimerTableSelected: {
		folder: 'Settings.07_Tables',
		name: 'Currently selected circulation timer table',
		role: 'level',
		type: 'number',
		write: true,
		min: 0,
		max: 2,
		luxWriteId: '506',
		dataSource: 'raw_parameter',
		capability: 'native_only',
		writePersistence: 'schedule_slot',
		states: {
			en: { 0: 'Week (Mo-Su)', 1: '5+2 (Mo-Fr, Sa-Su)', 2: 'Days (Mo, Tu, ...)' },
			de: { 0: 'Woche (Mo-So)', 1: '5+2 (Mo-Fr, Sa-So)', 2: 'Tage (Mo, Di, ...)' },
		},
		required: true,
		visiIndex: 59,
	},
	hotWaterOperationTimerTableSelected: {
		folder: 'Settings.07_Tables',
		name: 'Currently selected hot water timer table',
		role: 'level',
		type: 'number',
		write: true,
		min: 0,
		max: 2,
		luxWriteId: '405',
		dataSource: 'raw_parameter',
		capability: 'native_only',
		writePersistence: 'schedule_slot',
		states: {
			en: { 0: 'Week (Mo-Su)', 1: '5+2 (Mo-Fr, Sa-Su)', 2: 'Days (Mo, Tu, ...)' },
			de: { 0: 'Woche (Mo-So)', 1: '5+2 (Mo-Fr, Sa-So)', 2: 'Tage (Mo, Di, ...)' },
		},
		required: true,
	},

	// =========================================================
	// HEATING TIMERS (3 SLOTS: 223..282)
	// =========================================================
	...buildSlotTimerEntries({
		prefix: 'HZ',
		domainFolder: 'Heating',
		domainLabelEn: 'Heating',
		firstLuxId: 223,
		slotCount: 3,
	}),

	// =========================================================
	// HOT WATER & CIRCULATION TIMERS (5 SLOTS: 406..505 & 507..606)
	// =========================================================
	...buildSlotTimerEntries({
		prefix: 'WW',
		domainFolder: 'HotWater',
		domainLabelEn: 'Hot water',
		firstLuxId: 406,
		slotCount: 5,
		requiredMoSo: true,
	}),
	...buildSlotTimerEntries({
		prefix: 'Zirkulation',
		domainFolder: 'Circulation',
		domainLabelEn: 'Circulation',
		firstLuxId: 507,
		slotCount: 5,
		requiredMoSo: true,
		visiIndex: 59,
	}),
};
