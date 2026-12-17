// This file extends the AdapterConfig type from "@iobroker/types"

/** Zulässiger Roh-Zahlenwert aus der Admin-UI (kann z. B. lokale Komma-Strings enthalten). */
export type RawUiNumber = number | string;

/** Zulässiger Roh-Boolean-Wert aus der Admin-UI oder Legacy-Konfigurationen. */
export type RawUiBoolean = boolean | 'true' | 'false';

/** Unterstützte Betriebsmodi des Adapters. */
export type AdapterOperationMode = 'readonly' | 'native' | 'modbus' | 'simulation';

/** Unterstützte Steuerungsarten der Zirkulationspumpe (ZIP). */
export type ZipControlMode = 'controller' | 'actor' | 'modbus';

/** Prioritätsreihenfolge der PV-Überschusssteuerung. */
export type PvPriorityMode = 'both' | 'ww' | 'hz' | 'hotwater' | 'heating';

/** Zulässige Leistungseinheiten für PV-Fremdsensoren. */
export type PvPowerUnit = 'W' | 'kW';

/** Vorzeichenkonvention für Zweirichtungszähler (Netz / Batterie). */
export type PvSignConvention = 'positive' | 'negative';

/** Datenquellen-Auswahl für COP-Energieberechnungen. */
export type CopEnergySource = 'internal' | 'external';

/** Strompreis-Quelle für die Kostenberechnung. */
export type CopPriceSource = 'fixed' | 'external';

/** Einheit eines externen dynamischen Strompreis-Datenpunkts. */
export type CopPriceUnit = 'eur' | 'ct';

/** Konfiguration eines externen Relais/Aktors für die Zirkulationspumpe (ZIP). */
export interface ActorRelayConfig {
	/** Anzeigename des Aktors */
	name?: string;
	/** Ziel-State-OID des externen Relais (z. B. Shelly / Homematic) */
	zip_external_relay_id: string;
}

/** Konfiguration eines Bewegungsmelders für die bedarfsgesteuerte Zirkulation. */
export interface MotionSensorConfig {
	/** Anzeigename des Bewegungsmelders */
	name: string;
	/** Fremd-OID des Bewegungsmelders */
	oid: string;
}

/** Konfiguration eines Heizkreisverteilers mit optionalem eigenem Vorlauf-/Durchflusssensor. */
export interface HeatingManifoldConfig {
	/** Verteilername (z. B. `EG`, `OG`) */
	name: string;
	/** Fremd-OID des Verteiler-Vorlauftemperatursensors */
	supplyDp?: string;
	/** Optionaler Sensor-Offset in Kelvin */
	offset?: number;
	/** Optionale Fremd-OID eines Verteiler-Durchflusssensors (l/min) */
	flowDp?: string;
}

/** Konfiguration eines einzelnen Heizkreises für den hydraulisch-thermischen Abgleich. */
export interface HeatingCircuitConfig {
	/** Ob der Heizkreis aktiv überwacht wird */
	enabled?: boolean;
	/** Optionaler zugeordneter Verteilername */
	manifold?: string;
	/** Raum- bzw. Heizkreisname */
	name: string;
	/** Fremd-OID des Rücklauftemperatursensors */
	returnDp?: string;
	/** Sensor-Offset in Kelvin */
	offset?: number;
	/** Rohrlänge des Heizkreises in Metern */
	lengthM?: number;
	/** Eingestellter Durchfluss in l/min */
	currentFlowLpm?: number;
	/** Optionale Fremd-OID eines Raumtemperatursensors */
	roomTempDp?: string;
	/** Optionale Raum-Solltemperatur in °C */
	roomTarget?: number;
}

/** Benutzerdefinierter Rohregister-Datenpunkt (`Custom.*`). */
export interface CustomStateConfigEntry {
	/** Ob der benutzerdefinierte Datenpunkt aktiv ist */
	active: boolean;
	/** Numerische Luxtronik-Register-ID (`0..8999`, keine reservierten Kommandos `3000..3005`) */
	luxId?: number | string;
	/** Benutzerdefinierter Klartext-Name */
	name: string;
	/** Datenquelle (`'parameter'` = CMD 3003, `'value'` = CMD 3004) */
	source: 'parameter' | 'value';
	/** Ziel-Datentyp in ioBroker */
	type: 'number' | 'boolean' | 'datetime' | 'string';
	/** Optionaler Umrechnungsfaktor (Zahl, Komma-String oder einfacher Bruch wie `'1/3600'`) */
	factor?: number | string | null;
	/** Optionale physikalische Einheit */
	unit?: string;
}

