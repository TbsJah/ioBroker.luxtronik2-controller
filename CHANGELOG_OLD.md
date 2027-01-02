# Older changes

### 0.1.5 (2026-07-09)

- Update Zip

### 0.1.4 (2026-07-09)

- Custom states

### 0.1.3 (2026-07-09)

- Zip process outsourced

### 0.1.2 (2026-07-09)

- NPM release

### 0.1.1 (2026-07-09)

- Readme

### 0.1.0 (2026-07-09)

- initial release
## 2.10.4 (2026-12-28)

**WEBCOMPONENTS**

- Redesigned `<luxtronik-status-card>` (`admin/webcomponents/luxtronik-status-card.js`, `.json`):
    - Replaced the legacy status card with a clean stacked 2-card tile layout (**Wärmepumpe** live status + **Wärmepumpen-Energie** totals since commissioning), selectable via `displayMode` (`both`, `status`, `energy`)
    - Added live tiles for outside, supply, return, hot water, electrical power, and an optional 6th tile (`Live-COP`, `Wärmeleistung`, or `Spreizung`) plus dot-coded status rows (`Betriebszustand`, `Verdichter`, `Warmwasser-Soll`, and optional `Rücklauf-Soll`, `Adapter-Eingriff`, `Zirkulation`)
    - Added lifetime energy totals for thermal energy, electrical energy, calculated SPF (`Arbeitszahl`), compressor hours, compressor starts, and auxiliary heater hours (`ZWE1 + ZWE2`) with optional custom total-counter OIDs (`thermalTotalOid`, `energyTotalOid`)
    - Moved `"Warum?"` diagnostics and sensor age into a collapsible `(i)` info toggle (`showInfoButton`), made quick action buttons opt-in (`showActions`, default `false`), and added responsive `layoutMode` plus granular per-tile/per-row visibility settings

## 2.10.3 (2026-12-27)

- Improved `<luxtronik-pv-cockpit>` (`admin/webcomponents/luxtronik-pv-cockpit.js`):
    - Split **PV-Boosts** duration into **Aktiv** (actual compressor runtime during boost) and **Passiv** (boost active while compressor is idle/saturated) with a detailed hover breakdown
    - Replaced `Sensor veraltet` on the battery tile with a neutral `0 W · Standby (ruhend)` display when the battery rests at `0 W` or enters night standby without timestamp updates
    - Enhanced **Direct-PV** calculation with multi-point interval sampling, separate grid import OID support (`pv_grid_import_dp`), multi-bucket history merging across enabled instances, and automatic cold-start grid sign calibration against `pv_status_json.surplus.netGridW`
    - Hardened PV analytics loading with `try/catch/finally` error handling and added sensor point counts, detected grid polarity, and peak power values to the collapsible `(i)` info line

## 2.10.2 (2026-12-27)

- update workflow

## 2.10.1 (2026-12-27)

- Added widget-specific History / InfluxDB Bucket configurator (`src/widgetHistoryManager.ts`, `src/main.ts`, `admin/jsonConfig.json`):
    - Added `getHistoryInstancesWithBuckets` and `configureWidgetHistory` `onMessage` commands to enumerate installed `influxdb.*`, `history.*`, and `sql.*` instances including real bucket/database names
    - Added Admin settings controls to assign all required data points per widget group (`Takte verstehen`, `PV sinnvoll nutzen`, `Temperatur- & Modusverlauf`, or `Alle Widgets`) with type-specific logging defaults (`move`, `add`, or `missing_only`) while preserving existing logging on external/foreign meters
- Upgraded shared V2 Web Component base (`admin/webcomponents/luxtronik-base.js`):
    - Added 16 dashboard theme presets (`Automatisch`, `Hell`, `Dark`, `Transparent`, `Lovelace`, `AMOLED`, `Glass`, `Material 3`, `Material 3 Dark`, `Frosted Glass`, `Catppuccin Latte/Frappé/Macchiato/Mocha`, `Liquid Glass`, `Liquid Glass Dark`)
    - Added unified `LuxDateRangeController` time-range popover (quick presets from Today to Last Year, editable `Von`/`Bis` timestamps, interactive month calendar with range highlight, and Live reset)
    - Added shared per-OID history instance auto-detection (`common.custom`) and compact collapsible `(i)` info toggle buttons
- Enhanced `<luxtronik-cycle-timeline>` (`admin/webcomponents/luxtronik-cycle-timeline.js`, `.json`):
    - Added time-weighted **Average Outside Temperature** KPI tile with Min/Max display (`showMetricAvgTemp`, `outsideTempOid`)
    - Integrated the date-range popover (`showDateSelector`), automatic per-OID history lookup across all 3 tracks, and multi-day axis formatting
    - Replaced the always-visible coverage note with a collapsible `(i)` header icon, aligned all header pills/badges to a uniform height, and made every KPI and section individually optional in widget settings
- Enhanced `<luxtronik-history-chart>` (`admin/webcomponents/luxtronik-history-chart.js`, `.json`):
    - Integrated the date-range popover (`showDateSelector`), automatic per-OID history lookup for all curves and mode/ZIP bands, dynamic span-based aggregation, and all 16 theme presets
    - Added a collapsible `(i)` info icon in the header and granular visibility toggles (`showHeaderActivePills`, `showLiveReadout`, `showLegend`, `showFooter`)
- Enhanced `<luxtronik-pv-cockpit>` (`admin/webcomponents/luxtronik-pv-cockpit.js`, `.json`):
    - Integrated the date-range popover (`showDateSelector`) into PV Gain & Share analytics, added a **Daylight Window & Autarky** progress bar (`showDaylightBar`), and added **Ø COP (PV vs. Grid)** and **CO₂ Savings** indicators (`showCopCo2Extras`)
    - Replaced permanent `Warum?` and `Donut-Basis` notes with collapsible `(i)` icons, displayed `PV inaktiv` instead of `PV – (veraltet)` during night/inverter standby, renamed `PV-Mitnahme` to `Direkt-PV` with equal-width left-aligned legend chips aligned to the bottom KPI row, and added all 16 theme presets plus granular section toggles

## 2.10.0 (2026-12-26)

- Enhanced `<luxtronik-history-chart>` (`admin/webcomponents/luxtronik-history-chart.js`, `.json`):
    - Added selectable return temperature sensor (`returnSource`: internal `temperature_return`, external `temperature_return_ext`, or both) with an optional toolbar switch (`showReturnSwitch`) and dedicated color/opacity settings
    - Replaced dimmed toolbar mode labels with dynamic top-right active mode/ZIP pills (`HZ aktiv`, `WW aktiv`, `AB aktiv`, `KL aktiv`, `ZIP aktiv`, `EVU-Sperre`, `PV/Pool aktiv`, `2. Erz. aktiv`) shown only while active
    - Added optional data gap filling (`fillGaps`, default `false`) to connect lines continuously across gaps with pre-window anchor loading and synced band/tooltip handling
    - Added responsive Desktop, Tablet, and Mobile layouts (automatic via `ResizeObserver` plus manual `layoutMode` override) with mobile live-value grid, horizontally scrollable legend, compact axes, and docked touch tooltip
- Enhanced `<luxtronik-cycle-timeline>` (`admin/webcomponents/luxtronik-cycle-timeline.js`, `.json`):
    - Added live operating mode and status pills (`Leerlauf`, `Heizen`, `Warmwasser`, `Abtauen`, `Kühlen`, `Verdichter EIN`, `ZIP aktiv`, `PV-Boost`/override) in a single-line header alongside the coverage badge
    - Added window-based **Thermal Energy**, **Electrical Energy**, and calculated **COP** KPI tiles alongside Starts, Median Cycle Length, and Defrosts, with automatic adapter external-meter detection (`cop_oid_thermal_total`, `cop_oid_power_total`), per-OID `common.custom` history lookup, live-power integration fallback, manual OID overrides (`thermalEnergyOid`, `electricalEnergyOid`), and automatic Wh/kWh/MWh conversion
    - Increased the height of the 3 timeline track bars for better readability, added a visually separated decision log dynamically sized to show 3 full entries by default (`decisionVisibleCount`), added a **Modbus vs. EEPROM** channel filter with live counters, fixed timeframe subtitle updates, and added responsive Desktop/Tablet/Mobile layouts (`layoutMode`) with touch tooltip
- Enhanced `<luxtronik-pv-cockpit>` (`admin/webcomponents/luxtronik-pv-cockpit.js`, `.json`):
    - Added a switchable **PV Gain & Share** analytics section (`24 h` / `7 T` / `30 T`, `showGainAnalytics`, `gainDefaultHours`) featuring an interactive SVG donut chart (`PV-Boost`, optional `PV-Mitnahme` from grid/PV history, and `Ohne PV`) plus 4 KPI tiles (**Wärme mit PV**, **Strom mit PV**, **Ersparnis (ca.)** using configurable `gridPriceCt` & `feedInTariffCt`, and **PV-Boosts** count/runtime)
    - Consolidated the PV generation pill and phase status badge into a single-line header and added responsive Desktop, Tablet, and Mobile layouts (`layoutMode`)
- Fixed ZIP shutoff timer race condition and test stability (`src/zipManager.ts`, `src/main.test.ts`):
    - Removed premature synchronous `clearZipTimer()` outside the serialized queue in `startZipTimerAndCountdown()` so stale shutoff timer callbacks cannot cause duplicate switch-on commands during queued ZIP extensions, and completed JSDoc comments
    - Filtered ZIP shutoff timers (`ms >= 10_000`) in the stale-timer regression test in `src/main.test.ts` to ignore short `decisionLogger` debounce timers

## 2.9.5 (2026-12-26)

- Added backwards-compatible Admin `getStateUsages` support (`src/stateUsages.ts`, `src/main.ts`, `src/help.ts`, `io-package.json`): reports user-configured foreign datapoints (COP meters & dynamic tariff, PV sensors, ZIP relays & motion sensors, heating circuit sensors) with `active` flags and instance config links without requiring Admin 8 or js-controller 8
- Added `titleCheckbox: 'enabled'` to the `heating_circuits` accordion (`src/scripts/generateConfig.ts`) for direct circuit toggling in Admin >= 8.3.19 (ignored gracefully on older Admin versions)
- Fixed inverter and parameter scaling/range warnings reported on Alpha Innotec Hybrox 8 (V3.92.3):
    - `Information.12_SystemInfo.pump_frequency` (C0231): automatically normalizes RPM-reporting inverter models (`> 200` -> `/ 60`) to `Hz` in `src/main.ts` while leaving Hz-reporting models unchanged
    - `Information.03_Outputs.pump_pwm` (C0183): added `factor: 10` (tenths of a percent) in `src/mapping/info.ts`
    - `Settings.03_HotWater.extra_dhw_duration` (P1147): added `factor: 60` (controller stores seconds, state displays minutes) in `src/mapping/settings.ts`
    - `Settings.11_SmartGrid.smart_grid_heating_reduction` (P1120): lowered `min` to `-20 K` to match negative controller offsets
    - `Settings.02_Heating.heating_target_temp_room_thermostat` (P1148): lowered `min` to `0 °C` for setups without an active room thermostat
- Replaced plain `setTimeout`/`clearTimeout` calls with `adapter.setTimeout`/`adapter.clearTimeout` (with `AbortSignal.timeout` fallback) across `backupManager.ts`, `decisionLogger.ts`, `modbusManager.ts`, `notificationManager.ts`, `rawFunctions.ts`, `updateManager.ts`, `zipManager.ts`, and `main.ts` to resolve repochecker `[S5005]`, completed JSDoc annotations, aligned `heatpump_duration` in `src/virtualStates.ts`, and expanded regression tests (`src/main.test.ts`, `src/help.test.ts`)

* Enhanced `<luxtronik-history-chart>` (`admin/webcomponents/luxtronik-history-chart.js` & `.json`):
    - Added selectable return temperature sensor (`returnSource`: internal `temperature_return`, external `temperature_return_ext`, or both) with an optional in-chart switch (`showReturnSwitch`) and dedicated color/opacity settings
    - Moved operating mode and ZIP indicators to dynamic top-right active pills (`HZ aktiv`, `WW aktiv`, `AB aktiv`, `KL aktiv`, `ZIP aktiv`, `EVU-Sperre`, `PV/Pool aktiv`, `2. Erz. aktiv`) shown only while active
    - Added optional data gap filling (`fillGaps`, default `false`) to connect lines continuously across gaps with pre-window anchor loading and synced band/tooltip handling
    - Added responsive Desktop, Tablet, and Mobile layouts (automatic via `ResizeObserver` plus manual `layoutMode` override) with mobile live-value grid, horizontally scrollable legend, compact axes, and docked touch tooltip
* Enhanced `<luxtronik-cycle-timeline>` (`admin/webcomponents/luxtronik-cycle-timeline.js` & `.json`):
    - Added live operating mode and status pills (`Heizen`, `Warmwasser`, `Abtauen`, `Kühlen`, `Leerlauf`, `VD EIN`, `ZIP aktiv`, `PV-Boost`/override) to the top-right header
    - Added window-based **Thermal Energy**, **Electrical Energy**, and calculated **COP** KPI tiles alongside Starts, Median Cycle Length, and Defrosts (supporting automatic external meter detection from adapter settings, manual `thermalEnergyOid`/`electricalEnergyOid` overrides, and automatic Wh/kWh/MWh conversion)
    - Expanded the decision log list to display 3 full entries without clipping by default (configurable via `decisionVisibleCount`, `2–10`), added responsive Desktop/Tablet/Mobile layouts (`layoutMode`) with touch tooltip, and fixed subtitle updates on timeframe changes
* Fixed ZIP shutoff timer race condition in `src/zipManager.ts`: removed premature `clearZipTimer()` outside the serialized operation queue in `startZipTimerAndCountdown()` so stale timer callbacks no longer trigger duplicate switch-on commands when a ZIP extension is queued, and completed JSDoc annotations

## 2.9.4 (2026-12-20)

- Fixed false stale-telemetry rejections on unchanged adapter-owned states (`src/actionHandlers.ts`, `src/hupManager.ts`, `src/virtualStates.ts`): evaluate live telemetry freshness against `info.lastUpdate` instead of individual `state.ts` timestamps written via `setStateChangedAsync()`, preventing skipped HUP optimization during steady temperature spreads, `null` spread resets on constant sensor readings, and aborted forced heating/DHW actions after extended idle periods while still blocking genuinely stale polls and bad-quality/unconfirmed states

## 2.9.3 (2026-12-17)

- `mapping/info.ts`
    - Added required virtual states `compressor_runtime_current` and `compressor_runtime_string` under `Information.08_OperatingState`
- `virtualStates.ts`
    - Clarified `heatpump_state_string` to display the actual operating mode name and detailed duration (including days) instead of a generic running text
    - Added continuous compressor runtime tracking across mode transitions (`VD1out.lc` / `Time_WPein_akt`) for `compressor_runtime_current` and `compressor_runtime_string`
    - Aligned `compressor_runtime_*` writes with `isCreatedStateAvailable()`, `>= 0` index guards, and `{ val, ack: true }`

## 2.9.2 (2026-12-17)

- Fixed js-controller 7.0.0 object validation warnings on string timer states (`Settings.07_Tables.*`): `ensureAllObjectsExist()` in `src/objectManager.ts` now applies `common.min` and `common.max` only to `number` states and repairs existing non-numeric objects accordingly
- Fixed HUP optimization stalling with `voltage_state:stale` in `src/hupManager.ts`: removed `maxAgeMs` freshness checks on static setting parameters `heating_system_circ_pump_voltage_nominal` (P0867) and `heating_max_circ_pump_speed` (P1032) while keeping quality (`q`), confirmation (`ack`), and value range validation active

## 2.9.1 (2026-12-17)

- Clarified `Information.08_OperatingState.heatpump_state_string` to state the active operating mode (e.g. "Heizbetrieb seit ...") instead of implying total compressor runtime across mode changes
- Added `Information.08_OperatingState.compressor_runtime_current` and `compressor_runtime_string` to track continuous compressor runtime across mode transitions (Heating / DHW / Defrost) with day formatting

## 2.9.0 (2026-12-17)

- Upgraded shared Web Components base class (`admin/webcomponents/luxtronik-base.js`) to the new V2 design system:
    - Added 3 selectable card themes (`light`, `dark`, `transparent`, plus `auto` host/system detection), 5 semantic accent palettes (`emerald`, `blue`, `amber`, `violet`, `slate`), shared SVG icons, quality badges, and automatic + toggleable `@container` compact layouts
    - Added full `q` / `ack` / timestamp state metadata tracking separating confirmed vs. pending requested values, three-state booleans (`true` / `false` / `null`) to prevent unknown values from displaying as "Off", and proper null/deletion handling (`W03` / `W06`)
    - Added `requestAnimationFrame` render batching (`_scheduleUpdate`), accessible Shadow DOM confirmation dialogs (`_confirmAction`), and visible write/error feedback with edit-mode protection

* Redesigned `<luxtronik-status-card>` (`admin/webcomponents/luxtronik-status-card.js` & `.json`) on top of `LuxtronikBaseCard`:
    - Applied the V2 design system with selectable themes (`auto`, `light`, `dark`, `transparent`), accent palettes, automatic + toggleable compact layout, collapsible details, and contextual "Why?" status explanations
    - Replaced duplicate socket/formatting logic with the shared `q`/`ack`/freshness contract, three-state booleans for compressor/ZIP/PV boost, and separated confirmed vs. pending DHW setpoints (`W03` / `W06`)
    - Added optional confirmation dialogs, offline/edit-mode button locking, and visible write status/error feedback for quick actions

* Redesigned `<luxtronik-dhw-tank>` (`admin/webcomponents/luxtronik-dhw-tank.js` & `.json`) in the V2 design system:
    - Added selectable themes (`auto`, `light`, `dark`, `transparent`), accent palettes (default `blue`), compact layout, and a temperature gradient scale showing actual, confirmed target, recharge threshold, and pending setpoint markers
    - Strictly separated confirmed setpoint, local preview draft, and unconfirmed (`ack=false`) pending requests, clearing input values on data loss and reading valid min/max bounds from the ioBroker object definition (`W03` / `W06`)
    - Split "Save target", "Heat once", and "Circulation (ZIP)" into three distinct, labeled actions with optional confirmation dialogs and explicit visibility for unconfirmed ZIP stop/start states

* Redesigned `<luxtronik-pv-cockpit>` (`admin/webcomponents/luxtronik-pv-cockpit.js` & `.json`) in the V2 design system:
    - Added selectable themes (`auto`, `light`, `dark`, `transparent`), accent palettes (default `emerald`), compact container layout, threshold progress bar, and explanatory "Why?" card distinguishing net surplus from heat pump compensation
    - Removed misleading 0 W fallbacks for missing/stale/faulty grid, battery, and heat pump readings and added `updatedAt` snapshot staleness detection alongside `info.connection`
    - Updated countdown expiry handling to show "awaiting evaluation/confirmation" instead of prematurely assuming an active boost, and surfaced partial DHW/heating boost application and write/rollback errors separately

* Redesigned `<luxtronik-schedule-radar>` (`admin/webcomponents/luxtronik-schedule-radar.js` & `.json`) in the V2 design system:
    - Added selectable themes (`auto`, `light`, `dark`, `transparent`), accent palettes (default `amber`), compact layout, interactive `Mo`–`So` weekday navigation with today indicator, and a "next scheduled change" forecast across all three tracks
    - Added strict time/table validation and `q`/`ack` quality checks so missing, unconfirmed, or malformed timer tables are never shown as active release phases (`W03` / `W06`)
    - Added interval merging alongside previous-day midnight carryover, separated current operating mode (`WP_BZ_akt`) from schedule release status, and avoided redundant DOM rebuilds when table signatures are unchanged

* Redesigned `<luxtronik-cycle-timeline>` (`admin/webcomponents/luxtronik-cycle-timeline.js` & `.json`) in the V2 design system:
    - Added selectable themes (`auto`, `light`, `dark`, `transparent`), accent palettes (default `amber`), responsive compact container layout, and window KPIs (starts in window, short-cycle share, median cycle duration, defrost count, and data coverage)
    - Fixed backward extrapolation (`W04`): queries an explicit pre-window anchor point and renders missing ranges or bad-quality samples as "Unknown / unrecorded" instead of stretching the first known state across the full window
    - Bound history queries, anchor lookbacks, logger checks, and custom Track 3 subscriptions to socket/instance generations and surfaced history limit truncation

