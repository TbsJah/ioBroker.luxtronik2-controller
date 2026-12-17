/**
 * <luxtronik-diagnostics-feed>
 * V2-Service-, Datenqualitäts- & Diagnose-Feed für `@iobroker/web-components`.
 * Unterscheidet fehlende Historie strikt von bestätigtem leerem Fehlerspeicher (W03/W06),
 * sperrt Fehler-Resets ohne bestätigten Modbus-Kanal (B01), zeigt System-/Qualitätsstatus
 * sowie filterbare Fehler-, Abschalt- und Entscheidungsverläufe mit eindeutiger Zeitzone.
 */
import { LUX_DESIGN_STYLES, LuxtronikBaseCard, luxAgeText, luxBadge, luxFmt, luxIcon } from './luxtronik-base.js';

const DECISION_OUTCOME_META = {
	applied: { label: 'Angewendet', cls: 'type-applied', quality: 'confirmed' },
	simulated: { label: 'Simulation', cls: 'type-simulated', quality: 'estimated' },
	blocked: { label: 'Verhindert', cls: 'type-outage', quality: 'pending' },
	skipped: { label: 'Übersprungen', cls: 'type-outage', quality: 'pending' },
	error: { label: 'Fehler', cls: 'type-error', quality: 'error' },
};

const TIME_KEYS = new Set(['date', 'time', 'timestamp', 'datum', 'zeit', 'ts']);
const CODE_KEYS = new Set(['code', 'id', 'nr', 'number', 'errorcode']);

class LuxtronikDiagnosticsFeed extends LuxtronikBaseCard {
	static get defaultAccent() {
		return 'slate';
	}

	static get stateMap() {
		return {
			connected: 'info.connection',
			lastUpdate: 'info.lastUpdate',
			errors: 'Information.06_ErrorLog.Fehlerspeicher',
			outages: 'Information.07_Outages.Abschaltungen',
			decisions: 'Information.08_OperatingState.decision_log_json',
			hpType: 'Information.12_SystemInfo.heatpump_type',
			firmware: 'Information.12_SystemInfo.firmware',
			fwAvailable: 'Information.12_SystemInfo.firmware_available',
			fwUpdate: 'Information.12_SystemInfo.firmware_update_available',
			fwChangelog: 'Information.12_SystemInfo.firmware_changelog',
			writesToday: 'Information.12_SystemInfo.write_cycles_today',
			deviceTime: 'Information.12_SystemInfo.deviceTime',
			zipActive: 'Information.03_Outputs.Virtual_ZIP_Status',
			zipAction: 'Actions.Activate_Zip',
		};
	}

	static get actionMap() {
		return {
			'check-fw': 'Information.12_SystemInfo.check_firmware',
			'reset-error': 'Actions.error_reset',
		};
	}

	constructor() {
		super();
		this._activeTab = 'errors';
		this._cfgSeq = 0;
		this._cfgPrefix = '';
		this._channelInfo = {
			loaded: false,
			modbusSupported: false,
			protocolLabel: 'TCP',
		};
		this._lastFeedSig = '';
		this._freshnessTimer = null;
	}

	set socket(value) {
		if (this.socket !== value) {
			this._cfgPrefix = '';
			this._cfgSeq++;
			this._channelInfo = { loaded: false, modbusSupported: false, protocolLabel: 'TCP' };
		}
		super.socket = value;
		if (this._connected) {
			this._loadAdapterChannelConfig(true);
		}
	}

	get socket() {
		return super.socket;
	}

	set settings(value) {
		const prevPrefix = this._getInstancePrefix();
		super.settings = value;
		if (this._connected && prevPrefix !== this._getInstancePrefix()) {
			this._cfgPrefix = '';
			this._loadAdapterChannelConfig(true);
		}
	}

	get settings() {
		return super.settings;
	}

	connectedCallback() {
		super.connectedCallback();
		this._loadAdapterChannelConfig(true);
		if (this._freshnessTimer) {
			globalThis.clearInterval(this._freshnessTimer);
		}
		this._freshnessTimer = globalThis.setInterval(() => {
			if (this._connected && this._rendered) {
				this._scheduleUpdate();
			}
		}, 15000);
	}

	disconnectedCallback() {
		if (this._freshnessTimer) {
			globalThis.clearInterval(this._freshnessTimer);
			this._freshnessTimer = null;
		}
		this._cfgSeq++;
		super.disconnectedCallback();
	}

