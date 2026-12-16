/** Unterstützte Sprachschlüssel für lokalisierte Luxtronik-Codetexte. */
export type SupportedCodeLanguage = 'en' | 'de';

/** Fachlich getrennte Code-Domänen der Luxtronik-Steuerung. */
export type CodeDomain =
	'error' | 'outage' | 'state_line_1' | 'state_line_2' | 'state_line_3' | 'heating_state' | 'hp_type';

/** Typisierte Zuordnungstabelle von numerischem Luxtronik-Code zu Klartext. */
export type CodeDictionary = Readonly<Record<number, string>>;

/**
 * Lokalisierter Code-Katalog mit typisierten Standardsprachen (`en`, `de`)
 * und rückwärtskompatiblem Indexzugriff für dynamische Sprachschlüssel.
 */
export interface LocalizedCodeCatalog {
	/** Englische Referenztexte (Fallback-Sprache) */
	readonly en: CodeDictionary;
	/** Deutsche Übersetzungen */
	readonly de: CodeDictionary;
	/** Optionaler dynamischer Sprachzugriff für bestehende Aufrufer */
	readonly [language: string]: CodeDictionary | undefined;
}

/** Dokumentierte Herkunfts- und Gültigkeitsmetadaten einer Code-Domäne. */
export interface CodeCatalogMetadata {
	/** Fachliche Domäne */
	domain: CodeDomain;
	/** Hersteller-/Community-Quelle der Zuordnungstabelle */
	source: string;
	/** Bekannter Firmware- und Steuerungs-Gültigkeitsbereich */
	firmwareScope: string;
	/** Fachliche Bedeutung von Code 0 in dieser Domäne */
	codeZeroMeaning: string;
}

/** Strukturiertes Ergebnis einer domänenspezifischen Code-Auflösung. */
export interface ResolvedCodeEntry {
	/** Abgefragte Code-Domäne */
	domain: CodeDomain;
	/** Normalisierter numerischer Code oder null bei leerer/ungültiger Eingabe */
	code: number | null;
	/** Sprachunabhängige Identität des Codes (`<domain>:<code|unknown>`) */
	key: string;
	/** Aufgelöster Anzeigetext (bei unbekannten Codes stets inkl. numerischer Kennung) */
	label: string;
	/** Ob der Code im Katalog bekannt ist (oder in `error` explizit Code 0 = kein Fehler entspricht) */
	known: boolean;
	/** Ob die Eingabe leer, fehlend oder keine gültige Ganzzahl war */
	empty: boolean;
	/** Ob der Code in der Domäne explizit „kein Ereignis / leerer Slot“ repräsentiert (z. B. `error` Code 0) */
	isNone: boolean;
	/** Tatsächlich verwendete Ausgabesprache */
	language: SupportedCodeLanguage;
	/** Ob für die angeforderte Sprache auf die englische Referenz zurückgegriffen wurde */
	usedLanguageFallback: boolean;
}

/**
 * Dokumentierte Herkunft und Gültigkeitsbereiche der statischen Luxtronik-Codetabellen.
 * Hinweis: Einzelne OEM-Firmwares (Alpha Innotec, Novelan, Roth, Buderus, Siemens, Nibe, Wolf)
 * können erweiterte oder gerätespezifische Codes liefern, die über `resolveCode()` verlustfrei
 * mit ihrer numerischen Kennung erhalten bleiben.
 */