/**
 * Unnormalisierte Roh-Konfiguration wie sie direkt aus der Admin-UI (`jsonConfig` / `sendTo`)
 * eintreffen kann, bevor Zahlenstrings und Booleans zur Laufzeit normalisiert werden.
 */
export type RawUiAdapterConfig = {
	[K in keyof ioBroker.AdapterConfig]?: ioBroker.AdapterConfig[K] extends number | undefined
		? RawUiNumber
		: ioBroker.AdapterConfig[K] extends boolean | undefined
			? RawUiBoolean
			: ioBroker.AdapterConfig[K];
} & Record<string, unknown>;

// Augment the globally declared type ioBroker.AdapterConfig
declare global {
	namespace ioBroker {
		interface AdapterConfig {
			// =========================================================
			// 1. Verbindung, Betriebsmodus & Grundlagen
			// =========================================================
			/** Hostname oder IP-Adresse der Luxtronik-Wärmepumpe */
			host: string;
			/** Nativer Luxtronik-TCP-Port (Standard: `8889`) */
			port: number;
			/** Abfrageintervall in Sekunden (`10..3600`, Standard: `45`) */
			interval: number;
			/** Aktiver Betriebsmodus (`readonly`, `native`, `modbus`, `simulation`) */
			operation_mode?: AdapterOperationMode | (string & {});
			/** Bevorzugte Anzeigesprache (`'de'` oder `'en'`) */
			language?: 'de' | 'en' | (string & {});
			/** Schaltet erweiterte Register, Faktoren, Timer und Custom-Werte in der Admin-UI frei */
			expert_mode?: boolean;
			/** Blendet nicht unterstützte Parameter anhand CMD 3005 (Visibilities) aus */
			filter_visibility?: boolean;
			/** Blockiert native TCP-Writes auch dann, wenn die Firmware-Version unbekannt ist */
			strict_firmware_check?: boolean;
			/** Maximal zulässiges Alter des CMD-3003-Rohcaches für Read-Before-Write in Sekunden */
			raw_cache_max_age_sec?: number;
			/** Rechnet ZWE-Heizstab-Energie (P1059) in Heizungs- und Gesamtenergie ein */
			include_zwe_in_heating_energy?: boolean;

			// =========================================================
			// 2. Modbus TCP (Legacy 0..23 & V3.9x SHI 10000+)
			// =========================================================
			/** Aktiviert den hybriden Modbus-TCP-Kanal */
			modbus_active?: boolean;
			/** Modbus-TCP-Port (Standard: `502`) */
			modbus_port?: number;
			/** Modbus-Unit-ID (Standard: `1`) */
			modbus_unit_id?: number;
			/** Basis-Backoff für erneute Modbus-Verfügbarkeitsprüfung in ms */
			modbus_recheck_backoff_ms?: number;
			/** Maximaler Backoff für erneute Modbus-Verfügbarkeitsprüfung in ms */
			modbus_max_recheck_backoff_ms?: number;
			/** Maximale Deadline für einzelne Modbus-Operationen in ms */
			modbus_operation_deadline_ms?: number;
			/** Modbus Holding-Register-Synchronisationsflags */
			sync_modbus_holding_0?: boolean;
			sync_modbus_holding_1?: boolean;
			sync_modbus_holding_2?: boolean;
			sync_modbus_holding_5?: boolean;
			sync_modbus_holding_7?: boolean;
			sync_modbus_holding_8?: boolean;
			sync_modbus_holding_15?: boolean;
			sync_modbus_holding_16?: boolean;
			sync_modbus_holding_23?: boolean;
			/** Modbus Coil-Synchronisationsflags */
			sync_modbus_coil_0?: boolean;
			sync_modbus_coil_1?: boolean;
			sync_modbus_coil_2?: boolean;
			sync_modbus_coil_3?: boolean;
			sync_modbus_coil_4?: boolean;
			sync_modbus_coil_5?: boolean;
			sync_modbus_coil_6?: boolean;
			sync_modbus_coil_7?: boolean;
			sync_modbus_coil_8?: boolean;
			sync_modbus_coil_9?: boolean;
			sync_modbus_coil_10?: boolean;
			sync_modbus_coil_11?: boolean;
			sync_modbus_coil_12?: boolean;
			sync_modbus_coil_13?: boolean;

			// =========================================================
			// 3. Leerlauf-Basiswerte, Takt-Optimierung & HUP
			// =========================================================
			/** Setzt im Leerlauf automatisch die konfigurierten Basiswerte */
			idle_defaults_aktiv?: boolean;
			/** Heizkurven-Fußpunkt (°C) */
			fusspunkt?: number;
			/** Heizkurven-Endpunkt (°C) */
			endpunkt?: number;
			/** Basis-Parallelverschiebung Heizen (K) */
			sync_heating_temperature?: number;
			/** Basis-Warmwasser-Solltemperatur (°C) */
			sync_warmwater_target_temperature?: number;
			/** Basis-Warmwasser-Hysterese (K) */
			sync_hotwater_temperature_hysteresis?: number;
			/** Basis-Rücklauf-Hysterese Heizen (K) */
			sync_return_temperature_hysteresis?: number;
			/** Aktiviert die dynamische HUP-Spannungsoptimierung (0–10 V) */
			hup_optimierung_aktiv?: boolean;
			/** Konfigurierbarer Skalierungsfaktor für P0867/P0868 (Standard: `100` -> 0,01 V) */
			hup_voltage_factor?: number;
			/** Mindestintervall zwischen HUP-Nachregelungen in Minuten */
			hup_interval_min?: number;
			/** Untere Zielspreizung für die HUP-Regelung (K) */
			hup_spreizung_min?: number;
			/** Obere Zielspreizung für die HUP-Regelung (K) */
			hup_spreizung_max?: number;
			/** Schrittweite der HUP-Spannungsanpassung (V) */
			hup_voltage_step?: number;
			/** Untergrenze der HUP-Nominalspannung (V) */
			hup_voltage_limit_min?: number;
			/** Obergrenze der HUP-Nominalspannung (V) */
			hup_voltage_limit_max?: number;
			/** HUP-Minimalspannung im Heizbetrieb (V) */
			sync_heating_system_circ_pump_voltage_minimal_heating?: number;
			/** HUP-Nominalspannung im Heizbetrieb (V) */
			sync_heating_system_circ_pump_voltage_nominal_heating?: number;
			/** HUP-Minimalspannung im Warmwasserbetrieb (V) */
			sync_heating_system_circ_pump_voltage_minimal_water?: number;
			/** HUP-Nominalspannung im Warmwasserbetrieb (V) */
			sync_heating_system_circ_pump_voltage_nominal_water?: number;
			/** Aktiviert die automatische Takt-Kopplung / Regelungslogik */
			regelung_aktiv?: boolean;
			/** Aktiviert Heizen direkt nach Warmwasserbereitung */
			Heating_after_warmwater?: boolean;

			// =========================================================
			// 4. Zirkulationspumpe (ZIP) & Bewegungsmelder
			// =========================================================
			/** Aktiviert die erweiterte Zirkulationspumpen-Steuerung */
			zip_optimierung_aktiv?: boolean;
			/** Steuerungsmodus der Zirkulationspumpe (`controller`, `actor`, `modbus`) */
			zip_control_mode?: ZipControlMode | (string & {});
			/** Standard-Laufzeit der Zirkulationspumpe in Sekunden */
			zip_aktiv?: number;
			/** Laufzeit der Zirkulationspumpe bei Warmwasserbereitung in Sekunden */
			zip_aktiv_ww?: number;
			/** Sperrzeit zwischen zwei Bewegungsmelder-Auslösungen in Sekunden */
			zip_last_run_min?: number;
			/** Externe Relais/Aktoren für den `actor`-Modus */
			actors?: ActorRelayConfig[];
			/** Aktiviert die Auslösung der Zirkulation per Bewegungsmelder */
			motion_sensors_aktiv?: boolean;
			/** Konfigurierte Bewegungsmelder */
			motionSensors?: MotionSensorConfig[];
			/**
			 * @deprecated Historisches Flag für Steuerung über Regler-Zeitprogramm;
			 * wird für Bestandsnutzer weiterhin gelesen, maßgeblich ist `zip_control_mode`.
			 */
			zip_lWP_aktiv?: boolean;

			// =========================================================
			// 5. PV-Überschusssteuerung
			// =========================================================
			/** Aktiviert die PV-Überschusssteuerung */
			pv_active?: boolean;
			/** Primärer Netzleistungs- / Einspeisungs-Datenpunkt (Fremd-OID) */
			pv_feed_in_dp?: string;
			/** Einheit des Netz-Datenpunkts (`W` oder `kW`) */
			pv_feed_in_unit?: PvPowerUnit;
			/** Vorzeichenkonvention bei Einspeisung (`positive` oder `negative`) */
			pv_feed_in_sign?: PvSignConvention;
			/** Aktiviert getrennten Netzbezugs-Datenpunkt in der UI */
			pv_grid_separate_import?: boolean;
			/** Optionaler separater Netzbezugs-Datenpunkt (Fremd-OID) */
			pv_grid_import_dp?: string;
			/** Aktiviert Batterie-Berücksichtigung in der PV-Bilanz */
			pv_battery_active?: boolean;
			/** Batterieleistungs- / Ladedatenpunkt (Fremd-OID) */
			pv_battery_dp?: string;
			/** Einheit des Batterie-Datenpunkts (`W` oder `kW`) */
			pv_battery_unit?: PvPowerUnit;
			/** Vorzeichenkonvention beim Batterieladen (`positive` oder `negative`) */
			pv_battery_sign?: PvSignConvention;
			/** Aktiviert getrennten Batterieentladungs-Datenpunkt in der UI */
			pv_battery_separate_discharge?: boolean;
			/** Optionaler separater Batterieentladungs-Datenpunkt (Fremd-OID) */
			pv_battery_discharge_dp?: string;
			/** Aktiviert WP-Eigenverbrauchs-Kompensation */
			pv_wp_power_active?: boolean;
			/** Fremd-OID der aktuellen elektrischen WP-Leistung */
			pv_wp_power_dp?: string;
			/** Einheit des WP-Leistungs-Datenpunkts (`W` oder `kW`) */
			pv_wp_power_unit?: PvPowerUnit;
			/** Optionaler PV-Erzeugungs-Datenpunkt (reine Anzeige im Cockpit) */
			pv_production_dp?: string;
			/** Einheit des PV-Erzeugungs-Datenpunkts (`W` oder `kW`) */
			pv_production_unit?: PvPowerUnit;
			/** Einschaltschwelle für PV-Boost in Watt */
			pv_threshold_start?: number;
			/** Ausschaltschwelle für PV-Boost in Watt */
			pv_threshold_stop?: number;
			/** Einschaltverzögerung in Minuten */
			pv_delay_start?: number;
			/** Ausschaltverzögerung in Minuten */
			pv_delay_stop?: number;
			/** Warmwasser-Sollwertanhebung bei PV-Boost in Kelvin */
			pv_boost_ww?: number;
			/** Heizungs-Parallelverschiebung bei PV-Boost in Kelvin */
			pv_boost_hz?: number;
			/** Priorität (`both`, `ww`, `hz`) */
			pv_priority?: PvPriorityMode | (string & {});
			/** Lässt laufenden Verdichtertakt vor Boost-Ende mind. 10 min auslaufen */
			pv_finish_cycle?: boolean;
			/** Aktiviert Sonnenuntergangs-Cutoff und Nachtsperre */
			pv_sunset_cutoff_active?: boolean;
			/** Puffer vor Sonnenuntergang in Minuten */
			pv_sunset_buffer?: number;
			/** Maximal zulässiges Messwertalter der PV-Sensoren in Sekunden */
			pv_sensor_max_age_sec?: number;

			// =========================================================
			// 6. Effizienz (COP/JAZ) & Energiekosten
			// =========================================================
			/** Aktiviert COP-/JAZ-Berechnung und Live-Effizienz */
			cop_calculation_active?: boolean;
			/** Stromzähler-Quelle (`internal` oder `external`) */
			cop_source_power?: CopEnergySource;
			/** Fremd-OID eines externen Stromzählers (Gesamt kWh) */
			cop_oid_power_total?: string;
			/** Wärmemengenzähler-Quelle (`internal` oder `external`) */
			cop_source_thermal?: CopEnergySource;
			/** Fremd-OID eines externen Wärmemengenzählers (Gesamt kWh) */
			cop_oid_thermal_total?: string;
			/** Aktiviert zeitgewichtete Strom- und Wärmekostenberechnung */
			cop_cost_active?: boolean;
			/** Strompreis-Quelle (`fixed` oder `external`) */
			cop_price_source?: CopPriceSource;
			/** Fester bzw. Fallback-Strompreis in €/kWh */
			cop_price_fixed_eur?: number;
			/** Einheit des externen Preis-Datenpunkts (`eur` oder `ct`) */
			cop_price_unit?: CopPriceUnit;
			/** Fremd-OID des dynamischen Strompreises */
			cop_price_oid?: string;
			/** Bewertet PV-Eigenverbrauch mit entgangener Einspeisevergütung */
			cop_pv_use_feed_in_tariff?: boolean;
			/** Einspeisevergütung in €/kWh */
			cop_pv_feed_in_tariff_eur?: number;

			// =========================================================
			// 7. Heizkreise & Thermischer Abgleich
			// =========================================================
			/** Aktiviert Heizkreis-Überwachung und thermischen Abgleich */
			heating_circuits_enabled?: boolean;
			/** Mindest-Stabilisierungszeit in Minuten vor Snapshot-Aufnahme */
			hc_stabilize_minutes?: number;
			/** Ziel-Spreizung ΔT in Kelvin */
			hc_target_spread?: number;
			/** Standard-Rohrinnendurchmesser in mm (`10`, `12`, `13`, `16`) */
			hc_pipe_inner_diameter_mm?: number;
			/** Manueller Gesamtdurchfluss in l/min (`0` = Summe der Einzelkreise) */
			hc_total_flow_lpm?: number;
			/** Optionale Fremd-OID für Live-Gesamtdurchfluss (l/min) */
			hc_total_flow_dp?: string;
			/** Optionale Heizkreisverteiler */
			heating_manifolds?: HeatingManifoldConfig[];
			/** Konfigurierte Heizkreise */
			heating_circuits?: HeatingCircuitConfig[];

			// =========================================================
			// 8. History, Custom-Datenpunkte, Updates & DTA-Backup
			// =========================================================
			/** Aktiviert automatische History-/InfluxDB-/SQL-Konfiguration */
			history_active?: boolean;
			/** Ziel-History-Instanz (z. B. `influxdb.0`, `sql.0`, `history.0`) */
			history_instance?: string;
			/** Aktivierte Logging-Presets */
			history_presets?: string[];
			/** Benutzerdefinierte Luxtronik-Rohregister-Datenpunkte */
			custom_states?: CustomStateConfigEntry[];
			/** Aktiviert automatische Firmware-Update-Prüfung */
			update_check_active?: boolean;
			/** Cron-Ausdruck für die Firmware-Update-Prüfung */
			update_check_cron?: string;
			/** Meldet verfügbare Firmware-Updates über das Notification Center */
			update_check_notification?: boolean;
			/** Meldet verfügbare Firmware-Updates über Telegram */
			update_check_telegram?: boolean;
			/** Aktiviert automatische DTA-Backups */
			autoBackupActive?: boolean;
			/** Cron-Ausdruck für automatische DTA-Backups */
			autoBackupCron?: string;
			/** Maximale Anzahl aufbewahrter DTA-Backup-Dateien */
			autoBackupMaxFiles?: number;

			// =========================================================
			// 9. Benachrichtigungen (Notification Center & Telegram)
			// =========================================================
			/** Aktiviert ioBroker Notification Center */
			notification_bell?: boolean;
			/** Aktiviert Telegram-Benachrichtigungen */
			telegram_enabled?: boolean;
			/** Konfigurierte Telegram-Instanz (z. B. `telegram.0`) */
			telegram_instance?: string;
			/** Optionaler Telegram-Empfänger (Username oder numerische Chat-ID) */
			telegram_receiver?: string;
			/** Timeout für Telegram-Zustellbestätigungen in ms */
			telegram_timeout_ms?: number;
			/** Timeout für ioBroker-Notification-Center-Aufrufe in ms */
			notification_center_timeout_ms?: number;
			/** Basis-Backoff für Alarm-Wiederholungen in ms */
			notification_retry_base_ms?: number;

			// =========================================================
			// 10. Veraltete / Kompatibilitäts-Schlüssel (Migration vorbehalten)
			// =========================================================
			/** @deprecated Alt-Schlüssel aus früheren Versionen; ersetzt durch `telegram_enabled`. */
			telegram_warnings?: boolean;
			/** @deprecated Alt-Schlüssel der Admin-Auswahl; maßgeblich ist `telegram_instance`. */
			telegram_instance_id?: string;
			/** @deprecated Alt-Schlüssel der Admin-Auswahl; maßgeblich ist `telegram_receiver`. */
			telegram_receiver_id?: string;
			/** @deprecated Alt-Schlüssel der Admin-Auswahl; maßgeblich ist `telegram_receiver`. */
			telegram_receiver_name?: string;
			/** @deprecated Alt-Schlüssel der Admin-Auswahl; rein informativ. */
			telegram_receiver_type?: string;
			/** @deprecated Alt-Schlüssel der Admin-Auswahl; rein informativ. */
			telegram_receiver_isGroup?: boolean;
		}
	}
}

// this is required so the above AdapterConfig is found by TypeScript / type checking
export {};
