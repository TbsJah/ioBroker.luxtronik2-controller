<p align="center">
  <img src="admin/luxtronik2-controller.png" alt="ioBroker.luxtronik2-controller Logo" width="180">
</p>

# ioBroker.luxtronik2-controller

<p align="center">
  <a href="https://www.npmjs.com/package/iobroker.luxtronik2-controller"><img src="https://img.shields.io/npm/v/iobroker.luxtronik2-controller.svg" alt="NPM version"></a>
  <a href="https://www.npmjs.com/package/iobroker.luxtronik2-controller"><img src="https://img.shields.io/npm/dm/iobroker.luxtronik2-controller.svg" alt="Downloads"></a>
  <img src="https://github.com/TbsJah/ioBroker.luxtronik2-controller/workflows/Test%20and%20Release/badge.svg" alt="Test and Release">
</p>

<p align="center">
  <a href="https://nodei.co/npm/iobroker.luxtronik2-controller/"><img src="https://nodei.co/npm/iobroker.luxtronik2-controller.png?downloads=true" alt="NPM"></a>
</p>

<p align="center">
  <strong>100% local monitoring, control, and optimization</strong> for heat pumps with
  <a href="https://www.alpha-innotec.com/en/products/accessories/control/luxtronik">Luxtronik 2.x / 3.x controllers</a>
  (Alpha Innotec, Novelan, Buderus, Siemens, Roth, Elco, Nibe, Wolf) — completely <strong>cloud-free</strong>.
</p>

<p align="center">
  📖 <strong>Documentation / Handbuch:</strong>
  <a href="documentation/readme_en.md">English</a> · <a href="documentation/readme_de.md">Deutsch</a>
</p>

---