export const CODE_CATALOG_META: Readonly<Record<CodeDomain, CodeCatalogMetadata>> = {
	error: {
		domain: 'error',
		source: 'ait-deutschland Luxtronik 2.x/3.x Fehlercode-Referenz & Community-Protokolldokumentation',
		firmwareScope: 'Luxtronik 2.x / 3.x (CMD 3004 Fehlerspeicher-Codes 701–793)',
		codeZeroMeaning: 'Kein Fehler / leerer Fehlerspeicher-Eintrag',
	},
	outage: {
		domain: 'outage',
		source: 'ait-deutschland Luxtronik 2.x/3.x Abschaltgründe & Community-Protokolldokumentation',
		firmwareScope: 'Luxtronik 2.x / 3.x (CMD 3004 Abschalt-Codes 0–31)',
		codeZeroMeaning: 'Wärmepumpen-Störung (echter Störungs-Abschaltgrund)',
	},
	state_line_1: {
		domain: 'state_line_1',
		source: 'ait-deutschland Luxtronik 2.x/3.x Statusanzeige Zeile 1 (ID_WEB_WP_BZ_akt / Hauptzustand)',
		firmwareScope: 'Luxtronik 2.x / 3.x (CMD 3004 Index 117)',
		codeZeroMeaning: 'Wärmepumpe läuft',
	},
	state_line_2: {
		domain: 'state_line_2',
		source: 'ait-deutschland Luxtronik 2.x/3.x Statusanzeige Zeile 2 (Zeitbezug)',
		firmwareScope: 'Luxtronik 2.x / 3.x (CMD 3004 Index 118)',
		codeZeroMeaning: 'seit',
	},
	state_line_3: {
		domain: 'state_line_3',
		source: 'ait-deutschland Luxtronik 2.x/3.x Statusanzeige Zeile 3 (Detail-Betriebsart)',
		firmwareScope: 'Luxtronik 2.x / 3.x (CMD 3004 Index 119)',
		codeZeroMeaning: 'Heizbetrieb',
	},
	heating_state: {
		domain: 'heating_state',
		source: 'ait-deutschland Luxtronik 2.x/3.x Heizkreis-Betriebsstatus',
		firmwareScope: 'Luxtronik 2.x / 3.x (CMD 3004 Heizungsstatus 0–4)',
		codeZeroMeaning: 'Abgesenkt (Reduced)',
	},
	hp_type: {
		domain: 'hp_type',
		source: 'ait-deutschland / Bouni / Community-Liste der Luxtronik-Wärmepumpentypen',
		firmwareScope: 'Luxtronik 1.x / 2.x / 3.x (CMD 3004 Gerätetyp-ID 0–80)',
		codeZeroMeaning: 'Gerätetyp ERC',
	},
};

/**
 * Lokalisierte Zuordnung der Luxtronik-Fehlercodes (Domäne `error`, CMD 3004 Fehlerspeicher).
 * Code `0` bedeutet in dieser Domäne „kein Fehler“ und wird bewusst nicht als Störung geführt.
 */