* Redesigned `<luxtronik-cop-cockpit>` (`admin/webcomponents/luxtronik-cop-cockpit.js` & `.json`) in the V2 design system:
    - Added selectable themes (`auto`, `light`, `dark`, `transparent`), accent palettes (default `blue`), interactive period switcher (`Heute`, `7 Tage`, `Monat`, `Jahr`), accessible tabular view, and responsive compact layout eliminating horizontal overflow on narrow tiles (~300 px)
    - Subscribed to `Information.16_Efficiency.Live.live_quality_json` to clearly label measured vs. estimated live power, sample windows, and JAZ measurement start, and separated defrost, backup-heater-only, and cooling (`EER`) operating states
    - Added proper negative electricity price/cost formatting, explicit fallback tariff warning badges, unknown PV coverage hints, and `q`/`ack`/freshness handling (`W03` / `W06`)

* Redesigned `<luxtronik-heating-circuits>` (`admin/webcomponents/luxtronik-heating-circuits.js` & `.json`) in the V2 design system:
    - Added selectable themes (`auto`, `light`, `dark`, `transparent`), accent palettes (default `violet`), responsive compact layout, centered deviation bars, and a sortable compact comparison table under `<details>`
    - Strictly separated Snapshot and Live views so missing snapshot room temperatures never fall back to live readings, and explicitly labeled live fallbacks as well as uncaptured circuits in Snapshot mode
    - Distinguished offline, missing summary, faulty summary, and unconfigured states, displayed summary age and per-circuit sensor quality, and skipped redundant DOM rebuilds when summary signatures are unchanged

* Redesigned `<luxtronik-hydraulics-flow>` (`admin/webcomponents/luxtronik-hydraulics-flow.js` & `.json`) in the V2 design system:
    - Added selectable themes (`auto`, `light`, `dark`, `transparent`), accent palettes (default `emerald`), compact vertical stacking on narrow cards, and optional subtle flow animation respecting `prefers-reduced-motion`
    - Preferred centralized `16_Efficiency.Live` power & `live_quality_json` sources with clear measured/estimated/fallback labeling, separated heating/DHW/defrost/cooling/ZWE operating modes, and stopped deriving missing actuator states from compressor state
    - Surfaced measurement age, unconfirmed ZIP stop/start requests (`ack=false`), offline/edit-mode button locks, optional confirmation dialogs, and visible write feedback

* Redesigned `<luxtronik-hydraulics-flow-extended>` (`admin/webcomponents/luxtronik-hydraulics-flow-extended.js` & `.json`) in the V2 design system:
    - Fixed `W01` unit bug in `_toWatts()`: removed magnitude-based `< 30` kW guessing and resolved external power units strictly from explicit widget settings (`elecPowerUnit` / `thermalPowerUnit`), adapter configuration, or ioBroker object metadata (`common.unit`)
    - Subscribed to `Information.16_Efficiency.Live.live_quality_json`, cleaned up the three non-existent fallback state paths, routed all foreign/config updates through `rAF` batching (`_scheduleUpdate`) with socket/instance generation guards, and stopped deriving unknown actuator states from compressor state
    - Added V2 theme/accent/compact support (backwards-compatible with legacy `cardBackground`), light/dark-adaptive SVG colors, strict live/snapshot separation for heating circuits, confirmation dialogs for quick actions, and eliminated `0 W` fallbacks on missing/stale energy footer sensors

* Redesigned `<luxtronik-heatcurve-tuner>` (`admin/webcomponents/luxtronik-heatcurve-tuner.js` & `.json`) in the V2 design system:
    - Added selectable themes (`auto`, `light`, `dark`, `transparent`), accent palettes (default `violet`), and a responsive 3-anchor compact fallback eliminating horizontal overflow at ~300 px
    - Separated confirmed curve offset, local preview draft, and unconfirmed (`ack=false`) pending requests, clamped slider bounds strictly to the backend object definition (`Settings.02_Heating.heating_temperature`), and withheld reference curves when parameters are missing or stale (`W03`)
    - Added real return/target points, heating limit marker, active override/PV boost visibility, optional confirmation dialogs, and explicit explanatory disclaimer

* Redesigned `<luxtronik-diagnostics-feed>` (`admin/webcomponents/luxtronik-diagnostics-feed.js` & `.json`) in the V2 design system:
    - Added selectable themes (`auto`, `light`, `dark`, `transparent`), accent palettes (default `slate`), compact wrapping tabs for narrow cards (~300 px), service KPIs (native writes today, firmware, last poll age), and explicit timezone labels on timestamps
    - Separated missing/faulty history states from confirmed empty error/outage logs so missing data never triggers a false green "all clear" status (`W03` / `W06`)
    - Verified active Modbus channel configuration before enabling the optional error-reset button (`B01`), guarded actions with confirmation dialogs and visible write feedback, and surfaced unconfirmed ZIP stop states

* Redesigned `<luxtronik-health-monitor>` (`admin/webcomponents/luxtronik-health-monitor.js` & `.json`) in the V2 design system:
    - Added selectable themes (`auto`, `light`, `dark`, `transparent`), accent palettes (default `amber`), compact layout, and a `24 h` / `7 Tage` recent cycle summary (starts, short-cycle share, median duration, defrosts) clearly separated from the lifetime `hours / starts` gauge
    - Replaced misleading "VD1 Aus" defaults on missing/stale data with explicit three-state status badges (`VD1 läuft` / `VD1 Aus` / `VD1 unbekannt`), surfaced active defrost and backup-heater states, and added counter-reset detection (`W03` / `W06`)
    - Made cycle rating thresholds (`warnMinutes`, `goodMinutes`, `targetMinutes`) configurable with model/weather context, added lock-timer reasons and last pump/cycle optimization notes, and reframed write counters accurately as native adapter commands rather than physical EEPROM wear

* Redesigned `<luxtronik-history-chart>` and `<luxtronik-dta-analytics>` (`admin/webcomponents/`) in the V2 design system (completing the full 14-widget V2 overhaul):
    - Added selectable themes (`auto`, `light`, `dark`, `transparent`), accent palettes, and compact layouts across all Web Components
    - `<luxtronik-history-chart>`: broke lines across real data gaps and bad-quality samples, guarded live-point appending by freshness/quality, added pre-window anchors for mode/ZIP bands, bound history queries to socket/instance generations, and added keyboard & touch tooltip navigation
    - `<luxtronik-dta-analytics>`: replaced blocking fetch flags with socket/instance/timeframe generation guards (`W02`), separated Cooling mode `7` runtime from Heating (`W05`), prevented missing history from rendering fake zero KPIs (`W06`), added DST-safe day lengths, TTL-cached logging checks, and visible data-origin/coverage badges

## 2.8.0 (2026-12-17)

- `actionHandlers.ts`
    - Added strict sensor quality (`q === 0`), freshness, and number validation (B06)
    - Blocked forced heating on unknown operating states
    - Deferred storing original DHW target until after write
    - Added structured `ActionExecutionResult`

- `backupManager.ts`
    - Added `AbortController` to cancel active downloads on shutdown
    - Classified backup errors and published diagnostic status JSON
    - Prevented same-second filename collisions with strict retention date validation
    - Extended DTA header/payload validation against error pages

* `codes.ts`
    - Typed localized code catalogs with explicit English fallback
    - Separated error, outage, operating-state, and HP-type domains with `CODE_CATALOG_META`
    - Added `resolveCode()` preserving numeric IDs for unknown codes and handling code `0` per domain
    - Added language-independent `buildCodeEventKey()`

* `configValidator.ts`
    - Aligned sensor checks and PV preview on shared quality (`q`), `ack`, freshness, and unit validation
    - Blocked PV preview status on invalid/stale mandatory sensors
    - Checked per-operation Modbus/SHI support (`supportsWrite`) instead of blanket Modbus status
    - Reported invalid numbers and custom factors with field references and suggestions
    - Framed EEPROM checks as routing estimates and published structured diagnostic JSON

* `convert.ts`
    - Split API into explicit clock time, duration, UTC date, and local date (DST-aware) converters
    - Tightened ISO-8601 offset validation and Int32 Unix timestamp boundary handling
    - Distinguished reset (`0`), missing, and invalid values in structured time/timestamp formatters
    - Documented `TIMESTAMP_CONVENTIONS` (device UTC vs. browser/host local time)
    - Added explicit power/energy unit converters without magnitude heuristics

* `copManager.ts`
    - Replaced 7-entry history with calendar-dated schema v2 enforcing a true 7-day window (B05)
    - Conservatively migrated undated legacy 7d history without inventing dates
    - Reported true age/window for meter-derived and hydraulic live power and handled missing compressor states
    - Added persistent pending booking journal (`pending_tx_json`) for crash/rollback recovery
    - Exposed JAZ measurement start (`lifetime_jaz_since`) and kept Cooling/EER strictly separated

* `costManager.ts`
    - Rejected unconfirmed (`ack=false`) tariffs/meters and added tariff unit mismatch detection
    - Added persistent booking recovery journal (`cost_pending_tx_json`) for crash/rollback recovery
    - Marked grid-balance PV coverage explicitly as modeled alongside `pvShareStatus`
    - Adapted external tariff max-age limits to source profiles (hourly vs. daily/static)
    - Exposed period coverage, fallback price, and negative dynamic price flags in `cost_summary_json`

* `decisionLogger.ts`
    - Enforced hard 200-key cap on dedupe map during bursts
    - Coalesced burst writes and bounded DB waits with timeout and shutdown abort
    - Prevented post-shutdown re-registration after `clearDecisionLog()`
    - Standardized `eventKind`, `source`, `channel`, and `confirmationState` fields
    - Deep-cloned entries and `metrics` to prevent nested mutation

* `heatingCircuitManager.ts`
    - Tracked missing, invalid, and future sensor timestamps explicitly instead of assuming freshness
    - Versioned snapshots (`schemaVersion: 2`) with full calibration/target/pipe/evaluation signatures and conservative legacy discard
    - Published `null` consistently on invalid live/derived states while preserving stable snapshots separately
    - Added heuristic methodology disclaimer and sensor/snapshot coverage summary

* `help.test.ts`
    - Cross-checked `ADAPTER_COMMANDS` bidirectionally against `src/main.ts` `onMessage()` handlers
    - Added parameter, return, and write/read-only side-effect contract assertions per command
    - Verified documentation of diagnostic, quality, and recovery states in `ADAPTER_HELP`

* `help.ts`
    - Added missing `runDtaBackup` (`write: true`) to `ADAPTER_COMMANDS` and `ADAPTER_HELP`
    - Derived command list and help text from structured `ADAPTER_COMMAND_SPECS`
    - Documented parameters, return contracts, side effects, and operating mode constraints
    - Separated hardware-affecting actions from read-only diagnostic/preview actions and listed quality/diagnostic JSON states

* `historyConfigurator.ts`
    - Aborted safely on failed target instance verification instead of assuming existence
    - Serialized concurrent sync calls and documented managed vs. user-preserved custom flags
    - Synced `HISTORY_RULES` with live power/COP states and exported `HISTORY_ANALYSIS_POLICY`
    - Published structured per-state status report (`history_config_status_json`) with retention gap detection

* `hupManager.ts`
    - Validated pump type, spread, and voltage states for quality (`q`), `ack`, and freshness
    - Added central bounds/step validation (`validateHupBounds`, step cap `<= 2.0 V`)
    - Added heating-cycle stability guard across mode transitions
    - Handled failed writes without advancing cooldown and published `hup_status_json` diagnostics

* `logger.ts`
    - Guarded against late post-shutdown logs and safely handled fallback reassignment on `unregisterLogger()`
    - Added bounded per-instance throttling for repeated sensor/network errors with `critical` bypass
    - Added machine-readable log codes, context metadata, and `getRecentStructuredLogs()`
    - Documented custom debug-to-info redirection and volume limits (`LOGGER_POLICY`)

* `luxtronik2.d.ts`
    - Replaced implicit-`any` ambient declarations with explicit typed interfaces
    - Kept legacy modules conservatively until full import inventory confirms removal

* `zipManager.ts`
    - Validated persisted backups strictly before restore and preserved invalid backups as `recovery_error` (B04)
    - Added timeouts to display, relay, Modbus, and storage promises inside the serial queue
    - Re-checked shutdown lock and run generation across async await phases
    - Published structured runtime/recovery status (`zip_status_json`) separating running, unconfirmed stop, and recovery errors

* `virtualStates.ts`
    - Validated quality (`q`), `ack`, and freshness for energy sums and temperature spread, setting unknown derived states to `null`
    - Isolated custom-state updates per entry and standardized `datetime` formatting (`device_utc`)
    - Added explicit `domain`, `eventKey`, `isoUtc`, and `timeReference` to error/outage history JSON
    - Separated active faults from normal operating modes and preserved unknown code IDs
    - Added automatic and explicit timer-table JSON cache invalidation (`invalidateTimerTableCache`)

* `utils.ts`
    - Added cycle-free `readReliableNumberState()` separating missing, invalid, stale, bad-quality, unconfirmed, and genuine `0` values
    - Tightened `getNumber()` against trailing text and booleans
    - Added `delayWithStatus()` and `abortAdapterDelays()` with `AbortSignal`, deadlines, and shutdown teardown

* `updateManager.ts`
    - Added per-instance single-flight to coalesce concurrent manual and cron checks
    - Added `AbortController` tracking (`abortActiveUpdateChecks`) to cancel active HTTPS requests on shutdown
    - Handled corrupted channel trackers and newly enabled channels conservatively
    - Added per-channel dispatch deadlines so hanging channels cannot block verified confirmations
    - Improved `Content-Disposition` filename/version parsing and published `firmware_check_status_json` diagnostics

* `types.ts`
    - Replaced `any` / `Record<string, any>` boundaries with typed `LuxtronikAdapterConfig` and `ioBroker.StateValue`
    - Added shared contracts for operation outcomes, channels, recovery, sensor samples, and raw controller snapshots
    - Added narrow manager port interfaces decoupled from the full `LuxtronikAdapter`

* `svgGenerator.ts`
    - Clamped extreme setpoints (`5–90 °C`) and bounded Y-axis grid lines (`HEAT_CURVE_CONVENTIONS`)
    - Labeled the preview explicitly as a simplified linear reference curve and handled equal/inverted endpoints
    - Added optional parallel offset curve, heating limit indicator, and live return target/actual markers
    - Added Light/Dark/Auto theme support with shape- and text-coded legend (no color-only encoding)

* `stateMapping.ts` & `mapping/*.ts`
    - Fixed B01 (P0): removed placeholder native ID `3000` from `error_reset` and enforced strict `modbus_only` capability with no native TCP fallback
    - Removed placeholder native IDs (`9991–9997`, `9999`) from `BOSUPout`–`FRH_out` and `watchdog`
    - Added explicit `capability`, `protocolSupport`, `writePersistence`, `timeSemantics`, `maxAgeSec`, `min`/`max`, and `DYNAMIC_STATE_SCHEMA` contracts
    - Marked derived timer-table and history JSON states read-only (`isDerivedJson: true`) and unified timer slot key generation (`TIMER_SLOT_GROUPS`, `getTimerSlotKey`)
    - Added `Actions.action_last_result_json` and updated `heating_temperature` offset unit to `K`

* `rawFunctions.ts`
    - Enforced explicit native-write allowlist from `STATE_MAPPING` and writable custom parameters, blocking B01 (`3000`) and `modbus_only` targets
    - Added socket-level and `unref()` fallback timeouts independent of adapter timers
    - Aborted queued `queueWrite` and TCP operations cleanly on shutdown (`abortAllTcpConnections` / `resetTcpShutdownState`)
    - Added timestamp/source freshness tracking for `currentRawParams` Read-Before-Write cache (`markRawParamsSnapshot`, `getRawParamsCacheMeta`)
    - Added explicit handling for unknown firmware versions

* `modbusManager.ts`
    - Fixed B03 (P0): wrote SHI target registers before enabling mode registers, backed up prior values, and added reverse-order rollback on partial errors
    - Tracked unconfirmed partial SHI interventions in explicit `recovery` state (`getRecoveryState()`)
    - Restricted coil writes strictly to `boolean` or `0`/`1`
    - Published diagnostics (`modbus_status_json`) with queue depth, availability, retry schedule, last error, and recovery state
    - Added per-operation deadlines and shutdown cancellation (`abortPendingOperations`)

* `notificationManager.ts`
    - Replaced `deliveryCycle` with per-alarm `nextAttemptAt` and bounded exponential backoff to avoid duplicate retries within the same poll pass
    - Added per-channel timeout and `AbortSignal` support for ioBroker Notification Center
    - Added controlled shutdown/reset cancellation (`prepareNotificationShutdown`, `resetNotificationShutdownState`)
    - Published structured notification diagnostics (`notification_status_json` & `getNotificationDiagnostics()`)
    - Made alarm event keys language-independent (`entry.eventKey` / `<domain>:<code>:<timestamp>`)

* `objectManager.ts`
    - Enforced strict custom factor parsing (`parseCustomFactorStrict`) rejecting trailing text and multi-part fractions with field-referenced warnings
    - Added central validation of custom `source`, `type`, register bounds, reserved IDs, and read-only native counter parameters
    - Confirmed DB deletions before evicting objects from local caches in cleanup routines and added `migrateObsoleteManagerObjects()`
    - Protected all `DYNAMIC_STATE_SCHEMA` and manager diagnostic states during cleanup
    - Preserved `common.custom` and user metadata during object repairs and aligned `write` flags with state channel capabilities

* `pvManager.ts`
    - Fixed B02 (P0): validated ioBroker `q` quality flags, timestamps, and state deletions (`null`/`undefined`), cancelling active start timers immediately on invalid mandatory telemetry
    - Published detailed per-sensor status (value, age, source, quality) and fixed stale auxiliary sensors being reported as fresh
    - Added separate per-target boost/revert tracking (`wwState`, `hzState`, `partialActivation`, `recovery_required`)
    - Added shutdown locking (`preparePvShutdown`, `resetPvShutdownState`) and controlled draining of in-flight evaluations
    - Clarified modeled power balance (`balanceNote`) in PV cockpit status

* `mappingValidator.ts`
    - Added P0/B01 validation blocking numeric native write IDs on `modbus_only` states, writable virtual actions, writable derived JSONs, and reserved/placeholder IDs
    - Added consistency checks for `min`/`max` bounds, scaling factors, measurement units (including W01 `W`), `clock_time` ranges, and Legacy/SHI Modbus declarations
    - Added validation for `DYNAMIC_STATE_SCHEMA` and web component state paths (`validateWebStatePaths`, `ALLOWED_WEB_COMPATIBILITY_PATHS`)
    - Categorized issues into `dangerous_write_path`, `schema_error`, `intentional_alias`, and `unverified`

* `main.ts`
    - Fixed B01 (P0): routed writes strictly through `resolveWriteChannelContract()`, preventing native TCP fallback for `error_reset` and other `modbus_only` states
    - Fixed B02 (P0): forwarded foreign sensor deletions (`null`) to `pvManager` before returning early
    - Fixed `LuxtronikAdapterConfig` typing and replaced unsafe casts with type-safe helpers and confirmed-state quality checks
    - Separated hardware communication failures from downstream DB/manager errors in `updateData()` so manager exceptions do not trigger false offline states
    - Added full shutdown locking and pending TCP/Modbus cancellation on `onUnload()`, plus `Actions.action_last_result_json` status reporting

* `lib/adapter-config.d.ts` & `scripts/generateConfig.ts`
    - Explicitly typed all adapter configuration sections (PV, COP/Cost, Heating Circuits, Modbus, Notifications, Backup, Updates, History, Custom, Simulation), separated `RawUiAdapterConfig`, and documented deprecated legacy keys
    - Enforced strict pre-write abort in `generateConfig.ts` on mapping or UI-default consistency errors, added `--check`/`--dry-run` mode, and switched to atomic idempotent file replacement
    - Hardened legacy 14-to-6-tab migration against partial tabs while preserving unknown user-added tabs and panels
    - Updated Admin UI help texts with telemetry quality, W01 Watt unit, Modbus-only safety, and recovery state diagnostics

* `main.test.ts`
    - Added permanent regression tests for B01, B02, B03, and W01 alongside strict factor parsing, DB delete error safety, `common.custom` preservation, Notification Center deadlines/backoff, TCP shutdown abort, web path validation, and `generateConfig` idempotency

## 2.7.3 (2026-12-15)

- Fixed CodeQL security scanning alerts:
    - Hardened HTML tag stripping in `src/updateManager.ts` (`js/incomplete-multi-character-sanitization`) by repeating tag removal until stable before decoding HTML entities
    - Added explicit read-only default `permissions` (`contents: read`) to `.github/workflows/test-and-release.yml` (`actions/missing-workflow-permissions`) while retaining write permissions solely for the `deploy` job