	/**
	 * Ermittelt aus `system.adapter.<prefix>`, ob ein unterstützter Modbus-Kanal konfiguriert ist (B01-Schutz).
	 *
	 * @param {boolean} [force] - Erzwingt erneutes Auslesen.
	 */
	_loadAdapterChannelConfig(force = false) {
		const prefix = this._getInstancePrefix();
		const activeSocket = this._socket;
		if (!prefix || !activeSocket || !this._connected) {
			return;
		}
		if (!force && prefix === this._cfgPrefix) {
			return;
		}
		this._cfgPrefix = prefix;
		this._channelInfo = { loaded: false, modbusSupported: false, protocolLabel: 'TCP' };

		if (typeof activeSocket.getObject !== 'function') {
			return;
		}

		const seq = ++this._cfgSeq;
		Promise.resolve(activeSocket.getObject(`system.adapter.${prefix}`))
			.then(obj => {
				if (
					!this._connected ||
					seq !== this._cfgSeq ||
					this._socket !== activeSocket ||
					this._getInstancePrefix() !== prefix
				) {
					return;
				}
				const n =
					obj && typeof obj === 'object' && obj.native && typeof obj.native === 'object' ? obj.native : {};
				const opMode = String(n.opMode || n.operation_mode || '')
					.trim()
					.toLowerCase();
				const hasModbusHost = Boolean(String(n.modbus_host || n.host || '').trim());
				const isShi =
					opMode === 'hybrid' ||
					n.shi_enabled === true ||
					String(n.modbus_profile || '')
						.toLowerCase()
						.includes('shi');
				const modbusSupported =
					hasModbusHost &&
					(opMode === 'modbus' || opMode === 'hybrid' || n.modbus_enabled === true || n.shi_enabled === true);

				this._channelInfo = {
					loaded: true,
					modbusSupported,
					protocolLabel: modbusSupported ? (isShi ? 'Modbus SHI' : 'Modbus') : 'TCP (ohne Modbus)',
				};
				this._scheduleUpdate();
			})
			.catch(() => {
				if (this._connected && seq === this._cfgSeq && this._socket === activeSocket) {
					this._channelInfo = { loaded: true, modbusSupported: false, protocolLabel: 'Kanal unbekannt' };
					this._scheduleUpdate();
				}
			});
	}

	_parseTimestamp(raw) {
		if (raw === null || raw === undefined || raw === '') {
			return null;
		}
		if (raw instanceof Date) {
			const ms = raw.getTime();
			return Number.isFinite(ms) && ms > 0 ? ms : null;
		}
		if (typeof raw === 'number') {
			if (!Number.isFinite(raw) || raw <= 0) {
				return null;
			}
			return raw < 1e12 ? raw * 1000 : raw;
		}
		const str = String(raw).trim();
		if (!str) {
			return null;
		}
		if (/^\d+$/.test(str)) {
			const num = Number(str);
			if (!Number.isFinite(num) || num <= 0) {
				return null;
			}
			return num < 1e12 ? num * 1000 : num;
		}
		const parsed = Date.parse(str);
		return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
	}