export const ERROR_CODES: LocalizedCodeCatalog = {
	en: {
		701: 'Low pressure fault - Please call installer',
		702: 'Low pressure lock - Auto RESET',
		703: 'Frost protection - Please call installer',
		704: 'Hot gas fault - Reset in hh:mm',
		705: 'Motor protection VEN - Please call installer',
		706: 'Motor protection BSUP - Please call installer',
		707: 'Coding WP - Please call installer',
		708: 'Sensor return - Please call installer',
		709: 'Sensor supply - Please call installer',
		710: 'Sensor hot gas - Please call installer',
		711: 'Sensor outside temp. - Please call installer',
		712: 'Sensor hot water - Please call installer',
		713: 'Sensor heat source in - Please call installer',
		714: 'Hot gas HW - Reset in hh:mm',
		715: 'High pressure switch-off - Auto RESET',
		716: 'High pressure fault - Please call installer',
		717: 'Flow heat source - Please call installer',
		718: 'Max. outside temp. - Auto RESET',
		719: 'Min. outside temp. - Auto RESET',
		720: 'Heat source temp. - Auto RESET in hh:mm',
		721: 'Low pressure switch-off - Auto RESET',
		722: 'Temp. diff. heating water - Please call installer',
		723: 'Temp. diff. hot water - Please call installer',
		724: 'Temp. diff. defrost - Please call installer',
		725: 'System fault HW - Please call installer',
		726: 'Sensor mixing circuit 1 - Please call installer',
		727: 'Brine pressure - Please call installer',
		728: 'Sensor heat source out - Please call installer',
		729: 'Rotary field fault - Please call installer',
		730: 'Power heating out - Please call installer',
		732: 'Cooling fault - Please call installer',
		733: 'Anode fault - Please call installer',
		734: 'Anode fault - Please call installer',
		735: 'Sensor ext. energy source - Please call installer',
		736: 'Sensor solar collector - Please call installer',
		737: 'Sensor solar buffer - Please call installer',
		738: 'Sensor mixing circuit 2 - Please call installer',
		750: 'Sensor ext. return - Please call installer',
		751: 'Phase monitor fault',
		752: 'Phase monitor / Flow fault',
		755: 'Connection to slave lost - Please call installer',
		756: 'Connection to master lost - Please call installer',
		757: 'LP fault HW device',
		758: 'Defrost fault',
		759: 'TDI message',
		760: 'Defrost fault',
		761: 'LIN connection interrupted',
		762: 'Sensor suction compressor',
		763: 'Sensor suction evaporator',
		764: 'Sensor compressor heating',
		765: 'Overheating',
		766: 'Operating limits compressor',
		767: 'STB electrical heater',
		770: 'Low overheating',
		771: 'High overheating',
		776: 'Operating limits compressor',
		777: 'Expansion valve',
		778: 'Sensor low pressure',
		779: 'Sensor high pressure',
		780: 'Sensor EVI',
		781: 'Sensor liquid, before Ex-valve',
		782: 'Sensor EVI suction gas',
		783: 'Communication SEC-Inverter',
		784: 'VSS locked',
		785: 'SEC-Board defective',
		786: 'Communication SEC-Inverter',
		787: 'Compressor alarm',
		788: 'Severe inverter fault',
		789: 'LIN/Coding missing',
		790: 'Severe inverter fault',
		791: 'ModBus connection lost',
		792: 'LIN connection interrupted',
		793: 'Severe inverter fault',
		[-1]: 'Unknown error',
	},
	de: {
		701: 'Niederdruckstörung - Bitte Installateur rufen',
		702: 'Niederdrucksperre - Auto RESET',
		703: 'Frostschutz - Bitte Installateur rufen',
		704: 'Heißgasstörung - Reset in hh:mm',
		705: 'Motorschutz VEN - Bitte Installateur rufen',
		706: 'Motorschutz BSUP - Bitte Installateur rufen',
		707: 'Codierung WP - Bitte Installateur rufen',
		708: 'Fühler Rücklauf - Bitte Installateur rufen',
		709: 'Fühler Vorlauf - Bitte Installateur rufen',
		710: 'Fühler Heißgas - Bitte Installateur rufen',
		711: 'Fühler Außentemperatur - Bitte Installateur rufen',
		712: 'Fühler Warmwasser - Bitte Installateur rufen',
		713: 'Fühler Wärmequelle Ein - Bitte Installateur rufen',
		714: 'Heißgas WW - Reset in hh:mm',
		715: 'Hochdruckabschaltung - Auto RESET',
		716: 'Hochdruckstörung - Bitte Installateur rufen',
		717: 'Durchfluss Wärmequelle - Bitte Installateur rufen',
		718: 'Max. Außentemperatur - Auto RESET',
		719: 'Min. Außentemperatur - Auto RESET',
		720: 'Wärmequellentemperatur - Auto RESET in hh:mm',
		721: 'Niederdruckabschaltung - Auto RESET',
		722: 'Temp.-Diff. Heizwasser - Bitte Installateur rufen',
		723: 'Temp.-Diff. Warmwasser - Bitte Installateur rufen',
		724: 'Temp.-Diff. Abtauen - Bitte Installateur rufen',
		725: 'Anlagenstörung WW - Bitte Installateur rufen',
		726: 'Fühler Mischkreis 1 - Bitte Installateur rufen',
		727: 'Soledruck - Bitte Installateur rufen',
		728: 'Fühler Wärmequelle Aus - Bitte Installateur rufen',
		729: 'Drehfeldfehler - Bitte Installateur rufen',
		730: 'Leistung Heizen Aus - Bitte Installateur rufen',
		732: 'Kühlungsstörung - Bitte Installateur rufen',
		733: 'Anodenstörung - Bitte Installateur rufen',
		734: 'Anodenstörung - Bitte Installateur rufen',
		735: 'Fühler ext. Energiequelle - Bitte Installateur rufen',
		736: 'Fühler Solarkollektor - Bitte Installateur rufen',
		737: 'Fühler Solarspeicher - Bitte Installateur rufen',
		738: 'Fühler Mischkreis 2 - Bitte Installateur rufen',
		750: 'Fühler ext. Rücklauf - Bitte Installateur rufen',
		751: 'Phasenüberwachungsfehler',
		752: 'Phasenüberwachung / Durchflussfehler',
		755: 'Verbindung zu Slave verloren - Bitte Installateur rufen',
		756: 'Verbindung zu Master verloren - Bitte Installateur rufen',
		757: 'ND-Störung WW-Gerät',
		758: 'Abtaustörung',
		759: 'TDI-Meldung',
		760: 'Abtaustörung',
		761: 'LIN-Verbindung unterbrochen',
		762: 'Fühler Sauggas Verdichter',
		763: 'Fühler Sauggas Verdampfer',
		764: 'Fühler Verdichterheizung',
		765: 'Überhitzung',
		766: 'Einsatzgrenzen Verdichter',
		767: 'STB Elektroheizstab',
		770: 'Niedrige Überhitzung',
		771: 'Hohe Überhitzung',
		776: 'Einsatzgrenzen Verdichter',
		777: 'Expansionsventil',
		778: 'Fühler Niederdruck',
		779: 'Fühler Hochdruck',
		780: 'Fühler EVI',
		781: 'Fühler flüssig, vor Ex-Ventil',
		782: 'Fühler EVI-Sauggas',
		783: 'Kommunikation SEC-Inverter',
		784: 'VSS gesperrt',
		785: 'SEC-Board defekt',
		786: 'Kommunikation SEC-Inverter',
		787: 'Verdichteralarm',
		788: 'Schwerer Inverterfehler',
		789: 'LIN/Codierung fehlt',
		790: 'Schwerer Inverterfehler',
		791: 'ModBus-Verbindung verloren',
		792: 'LIN-Verbindung unterbrochen',
		793: 'Schwerer Inverterfehler',
		[-1]: 'Unbekannter Fehler',
	},
};