- Removed `@iobroker/dev-server` from `devDependencies` and updated `package-lock.json` to resolve transitive development security alerts (`xmldom`, `form-data`, `serialize-javascript`, `request` chain)

## 2.7.2 (2026-12-15)

- Hardened ZIP rollback recovery and display formatting in `src/zipManager.ts`: evaluated rollback results on partial activation failures (preserving `originalZipConfig`, keeping `Virtual_ZIP_Status = true`, and scheduling bounded retries) and formatted restored raw timer values into proper `HH:MM:SS` strings via `formatTimerSecondsToTime()`
- Decoupled alarm delivery from polling and fixed history/identity edge cases in `src/notificationManager.ts` & `src/main.ts`: initialized error/outage monitoring even on empty `[]` histories, introduced a per-adapter serialized background delivery worker (`awaitDelivery: false`), identified events by composite keys (`timestamp:code:description`) so same-second errors are never merged, and treated empty Telegram responses (`{}`) without positive indicators as unconfirmed
- Tracked confirmed firmware update notifications per channel in `src/updateManager.ts` (`hidden.update_manager.last_notified_channels`) so versions are only marked fully notified after all active channels confirm delivery
- Added exponential-backoff availability recovery and consistent disconnect handling in `src/modbusManager.ts` & `src/main.ts` so Modbus recovers automatically after an offline startup and updates `isAvailable` cleanly on read/write connection failures
- Fixed `runDtaBackup` message routing with callbacks and enforced numeric string normalization & bounds checks in `syncConfigValue()` in `src/main.ts`
- Hardened sensor quality, freshness, deletion, and slug collision handling across `src/heatingCircuitManager.ts`, `src/copManager.ts`, `src/costManager.ts`, and `src/main.ts`: rejected bad-quality (`q !== 0`) and stale sensors/tariffs, forwarded foreign `state = null` deletions to invalidate live heating-circuit values while preserving stable snapshots, reserved all global heating-circuit state IDs, and expanded the regression test suite (`src/main.test.ts`) to 71 tests

## 2.7.1 (2026-12-15)

- Hardened ZIP run-generation tracking and original backup sourcing in `src/zipManager.ts`: bound shutoff timers and stop retries to monotonic run generations so stale timer callbacks cannot cancel newer ZIP extensions, and prioritized hardware raw parameters (or confirmed `ack: true` states only) over unconfirmed user values when saving `originalZipConfig`
- Upgraded alarm delivery reliability in `src/notificationManager.ts`: added Telegram delivery confirmation via `sendToAsync`/callback with timeout and response validation (distinguishing confirmed, unconfirmed, and failed deliveries), replaced single pending alarm slots with bounded FIFO per-channel delivery queues for errors and outages so newer alarms never displace older retries, and applied the 60-minute flow outage cooldown immediately on the first confirmed channel delivery
- Expanded the Mocha regression test suite (`src/main.test.ts`) with targeted tests for ZIP run generations, unconfirmed backup values, Telegram error/timeout confirmation, FIFO alarm queues, and partial-delivery flow cooldowns

## 2.7.0 (2026-12-15)

- Fixed live power calculation, external sensor quality checks, and cycle handling in `src/copManager.ts`: removed the `< 30` kW heuristic so small Watt values (`20 W`) stay in Watts, validated quality flags (`q`) and timestamp age on external power sensors, decoupled optional sensor errors from cost processing, prevented `0 W` during active operation from blocking meter fallbacks, averaged coarse meter impulses over real impulse time windows, and reset derived power state across compressor/mode changes
- Enabled the `processCostData()` idle fast path in `src/costManager.ts` even when unused categories (such as cooling) have `null` meter values
- Hardened ZIP timers, runtime state tracking, and original configuration backups in `src/zipManager.ts`: clamped excessive durations against Node 32-bit timer overflow, kept existing timers intact when replacement timer creation fails, separated confirmed running state from unconfirmed stops (`Virtual_ZIP_Status = true`), and validated completeness of required original backup registers before modifying hardware
- Decoupled notification channels and added bounded retries in `src/notificationManager.ts` so failures in one channel do not block others and failed deliveries are retried up to 3 times without advancing error/outage timestamps prematurely
- Improved unique slug generation and snapshot age/config-signature validation in `src/heatingCircuitManager.ts`, added boolean value and quality-flag checks in `src/configValidator.ts`, and expanded regression tests in `src/main.test.ts`

## 2.6.5 (2026-12-15)

- Added central live efficiency and synchronized JAZ datapoints under `Information.16_Efficiency.Live` (`live_thermal_power`, `live_electrical_power`, `live_cop`, `lifetime_jaz`) in `src/copManager.ts` and protected the channel from startup cleanup in `src/objectManager.ts`:
    - Added safe mapping lookup (`getMappedStateSafe`) in `src/copManager.ts` and removed the non-existent `'power_consumption'` key check
    - Calculates current electrical power (`W`) from configured heat pump power sensors (`pv_wp_power_dp`), internal controller states, or meter deltas
    - Calculates current thermal power (`W`) during active compressor/ZWE cycles (excluding defrost) from direct heat output, meter deltas, or the bounded hydraulic fallback (`heat_amount_flow_rate × 1.163 × ΔT`) and clamps `live_cop` to plausible ranges (`<= 7.5`)
    - Calculates `lifetime_jaz` from the synchronized `Total` COP buckets (with fallback to `cop_total_year`) instead of dividing unsynchronized lifetime thermal and electrical meter totals
- Updated `<luxtronik-cop-cockpit>` and `<luxtronik-hydraulics-flow-extended>` (`admin/webcomponents/`) to read live thermal/electrical power, live COP/EER, and synchronized JAZ directly from `Information.16_Efficiency.Live.*`, and added an opt-in `showApproxThermal` setting in `<luxtronik-hydraulics-flow-extended>` so estimated thermal power and live COP without a dedicated heat sensor are hidden by default and clearly marked with `~` when enabled

## 2.6.4 (2026-12-14)

- Added central live efficiency and synchronized JAZ datapoints under `Information.16_Efficiency.Live` (`live_thermal_power`, `live_electrical_power`, `live_cop`, `lifetime_jaz`) in `src/copManager.ts` and protected the channel from startup cleanup in `src/objectManager.ts`:
    - Calculates current electrical power (`W`) from configured heat pump power sensors (`pv_wp_power_dp`), internal controller states, or meter deltas
    - Calculates current thermal power (`W`) during active compressor/ZWE cycles (excluding defrost) from internal heat output, meter deltas, or the hydraulic fallback (`heat_amount_flow_rate × 1.163 × ΔT`)
    - Calculates `lifetime_jaz` from the synchronized `Total` COP buckets (with fallback to `cop_total_year`) instead of dividing unsynchronized lifetime thermal and electrical meter totals
- Updated `<luxtronik-cop-cockpit>` and `<luxtronik-hydraulics-flow-extended>` (`admin/webcomponents/`) to read live thermal/electrical power, live COP/EER, and synchronized JAZ directly from `Information.16_Efficiency.Live.*`, removing redundant client-side power calculations

## 2.6.3 (2026-12-13)

"declareUsedResources": false,

## 2.6.2 (2026-12-13)

- Reduced info-log noise in `src/virtualStates.ts`: moved recurring `History for Information.06_ErrorLog.Fehlerspeicher / Information.07_Outages.Abschaltungen updated from raw data.` messages from `info` to `debug`
- Fixed thermal power and live COP calculation in `<luxtronik-hydraulics-flow-extended>` and `<luxtronik-cop-cockpit>` (`admin/webcomponents/`):
    - Removed the `flow × |ΔT| × 1.163` fallback estimation that produced false idle thermal power values, removed the non-existent `Information.16_Efficiency.Total.cop_live` subscription, and restricted live thermal power and live COP strictly to active compressor/ZWE cycles using configured or internal heat/electricity sources with tick-anchored counter deltas
    - Added today's COP (`cop_total_today`) alongside Live COP and annual JAZ in `<luxtronik-hydraulics-flow-extended>`
    - Added `system.adapter.<instance>` config loading in `<luxtronik-cop-cockpit>` so externally configured thermal/electricity meters (`cop_oid_thermal_total`, `cop_oid_power_total`, `pv_wp_power_dp`) are reflected in lifetime hero KPIs and Live COP
- Improved manual and automated DTA downloads (`src/backupManager.ts`, `src/main.ts`, `src/scripts/generateConfig.ts`, `admin/jsonConfig.json`):
    - Added a server-side `Save DTA via Adapter now` (`runDtaBackup`) button in _System & Maintenance → Backup & Diagnostics_ to bypass Microsoft Edge's HTTP download warning
    - Extended the DTA endpoint fallback chain to `/NewProc` → `/procdta` → `/proclog` with debug HTTP status logging, updated the second direct browser link from `/proclog` to `/procdta`, and fixed the broken HTML link in `backupInfo`
- Fix issues reported by ioBroker Repository Checker

## 2.6.1 (2026-12-11)

Readme/ Documentation adjusted and revised

## 2.6.0 (2026-12-10)

- Added switchable `@iobroker/web-components` widget `<luxtronik-dta-analytics>` (`admin/webcomponents/luxtronik-dta-analytics.js`, `.json`) inspired by DTA analytics dashboards:
    - **Three switchable views:** **Overview** (current temperatures/status, 7-day vs. 30-day KPI cards with sparklines, and firmware history timeline from `Information.12_SystemInfo.firmware`), **Time Series** (synchronized temperature `°C` curves with live legend values, auto-hidden/optional compressor `Hz`, and pixel-aligned binary/operating-mode signal bars with hover crosshair, tooltip, and table toggle), and **KPIs / Statistics** (daily, weekly, or monthly charts and tables for outside temperature min/avg/max, midnight-split stacked heating/DHW/ZWE runtime hours, starts, defrosts, energy, and COP)
    - **External & internal switch control:** Supports switching views via an external ioBroker datapoint (`viewStateDp` accepting `0/1/2`, `boolean`, or view names with optional two-way sync via `syncViewState`), compact internal switch bar (`showSwitchBar`), track toggles (`°C`, `Hz`, `Signale`), and selectable card themes (`transparent`, `warm-light`, `dark-slate`)
    - **Clean history querying:** Pre-checks and caches `common.custom[historyInstance].enabled` before calling `getHistory()` to avoid `No Data` log spam for unlogged states, and automatically includes configured external COP meters (`cop_oid_power_total`, `cop_oid_thermal_total`)
- Improved live power (`Thermisch`, `Elektrisch`) and `COP Live` calculation in `<luxtronik-hydraulics-flow-extended>` (`admin/webcomponents/luxtronik-hydraulics-flow-extended.js`, `.json`):
    - Added live thermal power calculation from actual WP/heat-meter flow rate (`flowRateDp`, `heat_amount_flow_rate`, or optional `primaryFlowLph`) and temperature spread (`ΔT`), avoiding inflated estimates from secondary manifold flow sums
    - Automatically reads configured adapter PV heat pump power (`pv_wp_power_dp`, `pv_status_json.surplus.wpPowerW`) and external COP/energy meters (`cop_oid_power_total`, `cop_oid_thermal_total`) from `system.adapter.<instance>` with tick-anchored cumulative meter delta smoothing, plus optional widget overrides (`elecPowerDp`, `thermalPowerDp`)
- Improved tablet and narrow-tile layout in `<luxtronik-hydraulics-flow-extended>`: added CSS `@container` breakpoints, wrapped footer rows to prevent text overlap, preserved readable diagram scaling with horizontal scroll, and added `hideEnergyFooterOnTablet` to automatically hide the bottom energy footer on tablets and compact tiles

## 2.4.0 (2026-12-09)

- Added fully configurable `@iobroker/web-components` widget `<luxtronik-hydraulics-flow-extended>` featuring an animated hydraulic & energy flow SVG (heat pump with inverter-scaled fan, 3-way valve, HUP, optional buffer tank, DHW tank with active coil & ZIP loop, 1–2 configurable heating circuit blocks, detailed WP telemetry, collapsible individual heating circuit balancing cards from `Information.18_HeatingCircuits`, PV/battery/smart meter footer, and interactive quick actions)
- Hardened core TCP, Modbus, cost & shutdown handling (`src/rawFunctions.ts`, `src/main.ts`, `src/costManager.ts`, `src/modbusManager.ts`, `src/zipManager.ts`, `src/updateManager.ts`, `src/virtualStates.ts`, `src/mapping/info.ts`)
- Fixed Web Component edge cases (`luxtronik-base.js`, `luxtronik-history-chart.js`, `luxtronik-cycle-timeline.js`) and expanded the automated regression test suite (`src/main.test.ts`)

---

## 2.3.5 (2026-12-09)

_Backend Bug Fixes & Hardening_

- **Enforced parameter bounds before scaling (`src/main.ts`):** Added `definition.min` / `definition.max` validation to both `syncConfigValue()` and manual `onStateChange()` writes so out-of-range inputs (e.g. `heating_temperature = 99` with `max: 20`) are rejected before scaling and never forwarded to the heat pump.
- **Atomic & resilient cost accounting (`src/costManager.ts`):**
    - Implemented two-phase state writes (`data` before `reference`) with LIFO rollback on write failures so failed database writes never advance meter references or lose cost increments.
    - Strictly separated missing meter readings (`null`) from genuine `0` values, preserving existing references across transient gaps instead of charging inflated deltas on recovery.
    - Replaced implicit 100% PV assumption during active PV boosts with an explicit `unknown_fallback` status and conservative grid-tariff fallback whenever mandatory PV sensors are missing or stale.
    - Filtered 7-day cost history strictly by calendar date (`today - 6 days`) so outdated consumption entries drop out reliably after multi-day pauses.
- **Fixed DHW status mapping (`src/virtualStates.ts`):** Replaced the non-existent `hotWaterBoilerValve` key with `resolveLuxId('BUPout', 38)` so `opStateHotWaterString` accurately reports `"Aufheizen"` / `"Heating up"` when the DHW output is active.
- **Improved HUP PWM pump detection (`src/hupManager.ts`):** Added a raw parameter fallback (`P1032` via `currentRawParams`) when `heating_max_circ_pump_speed` is unavailable, and safely skipped 0–10 V voltage optimization whenever a PWM pump is detected or the pump type cannot be determined.
- **TCP shutdown cleanup (`src/rawFunctions.ts`, `src/main.ts`):** Tracked active Port 8889 sockets per adapter instance and aborted them via `abortAllTcpConnections()` during `onUnload()`.

_Web Components Bug Fixes (`admin/webcomponents/`)_

- **Prevented stale/cross-instance overwrites (`luxtronik-base.js`, `luxtronik-status-card.js`):** Added subscription generation counters (`_subSeq`), active socket checks, and per-state timestamp guards (`_valueTs`) in `_resubscribe()` so delayed responses from previous instances or older initial `getState()` reads cannot overwrite newer live values.
- **Fixed `<luxtronik-pv-cockpit>` (`luxtronik-pv-cockpit.js`):** Corrected the heating offset state path (`Settings.02_Heating.heating_temperature`) and added `_resetDisplay()` to clear stale power, threshold, target, and diagnostic values when switching instances without data.
- **Fixed `<luxtronik-history-chart>` (`luxtronik-history-chart.js`):**
    - Invalidated cached series, mode, and ZIP buffers on timeframe changes so hidden series reload for the active range when re-enabled.
    - Updated `_buildStepIntervals()` to leave missing history empty instead of extrapolating current live states retroactively across the entire timeframe.
    - Fixed `requestAnimationFrame` hover throttling and improved Light/Dark theme contrast using inherited/neutral theme colors.
- **Fixed overnight schedule carryover (`luxtronik-schedule-radar.js`):** Included overhanging overnight intervals from the previous day (e.g. `22:00–06:00` showing as `00:00–06:00 (Vortag)` the next morning) and capped current-day overnight blocks cleanly at `24:00`.
- **Fixed custom track resubscription (`luxtronik-cycle-timeline.js`):** Unsubscribed the custom third track before replacing the socket in `set socket()` so subscriptions survive socket changes.

_Tests_

- **Added regression tests (`src/main.test.ts`):** Covered parameter bounds rejection in `syncConfigValue()` and `onStateChange()`, as well as HUP PWM fallback (`P1032`) and unknown pump-type guards.

## 2.3.4 (2026-12-08)

- Fixed `<luxtronik-cycle-timeline>` (`admin/webcomponents/luxtronik-cycle-timeline.js`):

## 2.3.3 (2026-12-08)

- Fixed `info.lastUpdate` state type mismatch in `src/main.ts` by writing a formatted timestamp string instead of a numeric Unix timestamp
- Enhanced `<luxtronik-history-chart>` (`admin/webcomponents/luxtronik-history-chart.js` / `.json`): added configurable colors and opacity/alpha per line, area fill, and operating mode/ZIP band, added Cooling (`bm_kl`, `modeCode: 7`) support in the legend, live header, and tooltip, switched the card background to transparent, and improved history loading performance (`limit: 2000`, reduced `minmax` buckets, cached history instance, non-blocking `_fetchSeq`, lazy-loaded hidden series)
- Fixed `<luxtronik-cycle-timeline>` (`admin/webcomponents/luxtronik-cycle-timeline.js`): moved timeframe, tooltip, and decision-log event listeners into `_collectRefs()`, resolved the initial-load `settings`-before-`socket` race condition across both history widgets, and verified `common.custom` history configuration before displaying logging warnings during idle periods

## 2.3.2 (2026-12-08)

_Bug Fixes & Performance (`<luxtronik-history-chart>` & `<luxtronik-cycle-timeline>`)_

- **Fixed unresponsive controls in `<luxtronik-cycle-timeline>`:** Moved event listener binding for timeframe buttons (`1h`–`24h`), hover tooltip, and decision log toggle/filters from `_renderBase()` into `_collectRefs()` so DOM refs are initialized before listeners attach.
- **Faster history loading in `<luxtronik-history-chart>` & `<luxtronik-cycle-timeline>`:**
    - Added `limit: 2000` to `getHistory()` queries and reduced `minmax` bucket counts (`160`–`240`) for noticeably faster SQL/InfluxDB/History responses.
    - Replaced the blocking `_isFetching` lock with a request sequence counter (`_fetchSeq`) so timeframe switches are never dropped while a previous query is still in flight.
    - Cached the auto-detected history instance per adapter prefix instead of calling `getObject()` on every refresh.
    - Skipped querying hidden series in `<luxtronik-history-chart>` and fetch them on demand when re-enabled via the legend.
- **Fixed initial-load race condition (`settings` before `socket`):** Overrode `set socket()` and guarded `_updateView()` until `this.socket` is available so both widgets load automatically on first render instead of sticking on `"Bitte Adapter-Instanz auswählen"` until a timeframe button is clicked.
- **Accurate idle-period status in `<luxtronik-cycle-timeline>`:** Verified `common.custom` history configuration via `getObject()` when `0` history points return, displaying `"Keine Zustandsänderungen im Zeitraum"` instead of a false logging warning during pure idle windows.

## 2.3.1 (2026-12-07)

- **Hardened `<luxtronik-schedule-radar>` (`admin/webcomponents/luxtronik-schedule-radar.js`):** Added null/undefined guards on DOM element references (`clock`, `meta_*`, `state_*`, `now_*`, `blocks_*`, `slots_*`), replaced `parseFloat()`/`isNaN()` in `_toMinutes()` with strict finite number validation, and switched timeline block updates to `DocumentFragment` + `replaceChildren()` with `globalThis` timer management.
- **Hardened `<luxtronik-status-card>` (`admin/webcomponents/luxtronik-status-card.js`):** Added `this._connected` guards on asynchronous `getState()` and `subscribeState` callbacks so detached components cannot trigger late UI updates, added null guards on `this._refs.*` elements, and enforced strict finite number parsing in `_toNum()`.

## 2.3.0 (2026-12-07)

_New Features & Refactoring_

- Added **ioBroker MCP `sendTo('help')` support** (`src/help.ts`, `src/main.ts`, `io-package.json` `common.supportedMessages.help: true`) returning structured `{ help, commands }` metadata with read/write flags and unit tests (`src/help.test.ts`), plus an explicit error response for unknown `sendTo` commands

