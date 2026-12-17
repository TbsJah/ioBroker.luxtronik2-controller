/**
 * <luxtronik-heating-circuits>
 * V2-Heizkreisvergleich & Abgleichs-Assistent für Heizkreisverteiler (z. B. EG / OG)
 * mit strikter Trennung von Snapshot- und Live-Daten, Sensorqualität, Summary-Alter,
 * Abweichungsbalken und sortierbarer Kompakt-Tabelle für `@iobroker/web-components`.
 */
import {
	LUX_COLORS,
	LUX_DESIGN_STYLES,
	LuxtronikBaseCard,
	luxAgeText,
	luxBadge,
	luxEsc,
	luxFmt,
	luxIcon,
} from './luxtronik-base.js';

const STATUS_STYLE = {
	ok: { quality: 'confirmed', cls: 'ok', short: 'Unauffällig' },
	throttle_shortcircuit: { quality: 'pending', cls: 'hot', short: 'RL warm · drosseln' },
	throttle_room_warm: { quality: 'pending', cls: 'hot', short: 'Raum warm · drosseln' },
	warn_shortcircuit: { quality: 'pending', cls: 'warn', short: 'Kurzschluss?' },
	open_undersupplied: { quality: 'info', cls: 'cold', short: 'RL kühl · öffnen' },
	open_room_cold: { quality: 'info', cls: 'cold', short: 'Raum kühl · öffnen' },
	check_curve_cold: { quality: 'pending', cls: 'warn', short: 'Heizkurve prüfen' },
	no_data: { quality: 'missing', cls: 'muted', short: 'Messwert prüfen' },
	stale: { quality: 'stale', cls: 'warn', short: 'Sensor veraltet' },
	error: { quality: 'error', cls: 'bad', short: 'Sensorfehler' },
	waiting_cycle: { quality: 'missing', cls: 'muted', short: 'Warte auf Takt' },
};

class LuxtronikHeatingCircuits extends LuxtronikBaseCard {
	static get defaultAccent() {
		return 'violet';
	}

	static get stateMap() {
		return {
			connected: 'info.connection',
			summaryJson: 'Information.18_HeatingCircuits.circuits_summary_json',
		};
	}

	constructor() {
		super();
		this._viewMode = 'snapshot';
		this._onlyIssues = false;
		this._sortKey = 'default';
		this._sortAsc = true;
		this._modeInitialized = false;
		this._lastListSig = '';
		this._freshnessTimer = null;
	}

	connectedCallback() {
		super.connectedCallback();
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
		super.disconnectedCallback();
	}

