/**
 * Legacy-Typdeklarationen für das frühere npm-Paket `luxtronik2` und seine Untermodule.
 *
 * Hinweis: Der produktive native TCP-Zugriff (Port 8889/8888) dieses Adapters läuft eigenständig
 * über `src/rawFunctions.ts`. Diese Deklarationen bleiben bis zum Abschluss eines vollständigen
 * Importinventars (`npm run check`) konservativ erhalten, definieren jedoch konkrete Schnittstellen
 * statt impliziter `any`-Modulwerte.
 */

declare module 'luxtronik2/types' {
	/** Verbindungsoptionen für einen Legacy-Luxtronik2-Client. */
	export interface Luxtronik2Options {
		/** IP-Adresse oder Hostname der Luxtronik-Steuerung */
		host: string;
		/** TCP-Port der Steuerung (Standard: 8889 oder 8888) */
		port?: number;
		/** Optionales Socket-Timeout in Millisekunden */
		timeout?: number;
	}

	/** Strukturierte Antwort eines Legacy-Lesevorgangs. */
	export interface Luxtronik2ReadResult {
		/** Gelesene Parameter-Rohwerte oder zugeordnete Schlüssel-Wert-Paare */
		parameters?: Record<string, unknown>;
		/** Gelesene Berechnungs-/Telemetriewerte */
		values?: Record<string, unknown>;
		/** Optionaler Fehler- oder Statushinweis */
		error?: string;
	}

	/** Callback-Signatur für asynchrone Legacy-Lesevorgänge. */
	export type Luxtronik2ReadCallback = (err: Error | null, data?: Luxtronik2ReadResult) => void;

	/** Callback-Signatur für asynchrone Legacy-Schreibvorgänge. */
	export type Luxtronik2WriteCallback = (err: Error | null, data?: unknown) => void;

	/** Minimale Client-Schnittstelle des Legacy-Moduls `luxtronik2`. */
	export interface Luxtronik2Client {
		/** Liest Rohwerte von der Wärmepumpe */
		read(raw: boolean, callback: Luxtronik2ReadCallback): void;
		/** Schreibt einen einzelnen Parameter an die Wärmepumpe */
		write(parameter: string | number, value: string | number | boolean, callback?: Luxtronik2WriteCallback): void;
		/** Schließt eine eventuell offene Verbindung */
		close?: () => void;
	}
}

declare module 'luxtronik2/utils' {
	/**
	 * Konvertiert einen Rohwert anhand einer optionalen Typ- oder Einheitenangabe.
	 *
	 * @param value - Roher Register- oder Parameterwert.
	 * @param type - Optionaler Zieltyp-Bezeichner.
	 * @returns Konvertierter Wert.
	 */
	export function convertValue(value: unknown, type?: string): unknown;

	/**
	 * Formatiert eine Sekundenzahl als lesbaren Zeitstring.
	 *
	 * @param seconds - Zeitdauer in Sekunden.
	 * @returns Formatierter Zeitstring.
	 */
	export function formatTime(seconds: number): string;
}

declare module 'luxtronik2' {
	import type { Luxtronik2Client, Luxtronik2Options } from 'luxtronik2/types';

	/**
	 * Erstellt eine neue Legacy-Verbindungsinstanz zur Luxtronik-Steuerung.
	 *
	 * @param hostOrOptions - Hostname/IP oder vollständiges Optionsobjekt.
	 * @param port - Optionaler TCP-Port bei Angabe eines Host-Strings.
	 * @returns Instanz des Legacy-Luxtronik2-Clients.
	 */
	export function createConnection(hostOrOptions: string | Luxtronik2Options, port?: number): Luxtronik2Client;

	/** Standardexport des Legacy-Moduls `luxtronik2`. */
	const luxtronik2: {
		/** Erstellt eine neue Legacy-Verbindungsinstanz */
		createConnection: typeof createConnection;
	};

	export default luxtronik2;
}
