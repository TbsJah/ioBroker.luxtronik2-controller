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

- Added central live efficiency and synchronized JAZ datapoints under `Information.16_Efficiency.Live` (`live_thermal_power`, `live_electrical_power`, `live_cop`, `lifetime_jaz`) in `src/copManager.ts` and protected the channel from startup cleanup in `src/objectManager.ts`:
    - Added safe mapping lookup (`getMappedStateSafe`) in `src/copManager.ts` and removed the non-existent `'power_consumption'` key check
    - Calculates current electrical power (`W`) from configured heat pump power sensors (`pv_wp_power_dp`), internal controller states, or meter deltas
    - Calculates current thermal power (`W`) during active compressor/ZWE cycles (excluding defrost) from direct heat output, meter deltas, or the bounded hydraulic fallback (`heat_amount_flow_rate × 1.163 × ΔT`) and clamps `live_cop` to plausible ranges (`<= 7.5`)
    - Calculates `lifetime_jaz` from the synchronized `Total` COP buckets (with fallback to `cop_total_year`) instead of dividing unsynchronized lifetime thermal and electrical meter totals
- Updated `<luxtronik-cop-cockpit>` and `<luxtronik-hydraulics-flow-extended>` (`admin/webcomponents/`) to read live thermal/electrical power, live COP/EER, and synchronized JAZ directly from `Information.16_Efficiency.Live.*`, and added an opt-in `showApproxThermal` setting in `<luxtronik-hydraulics-flow-extended>` so estimated thermal power and live COP without a dedicated heat sensor are hidden by default and clearly marked with `~` when enabled

### 2.6.4 (2026-12-14)

- Added central live efficiency and synchronized JAZ datapoints under `Information.16_Efficiency.Live` (`live_thermal_power`, `live_electrical_power`, `live_cop`, `lifetime_jaz`) in `src/copManager.ts` and protected the channel from startup cleanup in `src/objectManager.ts`:
    - Calculates current electrical power (`W`) from configured heat pump power sensors (`pv_wp_power_dp`), internal controller states, or meter deltas
    - Calculates current thermal power (`W`) during active compressor/ZWE cycles (excluding defrost) from internal heat output, meter deltas, or the hydraulic fallback (`heat_amount_flow_rate × 1.163 × ΔT`)
    - Calculates `lifetime_jaz` from the synchronized `Total` COP buckets (with fallback to `cop_total_year`) instead of dividing unsynchronized lifetime thermal and electrical meter totals
- Updated `<luxtronik-cop-cockpit>` and `<luxtronik-hydraulics-flow-extended>` (`admin/webcomponents/`) to read live thermal/electrical power, live COP/EER, and synchronized JAZ directly from `Information.16_Efficiency.Live.*`, removing redundant client-side power calculations

### 2.6.3 (2026-12-13)

"declareUsedResources": false,

### 2.6.2 (2026-12-13)

- Reduced info-log noise in `src/virtualStates.ts`: moved recurring `History for Information.06_ErrorLog.Fehlerspeicher / Information.07_Outages.Abschaltungen updated from raw data.` messages from `info` to `debug`
- Fixed thermal power and live COP calculation in `<luxtronik-hydraulics-flow-extended>` and `<luxtronik-cop-cockpit>` (`admin/webcomponents/`):
    - Removed the `flow × |ΔT| × 1.163` fallback estimation that produced false idle thermal power values, removed the non-existent `Information.16_Efficiency.Total.cop_live` subscription, and restricted live thermal power and live COP strictly to active compressor/ZWE cycles using configured or internal heat/electricity sources with tick-anchored counter deltas
    - Added today's COP (`cop_total_today`) alongside Live COP and annual JAZ in `<luxtronik-hydraulics-flow-extended>`
    - Added `system.adapter.<instance>` config loading in `<luxtronik-cop-cockpit>` so externally configured thermal/electricity meters (`cop_oid_thermal_total`, `cop_oid_power_total`, `pv_wp_power_dp`) are reflected in lifetime hero KPIs and Live COP
- Improved manual and automated DTA downloads (`src/backupManager.ts`, `src/main.ts`, `src/scripts/generateConfig.ts`, `admin/jsonConfig.json`):
    - Added a server-side `Save DTA via Adapter now` (`runDtaBackup`) button in _System & Maintenance → Backup & Diagnostics_ to bypass Microsoft Edge's HTTP download warning
    - Extended the DTA endpoint fallback chain to `/NewProc` → `/procdta` → `/proclog` with debug HTTP status logging, updated the second direct browser link from `/proclog` to `/procdta`, and fixed the broken HTML link in `backupInfo`
- Fix issues reported by ioBroker Repository Checker

### 2.6.1 (2026-12-11)

Readme/ Documentation adjusted and revised

### 2.6.0 (2026-12-10)

- Added switchable `@iobroker/web-components` widget `<luxtronik-dta-analytics>` (`admin/webcomponents/luxtronik-dta-analytics.js`, `.json`) inspired by DTA analytics dashboards:
    - **Three switchable views:** **Overview** (current temperatures/status, 7-day vs. 30-day KPI cards with sparklines, and firmware history timeline from `Information.12_SystemInfo.firmware`), **Time Series** (synchronized temperature `°C` curves with live legend values, auto-hidden/optional compressor `Hz`, and pixel-aligned binary/operating-mode signal bars with hover crosshair, tooltip, and table toggle), and **KPIs / Statistics** (daily, weekly, or monthly charts and tables for outside temperature min/avg/max, midnight-split stacked heating/DHW/ZWE runtime hours, starts, defrosts, energy, and COP)
    - **External & internal switch control:** Supports switching views via an external ioBroker datapoint (`viewStateDp` accepting `0/1/2`, `boolean`, or view names with optional two-way sync via `syncViewState`), compact internal switch bar (`showSwitchBar`), track toggles (`°C`, `Hz`, `Signale`), and selectable card themes (`transparent`, `warm-light`, `dark-slate`)
    - **Clean history querying:** Pre-checks and caches `common.custom[historyInstance].enabled` before calling `getHistory()` to avoid `No Data` log spam for unlogged states, and automatically includes configured external COP meters (`cop_oid_power_total`, `cop_oid_thermal_total`)
- Improved live power (`Thermisch`, `Elektrisch`) and `COP Live` calculation in `<luxtronik-hydraulics-flow-extended>` (`admin/webcomponents/luxtronik-hydraulics-flow-extended.js`, `.json`):
    - Added live thermal power calculation from actual WP/heat-meter flow rate (`flowRateDp`, `heat_amount_flow_rate`, or optional `primaryFlowLph`) and temperature spread (`ΔT`), avoiding inflated estimates from secondary manifold flow sums
    - Automatically reads configured adapter PV heat pump power (`pv_wp_power_dp`, `pv_status_json.surplus.wpPowerW`) and external COP/energy meters (`cop_oid_power_total`, `cop_oid_thermal_total`) from `system.adapter.<instance>` with tick-anchored cumulative meter delta smoothing, plus optional widget overrides (`elecPowerDp`, `thermalPowerDp`)
- Improved tablet and narrow-tile layout in `<luxtronik-hydraulics-flow-extended>`: added CSS `@container` breakpoints, wrapped footer rows to prevent text overlap, preserved readable diagram scaling with horizontal scroll, and added `hideEnergyFooterOnTablet` to automatically hide the bottom energy footer on tablets and compact tiles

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