	/**
	 * Parst einen Zeitstempel (`updatedAt`, `lastStableSnapshotTs`) defensiv in Millisekunden.
	 *
	 * @param {unknown} raw - Zeitstempel-Rohwert.
	 * @returns {number | null} Unix-Zeitstempel in ms oder null.
	 */
	_parseTsMs(raw) {
		if (raw === null || raw === undefined || raw === '') {
			return null;
		}
		if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
			return raw < 1e12 ? raw * 1000 : raw;
		}
		const text = String(raw).trim();
		if (/^\d+$/.test(text)) {
			const n = Number(text);
			return Number.isFinite(n) && n > 0 ? (n < 1e12 ? n * 1000 : n) : null;
		}
		const parsed = Date.parse(text);
		return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
	}

	_fmtClock(ts) {
		const ms = this._parseTsMs(ts);
		if (ms === null) {
			return '\u2013';
		}
		return new Date(ms).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
	}

	/**
	 * Ermittelt die Sensorqualität eines einzelnen Heizkreises defensiv aus dem JSON-Eintrag.
	 *
	 * @param {Record<string, unknown>} c - Heizkreis-Objekt.
	 * @param {boolean} isLiveMode - True in Live-Ansicht.
	 * @returns {{ quality: string, hasValue: boolean, isFallback: boolean }} Qualitätsbewertung.
	 */
	_evaluateCircuitQuality(c, isLiveMode) {
		const retVal = isLiveMode ? this._toNum(c.liveReturnTemp) : this._toNum(c.stableReturnTemp);
		const rawQual = String(
			(isLiveMode ? (c.liveQuality ?? c.returnQuality ?? c.quality) : (c.stableQuality ?? c.quality)) || '',
		)
			.trim()
			.toLowerCase();

		if (rawQual === 'error' || rawQual === 'bad' || c.sensorError === true) {
			return { quality: 'error', hasValue: false, isFallback: false };
		}
		if (isLiveMode && (rawQual === 'stale' || c.sensorStale === true || c.returnStale === true)) {
			return { quality: 'stale', hasValue: false, isFallback: false };
		}
		if (retVal === null) {
			return {
				quality: isLiveMode ? 'missing' : 'pending',
				hasValue: false,
				isFallback: !isLiveMode && this._toNum(c.liveReturnTemp) !== null,
			};
		}
		return { quality: 'confirmed', hasValue: true, isFallback: false };
	}

	/**
	 * Normalisiert einen Heizkreis-Datensatz strikt getrennt nach Live vs. Snapshot.
	 * Raumtemperaturen im Snapshot werden ohne erfasste Snapshot-Raumdaten nicht erfunden.
	 *
	 * @param {Record<string, unknown>} c - Roher Heizkreis-Datensatz.
	 * @param {boolean} isLiveMode - True für Live-Ansicht.
	 * @returns {{
	 *   raw: Record<string, unknown>,
	 *   id: string,
	 *   name: string,
	 *   manifold: string,
	 *   lengthM: number | null,
	 *   flowLpm: number | null,
	 *   recFlowLpm: number | null,
	 *   retTemp: number | null,
	 *   spread: number | null,
	 *   roomTemp: number | null,
	 *   roomTarget: number | null,
	 *   roomDev: number | null,
	 *   devToAvg: number | null,
	 *   transitMin: number | null,
	 *   velMs: number | null,
	 *   volL: number | null,
	 *   statusCode: string,
	 *   quality: string,
	 *   recommendation: string,
	 *   hasIssue: boolean,
	 *   notYetCapturedInSnapshot: boolean
	 * }} Normalisierter Heizkreis.
	 */
	_normalizeCircuit(c, isLiveMode) {
		const qInfo = this._evaluateCircuitQuality(c, isLiveMode);
		const retTemp = qInfo.hasValue ? this._toNum(isLiveMode ? c.liveReturnTemp : c.stableReturnTemp) : null;
		const spread = qInfo.hasValue ? this._toNum(isLiveMode ? c.liveSpread : c.stableSpread) : null;

		// Raumtemperatur im Snapshot strikt aus stableRoomTemp lesen (kein stilles Vermischen mit Live)
		const roomTemp = isLiveMode
			? qInfo.quality === 'error' || qInfo.quality === 'stale'
				? null
				: this._toNum(c.liveRoomTemp)
			: this._toNum(c.stableRoomTemp);
		const roomTarget = this._toNum(c.roomTarget);
		const roomDev =
			roomTemp !== null && roomTarget !== null
				? roomTemp - roomTarget
				: this._toNum(isLiveMode ? c.liveRoomDeviation : c.roomDeviation);

		const devToAvg = qInfo.hasValue
			? this._toNum(isLiveMode ? (c.liveDeviationToAvg ?? c.deviationToAvg) : c.deviationToAvg)
			: null;

		let statusCode = String((isLiveMode ? (c.liveStatus ?? c.status) : c.status) || 'no_data');
		if (qInfo.quality === 'error') {
			statusCode = 'error';
		} else if (qInfo.quality === 'stale') {
			statusCode = 'stale';
		} else if (!isLiveMode && retTemp === null) {
			statusCode = 'waiting_cycle';
		} else if (retTemp === null) {
			statusCode = 'no_data';
		}

		const recommendation =
			!isLiveMode && retTemp === null
				? 'Noch nicht stabil im Snapshot erfasst'
				: qInfo.quality === 'stale'
					? 'Rücklauffühler veraltet – Messwert prüfen'
					: qInfo.quality === 'error'
						? 'Sensorfehler gemeldet – Fühler prüfen'
						: String(
								(isLiveMode ? (c.liveRecommendation ?? c.recommendation) : c.recommendation) ||
									'\u2013',
							);

		const hasIssue =
			qInfo.quality !== 'confirmed' ||
			(statusCode !== 'ok' && statusCode !== 'waiting_cycle') ||
			(devToAvg !== null && Math.abs(devToAvg) >= 1.0);

		return {
			raw: c,
			id: String(c.id || c.name || ''),
			name: String(c.name || c.id || 'Heizkreis'),
			manifold: String(c.manifold || '').trim(),
			lengthM: this._toNum(c.lengthM),
			flowLpm: this._toNum(c.currentFlowLpm),
			recFlowLpm: this._toNum(c.recommendedFlowLpm),
			retTemp,
			spread,
			roomTemp,
			roomTarget,
			roomDev,
			devToAvg,
			transitMin: this._toNum(c.transitTimeMin),
			velMs: this._toNum(c.flowVelocityMs),
			volL: this._toNum(c.waterVolumeL),
			statusCode,
			quality: qInfo.quality,
			recommendation,
			hasIssue,
			notYetCapturedInSnapshot: !isLiveMode && retTemp === null,
		};
	}

	_sortNormalized(list) {
		if (this._sortKey === 'default') {
			return list;
		}
		const dir = this._sortAsc ? 1 : -1;
		const cmpNum = (a, b) => {
			if (a === null && b === null) {
				return 0;
			}
			if (a === null) {
				return 1;
			}
			if (b === null) {
				return -1;
			}
			return (a - b) * dir;
		};
		return [...list].sort((a, b) => {
			if (this._sortKey === 'name') {
				return a.name.localeCompare(b.name, 'de') * dir;
			}
			if (this._sortKey === 'ret') {
				return cmpNum(a.retTemp, b.retTemp);
			}
			if (this._sortKey === 'dev') {
				return cmpNum(
					a.devToAvg !== null ? Math.abs(a.devToAvg) : null,
					b.devToAvg !== null ? Math.abs(b.devToAvg) : null,
				);
			}
			if (this._sortKey === 'spread') {
				return cmpNum(a.spread, b.spread);
			}
			if (this._sortKey === 'flow') {
				return cmpNum(a.flowLpm, b.flowLpm);
			}
			return 0;
		});
	}

	_buildCircuitElement(nc, isLiveMode) {
		const stMeta = STATUS_STYLE[nc.statusCode] || STATUS_STYLE.no_data;

		const item = document.createElement('div');
		item.className = 'hc-circuit';

		const top = document.createElement('div');
		top.className = 'lux-split';

		const leftHead = document.createElement('div');
		leftHead.style.minWidth = '0';

		const nameEl = document.createElement('h3');
		nameEl.textContent = nc.name;
		leftHead.appendChild(nameEl);

		const metaParts = [];
		if (nc.manifold) {
			metaParts.push(nc.manifold);
		}
		if (nc.lengthM !== null && nc.lengthM > 0) {
			metaParts.push(`${luxFmt(nc.lengthM, 0, 'm')}`);
		}
		if (nc.transitMin !== null && nc.transitMin > 0) {
			metaParts.push(`~${luxFmt(nc.transitMin, 1, 'min')}`);
		}
		if (metaParts.length > 0) {
			const metaEl = document.createElement('span');
			metaEl.className = 'lux-tiny lux-muted';
			metaEl.textContent = metaParts.join(' · ');
			leftHead.appendChild(metaEl);
		}

		const badgesWrap = document.createElement('div');
		badgesWrap.className = 'hc-badges';

		if (isLiveMode && nc.raw.expectedArrivalTs && Number(nc.raw.expectedArrivalTs) > 0) {
			const frontText =
				nc.raw.frontArrived === true ? 'Durchlaufen' : `Front ~${this._fmtClock(nc.raw.expectedArrivalTs)}`;
			badgesWrap.insertAdjacentHTML(
				'beforeend',
				luxBadge(nc.raw.frontArrived === true ? 'confirmed' : 'info', frontText),
			);
		}

		const badgeQual = nc.quality !== 'confirmed' ? nc.quality : stMeta.quality;
		const badgeLabel = nc.notYetCapturedInSnapshot
			? 'Noch nicht im Snapshot'
			: nc.quality === 'confirmed'
				? isLiveMode
					? stMeta.short
					: `Snapshot · ${stMeta.short}`
				: stMeta.short;
		badgesWrap.insertAdjacentHTML('beforeend', luxBadge(badgeQual, badgeLabel));

		top.appendChild(leftHead);
		top.appendChild(badgesWrap);
		item.appendChild(top);

		// 4er-Kennzahlenraster (auf schmalen Kacheln automatisch 2 Spalten)
		const nums = document.createElement('div');
		nums.className = 'hc-numbers';

		const addCell = (label, valueText) => {
			const cell = document.createElement('span');
			cell.className = 'lux-muted';
			cell.textContent = label;
			const strong = document.createElement('strong');
			strong.textContent = valueText;
			cell.appendChild(strong);
			nums.appendChild(cell);
		};

		addCell('Rücklauf', luxFmt(nc.retTemp, 1, '°C'));
		addCell('Spreizung', luxFmt(nc.spread, 1, 'K'));

		const roomText =
			nc.roomTemp !== null && nc.roomTarget !== null
				? `${luxFmt(nc.roomTemp, 1)} / ${luxFmt(nc.roomTarget, 1, '°C')}`
				: nc.roomTemp !== null
					? luxFmt(nc.roomTemp, 1, '°C')
					: nc.roomTarget !== null
						? `\u2013 / ${luxFmt(nc.roomTarget, 1, '°C')}`
						: '\u2013';
		addCell('Raum / Ziel', roomText);

		const flowText =
			nc.flowLpm !== null
				? nc.recFlowLpm !== null
					? `${luxFmt(nc.flowLpm, 1)} (${luxFmt(nc.recFlowLpm, 1)}) l/min`
					: luxFmt(nc.flowLpm, 1, 'l/min')
				: nc.recFlowLpm !== null
					? `Richtw. ${luxFmt(nc.recFlowLpm, 1, 'l/min')}`
					: '\u2013';
		addCell('Fluss (Richtw.)', flowText);

		item.appendChild(nums);

		// Abweichungsbalken zur Mitte (0 K)
		const devTrack = document.createElement('div');
		devTrack.className = 'hc-deviation';
		devTrack.setAttribute('aria-label', 'Abweichung zum mittleren Rücklauf');
		if (nc.devToAvg !== null) {
			const clamped = Math.max(-3, Math.min(3, nc.devToAvg));
			const widthPct = Math.max(3, Math.min(48, (Math.abs(clamped) / 3) * 48));
			const color =
				Math.abs(nc.devToAvg) < 0.6 ? '#30a585' : nc.devToAvg > 0 ? LUX_COLORS.heat : LUX_COLORS.water;
			const bar = document.createElement('i');
			bar.style.width = `${widthPct.toFixed(1)}%`;
			bar.style.left = clamped >= 0 ? '50%' : `${(50 - widthPct).toFixed(1)}%`;
			bar.style.backgroundColor = color;
			devTrack.appendChild(bar);
		}
		item.appendChild(devTrack);

		// Empfehlung, Geschwindigkeit & Abweichung
		const foot = document.createElement('div');
		foot.className = 'lux-split lux-tiny lux-muted';
		foot.style.marginTop = '8px';

		const leftFoot = document.createElement('span');
		let velPart = '';
		if (nc.velMs !== null) {
			const warnTag = nc.velMs < 0.15 ? ' (langsam)' : nc.velMs > 0.5 ? ' (Geräusch?)' : '';
			velPart = ` · ${luxFmt(nc.velMs, 2, 'm/s')}${warnTag}`;
		}
		leftFoot.textContent = `${nc.recommendation}${velPart}`;

		const rightFoot = document.createElement('span');
		rightFoot.className = 'lux-num';
		rightFoot.textContent =
			nc.devToAvg !== null
				? `${nc.devToAvg > 0 ? '+' : ''}${luxFmt(nc.devToAvg, 1, 'K')} zum \u00d8`
				: 'Abweichung unbekannt';

		foot.appendChild(leftFoot);
		foot.appendChild(rightFoot);
		item.appendChild(foot);

		return item;
	}

	_renderCompactTable(normalizedList) {
		const wrap = this._refs.tableWrap;
		if (!wrap) {
			return;
		}
		const arrow = key => (this._sortKey === key ? (this._sortAsc ? ' \u25b4' : ' \u25be') : '');
		const headers = [
			{ key: 'name', label: 'Kreis' },
			{ key: 'ret', label: 'RL' },
			{ key: 'spread', label: '\u0394T' },
			{ key: 'dev', label: 'Abw. \u00d8' },
			{ key: 'flow', label: 'Fluss' },
		];

		wrap.innerHTML = `<table class="hc-table">
			<thead><tr>${headers
				.map(
					h =>
						`<th><button type="button" class="hc-sort-btn" data-sort="${h.key}">${luxEsc(h.label)}${arrow(h.key)}</button></th>`,
				)
				.join('')}</tr></thead>
			<tbody>${normalizedList
				.map(nc => {
					const devTxt =
						nc.devToAvg !== null ? `${nc.devToAvg > 0 ? '+' : ''}${luxFmt(nc.devToAvg, 1, 'K')}` : '\u2013';
					return `<tr>
						<td>${luxEsc(nc.manifold ? `${nc.manifold} · ${nc.name}` : nc.name)}</td>
						<td>${luxEsc(luxFmt(nc.retTemp, 1, '°C'))}</td>
						<td>${luxEsc(luxFmt(nc.spread, 1, 'K'))}</td>
						<td>${luxEsc(devTxt)}</td>
						<td>${luxEsc(luxFmt(nc.flowLpm, 1, 'l/min'))}</td>
					</tr>`;
				})
				.join('')}</tbody>
		</table>`;
	}

	_renderBase() {
		const tpl = document.createElement('template');
		tpl.innerHTML = `
			<style>
				${LUX_DESIGN_STYLES}

				.hc-controls {
					margin-bottom: 14px;
				}
				.hc-filter-btn[aria-pressed="true"] {
					color: var(--lux-accent);
					background: var(--lux-accent-soft);
					border-color: color-mix(in srgb, var(--lux-accent) 45%, transparent);
				}

				.hc-list {
					margin-top: 14px;
					display: flex;
					flex-direction: column;
					gap: 10px;
				}

				.hc-group {
					display: flex;
					flex-direction: column;
					gap: 2px;
				}

				.hc-group-head {
					background: var(--lux-soft);
					border: 1px solid var(--lux-line);
					border-radius: 10px;
					padding: 7px 11px;
					font-size: 11.5px;
					font-variant-numeric: tabular-nums;
					margin-bottom: 4px;
				}
				.hc-group-head strong {
					font-size: 12px;
				}

				.hc-circuit {
					padding: 12px 0;
					border-bottom: 1px solid var(--lux-line);
				}
				.hc-circuit:last-child {
					border-bottom: 0;
				}
				.hc-circuit h3 {
					margin: 0;
					font-size: 13px;
					font-weight: 700;
				}

				.hc-badges {
					display: flex;
					flex-wrap: wrap;
					gap: 5px;
					justify-content: flex-end;
				}

				.hc-numbers {
					display: grid;
					grid-template-columns: repeat(4, minmax(0, 1fr));
					gap: 8px;
					margin-top: 10px;
					font-size: 11px;
				}
				.hc-numbers strong {
					display: block;
					margin-top: 3px;
					color: var(--lux-text);
					font-size: 12px;
					font-variant-numeric: tabular-nums;
				}

				.hc-deviation {
					position: relative;
					height: 7px;
					border-radius: 5px;
					background: var(--lux-soft);
					margin-top: 10px;
				}
				.hc-deviation::before {
					content: '';
					position: absolute;
					height: 13px;
					width: 1px;
					background: var(--lux-muted);
					left: 50%;
					top: -3px;
				}
				.hc-deviation i {
					position: absolute;
					top: 0;
					height: 7px;
					border-radius: 5px;
				}

				table.hc-table {
					width: 100%;
					border-collapse: collapse;
					font-size: 11px;
					margin-top: 6px;
					font-variant-numeric: tabular-nums;
				}
				table.hc-table th,
				table.hc-table td {
					padding: 6px 4px;
					border-bottom: 1px solid var(--lux-line);
					text-align: right;
				}
				table.hc-table th:first-child,
				table.hc-table td:first-child {
					text-align: left;
				}
				.hc-sort-btn {
					background: transparent;
					border: 0;
					padding: 0;
					font: inherit;
					font-weight: 700;
					color: var(--lux-text);
					cursor: pointer;
				}

				@container (max-width: 440px) {
					.hc-numbers {
						grid-template-columns: repeat(2, minmax(0, 1fr));
					}
				}
			</style>

			<article class="lux-card">
				<header class="lux-header">
					<div class="lux-symbol">${luxIcon('circuits')}</div>
					<div class="lux-head">
						<h2 data-ref="title">Heizkreise vergleichen</h2>
						<p class="lux-sub" data-ref="subtitle">Warte auf Daten …</p>
					</div>
					<div class="lux-head-right" data-ref="headerBadgeWrap"></div>
				</header>

				<div class="lux-split hc-controls">
					<div class="lux-segments" role="group" aria-label="Messbasis wählen">
						<button type="button" data-ref="btnLive" aria-pressed="false">Live</button>
						<button type="button" data-ref="btnSnapshot" aria-pressed="true">Snapshot</button>
					</div>
					<button type="button" class="lux-btn hc-filter-btn" data-ref="btnIssues" aria-pressed="false">Nur Auffälligkeiten</button>
				</div>

				<div class="lux-metrics cols-4" data-ref="kpiGrid">
					<div class="lux-metric">
						<span class="lux-metric-label" data-ref="kpiSupplyLbl">Vorlauf WP</span>
						<strong data-ref="kpiSupply">\u2013</strong>
						<span class="lux-caption" data-ref="kpiSupplySub">\u2013</span>
					</div>
					<div class="lux-metric">
						<span class="lux-metric-label" data-ref="kpiAvgLbl">\u00d8 Rücklauf</span>
						<strong data-ref="kpiAvg">\u2013</strong>
						<span class="lux-caption" data-ref="kpiMaxDiff">\u2013</span>
					</div>
					<div class="lux-metric">
						<span class="lux-metric-label">Durchfluss ges.</span>
						<strong data-ref="kpiFlow">\u2013</strong>
						<span class="lux-caption" data-ref="kpiFlowSub">\u2013</span>
					</div>
					<div class="lux-metric">
						<span class="lux-metric-label">Messphase</span>
						<strong data-ref="kpiStable">\u2013</strong>
						<span class="lux-caption" data-ref="kpiStableSub">\u2013</span>
					</div>
				</div>

				<div class="lux-note warn hidden" data-ref="fallbackNote"></div>

				<div class="hc-list" data-ref="list"></div>

				<details class="lux-details hidden" data-ref="tableDetails">
					<summary>Sortierbare Kompakt-Tabelle anzeigen</summary>
					<div data-ref="tableWrap"></div>
				</details>

				<p class="lux-sub" style="margin-top:12px">
					Vergleichswert \u2260 vollständiger hydraulischer Abgleich. Raumtemperaturen im Snapshot werden ohne erfasste Raumdaten nicht erfunden.
				</p>

				<footer class="lux-footer">
					<span data-ref="footerMeta">\u2013</span>
					<span data-ref="footerAge">Summary-Alter \u2013</span>
				</footer>
			</article>
		`;
		this.shadowRoot.appendChild(tpl.content.cloneNode(true));
	}

	_collectRefs() {
		super._collectRefs();
		const r = this._refs;
		if (r.btnSnapshot) {
			r.btnSnapshot.addEventListener('click', () => {
				if (this._viewMode !== 'snapshot') {
					this._viewMode = 'snapshot';
					this._scheduleUpdate();
				}
			});
		}
		if (r.btnLive) {
			r.btnLive.addEventListener('click', () => {
				if (this._viewMode !== 'live') {
					this._viewMode = 'live';
					this._scheduleUpdate();
				}
			});
		}
		if (r.btnIssues) {
			r.btnIssues.addEventListener('click', () => {
				this._onlyIssues = !this._onlyIssues;
				this._scheduleUpdate();
			});
		}
		if (r.tableWrap) {
			r.tableWrap.addEventListener('click', ev => {
				const btn = ev.target?.closest?.('button[data-sort]');
				if (!btn) {
					return;
				}
				const key = btn.dataset.sort;
				if (!key) {
					return;
				}
				if (this._sortKey === key) {
					this._sortAsc = !this._sortAsc;
				} else {
					this._sortKey = key;
					this._sortAsc = key === 'name';
				}
				this._lastListSig = '';
				this._scheduleUpdate();
			});
		}
	}

	_renderEmpty(message, badgeQual, badgeLabel) {
		const r = this._refs;
		if (r.headerBadgeWrap) {
			r.headerBadgeWrap.innerHTML = luxBadge(badgeQual, badgeLabel);
		}
		if (r.kpiSupply) {
			r.kpiSupply.textContent = '\u2013';
		}
		if (r.kpiSupplySub) {
			r.kpiSupplySub.textContent = '\u2013';
		}
		if (r.kpiAvg) {
			r.kpiAvg.textContent = '\u2013';
		}
		if (r.kpiMaxDiff) {
			r.kpiMaxDiff.textContent = '\u2013';
		}
		if (r.kpiFlow) {
			r.kpiFlow.textContent = '\u2013';
		}
		if (r.kpiFlowSub) {
			r.kpiFlowSub.textContent = '\u2013';
		}
		if (r.kpiStable) {
			r.kpiStable.textContent = '\u2013';
		}
		if (r.kpiStableSub) {
			r.kpiStableSub.textContent = '\u2013';
		}
		if (r.fallbackNote) {
			r.fallbackNote.classList.add('hidden');
		}
		if (r.tableDetails) {
			r.tableDetails.classList.add('hidden');
		}
		if (r.list) {
			const empty = document.createElement('div');
			empty.className = 'lux-empty';
			empty.textContent = message;
			r.list.replaceChildren(empty);
		}
		this._lastListSig = '';
	}

	_updateView() {
		const r = this._refs;
		if (!r?.title || !r.list) {
			return;
		}

		const cfg = this._settings || {};
		const prefix = this._getInstancePrefix();

		if (!this._modeInitialized && cfg.defaultMode) {
			this._viewMode = cfg.defaultMode === 'live' ? 'live' : 'snapshot';
			this._modeInitialized = true;
		}

		r.title.textContent = String(cfg.title || 'Heizkreise vergleichen');

		const connState = this._getBoolTriState('connected', { staleAfterSec: 0 });
		const isOffline = !prefix || !this._socket || connState === false;
		const sumMeta = this._getStateMeta('summaryJson', { staleAfterSec: 0 });

		if (r.btnSnapshot) {
			r.btnSnapshot.setAttribute('aria-pressed', String(this._viewMode === 'snapshot'));
		}
		if (r.btnLive) {
			r.btnLive.setAttribute('aria-pressed', String(this._viewMode === 'live'));
		}
		if (r.btnIssues) {
			r.btnIssues.setAttribute('aria-pressed', String(this._onlyIssues));
		}

		if (!prefix) {
			if (r.subtitle) {
				r.subtitle.textContent = 'Bitte Adapter-Instanz in den Einstellungen wählen';
			}
			this._renderEmpty('Bitte zuerst eine luxtronik2-controller-Instanz auswählen.', 'missing', 'Keine Instanz');
			return;
		}

		if (isOffline) {
			if (r.subtitle) {
				r.subtitle.textContent = `${prefix} · Keine Verbindung zur Wärmepumpe`;
			}
			this._renderEmpty(
				'Keine Live-Verbindung. Alte Heizkreiswerte werden nicht als aktueller Zustand gezeigt.',
				'missing',
				'Offline',
			);
			if (r.footerAge) {
				r.footerAge.textContent = 'Summary-Alter \u2013';
			}
			return;
		}

		if (sumMeta.isError) {
			if (r.subtitle) {
				r.subtitle.textContent = 'Heizkreis-Summary meldet Qualitätsfehler';
			}
			this._renderEmpty('Fehlerhafte Heizkreis-Summary empfangen (Qualitätsflag).', 'error', 'Fehlerhaft');
			return;
		}

		if (sumMeta.isMissing) {
			if (r.subtitle) {
				r.subtitle.textContent = 'Warte auf circuits_summary_json vom Adapter …';
			}
			this._renderEmpty(
				'Noch keine Heizkreis-Daten empfangen. Falls ungenutzt: Heizkreis-Überwachung in den Adapter-Einstellungen aktivieren.',
				'missing',
				'Keine Daten',
			);
			if (r.footerAge) {
				r.footerAge.textContent = 'Summary-Alter \u2013';
			}
			return;
		}

		const parsed = this._parseJson(sumMeta.confirmedVal, null);
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			if (r.subtitle) {
				r.subtitle.textContent = 'Ungültiges JSON-Format in circuits_summary_json';
			}
			this._renderEmpty('Heizkreis-Summary konnte nicht gelesen werden.', 'error', 'Formatfehler');
			return;
		}

		const data = parsed;
		const rawCircuits = Array.isArray(data.circuits) ? data.circuits : [];
		const sumTs = this._parseTsMs(data.updatedAt) ?? (sumMeta.ts > 0 ? sumMeta.ts : null);
		const sumAgeSec = sumTs !== null ? Math.max(0, (Date.now() - sumTs) / 1000) : null;
		const isSummaryStale = sumAgeSec !== null && sumAgeSec > this.constructor.defaultStaleAfterSec;

		if (r.footerAge) {
			r.footerAge.textContent =
				sumAgeSec !== null ? `Summary-Alter ${luxAgeText(sumAgeSec)}` : 'Summary-Alter \u2013';
		}

		if (rawCircuits.length === 0) {
			if (r.subtitle) {
				r.subtitle.textContent = 'Kein Heizkreis im Adapter konfiguriert';
			}
			if (r.footerMeta) {
				r.footerMeta.textContent = '0 Heizkreise konfiguriert';
			}
			this._renderEmpty(
				'Es sind derzeit keine aktiven Heizkreise in den Adapter-Einstellungen konfiguriert.',
				'info',
				'Nicht konfiguriert',
			);
			return;
		}

		const snapTs = this._parseTsMs(data.lastStableSnapshotTs);
		const hasSnapshot =
			data.hasSnapshot === true ||
			(snapTs !== null &&
				rawCircuits.some(c => c && typeof c === 'object' && this._toNum(c.stableReturnTemp) !== null));
		const isFallbackToLive = this._viewMode === 'snapshot' && !hasSnapshot;
		const isLiveMode = this._viewMode === 'live' || isFallbackToLive;

		// Header-Untertitel & Qualitätsbadge
		if (r.subtitle) {
			if (this._viewMode === 'live') {
				r.subtitle.textContent = 'Live-Werte · keine automatische Ventilkorrektur';
			} else if (hasSnapshot) {
				r.subtitle.textContent =
					snapTs !== null
						? `Stabiler Snapshot · ${new Date(snapTs).toLocaleString('de-DE')}`
						: 'Stabiler Snapshot (gespeichert)';
			} else {
				r.subtitle.textContent = 'Live-Fallback · noch kein stabiler Heiztakt-Snapshot vorhanden';
			}
		}

		if (r.headerBadgeWrap) {
			if (isSummaryStale) {
				r.headerBadgeWrap.innerHTML = luxBadge('stale', 'Summary veraltet');
			} else if (isFallbackToLive) {
				r.headerBadgeWrap.innerHTML = luxBadge('pending', 'Live-Fallback');
			} else if (!isLiveMode) {
				r.headerBadgeWrap.innerHTML = luxBadge('confirmed', 'Snapshot');
			} else {
				r.headerBadgeWrap.innerHTML = luxBadge('info', 'Live');
			}
		}

		if (r.fallbackNote) {
			r.fallbackNote.classList.toggle('hidden', !isFallbackToLive);
			if (isFallbackToLive) {
				r.fallbackNote.textContent =
					'Noch kein stabiler Heiztakt-Snapshot erfasst. Die angezeigten Werte stammen ausdrücklich aus dem aktuellen Live-Zustand.';
			}
		}

		// KPIs (strikt getrennt zwischen Live und Snapshot)
		const kpiSupplyVal = isLiveMode ? this._toNum(data.supplyTemp) : this._toNum(data.stableSupplyTemp);
		const kpiWpRetVal = isLiveMode ? this._toNum(data.wpReturnTemp) : this._toNum(data.stableWpReturnTemp);
		if (r.kpiSupplyLbl) {
			r.kpiSupplyLbl.textContent = isLiveMode ? 'Vorlauf WP (Live)' : 'Vorlauf WP (Snap)';
		}
		if (r.kpiSupply) {
			r.kpiSupply.textContent = luxFmt(kpiSupplyVal, 1, '°C');
		}
		if (r.kpiSupplySub) {
			r.kpiSupplySub.textContent =
				kpiWpRetVal !== null ? `RL WP ${luxFmt(kpiWpRetVal, 1, '°C')}` : isLiveMode ? 'Echtzeit' : 'Snapshot';
		}

		const kpiAvgVal = isLiveMode
			? this._toNum(data.liveAvgCircuitReturn ?? data.avgCircuitReturn)
			: this._toNum(data.stableAvgCircuitReturn ?? data.avgCircuitReturn);
		const kpiMaxDiffVal = isLiveMode
			? this._toNum(data.liveMaxReturnSpread ?? data.maxReturnSpread)
			: this._toNum(data.stableMaxReturnSpread ?? data.maxReturnSpread);

		if (r.kpiAvgLbl) {
			r.kpiAvgLbl.textContent = isLiveMode ? '\u00d8 RL (Live)' : '\u00d8 RL (Snapshot)';
		}
		if (r.kpiAvg) {
			r.kpiAvg.textContent = luxFmt(kpiAvgVal, 1, '°C');
		}
		if (r.kpiMaxDiff) {
			r.kpiMaxDiff.textContent = kpiMaxDiffVal !== null ? `Max-Diff ${luxFmt(kpiMaxDiffVal, 1, 'K')}` : '\u2013';
		}

		const flowLpm = this._toNum(isLiveMode ? data.totalFlowLpm : (data.stableTotalFlowLpm ?? data.totalFlowLpm));
		const flowLph = this._toNum(isLiveMode ? data.totalFlowLph : (data.stableTotalFlowLph ?? data.totalFlowLph));
		if (r.kpiFlow && r.kpiFlowSub) {
			if (flowLpm !== null) {
				r.kpiFlow.textContent = luxFmt(flowLpm, 1, 'l/min');
				const srcHint = data.totalFlowSource === 'calculated' ? ' (ber.)' : '';
				r.kpiFlowSub.textContent = `${luxFmt(flowLph ?? flowLpm * 60, 0, 'l/h')}${srcHint}`;
			} else {
				r.kpiFlow.textContent = '\u2013';
				r.kpiFlowSub.textContent = 'Kein Durchfluss';
			}
		}

		if (r.kpiStable && r.kpiStableSub) {
			const stabMin = this._toNum(data.effectiveStabilizeMin) ?? 15;
			const maxTrans = this._toNum(data.maxTransitTimeMin);
			if (data.isStableHeating === true) {
				r.kpiStable.textContent = 'Stabil';
				r.kpiStableSub.textContent = `ab ${luxFmt(stabMin, 0, 'min')}`;
			} else if (data.heatingStartTs) {
				const elapsed = Math.floor(this._toNum(data.heatingElapsedMin) ?? 0);
				r.kpiStable.textContent = `${elapsed} / ${Math.round(stabMin)} m`;
				r.kpiStableSub.textContent =
					maxTrans !== null && maxTrans > 0 ? `Laufzeit ${luxFmt(maxTrans, 0, 'm')}` : 'Heiztakt läuft';
			} else {
				r.kpiStable.textContent = 'Wartet';
				r.kpiStableSub.textContent = 'Kein Heiztakt';
			}
		}

		// Normalisierung, Filterung & Signatur-Prüfung (verhindert unnötige DOM-Neuerzeugung)
		const normalizedAll = rawCircuits
			.filter(c => c && typeof c === 'object')
			.map(c => this._normalizeCircuit(c, isLiveMode));
		const visible = this._sortNormalized(
			this._onlyIssues ? normalizedAll.filter(nc => nc.hasIssue) : normalizedAll,
		);

		const schemaVer = this._toNum(data.schemaVersion);
		if (r.footerMeta) {
			const uncaptured = !isLiveMode ? normalizedAll.filter(n => n.notYetCapturedInSnapshot).length : 0;
			const parts = [`${normalizedAll.length} Kreise`];
			if (uncaptured > 0) {
				parts.push(`${uncaptured} ohne Snapshot`);
			}
			if (schemaVer !== null) {
				parts.push(`Schema v${schemaVer}`);
			}
			r.footerMeta.textContent = parts.join(' · ');
		}

		const listSig = `${String(sumMeta.confirmedVal || '')}|${isLiveMode}|${this._onlyIssues}|${this._sortKey}|${this._sortAsc}`;
		if (listSig === this._lastListSig) {
			return;
		}
		this._lastListSig = listSig;

		if (r.tableDetails) {
			r.tableDetails.classList.toggle('hidden', visible.length === 0);
		}
		if (visible.length === 0) {
			const empty = document.createElement('div');
			empty.className = 'lux-empty';
			empty.textContent = 'Keine Auffälligkeiten in den verfügbaren Vergleichswerten.';
			r.list.replaceChildren(empty);
			return;
		}

		this._renderCompactTable(visible);

		const frag = document.createDocumentFragment();
		const manifolds = Array.isArray(data.manifolds) ? data.manifolds : [];
		const useGroups = this._sortKey === 'default' && manifolds.length > 0 && visible.some(nc => nc.manifold !== '');

		if (!useGroups) {
			for (const nc of visible) {
				frag.appendChild(this._buildCircuitElement(nc, isLiveMode));
			}
			r.list.replaceChildren(frag);
			return;
		}

		const renderedIds = new Set();
		for (const mRaw of manifolds) {
			if (!mRaw || typeof mRaw !== 'object') {
				continue;
			}
			const m = mRaw;
			const mName = String(m.name || '').trim();
			const mKey = mName.toLowerCase();
			if (!mKey) {
				continue;
			}
			const groupItems = visible.filter(nc => nc.manifold.toLowerCase() === mKey);
			if (groupItems.length === 0) {
				continue;
			}

			const group = document.createElement('div');
			group.className = 'hc-group';

			const head = document.createElement('div');
			head.className = 'hc-group-head lux-split';

			const gTitle = document.createElement('strong');
			gTitle.textContent = `Verteiler ${mName}`;

			const mSupply = this._toNum(isLiveMode ? m.supplyTemp : m.stableSupplyTemp);
			const mDrop = this._toNum(isLiveMode ? m.supplyDropVsWp : m.stableSupplyDropVsWp);
			const mAvg = this._toNum(
				isLiveMode ? (m.liveAvgReturnTemp ?? m.avgReturnTemp) : (m.stableAvgReturnTemp ?? m.avgReturnTemp),
			);
			const mFlow = this._toNum(m.effectiveFlowLpm);

			const statsParts = [];
			if (mSupply !== null) {
				const dropTxt = mDrop !== null ? ` (${mDrop >= 0 ? '+' : ''}${luxFmt(mDrop, 1, 'K')})` : '';
				statsParts.push(`VL ${luxFmt(mSupply, 1, '°C')}${dropTxt}`);
			}
			if (mFlow !== null) {
				statsParts.push(luxFmt(mFlow, 1, 'l/min'));
			}
			if (mAvg !== null) {
				statsParts.push(`\u00d8 RL ${luxFmt(mAvg, 1, '°C')}`);
			}

			const gStats = document.createElement('span');
			gStats.className = 'lux-muted';
			gStats.textContent = statsParts.join(' · ');

			head.appendChild(gTitle);
			head.appendChild(gStats);
			group.appendChild(head);

			for (const nc of groupItems) {
				renderedIds.add(nc.id);
				group.appendChild(this._buildCircuitElement(nc, isLiveMode));
			}
			frag.appendChild(group);
		}

		const unassigned = visible.filter(nc => !renderedIds.has(nc.id));
		if (unassigned.length > 0) {
			const group = document.createElement('div');
			group.className = 'hc-group';
			const head = document.createElement('div');
			head.className = 'hc-group-head';
			const gTitle = document.createElement('strong');
			gTitle.textContent = 'Weitere Heizkreise';
			head.appendChild(gTitle);
			group.appendChild(head);
			for (const nc of unassigned) {
				group.appendChild(this._buildCircuitElement(nc, isLiveMode));
			}
			frag.appendChild(group);
		}

		r.list.replaceChildren(frag);
	}
}

if (!customElements.get('luxtronik-heating-circuits')) {
	customElements.define('luxtronik-heating-circuits', LuxtronikHeatingCircuits);
}