/**
 * Lokalisierte Zuordnung der Luxtronik-Abschaltgründe (Domäne `outage`, CMD 3004 Abschaltspeicher).
 * Code `0` ist hier ein aktiver Störungs-Abschaltgrund („Wärmepumpen-Störung“).
 */
export const OUTAGE_CODES: LocalizedCodeCatalog = {
	en: {
		[-1]: 'Unknown outage',
		0: 'Heat pump fault',
		1: 'System fault',
		2: 'Operating mode second heat generator',
		3: 'Utility block',
		4: 'Reset',
		5: 'Defrosting (air/water devices only)',
		6: 'Temperature operating limit max',
		7: 'Temperature operating limit min',
		8: 'Lower operating limit',
		9: 'No demand',
		10: 'External energy source',
		11: 'Low flow rate',
		12: 'Low pressure pause',
		13: 'Superheating pause',
		14: 'Inverter pause',
		15: 'Desuperheater pause',
		16: 'Operation mode switchover',
		17: 'Other shutdown',
		18: 'Min. flow cooling',
		19: 'PV max',
		20: 'Hot gas pause',
		21: 'Overheating hot gas pause',
		22: 'No demand (alt)',
		23: 'Min. heat source out cooling',
		24: 'Limit power consumption (LPC)',
		25: 'Restart',
		26: 'Max. return temperature increase',
		27: 'Max. flow temperature',
		28: 'Undefined (28)',
		29: 'Undefined (29)',
		30: 'Undefined (30)',
		31: 'Undefined (31)',
	},
	de: {
		[-1]: 'Unbekannte Abschaltung',
		0: 'Wärmepumpen-Störung',
		1: 'Anlagenstörung',
		2: 'Betriebsart Zweiter Wärmeerzeuger',
		3: 'EVU-Sperre',
		4: 'Reset',
		5: 'Abtauen (nur Luft/Wasser)',
		6: 'Temperatur Einsatzgrenze Max',
		7: 'Temperatur Einsatzgrenze Min',
		8: 'Untere Einsatzgrenze',
		9: 'Kein Bedarf',
		10: 'Externe Energiequelle',
		11: 'Geringer Durchfluss',
		12: 'Niederdruckpause',
		13: 'Überhitzungspause',
		14: 'Inverterpause',
		15: 'Enthitzerpause',
		16: 'Umschaltung Betriebsart',
		17: 'Sonstige Abschaltung',
		18: 'Min. Durchfluss Kühlung',
		19: 'PV Max',
		20: 'Heißgaspause',
		21: 'Überhitzung Heißgaspause',
		22: 'Kein Bedarf',
		23: 'Min. Wärmequellen-Austritt Kühlung',
		24: 'Leistungsbegrenzung (LPC)',
		25: 'Neustart',
		26: 'Max. Rücklaufanstieg',
		27: 'Max. Vorlauftemperatur',
		28: 'Undefiniert (28)',
		29: 'Undefiniert (29)',
		30: 'Undefiniert (30)',
		31: 'Undefiniert (31)',
	},
};