* **Build-Time Mapping Validator (`src/mappingValidator.ts`):** Automatically checks all state mappings during `generateConfig.ts` for duplicate state keys, colliding `luxWriteId` entries per `dataSource`, duplicate Modbus registers/`configKey` bindings, placeholder IDs (`>= 9000`), read-only `level` roles, missing scaling factors, and missing German translations.
* **Dedicated `<luxtronik-pv-cockpit>` Widget:** Replaced the accidental `<luxtronik-cop-cockpit>` duplicate with a dedicated PV Surplus Cockpit Web Component (`luxtronik-pv-cockpit.js`).
* **Interactive Series Selection & Smooth Tooltip in `<luxtronik-history-chart>`:** Added individually toggleable series/bands via the clickable legend and optional `settings.visibleSeries`, plus `requestAnimationFrame`-throttled hover redraws with tooltip.
* **Timer Table Generator (`src/mapping/tablesSettings.ts`):** Refactored the repetitive 5-slot DHW (`406..505`) and circulation (`507..606`) timer definitions into a type-safe `buildFiveSlotTimerEntries()` helper.

_Bug Fixes & Improvements_

- **Mapping Cleanup (`src/mapping/settings.ts`, `src/mapping/info.ts`):** Removed duplicate entries (`flow_in_temp_max_allowed`, `energy_pool_input`, duplicate Modbus Holding 5 binding on `warmwater_temperature`) and changed read-only ventilation stages from `role: 'level'` to `role: 'value'`.
- **Config Generator & i18n (`src/scripts/generateConfig.ts`, `admin/i18n/`):** Merged datapoint and Modbus generation into a single pass, added full `{ en, de }` labels for `heatingCircuitsPanel`, completed the English `objectsPanel` info text, and added missing i18n keys.
- **Web Components Hardening (`admin/webcomponents/*.js`):** Added `_connected` guards for async `getState()`/`subscribeState` callbacks, strict finite number parsing (`_toNum`), shared `_parseJson()`, DOM-ref null guards, `DocumentFragment`/`replaceChildren()` updates, proper `ResizeObserver`/timer cleanup, and fixed the duplicate `_renderTimeline()` call and `null`/`""` -> `0` (Heating) misparsing in `<luxtronik-cycle-timeline>`.

## 2.2.1 (2026-12-07)

**Bug Fixes & Improvements**

- Added **Heating Circuits & Hydraulic/Thermal Balancing** (`src/heatingCircuitManager.ts`, `<luxtronik-heating-circuits>`) supporting multiple manifolds, external return/supply/room sensors, loop transit times, frozen heating-cycle snapshots, automatic `l/h` to `l/min` conversion, and debounced sensor updates
- Reworked the **Admin UI** into 6 structured tabs with a Beginner/Expert mode toggle, configuration & sensor validation (`src/configValidator.ts`), live PV balance SVG preview, and **History & Charts (InfluxDB / SQL)** auto-configuration (`src/historyConfigurator.ts`)
- Expanded **`@iobroker/web-components`** with `<luxtronik-cycle-timeline>` (including `cycle_opt_status` / `adapter_override_state` / `cycle_optimization_active`), `<luxtronik-cop-cockpit>` (including Cooling/EER and time-weighted energy/heat costs), `<luxtronik-diagnostics-feed>` (including decision/simulation log tab, firmware update banner, and error descriptions), `<luxtronik-heatcurve-tuner>`, `<luxtronik-health-monitor>`, and `<luxtronik-schedule-radar>`
- Enhanced **PV Surplus Management** (`src/pvManager.ts`) with midnight-aware night lock and night emergency stop, optional heat pump power compensation, separate grid import / battery discharge datapoints, sensor freshness checks, and a periodic watchdog
- Improved **Cooling & ZWE Support** (`src/main.ts`, `src/mapping/settings.ts`, `src/mapping/info.ts`, `src/virtualStates.ts`): refined `visiIndex: 5` cooling detection without false positives, added cooling parameters (`P0110`, `P0850`, `P0851`), fixed `sync_modbus_holding_1` overwriting `temperature_target_return`, and added optional ZWE energy (`P1059` / `include_zwe_in_heating_energy`)
- Hardened **Hardware Write Safety, ZIP Control, COP/Cost Accounting & Compact Mode** (`src/rawFunctions.ts`, `src/modbusManager.ts`, `src/zipManager.ts`, `src/copManager.ts`, `src/costManager.ts`, `src/decisionLogger.ts`, `src/backupManager.ts`, `src/notificationManager.ts`, `src/objectManager.ts`, `src/stateMapping.ts`, `src/svgGenerator.ts`, `src/updateManager.ts`, `src/utils.ts`, `src/logger.ts`): strict Int32/Int16 input validation and firmware protection checks, crash-safe ZIP persistence and feedback-loop-free stop retries, atomic COP reference rollbacks, time-weighted tariff/PV cost tracking, simulation-mode write blocking without runtime state side effects, per-instance state/logger isolation, optional timestamp-sorted DTA backup retention, and expanded Mocha regression tests

## 2.2.0 (2026-12-07)

**New Features**

- **New Web Component `<luxtronik-history-chart>`:** Added an OpenDTA-inspired dual-Y-axis history chart for Aura, VIS-2, and WebUI showing core temperatures (Supply, Return, Return Target, DHW, Outside) and stepped HUP voltage alongside operating mode (`Heizen`, `Warmwasser`, `Abtauen`) and `ZIP` background bands, selectable timeframes (`1h`–`30d`), live header readout, clickable legend, auto-detected History/InfluxDB/SQL instance, and hover tooltip.
- **Configurable Decision Log Retention:** Added `decision_log_max_entries` (default `100`, range `10–500`) and `decision_log_retention_hours` (default `48`, range `0–720`) under **System & Maintenance → Decision & Simulation Log** to automatically prune `Information.08_OperatingState.decision_log_json` on startup and on each new entry.
- **Configurable Decisions Limit in Diagnostics Feed:** Added `maxDecisions` (default `15`, range `5–100`) to `<luxtronik-diagnostics-feed>` to keep the Decisions tab compact.

**Bug Fixes & Improvements**

- **V3.9x SHI Modbus Write Fallback:** Added `ModbusManager.supportsWrite()` and updated `main.ts` (`syncConfigValue` & `onStateChange`) so classic operating modes (`heating_operation_mode`, `warmwater_operation_mode`) and heating curve settings (`heating_curve_end_point`, `heating_curve_parallel_offset`) without a writable SHI register automatically fall back to native TCP port `8889`.
- **Timeline Decision Log Filtering:** `<luxtronik-cycle-timeline>` now filters the collapsible decision log dynamically to match the active timeframe (`1h`–`24h`).
- **Diagnostics Feed Timestamp Fix:** Fixed `info.lastUpdate` showing `01:00:02` in `<luxtronik-diagnostics-feed>` by parsing ISO date strings as well as Unix timestamps via `_parseTimestamp()`.
- **Clean Firmware Changelog:** Added `sanitizeChangelogText()` in `src/updateManager.ts` to strip HTML markup (e.g. `<br />`) and decode HTML entities in `Information.12_SystemInfo.firmware_changelog` and update notifications.

## 2.1.6 (2026-12-07)

- Fixed recurring `Confirmed energy counter reset` log entries for `thermalenergy_total` (and `energy_total`) caused by `updateData()` overwriting the summed total with a `0` raw value before `calculateTotalThermalEnergy()` / `calculateTotalEnergy()` restored it

## 2.1.5 (2026-12-06)

- Fixed `Information.08_OperatingState.opStateHeatingString` to reflect the active Modbus heating parallel shift (`Holding 23` / SHI `10002`) when `sync_modbus_holding_23` is enabled, instead of displaying a stale controller EEPROM offset (`rawParams[1]`) on Legacy Modbus systems (e.g. V2.90.1)
- Fixed V3.9x SHI Modbus reading for heating parallel shift (`Settings.02_Heating.heating_temperature` / `10002`) to check SHI mode register `10000 === 2` first, preventing an inactive `0 °C` SHI register from overwriting the active controller display offset

## 2.1.4 (2026-12-06)

- Adjusted firmware write protection in `src/rawFunctions.ts`: write commands are now only blocked for buggy `V1.90.0` and `V2.90.0` firmware releases, while patched versions (`>= V1.90.1` and `>= V2.90.1`) are allowed to write again

## 2.1.3 (2026-12-04)

- Moved the Beginner/Expert mode toggle (`expert_mode`, default `false`) and `Validate configuration & sensors` button into a top toolbar at the top of the _Connection_ tab, and added a dedicated validation button inside the PV panel
- Improved PV surplus configuration and widget options: fixed labels for separate grid import (`pv_grid_import_dp`) and battery discharge (`pv_battery_discharge_dp`), added visibility toggles (`pv_grid_separate_import`, `pv_battery_separate_discharge`), added an optional display-only current PV generation datapoint (`pv_production_dp`, `pv_production_unit`), and made `<luxtronik-pv-cockpit>` tiles optional while auto-hiding unconfigured sensors
- Fixed configuration validator checks (`src/configValidator.ts`): checked `Holding 5` (`sync_modbus_holding_5`) instead of non-existent `Holding 10` for hot water / cycle optimization EEPROM warnings, and added a wattage threshold (`ignoreStaleBelowWatts`) so constant low standby power values (e.g. `0.02 kW` when compressor is idle) do not trigger false stale warnings
- Fixed Snapshot vs. Live separation in Heating Circuits balancing (`src/heatingCircuitManager.ts`, `admin/webcomponents/luxtronik-heating-circuits.js`): persisted complete frozen snapshot values alongside separate live deviations and statuses, and added explanatory hover tooltips
- Updated `<luxtronik-cycle-timeline>` (`admin/webcomponents/luxtronik-cycle-timeline.js`) to use a transparent card background matching the other `@iobroker/web-components` widgets, and added startup log output for `operation_mode: 'simulation'` in `src/main.ts`
- Fixed repository checker findings (`[E1144]`, `[W0063]`, `[W2004]`, `[W5507]`, `[W5611]`) across `io-package.json`, `package.json`, and `src/scripts/generateConfig.ts`

## 2.1.2 (2026-12-04)

- Fix Checkbox, include_zwe_in_heating_energy

## 2.1.1 (2026-12-04)

- Improved Admin UI layout (`src/scripts/generateConfig.ts`, `io-package.json`): moved the Beginner/Expert mode toggle (`expert_mode`, default `false`) and a prominent `Validate configuration & sensors` button into a top toolbar at the top of the _Connection_ tab, and added a dedicated validation button inside the PV panel
- Improved PV surplus configuration (`src/scripts/generateConfig.ts`, `src/pvManager.ts`): fixed German/English labels for separate grid import (`pv_grid_import_dp`) and battery discharge (`pv_battery_discharge_dp`), gated both fields behind explicit checkboxes (`pv_grid_separate_import`, `pv_battery_separate_discharge`) for cleaner bidirectional meter setups, and added an optional display-only current PV generation datapoint (`pv_production_dp`, `pv_production_unit`)
- Fixed configuration validator (`src/configValidator.ts`): corrected the false-positive native EEPROM warning for hot water / cycle optimization to check Modbus `Holding 5` (`sync_modbus_holding_5`) instead of non-existent `Holding 10`, suppressed false stale-sensor warnings for `0 W` heat pump power during compressor idle, and added validation/SVG preview support for `pv_production_dp`
- Fixed Snapshot vs. Live separation in Heating Circuits balancing (`src/heatingCircuitManager.ts`, `admin/webcomponents/luxtronik-heating-circuits.js`): persisted complete frozen snapshot values (WP supply/return, manifold supply/avg return, total flow, circuit averages/max-diff) alongside separate live deviations and statuses so switching between **Snapshot** and **Live** cleanly updates all tiles, manifolds, and circuits, and added explanatory hover tooltips
- Updated `<luxtronik-pv-cockpit>` (`admin/webcomponents/luxtronik-pv-cockpit.js`, `.json`): added optional current PV generation tile, automatically hid unconfigured optional sensors (PV generation, battery, WP power), and made all cockpit tiles/sections individually toggleable in the widget settings
- Updated `<luxtronik-cycle-timeline>` (`admin/webcomponents/luxtronik-cycle-timeline.js`): switched card styling to a transparent background matching all other `@iobroker/web-components` widgets across light and dark themes
- Added dedicated startup log output for `operation_mode: 'simulation'` in `src/main.ts`

## 2.1.0 (2026-12-04)

- Added new `@iobroker/web-components` PV Surplus Cockpit (`<luxtronik-pv-cockpit>`) backed by the new virtual state `Information.17_PV_Surplus.pv_status_json` (`src/pvManager.ts`, `src/mapping/info.ts`), displaying live Grid/Battery/WP power flow, calculated surplus, thresholds with countdown timers, base vs. boost setpoints, sensor freshness, sunset/night lock status, and plain-text explanations
- Added configuration validator & live PV sign/unit preview (`src/configValidator.ts`, `src/main.ts`, `src/scripts/generateConfig.ts`): new `validateConfig` button checks foreign sensor existence, types, units, freshness, threshold/voltage plausibility, custom naming collisions, and native EEPROM write usage; new `getPvPreview` (`imageSendTo`) renders a live SVG balance preview directly in the PV panel
- Added decision & simulation log (`src/decisionLogger.ts`, `Information.08_OperatingState.decision_log_json`) and central Simulation / Dry-Run mode (`operation_mode: "simulation"`): evaluates all automation rules on live telemetry while centrally blocking and logging TCP/EEPROM (`src/rawFunctions.ts`), Modbus TCP (`src/modbusManager.ts`), external relay/ZIP (`src/zipManager.ts`), and `syncConfigValue` (`src/main.ts`) hardware writes; integrated an interactive, filterable decision log panel into `<luxtronik-cycle-timeline>`
- Added time-weighted electricity & heat cost calculation (`src/costManager.ts`, `src/copManager.ts`, `Information.16_Efficiency.Costs.*`) supporting fixed tariffs, dynamic external price datapoints (e.g. Tibber/aWATTar in `€/kWh` or `ct/kWh`), and optional foregone PV feed-in tariff valuation; extended `<luxtronik-cop-cockpit>` with Today/Month/Year electricity costs, `ct/kWh` heat costs, and Heating vs. Hot Water comparison
- Added Beginner / Expert view toggle (`expert_mode` in `io-package.json` and `src/scripts/generateConfig.ts`) hiding advanced registers, protection timers, factors, and custom values by default while keeping operating mode and safety warnings always visible
- Expanded the Mocha regression test suite in `src/main.test.ts` to cover `pv_status_json`, configuration validation, PV live SVG preview, decision logging & deduplication, central Simulation Mode hardware write blocking, and time-weighted cost calculation

## 2.0.1 (2026-12-03)

- Hardened ZIP shutoff handling and timer safety in `src/zipManager.ts`: prevented state-change feedback loops on failed stops by always acknowledging `Activate_Zip` (`ack: true`), keeping unconfirmed stops visible via `Virtual_ZIP_Status = true`, and scheduling bounded backoff retries (max. 3 attempts: 5 s / 10 s / 15 s); guaranteed automatic shutoff timers independently of database/display state writes (`Virtual_ZIP_Remaining_Time`) and replaced existing timers only after scheduling the new timer
- Fixed concurrent PV evaluations and Compact-Mode instance isolation in `src/pvManager.ts`, `src/actionHandlers.ts`, `src/logger.ts`, and `src/main.ts`: concurrent `evaluatePvBoost()` and `deactivateBoost()` calls now await the actual pending hardware operation and propagate its result or error; moved all PV runtime state, timers, and sensor caches into per-instance `WeakMap` storage (`isPvBoostActive(adapter)`, `isPvWaitingForCycleEnd(adapter)`) and refactored `logger.ts` with per-instance `WeakMap` + `AsyncLocalStorage` contexts (`runWithLoggerContext`, `unregisterLogger`)
- Unified custom datapoint validation in `src/objectManager.ts`, `src/virtualStates.ts`, and `src/main.ts`: introduced shared `getValidatedCustomStates()` across object creation, cleanup, polling (`updateCustomStates`), and write handling so colliding custom names (e.g. `WW Vorlauf` vs. `WW_Vorlauf`) can no longer overwrite the accepted value during polling
- Added temporal event debouncing (300 ms window, 1000 ms max wait) for rapid foreign heating circuit sensor updates in `src/heatingCircuitManager.ts` with `dispose()` timer cleanup in `onUnload()`, while keeping `init()` and `onHeatpumpPoll()` immediate
- Expanded the Mocha regression test suite in `src/main.test.ts` (and enabled `"mocha"` types in `tsconfig.json`) to cover ZIP feedback-loop protection, DB-error-resilient shutoff timers, parallel PV evaluation promises, custom collision protection during polling, two-instance Compact-Mode isolation (PV & logger), and heating circuit debouncing

## 2.0.0 (2026-12-02)

- Added running heating cycle extension (`CycleOpt-Extend`) in `src/main.ts`: when an active heating cycle approaches its shutoff threshold (`return >= target + hysteresis - 0.5 K`) while a DHW lock time is ending within 25 minutes and DHW demand exists, the adapter gently extends the cycle via `heating_temperature` (wear-free via SHI Holding 23 / `10002` in Modbus Hybrid mode, capped at a 35-minute safety limit) until DHW seamlessly takes over without a compressor stop
- Added virtual status datapoints `Information.08_OperatingState.cycle_optimization_active` (boolean) and `Information.08_OperatingState.adapter_override_state` (descriptive override state for cycle extension, pre-heat, after-DHW heating, DHW coupling, forced heating, and PV boost) for Grafana overlays and timeline visualizations
- Updated `src/historyConfigurator.ts` to automatically include `cycle_optimization_active` and `adapter_override_state` in the `hist_log_pv_boost` logging group
- Updated `<luxtronik-cycle-timeline>` (`admin/webcomponents/luxtronik-cycle-timeline.js` / `.json`) to use `adapter_override_state` as default Track 3, subscribe live to custom Track 3 states, automatically detect the adapter's configured `history_instance`, and color-code cycle coupling, DHW coupling, and PV boost phases

## 1.7.1 (2026-12-02)

- rework

## 1.7.0 (2026-12-02)

- Hardened hardware write safety across `rawFunctions.ts`, `modbusManager.ts`, and `main.ts`: added central input validation (rejecting `NaN`, `Infinity`, invalid parameter IDs, and Int32/Int16 overflows instead of serializing `0`), explicit error propagation for firmware-protected (`V1.90`/`V2.90`) and failed Modbus/TCP writes, serialized TCP read/write queuing, and proper buffering for fragmented TCP write responses
- Hardened circulation pump (ZIP) control in `zipManager.ts` and `main.ts`: serialized concurrent ZIP operations to prevent corrupting `originalZipConfig`, enforced persistent crash-recovery storage (`hidden.zip_original_config`) before any controller modification with automatic startup recovery, added rollback for partial deaeration writes, isolated per-relay shutdown error handling (keeping `Virtual_ZIP_Status = true` on unconfirmed stops), prioritized ZIP shutdown during `onUnload()`, and fixed overnight schedule windows (`22:00–06:00`) including previous-day overhang
- Fixed telemetry and control reliability in `main.ts` and `actionHandlers.ts`: separated `CMD 3003` parameter and `CMD 3004` live-telemetry checks (skipping control/COP on missing live data and flagging `info.connection = false` after repeated partial failures), deduplicated offline notifications, validated `config.interval` against `NaN`, guarded forced hot water and forced heating against missing/implausible sensors (clamping hot water targets to `30–70 °C`), applied `sync_hotwater_temperature_hysteresis` in `setIdleDefaults()`, and removed the false-positive `initValues[6]` cooling visibility trigger
- Fixed strict time and date conversion in `convert.ts` and `main.ts`: rejected invalid timer strings (`99:99`, trailing text) and impossible calendar dates, separated clock times from durations, and added `dateStringToUnixSeconds()` for writable `role: 'date'` parameters (e.g. vacation dates)
- Fixed external heating circuit sensor routing and startup cleanup in `main.ts`, `objectManager.ts`, and `heatingCircuitManager.ts`: routed foreign sensor updates to `HeatingCircuitManager` (including in read-only mode), protected `Information.18_HeatingCircuits.*` during startup cleanup, preserved `is_stable_heating` during mid-cycle sensor updates, coalesced concurrent recalculations, shared a single cached object tree on startup, and added naming-collision detection for `Custom.*` datapoints
- Hardened COP/JAZ and energy meter calculations in `copManager.ts` and `virtualStates.ts`: prevented missing meter readings (`null`) from resetting references to `0`, added full atomic rollback for buckets and meter references on database errors, validated and auto-repaired malformed `history_7d` JSON, replaced the rigid monotonic freeze with debounced reset detection, added optional ZWE backup heater energy (`P1059` / `include_zwe_in_heating_energy`) support, and built timer JSON tables directly from the in-memory `rawParams` snapshot with diff caching
- Improved PV surplus management in `pvManager.ts`: fixed midnight-spanning night lock and night emergency stop, added a 100 W real net surplus start guard against heat pump self-triggering, batched initial sensor loading, switched minimum-runtime checks to actual compressor runtime (`Time_WPein_akt` / `VD1out`), updated boost/reset flags only after confirmed hardware writes, and added sensor freshness validation with a periodic watchdog
- Improved firmware update checks and automated DTA backups in `updateManager.ts`, `backupManager.ts`, `admin/jsonConfig.json`, and `io-package.json`: switched update notifications to version-based tracking (`hidden.update_manager.last_notified_version`), enabled TLS certificate verification with HTTP status and size limits, protected DTA backups against concurrent runs, HTML error pages, and oversized downloads (20 MB limit), and added optional timestamp-sorted retention (`autoBackupMaxFiles`, `autoBackupRetentionDays`)
- Replaced the placeholder test in `src/main.test.ts` with an isolated Mocha regression test suite covering hardware write validation, TCP fragmentation, ZIP serialization/recovery, COP atomic rollbacks, heating circuit stability, PV guards, and backup retention

