import type { AdapterInstance } from '@iobroker/adapter-core';

/**
 * Extrahiert typsicher einen endlichen numerischen Wert aus einem ioBroker-State.
 *
 * @param state Der abgerufene ioBroker-State.
 * @param fallback Der Fallback-Wert, falls der State ungültig oder keine endliche Zahl ist (Standard: 0).
 * @returns Die ausgelesene Zahl oder der Fallback-Wert.
 */
export function getNumber(state: ioBroker.State | null | undefined, fallback = 0): number {
	if (typeof state?.val === 'number') {
		return Number.isFinite(state.val) ? state.val : fallback;
	}
	if (typeof state?.val === 'string') {
		const trimmed = state.val.trim().replace(',', '.');
		if (trimmed !== '') {
			const parsed = Number(trimmed);
			return Number.isFinite(parsed) ? parsed : fallback;
		}
	}
	return fallback;
}

/**
 * Erzeugt eine asynchrone Pause (Delay) unter Berücksichtigung des ioBroker Timeouts.
 * Löst sofort auf, falls der Adapter bereits im Shutdown ist (`setTimeout` liefert `undefined`).
 *
 * @param adapter Die Instanz des ioBroker-Adapters.
 * @param ms Die Wartezeit in Millisekunden.
 * @returns Ein Promise, das nach Ablauf der Zeit aufgelöst wird.
 */
export function delay(adapter: AdapterInstance, ms: number): Promise<void> {
	return new Promise(resolve => {
		const handle = adapter.setTimeout(() => resolve(), ms);
		if (handle === undefined) {
			resolve();
		}
	});
}