// ==========================================
// TRANSLATED STATE STRINGS (i18n)
// ==========================================

/** Lokalisierte Hauptstatus-Texte für Zeile 1 der Luxtronik-Anzeige (Domäne `state_line_1`). */
export const STATE_LINE_1: LocalizedCodeCatalog = {
	en: {
		0: 'Heat pump running',
		1: 'Heat pump idle',
		2: 'Heat pump coming',
		3: 'Error code',
		4: 'Defrosting',
		5: 'Waiting for LIN connection',
		7: 'Compressor heating up',
		8: 'Pump pre-run',
	},
	de: {
		0: 'Wärmepumpe läuft',
		1: 'Wärmepumpe steht',
		2: 'Wärmepumpe kommt',
		3: 'Fehlercode',
		4: 'Abtauen',
		5: 'Warte auf LIN-Verbindung',
		7: 'Verdichter heizt',
		8: 'Vorlauf Pumpe',
	},
};

/** Lokalisierte Zeitbezugs-Texte für Zeile 2 der Luxtronik-Anzeige (Domäne `state_line_2`). */
export const STATE_LINE_2: LocalizedCodeCatalog = {
	en: { 0: 'since', 1: 'in' },
	de: { 0: 'seit', 1: 'in' },
};

/** Lokalisierte Detail-Betriebsarten für Zeile 3 der Luxtronik-Anzeige (Domäne `state_line_3`). */
export const STATE_LINE_3: LocalizedCodeCatalog = {
	en: {
		0: 'Heating operation',
		1: 'No demand',
		2: 'Grid switch-on delay',
		3: 'Cycle lock',
		4: 'Lock time',
		5: 'Hot water',
		6: 'Info heating out program',
		7: 'Defrosting',
		8: 'Pump pre-run',
		9: 'Thermal disinfection',
		10: 'Cooling operation',
		12: 'Swimming pool / Photovoltaics',
		13: 'Heating ext. energy source',
		14: 'Hot water ext. energy source',
		16: 'Flow monitoring',
		17: 'Second heat generator 1 operation',
	},
	de: {
		0: 'Heizbetrieb',
		1: 'Kein Bedarf',
		2: 'Netz-Einschaltverzögerung',
		3: 'Schaltspielsperre',
		4: 'Sperrzeit',
		5: 'Warmwasser',
		6: 'Info Estrichtrocknung',
		7: 'Abtauen',
		8: 'Vorlauf Pumpe',
		9: 'Thermische Desinfektion',
		10: 'Kühlbetrieb',
		12: 'Schwimmbad / PV',
		13: 'Heizen ext. Quelle',
		14: 'Warmwasser ext. Quelle',
		16: 'Durchflussüberwachung',
		17: 'Zweiter Erzeuger 1',
	},
};

/** Lokalisierte Heizungs-Betriebsstatus-Texte (Domäne `heating_state`). */
export const STATE_HEATING: LocalizedCodeCatalog = {
	en: { 0: 'Reduced', 1: 'Normal', 2: 'Heating limit', 3: 'Off', 4: 'Frost protection' },
	de: { 0: 'Abgesenkt', 1: 'Normal', 2: 'Heizgrenze', 3: 'Aus', 4: 'Frostschutz' },
};