## 1.6.0 (2026-12-02)

- Added missing cooling configuration parameters (`cooling_release_temperature` `P0110`, `cooling_start_after_hours` `P0850`, `cooling_stop_after_hours` `P0851`) under `Settings.12_Cooling`
- Improved cooling visibility detection (`visiIndex: 5`): automatically keeps cooling datapoints visible even when the controller reports `RAW 3005 [5] = 0` (e.g. while `cooling_operation_mode = 0`) if cooling operating hours (`C0066`), active cooling status, cooling mode, or cooling energy counters are present, and added a clarifying help hint to `filter_visibility`
- Fixed `opStateCoolingString` status calculation in `virtualStates.ts` to read the correct mapping keys (`cooling_release_temperature` `P0110` and `ID_WEB_FreigabKuehl` `C0146`)
- Improved Custom Datapoints (`Custom.*`): switched the `factor` column in Admin UI (`admin/jsonConfig.json`) to a flexible text input supporting decimal factors (`0.1`, `0,1`) and fractions (`1/3600`), added unified `parseCustomFactor()` handling for both reading and writing, and guarded against empty or invalid `luxId` entries
- Added Cooling efficiency tracking (**EER / SEER**) under `Information.16_Efficiency.Cooling.*` (_Today_, _Last 7 Days_, _Current Month_, _Current Year_) in `copManager.ts` and `<luxtronik-cop-cockpit>`, cleanly separating cooling cycles (`WP_BZ_akt = 7`) from the heating/DHW `Total` COP/JAZ bucket so summer cooling power does not skew annual heating efficiency
- Fixed PV sunset cutoff (`src/pvManager.ts`) across midnight by calculating both local sunrise and sunset (blocking new PV boost starts from `sunset - buffer` through `sunrise` instead of unlocking at `00:00`) and added an astronomical night fail-safe to automatically deactivate lingering boosts after sunset
- Added optional separate datapoints for grid import (`pv_grid_import_dp`) and battery discharge (`pv_battery_discharge_dp`) in the PV surplus configuration so unidirectional export/charge meters can be balanced accurately alongside heat pump power compensation, plus detailed `(Grid / Bat / WP)` surplus breakdown logging

## 1.5.1 (2026-12-01)

- Fixed false short-circuit warnings in `HeatingCircuitManager` during heat pump idle/standstill by gating hydraulic evaluations behind a valid snapshot or active stable heating cycle (added `waiting_cycle` status) and requiring a positive return temperature deviation above average instead of triggering on low spread alone
- Updated `<luxtronik-heating-circuits>` to display a neutral `Warte auf Takt` badge for `waiting_cycle` and exclude waiting circuits from the issues-only filter

## 1.5.0 (2026-12-01)

- Added optional **Heating Circuits & Balancing Assistant** (`Information.18_HeatingCircuits.*`) supporting external return and room temperature sensors (MQTT, Zigbee, ESPHome, 1-Wire, etc.) with per-sensor calibration offsets
- Added multi-manifold support (e.g. Ground Floor / Upper Floor) with dedicated manifold supply sensors, supply temperature drop calculation vs. heat pump, and optional per-manifold flow sensors
- Added hydraulic pipe calculations based on standard pipe cross-sections (14×2, 16×2, 17×2, 20×2 mm), circuit lengths, and flow rates: automatic total flow sum (`l/min` & `l/h`), circuit water volume, flow velocity (`m/s`), estimated loop transit time, and expected thermal front arrival timestamps
- Added automatic stable heating cycle snapshots (`WP_BZ_akt = 0` & `VD1out = true`) with dynamic stabilization time extended automatically for long loop transit times, combined thermal-first balancing recommendations, and snapshot persistence across restarts
- Added new `@iobroker/web-components` widget `<luxtronik-heating-circuits>` for Aura, VIS-2, and WebUI featuring manifold grouping, Snapshot/Live toggle, issues-only filter, return deviation bars, room badges, thermal front arrival indicators, and flow velocity hints
- Redesigned Admin UI (`admin/jsonConfig.json` & `generateConfig.ts`) from 14+ tabs into 6 clearly grouped main tabs (`Connection`, `Control & Pumps`, `Automation & PV`, `Analytics & Circuits`, `Data & History`, `System & Maintenance`) using collapsible panels and a heating circuit accordion (100% backwards-compatible with existing configurations)

## 1.4.1 (2026-11-30)

- Added **History & Charts (InfluxDB / SQL)** configuration tab (`src/historyConfigurator.ts`, `admin/jsonConfig.json`) with a master toggle for full telemetry recording and granular group checkboxes (timeline states, core & source temperatures, pumps/valves, power, inverter frequency, COP/JAZ, energy meters, and counters) while preserving existing retention and interval settings
- Added `@iobroker/web-components` widget `<luxtronik-cycle-timeline>` for Aura, VIS-2, and WebUI displaying a 3-track live timeline (Compressor 1, Operating Mode, and Adapter/PV Override) with selectable timeframes (`1h`–`24h`), duration tooltips, color legend, and automatic history instance detection
- Fixed monotonic counter guard in `updateData()` (`src/main.ts`) to apply only to read-only `kWh` energy counters so live power consumption (`current_power_consumption`) and power limit settings properly follow decreasing values
- Updated `@iobroker/testing` to `6.3.4` for CI workflow compatibility

## 1.4.0 (2026-11-30)

- Added **History & Charts (InfluxDB / SQL)** configuration tab (`src/historyConfigurator.ts`, `admin/jsonConfig.json`) to automatically enable or disable history logging for timeline and chart datapoints while preserving existing retention and interval settings
- Added `@iobroker/web-components` widget `<luxtronik-cycle-timeline>` for Aura, VIS-2, and WebUI displaying a 3-track live timeline (Compressor 1, Operating Mode, and Adapter/PV Override) with configurable timeframes (`1h`–`24h`), duration tooltips, and color legend

## 1.3.4 (2026-11-28)

- (Thanks igorz2208) * Fixed monotonic counter guard in `updateData()` (`src/main.ts`) to apply only to read-only `kWh` energy counters so live power values (`current_power_consumption`) and power limit settings (`power_limit_value`, `thermal_power_limit_*`) properly follow decreasing values

## 1.3.3 (2026-11-28)

- Redesigned `<luxtronik-hydraulics-flow>` with a wider layout, non-overlapping supply/return (`VL`/`RL`) pill badges, an integrated hot water tank cylinder (showing target/recharge thresholds and reserve percentage), and an optional control bar for ZIP circulation and one-shot hot water heating
- Redesigned `<luxtronik-cop-cockpit>` with top hero KPI cards (lifetime JAZ, total thermal and electrical energy), compact row cards with icons, and a dedicated realistic color scale for hot water COP values
- Added missing i18n translation keys for PV heat pump power compensation, sunset cutoff settings, and cycle-optimization descriptions

## 1.3.2 (2026-11-27)

- Resolved ioBroker repository checker and i18n translation warnings (`W5604`, `W5606`, `W5611`, `W5612`, `E1144`)

## 1.3.1 (2026-11-25)

- Fixed missing error and outage descriptions in `<luxtronik-diagnostics-feed>` by expanding the JSON parser with a generic text-field fallback
- Marked `hours_compressor1` and `starts_compressor1` as `required: true` in `src/mapping/info.ts` so compressor start counts and average cycle duration (`Ø MIN / TAKT`) in `<luxtronik-health-monitor>` are always populated regardless of visibility flags
- Added a target temperature stepper (`−` / input / `+`) to `<luxtronik-dhw-tank>` allowing direct adjustment of `temperature_hot_water_target` alongside the one-shot heating trigger
- Switched PV surplus calculation in `src/pvManager.ts` to a signed net-balance (`grid + battery + heat pump power`) and added optional heat pump power consumption compensation (`pv_wp_power_active`, `pv_wp_power_dp`, `pv_wp_power_unit`) so an already running compressor cycle no longer cancels out available PV surplus

## 1.3.0 (2026-11-25)

- Fixed COP/JAZ datapoint paths (`Information.16_Efficiency.Total.*`) in `<luxtronik-status-card>` so daily COP and annual JAZ values populate correctly
- Added shared Web Component base class (`luxtronik-base.js`) and two new `@iobroker/web-components` widgets for Aura, VIS-2, and WebUI:
    - `<luxtronik-hydraulics-flow>`: animated hydraulics & energy flow diagram (heating, DHW, defrost reverse flow, ZWE1, dynamic inverter speed)
    - `<luxtronik-dhw-tank>`: hot water tank level gauge with hysteresis recharge threshold, one-shot heating trigger, and animated ZIP countdown ring

- Added five additional `@iobroker/web-components` widgets for Aura, VIS-2, and WebUI (completing the 8-widget suite):
    - `<luxtronik-heatcurve-tuner>`: interactive live heating curve with hysteresis band, heating limit indicator, live operating point, and parallel offset slider with preview and apply controls
    - `<luxtronik-cop-cockpit>`: COP/JAZ efficiency matrix (Total, Heating, Hot Water across Today, 7 Days, Month, Year) with live COP calculation and lifetime totals
    - `<luxtronik-health-monitor>`: compressor cycle duration gauge (avg. min/cycle), context-aware active lock/delay/defrost timers, and EEPROM write cycle monitor
    - `<luxtronik-schedule-radar>`: 24-hour schedule bars for heating reduction, hot water lock times, and circulation pump windows with a live time marker
    - `<luxtronik-diagnostics-feed>`: switchable error log and outage history feed with firmware update banner, changelog preview, and optional Modbus error reset

## 1.2.1 (2026-11-24)

- Fixed `temperature_target_return` being overwritten with `35.0 °C` in SHI Modbus mode when `sync_modbus_holding_1` (`10060`, room thermostat target) is enabled by removing the duplicate Modbus mapping from `src/mapping/info.ts`
- Cleaned up SHI holding register mapping in `src/modbusManager.ts` and added an SHI mode check (`10000 === 1`) when reading register `10001` for `heating_flow_out_temperature_target` (`sync_modbus_holding_2`) so its inactive `35.0 °C` default does not overwrite `P0017`

## 1.2.0 (2026-11-24)

- Added configurable sunset cutoff buffer (`pv_sunset_cutoff_active`, `pv_sunset_buffer`) to PV surplus management to prevent starting new PV boosts shortly before local sunset using `system.config` coordinates
- Added `@iobroker/web-components` status card (`<luxtronik-status-card>`) for Aura, VIS-2, and WebUI displaying live temperatures, operating mode, PV boost status, COP/JAZ values, and quick actions
- Updated Cycle Optimization description in `jsonConfig.json` to reflect the dynamic hysteresis-based offset instead of the legacy `35 °C` wording

## 1.1.1 (2026-11-24)

- Fixed temporary hot water start impulses (`forceSoll` & `Zwangswarmwasser`) overshooting the actual target temperature by immediately restoring the baseline or active PV boost target once hot water generation is actively running (`WP_BZ_akt = 1` & `VD1`)
- Added native controller state duration check (`rawValues[120]`) to `istBetriebszustandAelterAls()` for reliable cycle timing at longer polling intervals

## 1.1.0 (2026-11-24)

- Replaced static `35 °C` / `+10.0 K` jump in cycle optimization (`CycleOpt-PreHeat` / `CycleOpt-AfterWW`) and forced heating (`Zwangsheizen`) with a dynamic, hysteresis-based relative offset (`base offset + hysteresis + 0.5 K`) via `heating_temperature` (volatile SHI `10002` / native Param `1`) to prevent screed overshoot and short-cycling in well-insulated homes
- Added heating release checks (`P0003` / `C0125`) and hot water lock-time schedule checks (`P0004` / `C0124` / `P405..P505`, including midnight wrap-around and 25-minute pre-heat lookahead) to cycle optimization
- Improved `Heizen_nach_Wasser` reset handling (3-minute spike guard instead of 10 minutes once return target is reached), immediate pre-heat offset reset on WW start, and automatic cleanup of stale `CycleOpt-PreHeat` offsets in idle without affecting manual `Zwangsheizen`
- Added automatic restoration of temporary hot water target increases (`forceSoll` & `Zwangswarmwasser`) after WW completion even when `idle_defaults_aktiv` is disabled
- Eliminated PV boost flip-flop writes during idle and cycle transitions by delegating directly to `evaluatePvBoost` without intermediate resets to baseline
- Fixed raw fallback indices in `calculateTotalEnergy()` to read `rawParams[1136]/[1137]` (factor `0.01`) instead of `rawValues[156]/[157]` and added 2-decimal rounding

## 1.0.4 (2026-11-21)

- Optimized V3.9x SHI Modbus Hybrid mode to achieve zero EEPROM write cycles during cycle optimization, pre-heating, and forced heating (uses volatile SHI offset `+10.0 K` via Holding 23 / `10002` instead of base point parameter `12`)
- Fixed startup order in `onReady()` so Modbus TCP availability is checked before PV initialization and hardware ZIP timer disable runs after initial raw parameter fetch
- Improved PV startup recovery to only reset setpoints if a PV boost was actually active before restart, and decoupled PV heating boost from active SHI cycle optimization
- Released SHI DHW mode (`10005 = 0`) when reverting hot water target to baseline and avoided unnecessary HUP voltage writes in `setIdleDefaults()` when HUP optimization is disabled

## 1.0.3 (2026-11-18)

- Fixed daily COP reset in `copManager.ts` so Heating and Hot Water values reset to `0` after midnight until an active cycle starts

## 1.0.2 (2026-11-17)

- Fixed `node:` protocol imports (`node:fs`, `node:path`) and repository checker lint issues
- Completed and synchronized i18n translations across all supported languages
- Fixed `jsonConfig` label keys in `generateConfig.ts` to prevent inline language object overrides during build

## 1.0.1 (2026-11-16)

- **Update of i10n files**

## 1.0.0 (2026-11-16)

**STABLE**

## 0.25.2 (2026-11-16)

- **Fix i18n**

## 0.25.1 (2026-11-16)

- **Removed Dependencies:**
    - WS

## 0.25.0 (2026-11-16)

- **Operating Mode & UI Protection (`jsonConfig.json`, `main.ts`):**
    - **Explicit Operating Mode Selection:** Added a central selector in the Connection tab with color-coded status banners to clearly distinguish between **Read-Only (Monitoring)**, **Read & Write without Modbus (Native via Port 8889)**, and **Read & Write with Modbus TCP (Hybrid RAM access)**.
    - **Dynamic UI & Backend Write Locking:** In Read-Only mode, all write-related configuration tabs (Modbus, Idle Defaults, Cycle Optimization, HUP, ZIP, PV Surplus) are automatically grayed out and all hardware write commands are strictly blocked in the backend.
    - **Automatic Config Migration:** Existing installations are seamlessly migrated on startup to the matching operating mode based on previously active settings.
- **Modbus V3.9x Smart Home Interface (SHI) & Diagnostics (`modbusManager.ts`, `settings.ts`, `info.ts`):**
    - **Dual-Protocol Auto-Detection:** The Modbus manager now automatically detects and supports both the classic Modbus register mapping (`0..23`) and the modern **V3.90+ / V3.92.x Smart Home Interface (SHI)** register architecture (`10000+`).
    - **Automated SHI Mode-Gating:** Writing to SHI setpoints and offsets (`10001`, `10002`, `10006`) automatically activates the required SHI control mode registers (`10000`, `10005`, `10065`) and releases heating curve control (`mode = 0`) when the offset returns to `0 K`.
    - **Granular Register Polling & Diagnostic Scanner:** Replaced rigid block reads with individual register polling to prevent `Exception 2 (Illegal data address)` crashes on unsupported registers, and integrated a full Modbus register scanner into `Dump_Raw_To_Log`.
- **Core Stability, COP & Pure TCP Communication (`main.ts`, `rawFunctions.ts`, `copManager.ts`):**
    - **Pure Native TCP Architecture:** Removed deprecated WebSocket (port 8214) code in favor of stable, password-free native TCP communication over port `8889`.
    - **Isolated COP & Energy Tracking:** Enforced strict separation of reference states for heating, hot water, and total consumption with fallback logic for controllers affected by zero-value firmware bugs.
    - **Bug Fixes:** Fixed Modbus RAM vs. EEPROM sync loops (`hardwareOutOfSync`), unified `°C` temperature scaling across all data sources, and fixed offline detection (`info.connection` & `errorCount`) when telemetry reads fail.
    - **Repository Checker & i18n:** Completed missing 11-language translations in `jsonConfig.json` and updated `@iobroker/testing` to `6.3.2`.

## 0.24.0 (2026-11-09)

**🐛 Bugfixes & Tweaks**

- **Operating Mode & Write Protection (`jsonConfig.json`, `main.ts`):**
    - **Explicit Operating Mode Selection:** Added a central "Operating Mode" selector in the Connection tab with color-coded status banners to clearly distinguish between **Read-Only (Monitoring)**, **Read & Write without Modbus (Native via Port 8889)**, and **Read & Write with Modbus TCP (Hybrid RAM access)**.
    - **Dynamic UI Locking:** When "Read-Only" is selected, all write-related configuration tabs (Modbus, Idle Defaults, Cycle Optimization, HUP, ZIP, and PV Surplus) and their inputs are automatically grayed out and disabled. Selecting native write mode unlocks the optimization tabs while keeping the Modbus tab disabled.
    - **Strict Backend Write Lock:** Enforced a global hardware write lock in Read-Only mode across `onReady`, `syncConfigValue`, `runOptimizationSchedule`, and `onStateChange` (while keeping diagnostic functions like debug logging, raw dumps, and firmware checks active).
    - **Automatic Config Migration:** Existing installations are seamlessly migrated on startup to the matching operating mode based on their previously active Modbus and optimization settings.

## 0.23.2 (2026-11-07)

- **COP & Efficiency Calculation (`copManager.ts`):**
    - **Isolated Counter Tracking:** Introduced dedicated reference states for Total, Heating, and Hot Water counters (`last_raw_power_*` and `last_raw_thermal_*`). Each counter is now compared strictly against its own previous value, completely preventing cross-mode "ghost deltas" and astronomical COP spikes during cycle transitions.
    - **Automatic Total-Delta Fallback:** Added seamless fallback detection for controllers with firmware bugs (e.g., Novelan LAV) where mode-specific counters like `energy_warmwater` remain permanently at `0`. If a specific counter reports a delta of `0` during an active cycle, the adapter automatically uses the live delta of the corresponding total counter (`energy_total` / `thermalenergy_total`) without requiring manual configuration workarounds.

## 0.23.1 (2026-11-07)

- **COP & Efficiency Calculation Fix (`copManager.ts`):**
    - **Fixed Astronomical COP Values:** Resolved a critical bug where the internal calculation logic switched between specific and total energy counters, causing massive "ghost deltas" and resulting in astronomical COP values (e.g., > 1000).
    - **Restored Robust Routing:** The adapter now strictly and safely relies on the continuous total counters (`energy_total` and `thermalenergy_total`). It calculates the delta over the polling interval and dynamically routes it into the Heating or Hot Water buckets based on the active operating state.
    - _Note:_ Users facing the hardware bug where the heat pump does not track DHW power internally should select "External Object ID" in the adapter settings and link their `energy_total` datapoint as a workaround.

## 0.23.0 (2026-11-07)

**🐛 Bugfixes & Tweaks**