	_fmtLocalDateTime(ts) {
		if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) {
			return '\u2013';
		}
		return new Date(ts).toLocaleString('de-DE', {
			day: '2-digit',
			month: '2-digit',
			year: '2-digit',
			hour: '2-digit',
			minute: '2-digit',
			timeZoneName: 'short',
		});
	}

	_fmtLocalClock(ts) {
		if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) {
			return '\u2013';
		}
		return new Date(ts).toLocaleTimeString('de-DE', {
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit',
			timeZoneName: 'short',
		});
	}

	/**
	 * Parst Fehler- oder Abschaltlisten und unterscheidet fehlende/fehlerhafte States von bestätigten leeren Listen.
	 *
	 * @param {string} stateKey - Schlüssel aus `stateMap`.
	 * @returns {{ available: boolean, quality: string, items: Array<{ time: string, code: string, text: string }> }} Listen-Resultat.
	 */
	_readHistoryList(stateKey) {
		const meta = this._getStateMeta(stateKey, { staleAfterSec: 0 });
		if (meta.isMissing) {
			return { available: false, quality: 'missing', items: [] };
		}
		if (meta.isError) {
			return { available: false, quality: 'error', items: [] };
		}

		const raw = meta.confirmedVal;
		if (raw === null || raw === undefined) {
			return { available: false, quality: 'missing', items: [] };
		}

		if (typeof raw === 'string' && !raw.trim()) {
			return { available: true, quality: meta.quality, items: [] };
		}

		const parsed = this._parseJson(raw, null);
		if (parsed === null) {
			if (typeof raw === 'string' && raw.trim()) {
				return {
					available: true,
					quality: meta.quality,
					items: [{ time: '', code: '', text: raw.trim() }],
				};
			}
			return { available: false, quality: 'error', items: [] };
		}

		if (!Array.isArray(parsed)) {
			return { available: false, quality: 'error', items: [] };
		}

		const items = parsed
			.map(item => {
				if (typeof item === 'string') {
					const trimmed = item.trim();
					return trimmed ? { time: '', code: '', text: trimmed } : null;
				}
				if (!item || typeof item !== 'object') {
					return null;
				}
				const rec = item;
				const time =
					rec.date ?? rec.time ?? rec.timestamp ?? rec.datum ?? rec.zeit ?? rec.Zeit ?? rec.Datum ?? '';
				const code = rec.code ?? rec.id ?? rec.Code ?? rec.nr ?? '';
				let text =
					rec.message ??
					rec.text ??
					rec.reason ??
					rec.description ??
					rec.desc ??
					rec.name ??
					rec.label ??
					rec.title ??
					rec.error ??
					rec.meldung ??
					rec.grund ??
					rec.Grund ??
					rec.Fehler ??
					'';

				if (!String(text || '').trim()) {
					for (const [k, val] of Object.entries(rec)) {
						const lk = k.toLowerCase();
						if (!TIME_KEYS.has(lk) && !CODE_KEYS.has(lk) && typeof val === 'string' && val.trim() !== '') {
							text = val;
							break;
						}
					}
				}

				const textStr = String(text || '').trim();
				const codeStr = code !== '' && code !== null && code !== undefined ? String(code) : '';
				const parsedTimeMs = typeof time === 'number' ? this._parseTimestamp(time) : null;
				const timeStr =
					parsedTimeMs !== null ? this._fmtLocalDateTime(parsedTimeMs) : String(time || '').trim();

				if (!textStr && !codeStr && !timeStr) {
					return null;
				}
				return { time: timeStr, code: codeStr, text: textStr || `Code #${codeStr}` };
			})
			.filter(Boolean);

		return { available: true, quality: meta.quality, items };
	}

	/**
	 * Liest das Entscheidungsprotokoll inkl. Verfügbarkeitsstatus.
	 *
	 * @param {number} maxCount - Maximale Anzahl Einträge.
	 * @returns {{ available: boolean, quality: string, items: Array<Record<string, unknown>> }} Entscheidungs-Resultat.
	 */
	_readDecisions(maxCount) {
		const meta = this._getStateMeta('decisions', { staleAfterSec: 0 });
		if (meta.isMissing) {
			return { available: false, quality: 'missing', items: [] };
		}
		if (meta.isError) {
			return { available: false, quality: 'error', items: [] };
		}
		const raw = meta.confirmedVal;
		if (typeof raw !== 'string' || !raw.trim()) {
			return { available: true, quality: meta.quality, items: [] };
		}
		const parsed = this._parseJson(raw, null);
		if (!Array.isArray(parsed)) {
			return { available: false, quality: 'error', items: [] };
		}
		const valid = parsed.filter(item => item && typeof item === 'object' && item.summary);
		return {
			available: true,
			quality: meta.quality,
			items: maxCount > 0 ? valid.slice(0, maxCount) : valid,
		};
	}

	async _handleCheckFirmware() {
		if (!this._canAct(true)) {
			return;
		}
		if (this._settings?.confirmActions !== false) {
			const ok = await this._confirmAction({
				title: 'Firmware-Update prüfen?',
				description: 'Startet eine einmalige Abfrage auf neuere Regler-Firmware über den Adapter.',
				confirmLabel: 'Jetzt prüfen',
			});
			if (!ok) {
				return;
			}
		}
		await this._writeState('Information.12_SystemInfo.check_firmware', true, {
			pendingText: 'Firmware-Prüfung wird gestartet …',
			successText: 'Firmware-Prüfung angefordert.',
		});
	}

	async _handleErrorReset() {
		if (!this._canAct(true) || !this._channelInfo.modbusSupported) {
			this._setWriteFeedback(
				'error',
				'Fehler-Reset ist ohne bestätigten Modbus-Kanal gesperrt (kein TCP-Fallback).',
			);
			return;
		}
		const ok = await this._confirmAction({
			title: 'Gerätefehler über Modbus zurücksetzen?',
			description:
				'Sendet einen Fehler-Reset an die Wärmepumpe. Vorher sicherstellen, dass die Störungsursache behoben ist.',
			note: `Aktiver Kanal: ${this._channelInfo.protocolLabel}. Diese Aktion löst eine Quittierung am Regler aus.`,
			confirmLabel: 'Fehler-Reset senden',
			danger: true,
		});
		if (!ok) {
			return;
		}
		await this._writeState('Actions.error_reset', true, {
			pendingText: 'Fehler-Reset wird über Modbus gesendet …',
			successText: 'Fehler-Reset an Adapter übermittelt. Ergebnis im Fehlerspeicher prüfen.',
		});
	}

	_renderBase() {
		const tpl = document.createElement('template');
		tpl.innerHTML = `
			<style>
				${LUX_DESIGN_STYLES}

				.diag-top-actions {
					display: flex;
					gap: 6px;
					flex-wrap: wrap;
				}
				.diag-top-actions .lux-btn {
					padding: 6px 10px;
					font-size: 11px;
				}

				.diag-fw-banner {
					margin-top: 12px;
					background: var(--lux-blue-soft);
					border: 1px solid color-mix(in srgb, var(--lux-blue) 40%, transparent);
					border-radius: 12px;
					padding: 9px 12px;
					font-size: 12px;
				}
				.diag-fw-banner summary {
					cursor: pointer;
					font-weight: 700;
					color: var(--lux-blue);
				}
				.diag-fw-changelog {
					margin-top: 8px;
					white-space: pre-wrap;
					font-size: 11.5px;
					color: var(--lux-text);
					max-height: 90px;
					overflow: auto;
					line-height: 1.45;
				}

				.diag-tabs {
					display: flex;
					flex-wrap: wrap;
					gap: 4px;
					margin-top: 14px;
					width: 100%;
				}
				.diag-tabs button {
					flex: 1 1 110px;
					text-align: center;
					white-space: normal;
				}

				.diag-feed {
					margin-top: 10px;
					display: flex;
					flex-direction: column;
					gap: 7px;
					max-height: 290px;
					overflow-y: auto;
					min-height: 0;
				}

				.diag-item {
					background: var(--lux-soft);
					border: 1px solid var(--lux-line);
					border-left: 3px solid var(--lux-muted);
					border-radius: 10px;
					padding: 9px 11px;
					display: flex;
					flex-direction: column;
					gap: 4px;
					min-width: 0;
				}
				.diag-item.type-error { border-left-color: var(--lux-red); }
				.diag-item.type-outage { border-left-color: var(--lux-amber); }
				.diag-item.type-applied { border-left-color: var(--lux-green); }
				.diag-item.type-simulated { border-left-color: var(--lux-violet); }

				.diag-item-text {
					font-size: 12px;
					font-weight: 600;
					line-height: 1.4;
					overflow-wrap: anywhere;
				}
				.diag-item-meta {
					font-size: 11px;
					color: var(--lux-muted);
					font-variant-numeric: tabular-nums;
					overflow-wrap: anywhere;
				}
			</style>

			<article class="lux-card">
				<header class="lux-header">
					<div class="lux-symbol">${luxIcon('service')}</div>
					<div class="lux-head">
						<h2 data-ref="title">Service & Datenqualität</h2>
						<p class="lux-sub" data-ref="sysInfo">Warte auf Systemdaten …</p>
					</div>
					<div class="lux-head-right diag-top-actions">
						<button class="lux-btn" type="button" data-ref="btnCheckFw" title="Nach Firmware-Update suchen">FW prüfen</button>
						<button class="lux-btn danger hidden" type="button" data-ref="btnReset" disabled>Fehler-Reset</button>
					</div>
				</header>

				<div class="lux-split" style="margin-bottom:12px">
					<div style="display:flex;gap:6px;flex-wrap:wrap" data-ref="statusBadges"></div>
					<span class="lux-tiny lux-muted lux-num" data-ref="deviceTimeLbl"></span>
				</div>

				<div class="lux-metrics">
					<div class="lux-metric">
						<span class="lux-metric-label">Native Befehle heute</span>
						<strong data-ref="metricWrites">\u2013</strong>
						<span class="lux-caption">kein Verschleißnachweis</span>
					</div>
					<div class="lux-metric">
						<span class="lux-metric-label">Firmware</span>
						<strong data-ref="metricFw">\u2013</strong>
						<span class="lux-caption" data-ref="metricFwCap">keine Updateaktion</span>
					</div>
					<div class="lux-metric">
						<span class="lux-metric-label">Letzter Abruf</span>
						<strong data-ref="metricLastUpdate">\u2013</strong>
						<span class="lux-caption" data-ref="metricLastAge">Messwertalter \u2013</span>
					</div>
				</div>

				<div class="lux-note" data-ref="impactNote">
					<strong data-ref="impactTitle">Status:</strong> <span data-ref="impactText">Warte auf Verbindung …</span>
				</div>

				<details class="diag-fw-banner hidden" data-ref="fwBanner">
					<summary data-ref="fwSummary">Firmware-Update verfügbar</summary>
					<div class="diag-fw-changelog" data-ref="fwChangelog"></div>
				</details>

				<div class="lux-write-feedback hidden" data-ref="writeFeedback" role="status"></div>

				<div class="lux-segments diag-tabs" role="tablist" aria-label="Diagnose-Kategorien">
					<button type="button" role="tab" data-ref="tabErrors" aria-selected="true" aria-pressed="true">Fehlerspeicher</button>
					<button type="button" role="tab" data-ref="tabOutages" aria-selected="false" aria-pressed="false">Abschaltungen</button>
					<button type="button" role="tab" data-ref="tabDecisions" aria-selected="false" aria-pressed="false">Entscheidungen</button>
				</div>

				<div class="diag-feed" data-ref="feed"></div>

				<footer class="lux-footer">
					<span data-ref="footerZip">ZIP: \u2013</span>
					<span data-ref="footerResetHint">Kein automatischer Gerätefehler-Reset</span>
				</footer>
			</article>
		`;
		this.shadowRoot.appendChild(tpl.content.cloneNode(true));
	}

	_collectRefs() {
		super._collectRefs();
		const r = this._refs;
		if (r.tabErrors) {
			r.tabErrors.addEventListener('click', () => {
				if (this._activeTab !== 'errors') {
					this._activeTab = 'errors';
					this._lastFeedSig = '';
					this._scheduleUpdate();
				}
			});
		}
		if (r.tabOutages) {
			r.tabOutages.addEventListener('click', () => {
				if (this._activeTab !== 'outages') {
					this._activeTab = 'outages';
					this._lastFeedSig = '';
					this._scheduleUpdate();
				}
			});
		}
		if (r.tabDecisions) {
			r.tabDecisions.addEventListener('click', () => {
				if (this._activeTab !== 'decisions') {
					this._activeTab = 'decisions';
					this._lastFeedSig = '';
					this._scheduleUpdate();
				}
			});
		}
		if (r.btnCheckFw) {
			r.btnCheckFw.addEventListener('click', () => {
				void this._handleCheckFirmware();
			});
		}
		if (r.btnReset) {
			r.btnReset.addEventListener('click', () => {
				void this._handleErrorReset();
			});
		}
	}

	_updateView() {
		const r = this._refs;
		if (!r?.title || !r.feed) {
			return;
		}

		const cfg = this._settings || {};
		const prefix = this._getInstancePrefix();

		r.title.textContent = String(cfg.title || 'Service & Datenqualität');

		const connState = this._getBoolTriState('connected', { staleAfterSec: 0 });
		const isOffline = !prefix || !this._socket || connState === false;

		const lastUpdateMeta = this._getStateMeta('lastUpdate', { staleAfterSec: 0 });
		const lastUpdateMs =
			lastUpdateMeta.isMissing || lastUpdateMeta.isError
				? null
				: this._parseTimestamp(lastUpdateMeta.confirmedVal);
		const pollAgeSec = lastUpdateMs !== null ? Math.max(0, (Date.now() - lastUpdateMs) / 1000) : null;
		const isPollStale = !isOffline && pollAgeSec !== null && pollAgeSec > this.constructor.defaultStaleAfterSec;

		const parsedMax = this._toNum(cfg.maxDecisions);
		const maxDecisions = parsedMax !== null && parsedMax > 0 ? Math.round(parsedMax) : 15;
		const showDecisions = cfg.showDecisions !== false;

		const errorData = this._readHistoryList('errors');
		const outageData = this._readHistoryList('outages');
		const decisionData = showDecisions
			? this._readDecisions(maxDecisions)
			: { available: false, quality: 'missing', items: [] };

		if (!showDecisions && this._activeTab === 'decisions') {
			this._activeTab = 'errors';
		}

		// Header-Systeminfo
		const hpTypeStr =
			String(this._getStateMeta('hpType', { staleAfterSec: 0 }).confirmedVal || '').trim() || 'Wärmepumpe';
		const fwStr = String(this._getStateMeta('firmware', { staleAfterSec: 0 }).confirmedVal || '').trim();
		if (r.sysInfo) {
			r.sysInfo.textContent = !prefix
				? 'Bitte Adapter-Instanz in den Einstellungen wählen'
				: `${hpTypeStr} · ${prefix}`;
		}

		// Verbindungs- & Kanal-Badges
		if (r.statusBadges) {
			const badges = [];
			if (!prefix || !this._socket) {
				badges.push(luxBadge('missing', 'Nicht verbunden'));
			} else if (connState === false) {
				badges.push(luxBadge('error', 'Verbindung getrennt'));
			} else if (isPollStale) {
				badges.push(luxBadge('stale', 'Abruf veraltet'));
			} else if (connState === true) {
				badges.push(luxBadge('confirmed', 'Verbindung bestätigt'));
			} else {
				badges.push(luxBadge('missing', 'Verbindungsstatus offen'));
			}

			if (prefix && this._channelInfo.loaded) {
				badges.push(
					luxBadge(this._channelInfo.modbusSupported ? 'confirmed' : 'info', this._channelInfo.protocolLabel),
				);
			}
			r.statusBadges.innerHTML = badges.join('');
		}

		if (r.deviceTimeLbl) {
			const devTime = isOffline
				? ''
				: String(this._getStateMeta('deviceTime', { staleAfterSec: 0 }).confirmedVal || '').trim();
			r.deviceTimeLbl.textContent = devTime ? `Gerätezeit: ${devTime}` : '';
		}

		// Service-Kennzahlen
		const writesToday = isOffline ? null : this._getConfirmedNum('writesToday', { staleAfterSec: 0 });
		if (r.metricWrites) {
			r.metricWrites.textContent = writesToday !== null ? luxFmt(writesToday, 0) : '\u2013';
		}
		if (r.metricFw) {
			r.metricFw.textContent = fwStr || '\u2013';
		}

		const hasUpdate = !isOffline && this._getBoolTriState('fwUpdate', { staleAfterSec: 0 }) === true;
		const fwAvail = String(this._getStateMeta('fwAvailable', { staleAfterSec: 0 }).confirmedVal || '').trim();
		if (r.metricFwCap) {
			r.metricFwCap.textContent = hasUpdate
				? `Update ${fwAvail || 'verfügbar'}`
				: fwStr
					? 'keine Updateaktion'
					: 'unbekannt';
		}

		if (r.metricLastUpdate) {
			r.metricLastUpdate.textContent = lastUpdateMs !== null ? this._fmtLocalClock(lastUpdateMs) : '\u2013';
		}
		if (r.metricLastAge) {
			r.metricLastAge.textContent =
				pollAgeSec !== null ? `Messwertalter ${luxAgeText(pollAgeSec)}` : 'Kein Abrufzeitpunkt';
		}

		// Aktionen (B01: Reset nur mit bestätigtem Modbus-Kanal!)
		const canAct = this._canAct(true) && !isOffline;
		const showReset = cfg.showResetButton === true;
		if (r.btnCheckFw) {
			r.btnCheckFw.disabled = !canAct;
		}
		if (r.btnReset) {
			r.btnReset.classList.toggle('hidden', !showReset);
			const resetAllowed = canAct && this._channelInfo.modbusSupported;
			r.btnReset.disabled = !resetAllowed;
			r.btnReset.title = !this._channelInfo.modbusSupported
				? 'Deaktiviert: Fehler-Reset erfordert einen aktiven Modbus-Kanal (kein TCP-Fallback).'
				: 'Gerätefehler über Modbus zurücksetzen';
		}

		// Auswirkungs-Kurzstatus (niemals grüne Entwarnung ohne bestätigte Daten!)
		const zipState = isOffline ? null : this._getBoolTriState('zipActive', { staleAfterSec: 0 });
		const zipActMeta = this._getStateMeta('zipAction', { staleAfterSec: 0 });
		const zipStopPending =
			zipActMeta.isPending && this._toTriBool(zipActMeta.requestedVal) === false && zipState === true;
		const recentErrorDecision = decisionData.items.find(item => item.outcome === 'error');

		if (r.impactNote && r.impactTitle && r.impactText) {
			if (isOffline) {
				r.impactNote.className = 'lux-note warn';
				r.impactTitle.textContent = 'Regelung pausiert:';
				r.impactText.textContent =
					'Keine aktive Verbindung zur Wärmepumpe. Fehler- und Abschaltlisten können veraltet sein.';
			} else if (isPollStale) {
				r.impactNote.className = 'lux-note warn';
				r.impactTitle.textContent = 'Messdaten veraltet:';
				r.impactText.textContent = `Letzter erfolgreicher Abruf liegt ${luxAgeText(pollAgeSec)} zurück. Bitte Verbindung prüfen.`;
			} else if (zipStopPending) {
				r.impactNote.className = 'lux-note warn';
				r.impactTitle.textContent = 'ZIP-Stopp unbestätigt:';
				r.impactText.textContent =
					'Für die Zirkulationspumpe liegt ein unbestätigter Stopp-Befehl vor, während der Status noch „Läuft“ meldet.';
			} else if (recentErrorDecision) {
				r.impactNote.className = 'lux-note bad';
				r.impactTitle.textContent = 'Letzte Adapter-Fehlermeldung:';
				r.impactText.textContent = String(
					recentErrorDecision.summary || 'Schreib- oder Regelungsfehler im Protokoll.',
				);
			} else if (!errorData.available) {
				r.impactNote.className = 'lux-note warn';
				r.impactTitle.textContent = 'Fehlerspeicher nicht belegt:';
				r.impactText.textContent =
					errorData.quality === 'error'
						? 'Der Fehlerspeicher-Datenpunkt meldet ein Fehler-Qualitätsflag (keine Entwarnung).'
						: 'Kein bestätigter Fehlerspeicher-State vorhanden. Fehlende Daten bedeuten keine grüne Entwarnung.';
			} else if (errorData.items.length > 0) {
				const newest = errorData.items[0];
				r.impactNote.className = 'lux-note warn';
				r.impactTitle.textContent = `Fehlerspeicher (${errorData.items.length}):`;
				r.impactText.textContent = `Neuester Eintrag: ${newest.text}${newest.time ? ` (${newest.time})` : ''}.`;
			} else {
				r.impactNote.className = 'lux-note good';
				r.impactTitle.textContent = 'Bestätigt ohne Störung:';
				r.impactText.textContent =
					'Verbindung aktiv und Fehlerspeicher bestätigt leer. Keine akute Störungsmeldung.';
			}
		}

		// Firmware-Update-Banner
		if (r.fwBanner) {
			r.fwBanner.classList.toggle('hidden', !hasUpdate);
			if (hasUpdate) {
				if (r.fwSummary) {
					r.fwSummary.textContent = `Neues Firmware-Update verfügbar: ${fwAvail || 'neu'}`;
				}
				if (r.fwChangelog) {
					const cl = String(
						this._getStateMeta('fwChangelog', { staleAfterSec: 0 }).confirmedVal || '',
					).trim();
					r.fwChangelog.textContent = cl || 'Kein Changelog hinterlegt.';
				}
			}
		}

		// Schreibfeedback
		if (r.writeFeedback) {
			if (this._writeFeedback) {
				r.writeFeedback.className = `lux-write-feedback ${this._writeFeedback.status}`;
				r.writeFeedback.textContent = this._writeFeedback.message;
			} else {
				r.writeFeedback.className = 'lux-write-feedback hidden';
				r.writeFeedback.textContent = '';
			}
		}

		// Tabs
		const errCountTxt = errorData.available ? String(errorData.items.length) : '\u2013';
		const outCountTxt = outageData.available ? String(outageData.items.length) : '\u2013';
		const decCountTxt = decisionData.available ? String(decisionData.items.length) : '\u2013';

		if (r.tabErrors) {
			r.tabErrors.textContent = `Fehlerspeicher (${errCountTxt})`;
			r.tabErrors.setAttribute('aria-selected', String(this._activeTab === 'errors'));
			r.tabErrors.setAttribute('aria-pressed', String(this._activeTab === 'errors'));
		}
		if (r.tabOutages) {
			r.tabOutages.textContent = `Abschaltungen (${outCountTxt})`;
			r.tabOutages.setAttribute('aria-selected', String(this._activeTab === 'outages'));
			r.tabOutages.setAttribute('aria-pressed', String(this._activeTab === 'outages'));
		}
		if (r.tabDecisions) {
			r.tabDecisions.classList.toggle('hidden', !showDecisions);
			r.tabDecisions.textContent = `Entscheidungen (${decCountTxt})`;
			r.tabDecisions.setAttribute('aria-selected', String(this._activeTab === 'decisions'));
			r.tabDecisions.setAttribute('aria-pressed', String(this._activeTab === 'decisions'));
		}

		// Feed nur neu bauen, wenn sich der aktive Inhalt geändert hat
		const activeRawVal =
			this._activeTab === 'decisions'
				? this._getStateMeta('decisions', { staleAfterSec: 0 }).confirmedVal
				: this._activeTab === 'outages'
					? this._getStateMeta('outages', { staleAfterSec: 0 }).confirmedVal
					: this._getStateMeta('errors', { staleAfterSec: 0 }).confirmedVal;
		const feedSig = `${this._activeTab}|${maxDecisions}|${errorData.quality}|${outageData.quality}|${decisionData.quality}|${String(activeRawVal ?? '')}`;

		if (feedSig !== this._lastFeedSig) {
			this._lastFeedSig = feedSig;
			this._renderFeedList(errorData, outageData, decisionData);
		}

		// Fußzeile
		if (r.footerZip) {
			if (isOffline) {
				r.footerZip.textContent = 'ZIP: Live-Status unbekannt';
			} else if (zipStopPending) {
				r.footerZip.textContent = 'ZIP: Stopp unbestätigt (Relais läuft)';
			} else if (zipState === true) {
				r.footerZip.textContent = 'ZIP: Läuft (bestätigt)';
			} else if (zipState === false) {
				r.footerZip.textContent = 'ZIP: Aus (bestätigt)';
			} else {
				r.footerZip.textContent = 'ZIP: Status unbekannt';
			}
		}
		if (r.footerResetHint) {
			r.footerResetHint.textContent = showReset
				? this._channelInfo.modbusSupported
					? 'Reset über Modbus mit Bestätigung'
					: 'Reset gesperrt (kein Modbus-Kanal)'
				: 'Gerätefehler-Reset ausgeblendet';
		}
	}

	_renderFeedList(errorData, outageData, decisionData) {
		const feed = this._refs.feed;
		if (!feed) {
			return;
		}
		const frag = document.createDocumentFragment();

		if (this._activeTab === 'decisions') {
			if (!decisionData.available) {
				const empty = document.createElement('div');
				empty.className = 'lux-empty';
				empty.textContent =
					decisionData.quality === 'error'
						? 'Entscheidungsprotokoll konnte nicht gelesen werden (Fehlerqualität oder ungültiges JSON).'
						: 'Kein Entscheidungsprotokoll-Datenpunkt vorhanden.';
				frag.appendChild(empty);
			} else if (decisionData.items.length === 0) {
				const empty = document.createElement('div');
				empty.className = 'lux-empty';
				empty.textContent = 'Bestätigt leer: Noch keine Regel- oder Simulationsentscheidungen aufgezeichnet.';
				frag.appendChild(empty);
			} else {
				for (const item of decisionData.items) {
					const outcomeKey = String(item.outcome || '');
					const meta = DECISION_OUTCOME_META[outcomeKey] || {
						label: outcomeKey || 'Info',
						cls: 'type-outage',
						quality: 'pending',
					};
					const row = document.createElement('div');
					row.className = `diag-item ${meta.cls}`;

					const top = document.createElement('div');
					top.className = 'lux-split';

					const badgeWrap = document.createElement('div');
					badgeWrap.style.display = 'flex';
					badgeWrap.style.gap = '5px';
					badgeWrap.style.flexWrap = 'wrap';
					badgeWrap.innerHTML = `${luxBadge('missing', String(item.rule || 'System'))}${luxBadge(meta.quality, meta.label)}`;

					const timeEl = document.createElement('span');
					timeEl.className = 'lux-tiny lux-muted lux-num';
					const tsMs = this._parseTimestamp(item.ts);
					timeEl.textContent = tsMs !== null ? this._fmtLocalDateTime(tsMs) : '\u2013';

					top.appendChild(badgeWrap);
					top.appendChild(timeEl);
					row.appendChild(top);

					const textEl = document.createElement('div');
					textEl.className = 'diag-item-text';
					textEl.textContent = String(item.summary || '\u2013');
					row.appendChild(textEl);

					const metaParts = [];
					if (item.target) {
						let targetTxt = String(item.target);
						if (item.requestedValue !== undefined && item.requestedValue !== null) {
							targetTxt += `: ${String(item.requestedValue)}`;
							if (item.confirmedValue !== undefined && item.confirmedValue !== null) {
								targetTxt += ` (bestätigt: ${String(item.confirmedValue)})`;
							}
						}
						metaParts.push(targetTxt);
					}
					if (item.reason) {
						metaParts.push(`Grund: ${String(item.reason)}`);
					}
					if (metaParts.length > 0) {
						const metaEl = document.createElement('div');
						metaEl.className = 'diag-item-meta';
						metaEl.textContent = metaParts.join(' · ');
						row.appendChild(metaEl);
					}
					frag.appendChild(row);
				}
			}
			feed.replaceChildren(frag);
			return;
		}

		const isErrTab = this._activeTab === 'errors';
		const source = isErrTab ? errorData : outageData;
		const itemCls = isErrTab ? 'type-error' : 'type-outage';

		if (!source.available) {
			const empty = document.createElement('div');
			empty.className = 'lux-empty';
			empty.textContent =
				source.quality === 'error'
					? `${isErrTab ? 'Fehlerspeicher' : 'Abschaltliste'} meldet fehlerhafte Datenqualität – keine Entwarnung.`
					: `Keine ${isErrTab ? 'Fehlerspeicher' : 'Abschaltungs'}-Daten vom Adapter empfangen.`;
			frag.appendChild(empty);
		} else if (source.items.length === 0) {
			const empty = document.createElement('div');
			empty.className = 'lux-empty';
			empty.textContent = isErrTab
				? 'Bestätigt leer: Keine Fehler im Gerätespeicher.'
				: 'Bestätigt leer: Keine Abschaltungen im Speicher.';
			frag.appendChild(empty);
		} else {
			for (const entry of source.items) {
				const row = document.createElement('div');
				row.className = `diag-item ${itemCls}`;

				const top = document.createElement('div');
				top.className = 'lux-split';

				const badgeWrap = document.createElement('span');
				badgeWrap.innerHTML = luxBadge(
					isErrTab ? 'error' : 'pending',
					entry.code
						? `${isErrTab ? 'Fehler' : 'Abschaltung'} #${entry.code}`
						: isErrTab
							? 'Fehler'
							: 'Abschaltung',
				);

				const timeEl = document.createElement('span');
				timeEl.className = 'lux-tiny lux-muted lux-num';
				timeEl.textContent = entry.time || '\u2013';

				top.appendChild(badgeWrap);
				top.appendChild(timeEl);

				const textEl = document.createElement('div');
				textEl.className = 'diag-item-text';
				textEl.textContent = entry.text;

				row.appendChild(top);
				row.appendChild(textEl);
				frag.appendChild(row);
			}
		}

		feed.replaceChildren(frag);
	}
}

if (!customElements.get('luxtronik-diagnostics-feed')) {
	customElements.define('luxtronik-diagnostics-feed', LuxtronikDiagnosticsFeed);
}