/** Sprachunabhängige Modellbezeichnungen der Luxtronik-Wärmepumpentypen (Domäne `hp_type`). */
export const HP_TYPES: CodeDictionary = {
	0: 'ERC',
	1: 'SW1',
	2: 'SW2',
	3: 'WW1',
	4: 'WW2',
	5: 'L1I',
	6: 'L2I',
	7: 'L1A',
	8: 'L2A',
	9: 'KSW',
	10: 'KLW',
	11: 'SWC',
	12: 'LWC',
	13: 'L2G',
	14: 'WZS',
	15: 'L1I407',
	16: 'L2I407',
	17: 'L1A407',
	18: 'L2A407',
	19: 'L2G407',
	20: 'LWC407',
	21: 'L1AREV',
	22: 'L2AREV',
	23: 'WWC1',
	24: 'WWC2',
	25: 'L2G404',
	26: 'WZW',
	27: 'L1S',
	28: 'L1H',
	29: 'L2H',
	30: 'WZWD',
	31: 'ERC',
	40: 'WWB_20',
	41: 'LD5',
	42: 'LD7',
	43: 'SW 37_45',
	44: 'SW 58_69',
	45: 'SW 29_56',
	46: 'LD5 (230V)',
	47: 'LD7 (230 V)',
	48: 'LD9',
	49: 'LD5 REV',
	50: 'LD7 REV',
	51: 'LD5 REV 230V',
	52: 'LD7 REV 230V',
	53: 'LD9 REV 230V',
	54: 'SW 291',
	55: 'LW SEC',
	56: 'HMD 2',
	57: 'MSW 4',
	58: 'MSW 6',
	59: 'MSW 8',
	60: 'MSW 10',
	61: 'MSW 12',
	62: 'MSW 14',
	63: 'MSW 17',
	64: 'MSW 19',
	65: 'MSW 23',
	66: 'MSW 26',
	67: 'MSW 30',
	68: 'MSW 4S',
	69: 'MSW 6S',
	70: 'MSW 8S',
	71: 'MSW 10S',
	72: 'MSW 13S',
	73: 'MSW 16S',
	74: 'MSW2-6S',
	75: 'MSW4-16',
	76: 'LD2AG',
	77: 'LWD90V',
	78: 'MSW3-12',
	79: 'MSW3-12S',
	80: 'MSW2-9S',
	[-1]: 'Unknown type',
};

const STRICT_INT_REGEX = /^[+-]?\d+$/;

const LOCALIZED_CATALOGS: Readonly<Record<Exclude<CodeDomain, 'hp_type'>, LocalizedCodeCatalog>> = {
	error: ERROR_CODES,
	outage: OUTAGE_CODES,
	state_line_1: STATE_LINE_1,
	state_line_2: STATE_LINE_2,
	state_line_3: STATE_LINE_3,
	heating_state: STATE_HEATING,
};

const UNKNOWN_DOMAIN_LABELS: Readonly<Record<CodeDomain, Readonly<Record<SupportedCodeLanguage, string>>>> = {
	error: { en: 'Unknown error', de: 'Unbekannter Fehler' },
	outage: { en: 'Unknown outage', de: 'Unbekannte Abschaltung' },
	state_line_1: { en: 'Unknown operating state', de: 'Unbekannter Betriebszustand' },
	state_line_2: { en: 'Unknown state qualifier', de: 'Unbekannter Zeitbezug' },
	state_line_3: { en: 'Unknown operating mode', de: 'Unbekannte Betriebsart' },
	heating_state: { en: 'Unknown heating state', de: 'Unbekannter Heizstatus' },
	hp_type: { en: 'Unknown heat pump type', de: 'Unbekannter Wärmepumpentyp' },
};

const NO_ERROR_LABEL: Readonly<Record<SupportedCodeLanguage, string>> = {
	en: 'No error',
	de: 'Kein Fehler',
};

/**
 * Normalisiert eine Sprachangabe auf eine unterstützte Katalogsprache (`'de'` oder `'en'`).
 * Unbekannte oder fehlende Sprachangaben fallen bewusst auf `'en'` zurück.
 *
 * @param language - Rohe Sprachangabe (z. B. `'de'`, `'de-DE'`, `'en'`, `undefined`).
 * @returns Normalisierte Sprache (`'de'` oder `'en'`).
 */
export function normalizeCodeLanguage(language?: unknown): SupportedCodeLanguage {
	if (typeof language === 'string') {
		const lower = language.trim().toLowerCase();
		if (lower === 'de' || lower.startsWith('de-') || lower.startsWith('de_')) {
			return 'de';
		}
	}
	return 'en';
}

/**
 * Parst einen rohen Code-Wert strikt in eine endliche Ganzzahl oder liefert null bei leeren/ungültigen Eingaben.
 *
 * @param rawCode - Roher Code-Wert (Zahl oder Ganzzahl-String).
 * @returns Gültige Ganzzahl oder null.
 */
function parseStrictCodeInt(rawCode: unknown): number | null {
	if (typeof rawCode === 'number') {
		return Number.isInteger(rawCode) ? rawCode : null;
	}
	if (typeof rawCode === 'string') {
		const trimmed = rawCode.trim();
		if (!trimmed || !STRICT_INT_REGEX.test(trimmed)) {
			return null;
		}
		const parsed = Number(trimmed);
		return Number.isSafeInteger(parsed) ? parsed : null;
	}
	return null;
}