- **Configuration & Baseline Logic:**
    - **Custom Heating Offset Baseline:** Added a new configuration field in the "Idle Defaults" tab for the default heating target temperature offset (Parallelverschiebung)[cite: 10].
    - **Preserved Baselines:** The idle reset mechanism (`main.ts`) and the PV surplus manager (`pvManager.ts`) now respect this custom baseline (e.g., +1 K) instead of hard-resetting the offset to `0 K`[cite: 7, 13]. This ensures that your manual baseline heating curve is perfectly preserved when returning from a PV boost or entering standby.

## 0.22.8 (2026-11-07)

**🐛 Bugfixes & Tweaks**

- **COP & Efficiency Calculation (`copManager.ts`):**
    - **Hot Water Hardware Bug Fallback:** Added a dynamic fallback mechanism to bypass a hardware bug present in several Luxtronik and Novelan firmwares where the internal electrical meter for hot water (`energy_warmwater`) permanently reports `0`.
    - **Smart Delta Routing:** When the heat pump is actively generating hot water (`WP_BZ_akt === 1`), the COP manager now checks if the internal DHW power meter is stuck at zero. If so, it automatically intercepts the delta from the total energy meter (`energy_total`) over the last polling interval and securely routes it into the Hot Water COP bucket.
    - **Continuous Standby Sync:** Enhanced the database tracking to ensure the total energy fallback counter is continuously synced even during standby or heating modes. This prevents idle power consumption from accumulating in the background and falsely distorting the next hot water efficiency calculation.

## 0.22.7 (2026-11-07)

**🐛 Bugfixes**

- **PV Surplus Management & Cycle Optimization:**
    - **Zero-Drift Baseline Calculation:** Rewrote the PV boost baseline logic in `pvManager.ts`. The adapter no longer reads live datapoint states to calculate the boost, but strictly enforces the configured baseline values (`sync_warmwater_target_temperature` and `0K` for heating). This permanently resolves the "snowball effect" where the hot water target could incrementally drift up to the 70 °C safety limit.
    - **Cycle Coupling Handshake:** Enhanced the intelligent cycle optimization (`main.ts`) during active PV surplus. At the end of a heating cycle, the adapter now seamlessly couples a hot water cycle and intelligently enforces the PV boost target (e.g., 60 °C) to maximize solar self-consumption, without interfering with the strict baseline logic.

## 0.22.6 (2026-11-05)

**🐛 Bugfixes**

- **Cycle Optimization & Hardware Sync (`main.ts`):**
    - **Pre-Heating & Heating Limit Type Fix:** Fixed strict type comparison bugs (`boolean` vs. `number`) when evaluating `heatingLimit` and `VD1out` (`vd1`). Previously, boolean state values caused `isHeatingAllowedByLimit` and `vd1` to evaluate to `false`, which blocked pre-heating before hot water generation (raising `heating_curve_parallel_offset` to 35 °C), prevented the 10-minute base point reset, and skipped HUP voltage optimization.
    - **Raw Data Fallbacks (`rawValues` / `rawParams`):** Added direct fallbacks to raw heat pump telemetry and parameter arrays in `runOptimizationSchedule` so cycle optimization, HUP control, and heating limit checks remain fully functional even if individual datapoints (`thresholdHeatingLimit`, `Mitteltemperatur`, `heatingLimit`, `VD1out`, etc.) are disabled in the ioBroker object tree.
    - **Hardware Out-of-Sync Verification:** Enhanced `syncConfigValue` to verify target values against the live hardware parameter cache (`currentRawParams`), ensuring parameters are reliably written to the controller even if the local ioBroker state is disabled or out of sync with the heat pump.

## 0.22.5 (2026-11-01)

**🔧 Maintenance & Compatibility**

- **Repository Compliance:** Added missing multi-language translations (i18n) for all configuration dropdown menus (e.g. COP sources, PV modes) to meet strict ioBroker stable repository requirements.

## 0.22.4 (2026-11-01)

**🐛 Bugfixes & Tweaks**

- **PV Surplus Management (`pvManager.ts`):**
    - **Cycle Completion & Reset Deadlock:** Fixed a critical bug in `initiateDeactivation` when `pv_finish_cycle` was enabled: the inactive operating mode (e.g., hot water while heating is running) is now immediately reset to baseline[cite: 26, 28, 29]. This prevents infinite cycle loops where cycle optimization erroneously triggered forced 60 °C hot water runs at the end of a heating cycle[cite: 25, 28].
    - **Target Reset vs. PV Max:** Corrected cycle completion behavior so active compressor runs finish at normal baseline setpoints instead of continuing to heat to elevated PV boost targets with grid/battery power[cite: 26, 28, 29]. Added a dynamic timer to enforce the 10-minute minimum compressor run time before final reset[cite: 26].
    - **Hysteresis Deadband & Timer Protection:** Prevented the deactivation timer (`pvStopTimer`) from being aborted by minor meter/battery balancing fluctuations in the deadband between the stop threshold and start threshold[cite: 26, 27, 29].
    - **Startup Recovery:** Added baseline recovery during `initPvManagement` to clear orphaned boost targets left behind after an adapter update or reboot.
    - **Input Parsing:** Added `parseConfigFloat` to safely parse decimal values formatted with commas (e.g., `"1,5"`) in the admin configuration[cite: 26, 29].
    - **Direct Hardware Sync:** Switched state updates to `syncConfigValue` for immediate, queue-safe synchronization via native TCP and Modbus[cite: 25, 26].

## 0.22.3 (2026-11-01)

- **Notifications & Alarming:**
    - Fixed an initialization bug where `lastKnownErrorTimestamp` and `lastKnownOutageTimestamp` were not set on adapter startup if the history remained unchanged, which previously caused the first genuine error or outage after a restart to be silently ignored.
    - Decoupled the 60-minute flow warning cooldown (`lastFlowNotificationTime`) from critical heat pump malfunctions so genuine fault alarms are never suppressed by preceding flow warnings.
    - Added language-independent outage code detection (codes 0, 1, 11, 18) alongside text-based fallbacks.
- **ZIP Circulation Control:**
    - Added a raw parameter fallback (`currentRawParams`) when backing up `originalZipConfig` to prevent timer schedules from being overwritten with `null` if the corresponding timer states are disabled in the object tree.
    - Fixed an issue in `stopZipAndDeaeration` where manually disabling `Activate_Zip` did not stop the hardware deaeration program (`runDeaerate`) by checking `Virtual_ZIP_Status` in addition to the trigger state.
- **Stability & Helpers:**
    - Wrapped the automated DTA backup cron job initialization (`initAutoBackup`) in a `try/catch` block to prevent startup crashes on malformed cron expressions.
    - Hardened `safeClose` in `ModbusManager` to cleanly terminate sockets even if a connection timeout occurs before the socket is marked as open.
    - Improved input validation in `formatTimerSecondsToTime` (guarding against negative values and `NaN`) and `getNumber` (supporting numeric strings).

## 0.22.2 (2026-11-01)

**🐛 Bugfixes & Tweaks**

- **Cycle Optimization & PV Integration:** Fixed an issue where the cycle optimization was blocked during an active PV boost. The adapter now correctly forces seamless transitions between heating and hot water (without compressor shutdown and anti-cycle delays) even when solar surplus is available. A new handshake mechanism ensures that PV target temperatures are immediately and safely restored after the cycle optimization resets the baseline idle defaults.

- **PV Surplus Management & Compressor Optimization:**
    - Fixed read-only datapoint errors in `activateBoost` and `deactivateBoost` (now correctly targeting `temperature_hot_water_target`).
    - Resolved baseline configuration mix-ups between `fusspunkt` and the heating parallel offset (`heating_temperature`).
    - Fixed the heating saturation check (`isHzFull`) to prevent premature boost revocation.
    - Implemented a seamless "PV-Boost Handshake" allowing cycle optimization to force hot water transitions even during active solar surplus without triggering anti-cycle compressor delays.

- **ZIP Circulation & Timer Logic:**
    - Fixed a bug where hot water timer slots (`WW_MoSo_...`) were mistakenly backed up and overwritten instead of circulation pump slots (`Zirkulation_MoSo_...`).
    - Improved time string conversions and state restoration robustness.
- **COP Calculation & Virtual States:**
    - Fixed a UTC timezone offset in daily rollovers so COP snapshots trigger precisely at local midnight.
    - Included defrosting cycles (`WP_BZ_akt = 4`) into the heating COP calculations and added clamping protection against negative energy deltas.
    - Added an in-memory object cache (`ensuredObjects`) to drastically reduce redundant database write calls.
    - Added a raw value fallback for total energy and thermal energy calculations if individual states are disabled in the object tree.
- **Modbus & Raw Communication Stability:**
    - Implemented a strict serial operation queue (mutex) with a 50ms release delay in `ModbusManager` to prevent TCP port 502 connection collisions.
    - Added a 30-second request timeout (`AbortSignal.timeout`) to DTA backups and corrected file naming for fallback paths (`dta_history`).
    - Expanded firmware version regex in `updateManager` to support `F1.`, `WWB`, and `smo` firmware formats.
    - Added socket `close` event listeners and safe number roundings for raw write operations.
- **Repository Compliance & Maintenance:**
    - Added complete multi-language translations (i18n) for all configuration dropdown menus to meet strict ioBroker stable repository requirements.
    - Cleaned up unpublished ghost versions from the `io-package.json` news section.
    - Standardized the README changelog header format (`## Changelog`).

    - **Repository Compliance:** Added missing multi-language translations (i18n) for all configuration dropdown menus (e.g. COP sources, PV modes) to meet strict ioBroker stable repository requirements.

## 0.22.1 (2026-10-28)

**🔧 Maintenance & Compatibility**

- **Repository Compliance:** Added missing multi-language translations (i18n) for all configuration dropdown menus (e.g. COP sources, PV modes) to meet strict ioBroker stable repository requirements.
- **Cleanup:** Removed unpublished ghost versions from the `io-package.json` news section and fixed markdown formatting for the changelog header in the README.

## 0.22.0 (2026-10-26)

**🐛 Performance & Tweaks**

- **Modbus Queue & Socket Protection:** Added a sequential operation queue (mutex) with a 50ms socket release delay in `ModbusManager` to prevent TCP port 502 connection collisions when polling and event-driven writes occur simultaneously.
- **COP Database Optimization:** Added an in-memory object cache (`ensuredObjects`) to `copManager`, eliminating redundant `setObjectNotExistsAsync` database calls during every polling cycle.
- **DTA Backup & Firmware Check Improvements:** Added a 30-second request timeout (`AbortSignal.timeout`) and proper `dta_history` file naming on fallback to `backupManager`, and expanded the version regex in `updateManager` to support `F1.`, `WWB`, and `smo` firmware strings.

## 0.21.1 (2026-10-26)

**🐛 Bugfixes & Tweaks**

- **PV Manager Target & Offset Fixes:** Fixed remaining references to the read-only `Warmwassertemperatur_Soll` datapoint in `activateBoost` and `deactivateBoost` (now consistently targeting `temperature_hot_water_target`). Resolved a baseline mix-up where `fusspunkt` was mistakenly applied to the parallel offset (`heating_temperature`), and fixed the heating saturation check (`isHzFull`) to compare actual return temperature against target return + hysteresis without prematurely revoking active boosts.
- **Cycle Optimization & Heating Limit:** Replaced the language-dependent `'Heating limit'` string check during idle with a reliable numerical evaluation of the heating limit parameters. Added a `!pvIsBoostActive` guard to prevent forced hot water triggers from overwriting active solar boosts, and included a baseline reset (`0 K`) for `heating_temperature` in `setIdleDefaults`.
- **ZIP Controller Timer Fix:** Fixed a bug in `zipManager` (internal controller mode) where hot water timer slots (`WW_MoSo_...`) were backed up and overwritten instead of the circulation pump timer slots (`Zirkulation_MoSo_...`), and improved time string restoration.
- **COP Calculation Accuracy:** Fixed a UTC timezone offset in the daily rollover check so COP snapshots occur accurately at local midnight (00:00). Included defrosting cycles (`WP_BZ_akt = 4`) in the heating COP bucket and added clamping against negative deltas if external energy meters are reset.
- **Object Management & Virtual States:** Removed a redundant loop in `onReady` that recreated disabled virtual datapoints on startup, and fixed `PREFIX_MAPPING` for weekend timer tables (`SaSo`) to properly reference the `52SatSun` configuration flags.

## 0.21.0 (2026-10-26)

**🚀 New Features**

- **PV Surplus Management (PV-Ready):** Introduced a fully integrated, automated PV surplus control system.
- **PV Hysteresis Control:** Added a dedicated stop threshold (`pv_threshold_stop`) to the PV surplus manager. This prevents the heat pump from cancelling its own boost cycle by consuming the solar surplus (feedback loop). The system now supports independent start and stop boundaries (Schmitt trigger logic).
- **Dynamic Setpoint Boost:** Automatically raises hot water and heating setpoints (wear-free via Modbus RAM) based on your current grid feed-in.
- **Smart Timers:** Includes customizable start and stop delay timers to prevent compressor short-cycling during variable cloud cover.
- **Cycle Protection:** Added a "finish cycle" safety feature. If the solar surplus drops, the adapter intelligently waits for an active heating or hot water cycle to finish before reverting the setpoints, protecting the compressor hardware.
- **PV Telemetry:** Added three new virtual datapoints under `Information.17_PV_Surplus` (`pv_boost_active`, `pv_boost_active_since`, and `pv_boost_last_activation`) to make the current surplus control status transparently available for external ioBroker visualizations.
- **Battery Prioritization (PV):** Added an optional feature to include your home battery's charging power into the PV surplus calculation. This allows you to treat the heat pump as the primary thermal battery, intercepting the solar power to heat up the house or hot water _before_ it flows into your chemical battery.

**🐛 Bugfixes & Tweaks**

- **Cycle Optimization vs. PV Logic:** Fixed an edge-case bug where a temporary high target temperature from the cycle optimization module leaked into the PV surplus manager if the heat pump skipped the standby/idle state. The adapter now explicitly resets cross-cycle targets and forces the PV manager to reference the secure baseline configuration limits.
- **Modbus Stability:** Fixed a critical race condition in the Modbus manager. Concurrent read and write operations no longer share a single global client, preventing connection collisions and adapter crashes during hybrid mode operations.
- **API Modernization:** Replaced deprecated `setStateAsync` calls in the PV manager with the modern Promise-based `setState` API to comply with the latest ioBroker adapter guidelines and resolve TypeScript warnings.
- **Unit Conversion:** The PV feed-in datapoint now natively supports kilowatts (kW) via a new toggle in the configuration UI, automatically converting it to Watts internally.
- **Admin UI Polish:** Replaced HTML-based information blocks in the configuration UI with native ioBroker JSON components to bypass React XSS-filtering issues and ensure clean rendering.

## 0.20.4 (2026-10-24)

**🔧 Maintenance & Compatibility**

- **Node.js Requirement:** Updated minimum Node.js requirement to `>= 22` in `package.json` and `io-package.json` to meet current adapter standards.

## 0.20.3 (2026-10-24)

**🔧 Maintenance & Compatibility**

- **Node.js Requirement:** Updated minimum Node.js requirement to `>= 22` in `package.json` and `io-package.json` to meet current adapter standards.

## 0.20.2 (2026-10-24)

**🔧 Maintenance & Compatibility**

- **Repository Checker Fixes:** Addressed multiple warnings from the ioBroker repository checker.
- **Node.js Requirement:** Updated minimum Node.js requirement to `>= 22` in `package.json` and `io-package.json` to meet current adapter standards.
- **UI Layout:** Added missing responsive size attributes (`xs`, `sm`, `md`, `lg`, `xl`) to elements in the new updates configuration tab.
- **Translations:** Added missing i18n translations for all supported languages in the configuration dropdown menus (COP sources and ZIP control mode).
- **Metadata:** Removed non-existent version entries from the `news` section in `io-package.json`.

**✨ Features & Enhancements**

- **Notification Center:** Introduced a dedicated notification category (`lwpSystem`) for firmware updates and system info to cleanly separate them from critical heat pump errors in the ioBroker UI.

## 0.20.1 (2026-10-22)

**🐛 Bugfixes & Tweaks**

- **Modbus Factor Correction:** Explicitly set the scaling factor for the heating target temperature offset (Luxtronik ID 1 / Holding 23) to `10` to correctly handle and display Modbus TCP values in tenths of a degree (e.g., 5.0 °C instead of 50).
- **Configuration UI:** Clarified the English and German labels for heating parameters (such as base point and parallel offset) in the adapter settings to prevent mapping confusion.

## 0.20.0 (2026-10-22)

**🚀 Features & Enhancements**

- **Automatic Firmware Update Check:** Added a background service to automatically check the official AIT download portal for new heat pump firmware updates.
- **Update Notifications:** Added a new configuration tab to set a custom cron schedule and enable optional Telegram notifications when a new firmware version is released.
- **New Update Datapoints:** Added `firmware_available`, `firmware_update_available`, and `firmware_changelog` to the system info tree to directly expose update states and release notes in ioBroker.
- **Manual Trigger Button:** Added a `check_firmware` button to manually initiate the update check process at any time.

## 0.19.6 (2026-10-22)

**🚀 Features & Enhancements**

- **Defrost Request Datapoint:** Added `Information.03_Outputs.DefrostRequest2` (Defrost request) to monitor the active defrosting request of the heat pump directly from the RAM telemetry (Index 235).

- **Defrost Request Datapoint:** Added `Information.03_Outputs.DefrostRequest` (Defrost request) to monitor the active defrosting request of the heat pump directly from the RAM telemetry (Index 234).

## 0.19.4 (2026-10-20)

**🔧 Compatibility & Maintenance**

- **Hybrid Modbus Value Persistence:** Prevented native 3003 telemetry polling (EEPROM) from overwriting volatile parameters actively managed via Modbus TCP (RAM) in the ioBroker object tree.

## 0.19.3 (2026-10-20)

**🔧 Compatibility & Maintenance**

- **Broader Node.js Compatibility:** Adjusted Node.js removed `{ "node": ">=18.0.0" }` in `dependencies` in `io-package.json`. T

## 0.19.2 (2026-10-20)

**🔧 Compatibility & Maintenance**

- **Broader Node.js Compatibility:** Adjusted Node.js engine requirement from `>=22` down to `>=18.0.0` in `package.json` and added `{ "node": ">=18.0.0" }` to `dependencies` in `io-package.json`. This enables full compatibility with widely used Long-Term Support (LTS) releases (Node.js 18 and 20) while preventing installation on deprecated runtimes.
- **Hybrid Modbus Value Persistence:** Prevented native 3003 telemetry polling (EEPROM) from overwriting volatile parameters actively managed via Modbus TCP (RAM) in the ioBroker object tree.

## 0.19.1 (2026-10-20)

**📝 Documentation & Guide Overhaul**

- **Complete Alignment of Documentation (`README.md` & `documentation/readme_de.md` & `documentation/readme_en.md`):**
    - Restructured and synchronized both German and English documentation to accurately match all **11 configuration tabs** of the Admin UI in sequential order:
    - **Hardware Protection Architecture:** Added an explicit section explaining Read-Before-Write protection (`writePumpSafe`), daily and total flash cycle counters, and the vendor firmware `.90` crash shield.
    - **Troubleshooting & ARM Compatibility:** Added troubleshooting documentation regarding harmless `node-gyp` / `serialport` / `usocket` compilation warnings on Raspberry Pi / ARM systems, alongside step-by-step guidance for running the raw TCP diagnostic script (`Test_Script.ts`).

## 0.19.0 (2026-10-19)

**🚀 Features & UX Improvements**

- **Hybrid Modbus TCP Support:** Introduced hybrid Modbus TCP support (`modbus-serial`) to write volatile parameters (e.g., target temperatures, heating curves, and coils/switches) directly into the Luxtronik RAM without causing EEPROM/flash memory wear, while continuing to read full telemetry via native port 8889/8214.
- **Smart ZIP Configuration:** Completely redesigned the Circulation Pump (ZIP) tab in the Admin UI. Introduced a dynamic dropdown (`zip_control_mode`) to intuitively switch between Internal Controller, External Actor (e.g., Shelly), and Modbus TCP (Coil 7), automatically hiding irrelevant settings to prevent misconfigurations.
- **ZIP Countdown Timer:** Added a new virtual datapoint (`Information.03_Outputs.Virtual_ZIP_Remaining_Time`) that displays the remaining runtime of the active circulation pump cycle in seconds.
- **Seamless Migration:** Implemented an automatic background migration routine to seamlessly upgrade existing user configurations to the new ZIP control logic without data loss.