> **☕ Support Development:** If this adapter saves you energy, protects your compressor, or improves your smart home setup, feel free to support its development: **[paypal.me/TJahnke](https://paypal.me/TJahnke)**

---

## ✨ Key Features

### 🔌 Communication, Operating Modes & Admin UX

- **4 Flexible Operating Modes:**
    - **Read-Only:** Pure monitoring with 0% flash wear and all write optimizations disabled.
    - **Read & Write (Native TCP / WebSocket):** Direct parameter writes via Port `8889` (`8888` on legacy V1.x) or WebSocket Port `8214`.
    - **Read & Write with Modbus TCP (Hybrid – 0% Flash Wear):** Reads full telemetry over the native port while writing volatile setpoints, heating curve offsets, operating modes, and coils directly into controller RAM via **Modbus TCP (Port `502`)** without wearing out the EEPROM flash memory. Active Modbus states are automatically tagged with `(Modbus)` in the object tree.
    - **Simulation / Dry-Run:** Evaluates all automation rules live on real sensor data while blocking every hardware write command and recording all simulated actions in the decision log.
- **Beginner & Expert Mode + Live Config Validator:** Clean 6-tab Admin UI with a beginner-friendly default view, toggleable Expert Mode, and a built-in **"Check Configuration & Sensors"** diagnostic button that validates foreign datapoints, units (`W` vs. `kW`), data freshness, thresholds, and EEPROM write paths.

### ☀️ PV Surplus Automation & Efficiency

- **PV Surplus Management (PV-Ready):** Uses live grid feed-in to automatically boost hot water and/or heating setpoints (wear-free via Modbus TCP):
    - **Flexible Metering:** Supports bidirectional grid/battery meters as well as separate grid import/export and battery charge/discharge datapoints (`W` or `kW`, configurable sign polarity).
    - **Self-Consumption & Battery Logic:** Optionally includes the heat pump's own power draw in the net PV balance and adds home battery charging power to prioritize the heat pump as thermal storage.
    - **Dynamic Boost Priority & Sunset Guard:** Choose between _Simultaneous_, _Hot Water First_, or _Heating First_ with automatic saturation rerouting, plus configurable sunset boost blocking using ioBroker system coordinates.
    - **Schmitt-Trigger Hysteresis & Cycle Protection:** Separate off-threshold, reset delays, and cycle-completion logic prevent short-cycling when clouds pass or the compressor ramps up.
- **COP / JAZ Efficiency & Time-Weighted Cost Calculator:**
    - Tracks COP/JAZ across _Today_, _Last 7 Days_, _Current Month_, and _Current Year_ split into _Total_, _Heating_, and _Hot Water_ (plus _Cooling / EER_ where supported), persisted in `hidden.cop_buckets`.
    - Supports internal Luxtronik counters (with optional `P1059` ZWE backup heater inclusion) or external meters (e.g., Shelly 3EM, M-Bus heat meters).
    - **Time-Weighted Energy & Heat Costs:** Calculates electricity and heat generation costs (`ct/kWh`) using either a fixed tariff or a dynamic electricity price datapoint (e.g., Tibber / aWATTar), optionally valuing PV self-consumption with lost feed-in tariff.

### 🌡️ Heating Circuit Balancing & Pump Optimization

- **Hydraulic & Thermal Heating Circuit Balancing (`18_HeatingCircuits`):** Optional balancing assistant supporting multiple manifolds (e.g., Ground Floor / Upper Floor with dedicated supply sensors), pipe cross-sections, circuit lengths, flow rates, and external return/room sensors (MQTT, Zigbee, ESPHome, etc.). Calculates flow velocity, circulation time, heat-front progress, and actionable balancing recommendations (_Throttle_, _Open_, _OK_).
- **Compressor Cycle Optimization (`Takt-Optimierung`):** Intelligently couples heating and domestic hot water (DHW) cycles via soft pre-ignition, cycle extension, and forced heating after DHW to minimize compressor starts.
- **Dynamic 0–10V HUP Control:** Automatically regulates 0–10V heating circulation pump voltage based on supply/return temperature spread (`ΔT`), with automatic PWM pump detection and firmware voltage scaling (`100` for V2.x / `10` for V3.x).
- **Smart Circulation Pump (ZIP) Control:** Supports _Internal Luxtronik_, _External Relay/Actor_ (e.g., Shelly with 0% flash wear), or _Modbus TCP (Coil 7)_ (0% flash wear) with motion sensor triggers, DHW synchronization, cooldown timers, `Virtual_ZIP_Status`, and a live `Virtual_ZIP_Remaining_Time` countdown.

### 🛡️ Hardware Protection, Diagnostics & DTA Analysis

- **Hardware & EEPROM Flash Protection:** Read-before-write cache, daily/total flash write cycle counters (`write_cycles_today` / `write_cycles_total`), automatic standby baseline restoration with an interactive SVG heating curve preview, and an automatic **Firmware `.90` Crash Shield** (`V1.90` / `V2.90`).
- **Automatic History Management & Custom Datapoints:** One-click InfluxDB / SQL / History logging configuration for curated telemetry groups, hardware visibility filtering (Command `3005`), and custom read/write register definitions (`rawValues` / `rawParams`).
- **Decision Log, Alerts & Firmware Checks:** Records every automation decision in `decision_log_json`, dispatches error/flow/update alerts via **Telegram** and the **ioBroker Notification Center**, and checks for official firmware updates including changelogs.
- **DTA Backups & DTA-Luchs / OpenDTA Support:** One-click manual downloads (`/NewProc`, `/proclog`) and Cron-scheduled `.dta` backups to `0_userdata.0/luxtronik_backups` for visual analysis in **[DTA-Luchs](https://dtaluchs.de/)** (also available for Docker self-hosting via [GitHub](https://github.com/siedi/dtaluchs)) or **[OpenDTA](https://sourceforge.net/projects/opendta/)**.

### 🧩 Ready-to-Use Web Components (`@iobroker/web-components`)

Includes **14 custom dashboard widgets** for **VIS-2**, **Aura**, and **ioBroker WebUI** — ready to place without manual datapoint wiring or custom scripts:

- **Main Dashboards:** `<luxtronik-hydraulics-flow-extended>` (animated hydraulics & energy flow with optional buffer, DHW tank, ZIP loop, 1–2 heating circuits & balancing drawer), `<luxtronik-hydraulics-flow>`, `<luxtronik-status-card>`, `<luxtronik-dhw-tank>`
- **Analytics & History:** `<luxtronik-dta-analytics>` (DTA-Luchs-inspired 3-in-1 Overview, Time Series & KPI Statistics widget with external view switching), `<luxtronik-history-chart>`, `<luxtronik-cycle-timeline>`, `<luxtronik-cop-cockpit>`
- **Tuning, Schedules & Diagnostics:** `<luxtronik-heatcurve-tuner>`, `<luxtronik-heating-circuits>`, `<luxtronik-pv-cockpit>`, `<luxtronik-health-monitor>`, `<luxtronik-schedule-radar>`, `<luxtronik-diagnostics-feed>`

![Luxtronik Hydraulics & Energy Flow Extended](admin/img/Widget_Hydraulics_Extended.png)

![Luxtronik DTA Analytics Widget](admin/img/Widget_DTA_Analytics.png)

---

## 🔧 Compatibility

Works 100% locally without internet access with heat pumps equipped with a **Luxtronik 2.x / 3.x** controller (tested continuously on an Alpha Innotec LWD50A / LD5). Compatible OEM brands include:

- Alpha Innotec · Novelan · Siemens · Roth · Elco · Buderus · Nibe · Wolf Heiztechnik

---

> **💡 No LAN cable near your heat pump? No problem!**
> If your Luxtronik 2.0 controller only has a free USB port instead of a nearby network socket, you can connect it via Wi-Fi using the **USB 2.0 powered WiFi/Ethernet Bridge** project by _obermolch_. It powers itself directly from the controller's USB port without extra wall power supplies.
> Full guide and community discussion: [ioBroker Forum: USB 2.0 powered WiFi/Ethernet Bridge für Luxtronik 2.0](https://forum.iobroker.net/topic/85773/usb-2-0-powered-wifi-ethernet-bridge-f%C3%BCr-luxtronik-2-0).

---

## ⚠️ Warning & Disclaimer

Some settings provided by this integration directly affect heat pump operation. Misconfigurations can cause the controller to enter a fault state requiring a manual on-site reset. Always consult your Luxtronik manual and only change parameters you understand.

_This project is not affiliated with Alpha Innotec, Novelan, ait-deutschland GmbH, or any other manufacturer. It is a community-maintained open-source project. Use at your own risk._

> **Note for Raspberry Pi / ARM users:** Red log messages regarding `node-gyp`, `serialport`, or `usocket` during installation come from optional serial sub-dependencies and can be safely ignored. Network communication (TCP / WebSockets) works without restrictions.

---

//### **WORK IN PROGRESS**

## Changelog

### **WORK IN PROGRESS**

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

### 2.8.0 (2026-12-17)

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

### 2.7.3 (2026-12-15)

- Fixed CodeQL security scanning alerts:
    - Hardened HTML tag stripping in `src/updateManager.ts` (`js/incomplete-multi-character-sanitization`) by repeating tag removal until stable before decoding HTML entities
    - Added explicit read-only default `permissions` (`contents: read`) to `.github/workflows/test-and-release.yml` (`actions/missing-workflow-permissions`) while retaining write permissions solely for the `deploy` job

- Removed `@iobroker/dev-server` from `devDependencies` and updated `package-lock.json` to resolve transitive development security alerts (`xmldom`, `form-data`, `serialize-javascript`, `request` chain)

### 2.7.2 (2026-12-15)

- Hardened ZIP rollback recovery and display formatting in `src/zipManager.ts`: evaluated rollback results on partial activation failures (preserving `originalZipConfig`, keeping `Virtual_ZIP_Status = true`, and scheduling bounded retries) and formatted restored raw timer values into proper `HH:MM:SS` strings via `formatTimerSecondsToTime()`
- Decoupled alarm delivery from polling and fixed history/identity edge cases in `src/notificationManager.ts` & `src/main.ts`: initialized error/outage monitoring even on empty `[]` histories, introduced a per-adapter serialized background delivery worker (`awaitDelivery: false`), identified events by composite keys (`timestamp:code:description`) so same-second errors are never merged, and treated empty Telegram responses (`{}`) without positive indicators as unconfirmed
- Tracked confirmed firmware update notifications per channel in `src/updateManager.ts` (`hidden.update_manager.last_notified_channels`) so versions are only marked fully notified after all active channels confirm delivery
- Added exponential-backoff availability recovery and consistent disconnect handling in `src/modbusManager.ts` & `src/main.ts` so Modbus recovers automatically after an offline startup and updates `isAvailable` cleanly on read/write connection failures
- Fixed `runDtaBackup` message routing with callbacks and enforced numeric string normalization & bounds checks in `syncConfigValue()` in `src/main.ts`
- Hardened sensor quality, freshness, deletion, and slug collision handling across `src/heatingCircuitManager.ts`, `src/copManager.ts`, `src/costManager.ts`, and `src/main.ts`: rejected bad-quality (`q !== 0`) and stale sensors/tariffs, forwarded foreign `state = null` deletions to invalidate live heating-circuit values while preserving stable snapshots, reserved all global heating-circuit state IDs, and expanded the regression test suite (`src/main.test.ts`) to 71 tests

### 2.7.1 (2026-12-15)

- Hardened ZIP run-generation tracking and original backup sourcing in `src/zipManager.ts`: bound shutoff timers and stop retries to monotonic run generations so stale timer callbacks cannot cancel newer ZIP extensions, and prioritized hardware raw parameters (or confirmed `ack: true` states only) over unconfirmed user values when saving `originalZipConfig`
- Upgraded alarm delivery reliability in `src/notificationManager.ts`: added Telegram delivery confirmation via `sendToAsync`/callback with timeout and response validation (distinguishing confirmed, unconfirmed, and failed deliveries), replaced single pending alarm slots with bounded FIFO per-channel delivery queues for errors and outages so newer alarms never displace older retries, and applied the 60-minute flow outage cooldown immediately on the first confirmed channel delivery
- Expanded the Mocha regression test suite (`src/main.test.ts`) with targeted tests for ZIP run generations, unconfirmed backup values, Telegram error/timeout confirmation, FIFO alarm queues, and partial-delivery flow cooldowns

### 2.7.0 (2026-12-15)

- Fixed live power calculation, external sensor quality checks, and cycle handling in `src/copManager.ts`: removed the `< 30` kW heuristic so small Watt values (`20 W`) stay in Watts, validated quality flags (`q`) and timestamp age on external power sensors, decoupled optional sensor errors from cost processing, prevented `0 W` during active operation from blocking meter fallbacks, averaged coarse meter impulses over real impulse time windows, and reset derived power state across compressor/mode changes
- Enabled the `processCostData()` idle fast path in `src/costManager.ts` even when unused categories (such as cooling) have `null` meter values
- Hardened ZIP timers, runtime state tracking, and original configuration backups in `src/zipManager.ts`: clamped excessive durations against Node 32-bit timer overflow, kept existing timers intact when replacement timer creation fails, separated confirmed running state from unconfirmed stops (`Virtual_ZIP_Status = true`), and validated completeness of required original backup registers before modifying hardware
- Decoupled notification channels and added bounded retries in `src/notificationManager.ts` so failures in one channel do not block others and failed deliveries are retried up to 3 times without advancing error/outage timestamps prematurely
- Improved unique slug generation and snapshot age/config-signature validation in `src/heatingCircuitManager.ts`, added boolean value and quality-flag checks in `src/configValidator.ts`, and expanded regression tests in `src/main.test.ts`

## 🙌 Acknowledgements & History

This project builds upon the pioneering work of open-source developers in the Luxtronik community:

- **[Bouni](https://github.com/bouni/luxtronik-2):** Essential foundation for TCP communication with Luxtronik controllers.
- **[BenPru](https://github.com/BenPru/luxtronik) & rhammen:** Continuous further development of controller access and ioBroker integration. _(Support their work: [BenPru](https://github.com/sponsors/BenPru) · [rhammen](https://github.com/sponsors/rhammen))_

## License

MIT License

Copyright (c) 2026 TbsJah <github.tbsjah@googlemail.com>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

[Older changelogs can be found here](CHANGELOG_OLD.md)