/**
 * Prüft einen Katalog-Eintrag ohne Prototype-Lookup.
 *
 * @param dict - Zu durchsuchendes Code-Wörterbuch.
 * @param code - Numerischer Code.
 * @returns Gefundener Klartext oder undefined.
 */
function lookupOwnCode(dict: CodeDictionary | undefined, code: number): string | undefined {
	if (!dict || !Object.prototype.hasOwnProperty.call(dict, code)) {
		return undefined;
	}
	const val = dict[code];
	return typeof val === 'string' && val.length > 0 ? val : undefined;
}

/**
 * Erzeugt eine sprachunabhängige Ereignis- bzw. Code-Identität (`<domain>:<code|unknown>[:<timestamp>]`).
 * Ein Sprachwechsel zwischen Deutsch und Englisch verändert diese Identität niemals.
 *
 * @param domain - Fachliche Code-Domäne (`error`, `outage`, `state_line_3` usw.).
 * @param rawCode - Roher numerischer oder stringbasierter Code.
 * @param timestamp - Optionaler Unix-Zeitstempel des Ereignisses.
 * @returns Deterministische, sprachunabhängige Identität.
 */
export function buildCodeEventKey(domain: CodeDomain, rawCode: unknown, timestamp?: number | null): string {
	const code = parseStrictCodeInt(rawCode);
	const base = `${domain}:${code !== null ? code : 'unknown'}`;
	if (typeof timestamp === 'number' && Number.isFinite(timestamp) && timestamp > 0) {
		return `${base}:${Math.trunc(timestamp)}`;
	}
	return base;
}

/**
 * Löst einen Luxtronik-Code strikt innerhalb seiner fachlichen Domäne auf.
 * - Trennt Fehlercodes, Abschaltgründe, Betriebsarten und Gerätetypen sauber voneinander.
 * - Bildet leere oder unbekannte Codes niemals auf einen scheinbar bekannten Normalzustand ab.
 * - Hängt bei unbekannten numerischen Codes stets die numerische Kennung an (z. B. `Unbekannter Fehler (999)`).
 * - Behandelt Code `0` domänenspezifisch (z. B. `error:0` = kein Fehler vs. `outage:0` = Wärmepumpen-Störung).
 *
 * @param domain - Fachliche Code-Domäne.
 * @param rawCode - Roher Code-Wert aus der Steuerung oder dem State.
 * @param language - Gewünschte Zielsprache (`'de'` oder `'en'`, Fallback `'en'`).
 * @returns Strukturiertes Auflösungsergebnis inkl. sprachunabhängigem `key` und Fallback-Kennzeichnung.
 */
export function resolveCode(domain: CodeDomain, rawCode: unknown, language?: unknown): ResolvedCodeEntry {
	const requestedLang = normalizeCodeLanguage(language);
	const code = parseStrictCodeInt(rawCode);
	const key = buildCodeEventKey(domain, code);
	const unknownPrefix = UNKNOWN_DOMAIN_LABELS[domain][requestedLang];

	if (code === null) {
		return {
			domain,
			code: null,
			key,
			label: unknownPrefix,
			known: false,
			empty: true,
			isNone: false,
			language: requestedLang,
			usedLanguageFallback: false,
		};
	}

	// Domänenspezifische Behandlung von Code 0 im Fehlerspeicher (kein aktiver Fehler)
	if (domain === 'error' && code === 0) {
		return {
			domain,
			code: 0,
			key,
			label: NO_ERROR_LABEL[requestedLang],
			known: true,
			empty: false,
			isNone: true,
			language: requestedLang,
			usedLanguageFallback: false,
		};
	}

	// -1 ist in Luxtronik-Tabellen der explizite Sentinel für „unbekannt“
	if (code === -1) {
		return {
			domain,
			code: -1,
			key,
			label: `${unknownPrefix} (-1)`,
			known: false,
			empty: false,
			isNone: false,
			language: requestedLang,
			usedLanguageFallback: false,
		};
	}

	if (domain === 'hp_type') {
		const hit = lookupOwnCode(HP_TYPES, code);
		if (hit !== undefined) {
			return {
				domain,
				code,
				key,
				label: hit,
				known: true,
				empty: false,
				isNone: false,
				language: requestedLang,
				usedLanguageFallback: false,
			};
		}
		return {
			domain,
			code,
			key,
			label: `${unknownPrefix} (${code})`,
			known: false,
			empty: false,
			isNone: false,
			language: requestedLang,
			usedLanguageFallback: false,
		};
	}

	const catalog = LOCALIZED_CATALOGS[domain];
	const localizedHit = lookupOwnCode(catalog[requestedLang], code);
	if (localizedHit !== undefined) {
		return {
			domain,
			code,
			key,
			label: localizedHit,
			known: true,
			empty: false,
			isNone: false,
			language: requestedLang,
			usedLanguageFallback: false,
		};
	}

	// Bewusster Sprach-Fallback auf Englisch, falls ein Schlüssel nur in der Referenzsprache gepflegt ist
	if (requestedLang !== 'en') {
		const englishFallback = lookupOwnCode(catalog.en, code);
		if (englishFallback !== undefined) {
			return {
				domain,
				code,
				key,
				label: englishFallback,
				known: true,
				empty: false,
				isNone: false,
				language: 'en',
				usedLanguageFallback: true,
			};
		}
	}

	return {
		domain,
		code,
		key,
		label: `${unknownPrefix} (${code})`,
		known: false,
		empty: false,
		isNone: false,
		language: requestedLang,
		usedLanguageFallback: false,
	};
}