**🐛 Bugfixes**

- **Telegram Notifications UI:** Fixed a logic issue in `jsonConfig.json` where the Telegram warning message was incorrectly displayed even when instances were installed and available, and fixed the broken icon on the test button.

**📝 Documentation**

- **ARM Installation Notes:** Added a troubleshooting note to the README clarifying that `usocket`, `serialport`, and `node-gyp` compilation errors on Raspberry Pi / ARM systems originate from optional serial dependencies and can be safely ignored.

## 0.18.2 (2026-10-17)

**🔧 Maintenance & Repository Compliance**

- **Core Dependency Update:** Raised minimum required `js-controller` dependency to `>=7.0.7` in `io-package.json` to ensure compatibility with modern ioBroker environments (resolves E1057).
- **Full i18n Localization for Admin UI:** Added complete multi-language label sets (`ru`, `pt`, `nl`, `fr`, `it`, `es`, `pl`, `uk`, `zh-cn`) for COP power and thermal source selection dropdowns in `jsonConfig.json` (resolves W5611).
- **Package News Cleanup:** Removed unreleased intermediate tags (`0.17.0`, `0.16.1`) from `common.news` in `io-package.json` to align strictly with published NPM releases (resolves W2004).
- **CI/CD Security Compliance:** Updated GitHub auto-merge workflows for Dependabot to adhere to GitHub's updated `pull_request_target` execution policies (PR #90 / Issue #89).
- **Code Modernization:** Migrated built-in Node.js module imports to use the explicit `node:` protocol prefix (e.g. `node:fs`, `node:path`).

## 0.18.1 (2026-10-13)

**🐛 Bugfixes**

- **COP Database Persistence:** Fixed a critical bug in the object manager's cleanup routine (`cleanupStates`). The internal database folder (`hidden.cop_buckets`) was missing from the exclusion list and got aggressively deleted upon every adapter restart, resulting in wiped COP histories and `(null)` values. The hidden states are now strictly protected against the cleanup process, ensuring long-term persistence for energy calculations.

## 0.18.0 (2026-10-12)

**🚀 Features & Enhancements**

- **Smart PWM Pump Detection:** The `hupManager` now automatically detects whether the heating circulation pump (HUP) is controlled via a PWM signal (verified by checking if `heating_max_circ_pump_speed > 0%`). If this is the case, the obsolete dynamic 0-10V voltage optimization is automatically bypassed. This saves system resources and prevents unnecessary write commands to the Luxtronik controller.

**🐛 Bugfixes**

- **HUP Voltage Validation Fixed:** Fixed an issue where ioBroker threw a warning ("nur zwischen 3 und 10 V erlaubt") in the log for HUP voltage values below 3V. The object definitions for minimum and nominal voltage have been explicitly updated to `min: 0` and `max: 10`. This successfully overwrites lingering cache limits in the ioBroker database and allows the pump to transition into 0V standby mode without throwing errors.

## 0.17.3 (2026-10-12)

**🚀 Features & Enhancements**

- **Persistent COP Counters:** Raw energy counters (`last_raw_power`, `last_raw_thermal`) are now safely stored in the ioBroker database (`hidden.cop_buckets`) instead of volatile RAM. Consumption data is no longer lost during adapter instance or ioBroker host restarts, ensuring seamless and continuous delta calculation.

**🐛 Bugfixes**

- **Anti-Flapping Protection for Energy Counters (Root-Cause Fix):** Fixed a timing bug that caused the internal sum counters for thermal and electrical energy (`thermalenergy_total`, `energy_total`) to temporarily drop to `0 kWh`. The calculation function (`calculateSum`) now blocks physically impossible negative jumps and only writes new sums if they are greater than or equal to the previous peak value.
- **COP Operating State Recognition:** The COP script no longer ignores energy increments for heating and hot water. The evaluation of the operating state (`WP_BZ_akt`) has been improved to reliably parse text strings with parentheses (e.g., `"Warmwasser(1)"` or `"Heizbetrieb(0)"`), correctly sorting the calculated deltas into their respective buckets (`Heating` / `HotWater`).
- **CI/CD & Code Quality:** Resolved strict ESLint rule violations (`curly`) in the `copManager` by adding block braces to single-line `if` conditions, allowing the GitHub Actions build pipeline to pass successfully.
- **Core Anti-Flapping Protection for Energy Counters:** Fixed a critical timing and raw data glitch where the heat pump occasionally transmits `0 kWh` for cumulative energy counters. A strict validation gate was implemented directly into the core polling loop (`main.ts`). All incoming updates for energy, thermal, and power states are now intercepted and discarded if they are lower than the currently persisted ioBroker state. This prevents faulty zero-drops from ever reaching the database and ensures clean, continuously rising graphs in history adapters like InfluxDB.

## 0.17.2 (2026-10-11)

#### 🛠 Bugfixes & Enhancements

- **Log copManager:** Fixed an issue regarding the log output in the COP calculation engine.

## 0.17.1 (2026-10-11)

#### 🛠 Bugfixes & Enhancements

- **Code Quality & CI/CD:** Fixed ESLint `no-prototype-builtins` pipeline failures in `objectManager.ts` by replacing direct `.hasOwnProperty()` calls with safe `Object.prototype.hasOwnProperty.call()` methods.

## 0.17.0 (2026-10-11)

#### 🚀 Features

- **COP & Efficiency Calculator:** Introduced a comprehensive COP (Coefficient of Performance) calculation engine to track heat pump efficiency.
- **External Smart Meter Support:** Users can now choose to use internal Luxtronik estimates or link high-precision external sensors (e.g., Shelly 3EM or M-Bus heat meters) via ioBroker Object IDs for power consumption and thermal energy generation.
- **Granular Live Metrics:** The adapter now dynamically analyzes the active operating state to split and calculate live daily COP values for "Total", "Heating", and "Hot Water" independently.
- **Persistent Time Rollovers:** Implemented a robust "snapshot" system with absolute virtual counters. The adapter automatically detects day, month, and year rollovers to persist data and guarantee accurate long-term calculations, even across adapter restarts or ioBroker reboots.
- **Dedicated Efficiency UI:** Added a new "Efficiency / COP" configuration tab to easily manage energy data sources and toggle the calculation engine.
- **Connection & Polling Status:** Added a new system datapoint `info.lastUpdate`. This state continuously tracks the exact timestamp of the last successful data retrieval, making it easy to monitor the adapter's health and polling activity in visualisations like VIS or Lovelace.

#### 🛠 Bugfixes & Enhancements

- **Object Tree Creation:** Fixed an issue where hidden data buckets for the COP calculation were not created because parent directories were missing.
- **Timestamp Formatting:** Resolved a strict type mismatch error in the ioBroker log by correctly formatting `info.lastUpdate` as an ISO string instead of a numeric timestamp.
- **State Properties & Code Quality:** Resolved strict TypeScript and ESLint warnings (missing JSDoc annotations, missing read/write object definitions) in the new COP manager.
- **Modernized ioBroker API:** Replaced deprecated `setStateAsync` method calls with the modern, promise-based `setState` standard across the COP calculation engine.
- **Config UI Sorting:** Ensured the newly generated configuration tabs maintain a logical and consistent order across rebuilds.
- **Internal Mapping:** Restructured the `info` folder mapping to cleanly accommodate adapter-level metadata alongside hardware telemetry.

## 0.16.1 (2026-10-11)

#### 🚀 Features

- **Enhanced UI Layout:** Improved the "Datapoints" settings tab layout to display up to 4 items side-by-side on larger screens for a better overview and improved usability.

#### 🛠 Bugfixes & Enhancements

- **State Cleanup Logic Fixed:** Resolved an issue where unchecked datapoints (e.g., Room Thermostats) were not removed from the ioBroker object tree. The `isStateEnabled` logic now correctly handles `undefined` config states for dynamically generated checkboxes.

## 0.16.0 (2026-10-11)

#### 🚀 Features

- **Dynamic Admin UI Generation:** The "Datapoints / Objects" configuration tab in the adapter settings is now fully auto-generated during the build process (`prebuild`). This ensures the UI is always 100% in sync with the underlying TypeScript state mappings.
- **Category Master Switches:** Added master toggle switches to the adapter settings. Users can now enable or disable entire hardware categories (e.g., Solar, Cooling, Ventilation) with a single click. This keeps the ioBroker object tree clean and significantly reduces unnecessary polling for unused features.
- **Dynamic Protection for Critical States:** System-critical datapoints are now protected dynamically via a `required: true` flag in the codebase. They are permanently locked (grayed out) in the UI and cannot be accidentally deleted or disabled by the user or the visibility filter.

#### 🛠 Bugfixes & Enhancements

- **Cycle Optimization Logic (Hot Water):** Fixed a logic flaw where the adapter erroneously applied an artificial hot water target temperature increase while the heat pump was already actively running a hot water cycle. The trigger is now strictly limited to the end of regular heating cycles.
- **Build Process Optimized:** Integrated the UI generation script (`generateConfig.ts`) seamlessly into the NPM `prebuild` lifecycle, automatically patching the `jsonConfig.json` before typescript compilation.

## 0.15.1 (2026-10-10)

#### 🛠 Bugfixes & Enhancements

- **Admin UI (ZIP Control):** Completely revised the explanatory text for the Circulation Pump (ZIP) settings in `jsonConfig.json`. Clarified the exact behavior of the "Disable base ZIP values" (`zip_lWP_aktiv`) option to prevent unintentional power cuts to external Wi-Fi relays (like Shelly) while maintaining EEPROM hardware protection.
- **Testing Framework:** Updated `@iobroker/testing` to version 6.3.0 to meet current repository standards.
- **Changelog Formatting:** Fixed Markdown header formatting to comply with ioBroker "Test and Release" requirements.

## 0.15.0 (2026-10-10)

####🚀 Features

- **Modularized State Mapping:** Restructured the massive `stateMapping.ts` into smaller, logically separated files (e.g., `info.ts`, `settings.ts`, `actions.ts`) to significantly improve code maintainability, readability, and scalability.
- **Improved Admin UI (ZIP Control):** Added comprehensive, scenario-based documentation to the Circulation Pump (ZIP) settings in the Admin interface (`jsonConfig.json`). It now clearly differentiates between continuous power setups (Scenario A) and heat-pump-powered setups (Scenario B). This prevents users from accidentally cutting power to external Wi-Fi relays (like Shelly) when using the EEPROM hardware protection feature.
- **New Telemetry Data added:** The adapter now automatically reads and creates crucial system values based on the BenPru standard: Compressor frequency (Index 231), Current heat output (Index 257), and Current power consumption (Index 268).
- **Extended Shutdown Codes (Outage History):** The internal database for heat pump shutdowns has been massively expanded. The adapter now recognizes and translates all 32 official Luxtronik shutdown reasons (e.g., _Inverter pause_, _Hot gas pause_, _Limit power consumption_) into detailed clear text (English & German). This ensures much more precise troubleshooting in the object tree and highly informative Telegram alerts.

####🛠 Bugfixes & Enhancements

- **Critical Startup Crashes Fixed:** Resolved multiple `UNCAUGHT_EXCEPTION` errors and communication aborts where the adapter crashed directly during initialization (`onReady`) or the polling loop. This was caused by missing hardcoded virtual data points (e.g., `Regelung_Aktiv`, `thermalenergy_total`, `energy_total`, `opStateCoolingString`) that were dropped during the state mapping modularization.
- **ZIP Optimization Defaults:** Fixed an issue where the circulation pump (ZIP) was unintentionally shut down (Hardware timers forced to 0 ON / 60 OFF) directly after installation. The logic and default values for `zip_lWP_aktiv` have been clarified to ensure users relying on the Luxtronik's internal power supply do not experience unexpected offline states of their smart relays.
- **Visibility Filter (Command 3005) fixed:** Resolved a major logic flaw in the `cleanupStates` function. Previously, the adapter ignored unsupported hardware components (like missing cooling or solar modules) but failed to delete their remnants from the ioBroker object tree. Obsolete datapoints and empty folders are now rigorously removed upon startup.
- **Precise Visibility Mapping implemented:** The hide-logic (Command 3005) no longer relies on broad folder names. Instead, it now uses the exact, manufacturer-specific visibility index (`visiIndex`) for every individual module to accurately show or hide features.
- **HUP Optimization (Temperature Spread Control):** Dynamic voltage adjustment of the heating circulation pump during heating operation now only triggers after the state has been active for at least 10 minutes and compressor 1 (`VD1`) is actively running. This prevents premature voltage shifts during startup phases before the thermal spread has stabilized.
- **Outage & Malfunction Monitoring:** Fixed tracking logic in `checkAndSendOutageNotifications`: Luxtronik outage code `0` (_Heat pump malfunction / WP-Störung_) is no longer erroneously skipped. Both low flow issues and direct heat pump shutdowns now reliably dispatch alarms via Telegram and the ioBroker Notification Center.

## 0.14.1 (2026-10-06)

- remove log entry for chunk reporting

## 0.14.0 (2026-10-06)

####🚨 BREAKING CHANGE / IMPORTANT HARDWARE NOTICE 🚨

**Critical Firmware Bug in Alpha Innotec / Novelan Controllers (V1.90.x & V2.90.x)**
The manufacturer has introduced a massive bug in the local Luxtronik protocol (Port 8889) with the firmware releases **V1.90.0** and **V2.90.0**. Whenever a smart home system (ioBroker, Home Assistant, etc.) attempts to write a parameter value to the heat pump, the controller freezes and forces a **hard reboot** of the system after about 10 seconds. Read operations are not affected.

👉 **Adapter Protective Measure:** To protect your hardware from continuous reboots and potential damage, a **protective shield (firewall)** has been implemented into the adapter.
As soon as the adapter detects firmware V1.90.x or V2.90.x, **all write commands are strictly blocked**. Instead, a corresponding warning is printed to the ioBroker log.

👉 **Solution for Affected Users:** Please contact the manufacturer's support or your installer to request an over-the-air (remote) downgrade to the previous stable version (**V1.89** or **V2.89**). If you still have the old firmware file saved locally, you can flash it via USB stick directly at the display. Once the system is running on V.89 again, the adapter will automatically release the write commands!

**✨ New Features & Improvements**

- **Hardware Protection Shield implemented:** Dynamic firmware verification before every write operation to protect against the reboot bug present in firmware versions 1.90.x and 2.90.x.
- **Visibilities completely overhauled:** The internal logic for command 3005 has been rewritten (dynamic detection of 1-byte and 4-byte arrays). The adapter now reads the visibility flags flawlessly across **all** firmware versions. Hiding non-existent hardware in the object tree now works perfectly for V1.x and V2.x systems without causing crashes or timeouts!

####🛠 Bugfixes & Refactoring

- **Adapter Configuration (UI):** Removed outdated warning labels regarding the "Hide unsupported parameters" checkbox, as this feature is now completely stable across all controller generations.
- **Network / WebSocket:** The experimental password transmission for port 8214 has been completely removed, as the communication issue was proven to be caused by the manufacturer's firmware bug. The WebSocket connection for genuine V3.x firmwares operates cleanly again using the proven standard handshake.

## 0.13.1 (2026-10-02)

- **Fix (Circulation/ZIP):** Fixed a bug where the `Virtual_ZIP_Status` datapoint would remain stuck on `true` when using external relays (e.g., Shelly), even though the hardware relay was correctly turned off. The state reset logic has been decoupled and is now guaranteed to execute, ensuring the ioBroker interface stays perfectly synchronized with the actual hardware state.

## 0.13.0 (2026-10-02)

- **Bugfixes:**
    - **Critical DHW Target Fix:** Fixed an issue where the hot water target temperature was incorrectly written to parameter 2 instead of 105. This resolves unexpected temperature jumps (e.g., to 65°C) and socket timeouts on various heat pump models.
    - **Write Queue Timeout:** Added a maximum wait timeout to the write queue lock for legacy V1.x firmware to prevent potential infinite loops during read-write collisions.
    - **Backup Manager Multi-Instance Fix:** The automated DTA backup cron job is now safely scoped to the specific adapter instance, preventing conflicts when running multiple heat pumps on the same ioBroker host.
- **Under the Hood / Refactoring:**
    - **Centralized Typings:** Completely refactored the TypeScript architecture by introducing a centralized `LuxtronikAdapter` interface (`types.ts`). Replaced all fragmented, local interfaces across sub-modules to ensure strict, project-wide type safety and better maintainability.

## 0.12.1 (2026-09-30)

- **Bugfixes:**
    - **Fixed Null-Values on Startup:** Virtual states for the circulation pump logic (`Actions.Activate_Zip` and `03_Outputs.Virtual_ZIP_Status`) are now explicitly initialized to `false` during adapter startup. This prevents undefined `null` values in the object tree, ensuring immediate compatibility with visualizations and logic scripts (like Blockly) right from the first second.

## 0.12.0 (2026-09-30)

- **⚠️ BREAKING CHANGE:**
    - The datapoint to manually trigger the circulation pump macro (`Activate_Zip`) has been moved from the `Settings` folder to the `Actions` folder for better UX. If you use this state in your scripts or visualizations, please update the datapoint path!

- **Features & Improvements:**
    - **Virtual Circulation Pump (ZIP) Status:** Added a new read-only indicator datapoint (`Virtual_ZIP_Status`) in the `03_Outputs` folder. This datapoint mirrors the true state of the adapter's intelligent circulation pump macro in real-time. This is highly beneficial for users controlling the ZIP via external smart relays (e.g., Shelly) to avoid controller flash-wear, as it provides an accurate status even when the heat pump's internal display is bypassed.

## 0.11.2 (2026-09-30)

- **Features & Improvements:**
    - **Smart Parameter Filtering:** Added full support for the Luxtronik visibility registry (Network Command 3005). The adapter now automatically hides parameters in the ioBroker object tree that are physically not supported by your specific heat pump model (e.g., hiding defrost valves on brine-to-water pumps). This dramatically declutters the system.
    - Added an "Expert Mode" toggle in the adapter configuration to optionally disable the visibility filter and force-show all parameters.
    - Extended the "Dump Raw to Log" feature to include the visibility matrix (Command 3005).
    - **Legacy Write-Mode (V1.x):** Added a new connection setting for older heat pumps (Firmware V1.x). This "Fire-and-Forget" mode prevents `Timeout writing TCP parameter` errors on controllers that do not send network acknowledgments after receiving a write command.
    - **Dynamic Hardware Protection:** The adapter now automatically detects your firmware version and adjusts network write delays dynamically (500ms for V1.x vs. 100ms for modern firmwares) to ensure maximum responsiveness without sacrificing stability.
    - **Safe Payload Rounding:** Enforced strict integer rounding (`Math.round`) for all numeric write payloads to prevent memory faults and crashes on older Luxtronik controllers.
    - **Visibility Filter UX:** Added a warning to the visibility filter configuration (Command 3005) to clarify that this feature requires Firmware V3.x and should be disabled on older systems to avoid startup timeouts.

- **Bugfixes:**
    - **Fixed Heat Pump Crashes / Reboots:** Implemented a global mutex lock between the polling cycle (`updateData`) and the write queue. This guarantees that read and write operations never overlap, preventing fatal network socket collisions that caused V1.x controllers to freeze and reboot.
    - **Fixed Object Cleanup:** Changed the mass deletion of orphaned objects and empty folders during adapter startup from parallel to sequential execution. This prevents the ioBroker database from being overloaded and silently dropping delete commands.

## 0.11.1 (2026-09-22)

- Resolve issues which are reported by repository checker

## 0.11.0 (2026-09-21)

- **Improvements:**
    - Added global rounding to 2 decimal places for all calculated telemetry values (e.g., converting operating seconds to hours). This provides a cleaner ioBroker state tree and prevents excessively long floating-point numbers from cluttering history databases (like InfluxDB).

## 0.10.4 (2026-09-21)

- Update Readme

## 0.10.3 (2026-09-21)

- **Features & Improvements:**
    - Optimized the automated DTA backup process by directly utilizing the `/NewProc` file stream, eliminating unnecessary artificial delays and stabilizing the heat pump controller.
    - Streamlined the backup configuration: Removed the custom file path input to prevent file system conflicts. Backups are now securely stored in the universally accessible global `0_userdata.0/luxtronik_backups/` directory.
    - Added a clear information box in the adapter configuration, explaining where to find the generated backup files within the ioBroker UI.