/**
 * Liefert direkt den lokalisierten Anzeigetext für einen Code innerhalb einer Domäne.
 *
 * @param domain - Fachliche Code-Domäne.
 * @param rawCode - Roher Code-Wert.
 * @param language - Zielsprache (`'de'` oder `'en'`, Fallback `'en'`).
 * @returns Lokalisierter Klartext (bei unbekannten Codes inkl. numerischer Kennung).
 */
export function getCodeLabel(domain: CodeDomain, rawCode: unknown, language?: unknown): string {
	return resolveCode(domain, rawCode, language).label;
}

/**
 * Liefert den lokalisierten Klartext für einen Luxtronik-Fehlercode (Domäne `error`).
 *
 * @param rawCode - Roher Fehlercode.
 * @param language - Zielsprache (`'de'` oder `'en'`, Fallback `'en'`).
 * @returns Lokalisierter Fehlertext.
 */
export function getErrorCodeLabel(rawCode: unknown, language?: unknown): string {
	return resolveCode('error', rawCode, language).label;
}

/**
 * Liefert den lokalisierten Klartext für einen Luxtronik-Abschaltgrund (Domäne `outage`).
 *
 * @param rawCode - Roher Abschaltcode.
 * @param language - Zielsprache (`'de'` oder `'en'`, Fallback `'en'`).
 * @returns Lokalisierter Abschalttext.
 */
export function getOutageCodeLabel(rawCode: unknown, language?: unknown): string {
	return resolveCode('outage', rawCode, language).label;
}

/**
 * Liefert den lokalisierten Klartext für eine Luxtronik-Statuszeile bzw. Betriebsart.
 *
 * @param line - Statuszeilen-Domäne (`'state_line_1'`, `'state_line_2'`, `'state_line_3'` oder `'heating_state'`).
 * @param rawCode - Roher Statuscode.
 * @param language - Zielsprache (`'de'` oder `'en'`, Fallback `'en'`).
 * @returns Lokalisierter Statustext.
 */
export function getOperatingStateLabel(
	line: 'state_line_1' | 'state_line_2' | 'state_line_3' | 'heating_state',
	rawCode: unknown,
	language?: unknown,
): string {
	return resolveCode(line, rawCode, language).label;
}

/**
 * Liefert die Modellbezeichnung für einen Luxtronik-Wärmepumpentyp (Domäne `hp_type`).
 *
 * @param rawCode - Roher Gerätetyp-Code.
 * @param language - Zielsprache für die Unbekannt-Kennzeichnung (`'de'` oder `'en'`).
 * @returns Modellbezeichnung oder `Unknown heat pump type (<code>)` / `Unbekannter Wärmepumpentyp (<code>)`.
 */
export function getHeatPumpTypeLabel(rawCode: unknown, language?: unknown): string {
	return resolveCode('hp_type', rawCode, language).label;
}