- **Fixes:**
    - Fixed the persistent `not an object of type "meta"` crash during DTA backups. The storage architecture was migrated away from isolated adapter namespaces to the robust, native `0_userdata.0` global storage, completely resolving folder creation permission issues on existing instances.
    - Corrected the dynamic file naming logic (`dta_live_...` vs. `dta_history_...`) to accurately reflect whether a live memory dump or a fallback history log was downloaded.

## 0.10.2 (2026-09-21)

- **🚀 Features:**
    - Implemented automated DTA file backup management with customizable cron schedules and automatic meta-directory creation in the ioBroker file system.

- **🛠 Chores / Under the Hood**
    - Enhanced TypeScript type checking, resolved strict ESLint warnings, and upgraded Node.js type definitions to support Node.js version 22.
    - Optimized image scaling and layout rendering in `jsonConfig.json` for cleaner adapter settings presentation.

## 0.10.1 (2026-09-20)

**🚀 Features & Improvements**

- **(Feature) Heating State String:** Added the configured heating curve parallel offset to the status string (e.g., "Offset +3 °C") for better transparency.

**🐛 Bugfixes**

- **(Fixed) Heating State String:** Corrected a logic issue where the status incorrectly displayed "Reduced 0 °C" during a scheduled reduction window, even if the actual reduction delta was set to 0 K. It now correctly displays "Normal (Timer)".

## 0.10.0 (2026-09-20)

**🚀 Features & Improvements**

- **(Added) Low Flow Outage Alerts:** Implemented active monitoring for "low flow" (Durchfluss) shutdowns in the outage history. The adapter now proactively sends a notification when the heat pump stops due to flow issues, as the controller usually treats these as soft outages rather than hard errors. Includes a 60-minute cooldown to prevent notification spam.
- **(Improved) Admin UI:** Integrated a direct recommendation link for the OpenDTA analysis tool into the description text of the Backup & Diagnostics tab.

**🛠 Chores / Under the Hood**

- **(Fixed) ESLint Validation:** Added missing JSDoc comments in the backup manager to resolve code validation warnings during development.

## 0.9.2 (2026-09-20)

**🛠 Refactoring & Under the Hood**

- **DTA Backup Logic & UI:** Restructured the "Backup & Diagnostics" settings tab. Removed obsolete text log buttons (`procerr`, `procparam`) which are blocked on newer firmwares. Reclassified the DTA manual download buttons into "Live DTA" (forces a new memory flush via `/NewProc`) and "Existing DTA" (fetches the last auto-saved historical log via `/proclog` which might be 2-3 hours old).
- **Automated Backup Naming:** The automated background backup job now dynamically prefixes the downloaded file as either `dta_live_[...]` or `dta_history_[...]` depending on which endpoint was successfully queried, clearly indicating the recency of the data.

## 0.9.1 (2026-09-20)

**🚀 Features & Improvements**

- **(Added) Backup & Diagnostics Tab:** Introduced a new tab in the adapter settings for easy access to heat pump data. Added a recommendation and link for the OpenDTA project to help users analyze their downloaded .dta files.
- **Automated DTA Backup:** Integrated a time-based background cron job to fully automate the retrieval and storage of DTA log files directly into the ioBroker file system.
- **Admin UI Diagnostics:** Added a dedicated "Backup & Diagnostics" tab in the adapter settings featuring manual download buttons for DTA files and system logs, along with a recommendation link for the OpenDTA analysis tool.
- **Intelligent Firmware Fallback:** Improved the DTA download logic to automatically detect the heat pump's firmware version. It seamlessly supports newer models (via `/NewProc`) while automatically falling back to legacy endpoints (`/proclog`, `/procdta`, or `/Webclient/procdta`) for older heat pumps.

## 0.9.0 (2026-09-20)

**🐛 Bugfixes**
🔴 **IMPORTANT:**

- **(Fixed) HUP Dynamic Voltage Control:** Fixed an issue where the digital relay state (`HUPout`) was queried instead of the actual nominal voltage (`heating_system_circ_pump_voltage_nominal`). This previously caused the calculation logic to produce target voltages below the hardware limit (e.g. 1.25V), triggering "less than min 3" validation warnings in the log.
- **(Fixed) Admin UI Backup Links:** Fixed multiple issues with the manual download links in the Backup tab. The IP address placeholder was corrected (from `{host}` to `${data.host}`) to resolve correctly. Additionally, `404 Not Found` errors on newer firmware versions were fixed by routing links to the root web directory (`/procdta`, `/procparam`, `/procerr`) instead of the legacy `/Webclient/` directory.

**🚀 Features & Improvements**

- **(Added) German Translations for Error & Outage Codes:** Added full German translations for all entries in `ERROR_CODES` and `OUTAGE_CODES`.
- **(Improved) Multi-Language History Logs:** The error log (`Fehlerspeicher`) and outage history (`Abschaltungen`) now dynamically output descriptions and fallbacks in the configured adapter language (`de` / `en`).
- **(Added) Backup & Diagnostics Tab:** Introduced a new tab in the adapter settings for easy access to heat pump data.
- **(Added) Manual Downloads:** Added direct buttons to manually download the parameter backup (`procparam`) and error log (`procerr`) via the heat pump's web server. The manual DTA download was split into two distinct steps ("1. Trigger DTA generation" and "2. Download DTA Log") to better reflect the hardware behavior.
- **(Added) Automated DTA Backup & Custom Storage:** Implemented a new scheduling feature (cron) to automatically trigger and download live DTA logs, saving them directly to the ioBroker file system. The default storage location is the root directory of the adapter's file system, but users can specify a custom subfolder (e.g., `backup`) which is automatically created and sanitized.
- **(Improved) Firmware Agnostic Backup Downloads:** The automated DTA backup manager now features an intelligent fallback mechanism. It attempts to download logs from both the root directory (`/procdta`) and the legacy subfolder (`/Webclient/procdta`), ensuring compatibility across all Luxtronik firmware versions (V1, V2, V3).

**🛠 Refactoring & Under the Hood**

- **(Development) TypeScript Definitions:** Added missing `@types/node-schedule` to the dev dependencies to resolve ESLint type-checking errors during the build process.

## 0.8.1 (2026-09-19)

- Resolve issues which are reported by repository checker

## 0.8.0 (2026-09-14)

**🚀 Features & Enhancements**

- **[Admin UI]** Completely redesigned the adapter configuration interface (`jsonConfig.json`). Settings are now cleanly organized into logical tabs (Connection, Cycle Optimization, Idle Defaults, HUP, Circulation pump, etc.).
- **[HUP Control]** Added a new dynamic hardware voltage scale factor for the heating circulating pump (HUP). Users can now toggle between factor 100 (for Firmware V2.x) and factor 10 (for Firmware V3.x) to ensure full compatibility across different hardware generations.
- **[Safety]** Added a confirmation warning dialog to the Admin UI that alerts users to the importance of entering correct values when enabling "Force default values during idle".

**🐛 Bugfixes**

- **[HUP Control]** Fixed an incorrect conversion factor for registers 867 and 868 (nominal and minimal HUP voltage). This previously caused newer setups (like the Alpha Innotec LWCV series with FW V3.x) to calculate 1.0V instead of 10.0V, resulting in continuous "less than min" boundary warnings in the ioBroker log.

**🛠 Refactoring & Under the Hood**

- **[Architecture]** Extracted the heating circulating pump (HUP) logic from `main.ts` into a dedicated, isolated `hupManager.ts` file to improve code modularity and maintainability.
- **[CI/CD]** Added Node.js 26 to the GitHub Actions test matrix (`test-and-release.yml`) to ensure future compatibility.
- **[TypeScript]** Added the `"rootDir": "./src"` compiler option to `tsconfig.json` to resolve TS5011 build errors with newer TypeScript versions.

## 0.7.3 (2026-09-07)

**Bugfixes**
-(Fixed) Timer Table Register Conflict: Resolved conflicting Luxtronik register IDs for Domestic Hot Water (DHW) Monday–Sunday schedules (WW_MoSo_Start1 to End5). These were previously mapped to registers 507–516 (colliding with Circulation timer registers) and have now been corrected to registers 406–415.

-(Fixed) Time-String Conversion on State Change: Fixed a parsing bug where manual updates to time strings (HH:MM / HH:MM:SS) on states marked with isDurationFormat or time-related roles were passed directly as strings instead of converting to seconds since midnight, preventing user-entered schedule values from persisting in the controller.

## 0.7.2 (2026-09-07)

**Bugfixes**

- (Fixed) Unintended Configuration Overwrites: Fixed a critical architectural flaw where the adapter blindly forced default values (e.g., hot water target temperature, heating curve) to the heat pump on every startup. The adapter is now 100% passive (read-only) upon installation until features are explicitly enabled.

- (Fixed) Strict Opt-In Logic: All internal condition checks for background automations (cycle optimization, ZIP optimization, idle resets) were refactored to strict opt-in logic (=== true), preventing unintended actions when settings have never been saved.

- (Fixed) Live Toggle for Cycle Optimization: Fixed an issue where the ioBroker switch Actions.Regelung_Aktiv was ignored during runtime. The optimization loop now evaluates this switch dynamically, allowing users to toggle the feature live via their dashboard.

- (Fixed) Hardware ZIP Timer Disable: Fixed a bug where a mismatched configuration key (zip_hardware_timer_disable instead of zip_lWP_aktiv) prevented the adapter from correctly disabling the hardware circulation pump timer for flash memory protection.

- (Fixed) "Heating after hot water" Reset: Restored missing logic that properly resets the "Heating after water" status back to false at the end of a cycle, preventing the system from getting stuck in this mode.

**Features & Change**

- (Changed) Forced DHW Safety Limit: Reduced the internal safety limit for temporary hot water target adjustments during forced DHW runs from 75°C to 70°C to better protect the system's high-pressure switch.

## 0.7.1 (2026-09-07)

**Bugfixes**

- (Fixed) Status Display: Fixed a logical evaluation bug where the operating state "Heating" (Code 0) was incorrectly overwritten and displayed as "No demand" (Code 5). Thanks to @michiproep for reporting!

- (Fixed) Temperature Values: Fixed a related issue where temperature readings of exactly 0 °C (e.g., average temperature, return target temperature, cooling release) were incorrectly replaced by internal fallback values (e.g., 1.5 °C).

## 0.7.0 (2026-09-04)

**Features & Changes**

- **(Changed) Cycle Optimization & Forced Hot Water**: To force a hot water cycle, the adapter now temporarily increases the hot water target temperature instead of modifying the hysteresis. This crucial safety improvement allows users to manually revert changes directly on the heat pump display without needing an installer password.
- **(Changed) Disable default**: Disabled reset to default values in idle mode by default on initial start
- **(Removed) Hysteresis Protection**: Removed all dynamic manipulations of the hot water hysteresis (e.g., during idle or active DHW cycles) to ensure installer-level settings remain untouched.
- **(UI/Docs)**: Added detailed explanations and trigger rules for "Intelligent Cycle Optimization" and "Heating after hot water" directly to the admin configuration page.

**Bugfixes**

- Fixed adapter checker warning [W0066] by downgrading `@types/node` dependency to v22

## 0.6.6 (2026-08-31)

- review / fix findings reported by claude based checker.
- Extended minimum limit for `temperature_outdoor_min` from -20°C to -25°C
- Lowered minimum allowed value for `heating_curve_parallel_offset` (base point) from 20°C to 15°C
- Disabled dynamic cycle optimization / regulation by default on initial start

## 0.6.5 (2026-08-07)

- review / fix findings reported by claude based checker.

## 0.6.4 (2026-07-23)

- Refactoring

## 0.6.3 (2026-07-23)

**Features & Enhancements**

- **External Actor Support for ZIP (100% Flash Safe):** Added the ultimate hardware protection feature. Users can now configure a list of external actors (e.g., Shelly or Zigbee relays) via their object IDs in the Admin UI. When motion is detected, the adapter switches these relays directly, completely bypassing the heat pump and reducing Luxtronik EEPROM write cycles to absolute zero.
- **External Actor Schedule Compliance:** External ZIP actors now dynamically respect the Luxtronik ZIP time tables (Week, 5+2, or Individual days). Motion triggers will be cleanly ignored if they occur outside the permitted time windows, unless the user explicitly checks the "Disable Hardware ZIP Timers" option in the configuration.
- **Hot Water Sync for External Actors:** The adapter now automatically activates external circulation pump relays when the heat pump begins a hot water generation cycle, maximizing comfort at the tap with zero impact on flash memory wear.
- **Global EEPROM Flash Protection (Read-Before-Write):** Implemented a global interceptor for all hardware write commands (`writePumpSafe`). The adapter now caches the current heat pump parameters in real-time and strictly blocks any duplicate or redundant write requests before they are sent over the network.
- **Automated Hardware-Safe ZIP Defaults:** The adapter can now automatically enforce hardware-safe circulation pump schedules upon startup. Accounts for Luxtronik firmware behavior by intelligently setting the first start block to `00:01:00` (60 seconds) to prevent invalid zero-run rejections, while keeping ON-time at `0 min` and OFF-time at `60 min`.
- **Admin UI - Flash Wear Statistics & Guidance:** Expanded the ZIP configuration page with detailed educational information. Added hard data explaining that internal ZIP control causes between 4 and 14 physical write operations per activation, highly recommending the new external actor setup.
- **Write Cycle Monitoring:** Introduced two new virtual data points under System Info (`write_cycles_today` and `write_cycles_total`) to transparently track physical write operations sent to the heat pump. The daily counter automatically resets every night at midnight.
- **Cooling Extension & Intelligent Status:** Comprehensive integration of new cooling data points (e.g., `cooling_status`, `cooling_configured`, `opStateCooling`). Added the dynamically calculated `opStateCoolingString`.
- **Admin UI - Notification Testing:** Added a dedicated "Send Test Message" button to the configuration interface to easily verify Telegram and ioBroker Notification Center setups directly from the UI.
- **Hardened ZIP Macro Execution:** Reaffirmed and secured the ZIP demand-driven macro to exclusively use the deaeration program (Entlüftungsprogramm).
- **New Flow Rate Datapoints:** Added flow rate tracking for the heat source (`flow_rate_heat_source`, ID 173) and cooling (`flow_rate_cooling`, ID 254) to the state mapping.
- **Extended Admin UI:** All newly added cooling data points and the heat source flow rate can now be individually enabled or disabled via new checkboxes in the adapter configuration (`jsonConfig.json`).
- **New Hardware Supported:** Officially added the MSW2-9S heat pump to the model recognition (`HP_TYPES`).

**Bugfixes**

- **Motion Sensor Cooldown Logic:** Fixed an issue where the 10-minute anti-cycling cooldown for motion sensors was perpetually stuck when using external relays. The logic now correctly monitors the virtual `Activate_Zip` state's timestamp instead of the bypassed internal `ZIPout` state.
- **Virtual State Reset:** Fixed a bug where the `Activate_Zip` button/state remained `true` after an external relay timer expired, which broke subsequent cooldown calculations. It now cleanly resets to `false` when the run cycle finishes.
- **External Actor State Detection:** Fixed a logic flaw where the adapter incorrectly checked the internal heat pump state (`ZIPout`) instead of the external relay state to determine if the circulation pump was already running. It now dynamically checks `getForeignStateAsync` for configured actors, cleanly preventing redundant switch commands and allowing silent timer extensions if motion is re-detected.
- **Timer Formatting in Objects:** Fixed a bug where timer schedules (Heating, Hot Water, Circulation) were incorrectly displayed as raw seconds (e.g., `60` or `0`). Applied the internal duration formatter (`isDurationFormat: true`) globally so all time tables natively and persistently display as `HH:MM:SS` (e.g., `00:01:00`) in the ioBroker object tree.
- **Admin UI i18n Compliance:** Fixed missing language definitions (E5611) in the `jsonConfig.json` dropdown menus to strictly comply with the latest ioBroker repository checks.
- **TypeScript/Linter Strictness:** Fixed strictly typed linter errors (e.g., `@typescript-eslint/no-floating-promises`, `no-redundant-type-constituents`, and template literal typings) by correctly handling asynchronous database calls, replacing `any` with `unknown`, and strictly casting types.
- **Missing Imports:** Resolved compilation errors regarding missing helper functions (e.g., `getDpPath`) during module refactoring.
- **Cooling Operating Hours:** Fixed the `hours_cooling` datapoint. The value is now correctly read from real-time telemetry data (`raw_value`), resolving an issue where the timestamp "Jan 1, 1970" was incorrectly shown.
- **Config Cleanup:** Fixed an incorrect identifier in the admin UI (changed `sync_Gerätezeit` to `sync_deviceTime`) and removed unused/dead checkboxes.

**Technical Changes (Under the Hood)**

- **Separation of Concerns (zipManager):** Completely refactored the motion sensor and circulation pump logic. Extracted the event handling and startup initialization out of `main.ts` into `zipManager.ts`. It now also dynamically handles iterations over arrays of external actors.
- **Network Queue Isolation:** Extracted the core transmission queue (`queueWrite`, `processQueue`) from the main adapter class into `rawFunctions.ts`, achieving 100% isolation of TCP/WebSocket network logic from ioBroker state management.
- **Comprehensive Code Refactoring (DRY):** Created dedicated `convert.ts` and `utils.ts` modules to centralize time string formatting (`timeStringToSeconds`, `formatTimerSecondsToTime`) and generic helper functions (`getNumber`, `delay`).
- **Global Time Refactoring:** Centralized the duration and time calculation for status texts in the `updateStatusStrings` function.
- **i18n Support for State Names:** Updated the internal state definition (`name: string | { en: string; de?: string }`) to fully support translation objects, allowing natively translated datapoint names in the ioBroker object tree.

## 0.6.2 (2026-07-17)

**Added**

- Bilingual support (i18n): Full support for English and German (adapter settings, state names, dropdown menus, and dynamic status texts).
- Language selection: Added a new dropdown menu in the adapter settings to freely choose the preferred output language for the ioBroker object tree.
- Firmware 3.x compatibility: Implemented an intelligent fallback system that dynamically calculates the status texts (heatpump_state_string) and runtime (heatpump_duration) from the main operating state. This is required because modern Luxtronik controllers no longer transmit the old LCD text lines.

**Fixed**

- Incorrect heating state (Frost protection): Fixed an issue where a switched-off heating system was incorrectly displayed as "Frost protection". The code now evaluates the correct index for the heating operating state (opStateHeating / 125) instead of incorrectly calculating it via the parameter.
- Timer display: Restored the clean HH:MM:SS formatting in the ioBroker UI without the annoying "s" (seconds) by introducing an internal isDurationFormat flag.
- Timer glitch fixed: When the compressor is idle, 00:00:01 (1 second) was often incorrectly displayed. This is now cleanly filtered to 00:00:00.
- ioBroker Repo-Checker warnings: Added the missing write: true property to the timer table selection states (role: "level") to fix the E1011 error.

**Technical**

- Fixed ESLint warnings (dot-notation) for object properties.

## 0.6.1 (2026-07-17)

- Implemented fallback mechanism: Index 80 lc is used if 117-120 are empty.

## 0.6.0 (2026-07-16)

- Added option to select the display language for state values (English/German)

## 0.5.3 (2026-07-16)

- Resolve issues which are reported by repository checker
- Updates Timers Format
- Time_WPein_akt 00:00:01 --> 00:00:00 if VD1 is false
- Fallback if Firmware > 3 for extStateStr & StateStr

## 0.5.2 (2026-07-15)

- Resolve issues which are reported by repository checker

## 0.5.1 (2026-07-14)

- Fix issue notify last error after instance restart

## 0.5.0 (2026-07-14)

- Code-Refactoring

## 0.4.0 (2026-07-14)

- prepare add latest repo

## 0.3.8 (2026-07-14)

- Fix issues reported by RepositoryChecker

## 0.3.7 (2026-07-14)

- E5507 missing size attributes
- E6001 No README.md found

## 0.3.6 (2026-07-14)

- Update StateMapping Items
- Fixed Websocket write error
- Fix the issues reported by RepositoryChecker

## 0.3.5 (2026-07-14)

- Config Checkbox issue resolved Temperature
- Fix the issues reported by RepositoryChecker

## 0.3.4 (2026-07-14)

- Update StateMapping Items

## 0.3.3 (2026-07-14)

- Package update

## 0.3.2 (2026-07-14)

- Fixed Websocket write error
- Extend stateMappings

## 0.3.1 (2026-07-14)

- Fixed WebSocket retrieval error

## 0.3.0 (2026-07-14)

- Websocket port added for firmware >3.8
- NPM package ws added

## 0.2.0 (2026-07-09)

- Readme - German
