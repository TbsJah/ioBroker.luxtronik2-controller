# ioBroker.luxtronik2-controller – Documentation & Configuration Guide

After installing the adapter, the configuration UI opens. It is organized into **6 main tabs** with collapsible sections so both beginners and advanced users can set up and optimize their heat pump safely.

## Table of Contents

1. [Tab 1: Connection](#1-tab-1-connection)
   * [Beginner Mode, Expert Mode & Configuration Validator](#beginner-mode-expert-mode--configuration-validator)
   * [Connection Settings](#connection-settings)
   * [Operating Mode & Hardware Write Access](#operating-mode--hardware-write-access)
   * [Modbus TCP (Hybrid)](#modbus-tcp-hybrid)
   * [Options (Language)](#options-language)
2. [Tab 2: Control and Pumps](#2-tab-2-control-and-pumps)
   * [Idle Defaults (Hardware Protection)](#idle-defaults-hardware-protection)
   * [HUP Control (0–10V Spread Regulation)](#hup-control-010v-spread-regulation)
   * [ZIP Control (Circulation Pump)](#zip-control-circulation-pump)
3. [Tab 3: Automation and PV](#3-tab-3-automation-and-pv)
   * [PV Surplus (PV-Ready)](#pv-surplus-pv-ready)
   * [Cycle Optimization](#cycle-optimization)
4. [Tab 4: Analytics and Circuits](#4-tab-4-analytics-and-circuits)
   * [Efficiency / COP & Cost Calculation](#efficiency--cop--cost-calculation)
   * [Heating Circuits (Thermal Balancing)](#heating-circuits-thermal-balancing)
5. [Tab 5: Data and History](#5-tab-5-data-and-history)
   * [History & Charts (InfluxDB / SQL)](#history--charts-influxdb--sql)
   * [Custom Values](#custom-values)
   * [Datapoints / Objects](#datapoints--objects)
6. [Tab 6: System & Maintenance](#6-tab-6-system--maintenance)
   * [Notifications (Telegram & Bell)](#notifications-telegram--bell)
   * [Updates (Firmware)](#updates-firmware)
   * [Decision and Simulation Log](#decision-and-simulation-log)
   * [Backup & Diagnostics (DTA-Luchs & OpenDTA)](#backup--diagnostics-dta-luchs--opendta)
7. [Web Components (Widgets for VIS-2, Aura & WebUI)](#7-web-components-widgets-for-vis-2-aura--webui)
8. [Built-in Hardware Protection Features](#8-built-in-hardware-protection-features)
9. [Troubleshooting](#9-troubleshooting)

---

## 1. Tab 1: Connection

Configure network settings, the operating mode (Read-Only, Write, Modbus Hybrid, or Simulation), Modbus registers, and the display language.

![Tab Connection – Overview](../admin/img/Tab1_Verbindung.png)

### Beginner Mode, Expert Mode & Configuration Validator

* **Expert Mode:** Disabled by default on initial setup (*Beginner Mode*) to keep the interface clean. Operating mode and safety warnings always remain visible; enable Expert Mode to reveal advanced registers, protection timers, scaling factors, and custom datapoints.
* **"Check Configuration & Sensors" Button:** Validates all configured foreign datapoints (PV, battery, energy meters, heating circuits) for existence, data type, unit (`W` vs. `kW`), and freshness, checks threshold plausibility and custom name collisions, and reports which active features still write natively to EEPROM instead of wear-free Modbus RAM.

### Connection Settings

* **IP Address (Host):** Local IP address of your heat pump (e.g., `192.168.178.81`).
* **Heat Pump Port:** Communication port of the Luxtronik controller:
  * `8889` = Standard port for classic TCP communication (`8888` on very old V1.x firmwares).
  * `8214` = WebSocket port (required for newer controllers running firmware > V3.81).
* **Polling Interval (Seconds):** Interval at which telemetry and parameters are fetched (minimum: `10 s`, default: `30 s`).

> ⚠️ **Important Tip on Polling Interval:**
> Do **not** set this value too low! Excessive polling floods the Luxtronik controller's internal CPU and makes both the on-device display and network interface sluggish. Recommended values are **30 to 60 seconds**.

### Operating Mode & Hardware Write Access

Choose how the adapter interacts with your heat pump hardware:

![Operating Mode Selection](../admin/img/Tab1_Betriebsmodus.png)

| Operating Mode | Description & Flash Wear |
| :--- | :--- |
| **🔒 Read-Only** | Pure monitoring (**0% flash wear**). All write optimizations are disabled. |
| **✍️ Read & Write: Without Modbus** | Writes via the native port (`8889` / `8214`). Parameter changes are stored in the controller's EEPROM/flash memory. |
| **⚡ Read & Write: With Modbus TCP (Hybrid)** | **Recommended (0% flash wear):** Reads full telemetry natively while writing volatile parameters (setpoints, parallel shift, coils) directly into volatile RAM via Modbus TCP. |
| **🧪 Simulation / Dry-Run** | Evaluates all automation rules (PV, cycle optimization, HUP, ZIP) live on real data while **blocking all hardware write commands** and recording every simulated decision in the decision log. Ideal for risk-free testing! |

### Modbus TCP (Hybrid)

Regular parameter changes via Port `8889`/`8214` write to the Luxtronik's internal EEPROM/flash memory, which has a limited number of write cycles. **Hybrid Mode** combines the best of both worlds:

![Modbus TCP Holding Registers and Coils](../admin/img/Tab1_Modbus.png)

* **Enable Modbus TCP & Port:** Enables hybrid RAM writes (default port `502` — must also be enabled on the Luxtronik controller). A startup pre-check automatically verifies Modbus server availability.
* **Select Holding Registers (Parameters):** Choose which setpoints should be written via Modbus RAM instead of the native port (e.g., *Outside temperature*, *Operating mode heating/hot water*, *Heating curve endpoint/base/parallel shift*, *Fixed return target*, *Room thermostat target*, *Hot water target*).
* **Select Coils (Switches):** Allows direct coil switching via Modbus (e.g., *BUP*, *HUP*, *VEN*, *Circulation pump ZIP (Coil 7)*, *ZUP*, *BOSUP*, *Watchdog Modbus*, *Reset Error*).

> 💡 **Object Tree Transparency:** All datapoints configured for hybrid Modbus writes are automatically tagged with **`(Modbus)`** in the ioBroker object tree.

### Options (Language)

* **Language for Texts and Values:** Selects whether operating states, status texts, error messages, and dropdown values are written to the object tree in **`Deutsch`** or **`English`**.

![Language selection in Connection tab](../admin/img/Tab1_Optionen_Sprache.png)

![Comparison of translated states in the ioBroker object tree](../admin/img/Objekte.png)

![Full ioBroker object tree structure (Actions and Information)](../admin/img/Objekte_EN.png)

---

## 2. Tab 2: Control and Pumps

Configures baseline standby restoration values as well as the **HUP** and **ZIP** pump controllers across three collapsible panels.

![Tab Control and Pumps – Overview](../admin/img/Tab2_Uebersicht.png)

### Idle Defaults (Hardware Protection)

To minimize flash wear, the adapter only modifies parameters during active heating or DHW cycles. As soon as the heat pump returns to **Idle (Standby)**, this feature automatically restores your safe baseline settings.

![Idle Defaults Heating and Hot Water](../admin/img/Tab2_Vorgaben.png)

> 💡 **Strong Recommendation:** Always enable **"Enforce default values during idle"** when using **Intelligent Cycle Optimization** and/or **Dynamic HUP Control**!

* **Default Heating Values:** Baseline values for *Base Point (°C)*, *End Point (°C)*, *Heating Parallel Shift (K)*, *Heating Hysteresis (K)*, *HUP Min (V)*, and *HUP Nom (V)*.
* **Default Hot Water Values:** Baseline values for *DHW Target (°C)*, *DHW Hysteresis (K)*, *HUP Min (V)*, and *HUP Nom (V)*.
* **Interactive Heating Curve Preview:** Renders a live chart of your heating curve from `-20 °C` to `+20 °C` outside temperature. _(Special thanks to [mnemotron.de](https://www.mnemotron.de/lux/heatcurve.html) for the inspiration!)_

### HUP Control (0–10V Spread Regulation)

Dynamic voltage control for analog **0–10V heating circulation pumps (HUP)** based on supply/return temperature spread (`ΔT`). Voltage is adjusted stepwise during active heating cycles (once the compressor has run for at least 10 minutes).

![HUP Control Parameters](../admin/img/Tab2_HUP.png)

> ⚠️ **Important Prerequisites:**
> 1. **Hardware Check & Auto-PWM Detection:** Enable only if your pump is controlled by an analog **0–10V signal**. If your system uses a **PWM pump** (`heating_max_circ_pump_speed > 0`), the adapter detects this automatically and safely bypasses 0–10V regulation.
> 2. **System Type:** **Underfloor heating** typically requires **3 to 5 K**, whereas **radiators** usually require **7 to 10 K**.
> 3. **Hardware Voltage Factor:** Select the scaling matching your controller firmware:
>    * `100` for Standard / Firmware V2.x (`1000 = 10.0 V`)
>    * `10` for newer Firmware V3.x, e.g., LWCV 82 (`100 = 10.0 V`)

* **Target Temperature Spread & Intervals:** Set *Minimum Spread (K)*, *Maximum Spread (K)*, and *Control Interval (Minutes)* (default: `10 min`).
* **Voltage Limits:** Set *Lower Limit (V)*, *Upper Limit (V)*, and *Step Size (V)* (e.g., `0.25 V`).

![HUP Optimization Example](../admin/img/HUP_Optimierung_en.svg)

### ZIP Control (Circulation Pump)

Decouples **trigger logic** (motion sensors, DHW sync, buttons) from **physical hardware switching** to prevent unnecessary tank heat loss.

![ZIP Control Settings](../admin/img/Tab2_ZIP.png)

#### 1. Control Mode (`zip_control_mode`)
* **Via Luxtronik Controller (Internal):** Switches the pump via the built-in controller (causes 4–14 flash write cycles per run).
* **Via External Actor (e.g., Shelly) – _Recommended_:** Disables the internal Luxtronik timer (`00:00` / `0 min on`) and switches a smart relay directly in ioBroker ➔ **0% flash wear!**
* **Via Modbus TCP (Hybrid):** Switches the pump directly via **Modbus Coil 7** without flash wear ➔ **0% flash wear!**

#### 2. Options, Motion Sensors & Virtual States
* **ZIP On Duration (s) / ZIP Off Cooldown (s):** Runtime per trigger (default: `120 s`) and anti-cycling cooldown between runs (default: `600–1200 s`).
* **ZIP On Duration During Hot Water Operation (s):** Automatically runs circulation synchronously during DHW heating when using wear-free control (Actor or Modbus).
* **Motion Sensors & External Relays:** Add any number of boolean motion sensors/buttons (e.g., bathroom/kitchen) and external relay datapoints.

> 💡 **Live Virtual Datapoints under `Information.03_Outputs`:**
> * `Virtual_ZIP_Status`: Indicates whether a circulation cycle is currently active (`true`/`false`).
> * `Virtual_ZIP_Remaining_Time`: **Live countdown in seconds** until the current ZIP cycle finishes.

---

## 3. Tab 3: Automation and PV

Configures **PV Surplus Management** and **Intelligent Cycle Optimization**.

![Tab Automation and PV – Overview](../admin/img/Tab3_Uebersicht.png)

### PV Surplus (PV-Ready)

Uses excess solar power to turn your heat pump into thermal storage by automatically boosting hot water and/or heating setpoints (wear-free via Modbus RAM).

![PV Surplus Meters and Battery](../admin/img/Tab3_PV_Zaehler.png)

#### 1. Grid, Battery & Heat Pump Power
* **Grid Power / Feed-in:** Link your smart meter or inverter datapoint, choose the unit (`Watt` or `Kilowatt`), and select feed-in sign polarity (`Positive = Feed-in` or `Negative = Feed-in`).
* **Separate Grid Import Datapoint:** Enable only if your meter uses separate datapoints for export and import (keep disabled for bidirectional `+/-` meters).
* **Add Battery Charging to Surplus (Prioritize Heat Pump):** Optional home battery power datapoint (plus optional separate discharge datapoint). Power currently charging the home battery is treated as usable surplus so the heat pump charges thermally first.
* **Include Current Heat Pump Power Consumption:** Adds the heat pump's own power draw to the net PV balance so an active cycle does not cancel out the measured surplus.

![PV Surplus Activation and Reset Conditions](../admin/img/Tab3_PV_Bedingungen.png)

#### 2. Activation, Sunset Guard & Deactivation Conditions
* **Activation:** Configure *Surplus Threshold (Watt)* (e.g., `2000 W`), *Minimum Duration Before Activation (Minutes)* (e.g., `5 min`), *Hot Water Boost (+ K)*, *Heating Parallel Shift Boost (+ K)*, and **Boost Priority** (*Simultaneous*, *Hot Water First*, or *Heating First* — with automatic saturation rerouting).
* **Block New Boost Before Sunset:** Uses ioBroker system coordinates to prevent starting a new PV boost shortly before sunset (configurable *Buffer Before Sunset in Minutes*, e.g., `120 min`).
* **Deactivation (Reset Conditions):**
  * **Switch-Off Threshold (Hysteresis):** Separate threshold (e.g., `0 W`) preventing self-cancelling feedback loops when the compressor ramps up.
  * **Delay Before Reset:** Bridges brief cloud cover (e.g., `10 min`).
  * **Finish Active Cycle to Normal Target After Reset:** Waits for the active heating or DHW cycle to reach its regular baseline target before resetting, protecting the compressor.

![How PV Surplus Control Works](../admin/img/PV.jpg)

### Cycle Optimization

By default, Luxtronik controllers handle heating and DHW cycles separately. This feature coordinates both processes so the compressor transitions smoothly without unnecessary stops and restarts.

![Cycle Optimization Settings](../admin/img/Tab3_Taktoptimierung.png)

* **Enable Intelligent Cycle Optimization:** When `(DHW Target - DHW Actual) ≥ (DHW Hysteresis - 1.5 K)` and `Return ≤ Return Target` (with no heating limit or lock active), heating is gently pre-triggered by temporarily raising parallel shift by `Heating Hysteresis + 0.5 K` (and restored once the compressor runs stably). Also toggleable via `Actions.Regelung_Aktiv`.
* **Force Heating After Hot Water:** Keeps heating demand active during DHW generation so the compressor seamlessly continues heating afterward.

> ⚠️ **Important Note:** Always enable **"Enforce default values during idle"** under *Control and Pumps* when using Cycle Optimization!

![Cycle Optimization Example](../admin/img/Takt_Optimierung_en.svg)

---

## 4. Tab 4: Analytics and Circuits

Combines **COP / JAZ Efficiency & Cost Calculation** with the optional **Hydraulic & Thermal Heating Circuit Balancing Assistant**.

![Tab Analytics and Circuits – Overview](../admin/img/Tab4_Uebersicht.png)

### Efficiency / COP & Cost Calculation

Automatically calculates **COP / JAZ** across **Today**, **Last 7 Days**, **Current Month**, and **Current Year** — broken down into **Total**, **Heating**, and **Hot Water** (plus **Cooling / EER** where supported). Intermediate buckets are safely persisted in `hidden.cop_buckets`.

![Efficiency COP and Electricity/Heat Cost Calculation](../admin/img/Tab4_COP_Kosten.png)

* **1. Electrical Energy:** Uses either internal Luxtronik estimates or an external total-kWh meter (e.g., Shelly 3EM).
* **2. Thermal Energy:** Uses either internal Luxtronik heat counters or an external heat meter (e.g., M-Bus).
* **3. Time-Weighted Electricity & Heat Cost Calculation (`Information.16_Efficiency.Costs.*`):**
  * Continuously computes electricity and heat generation costs (`ct/kWh`) using either a **fixed tariff (`€/kWh`)** or a **dynamic tariff datapoint** (e.g., Tibber / aWATTar, with the fixed price acting as fallback).
  * **Value PV Self-Consumption:** Optionally values solar self-consumption using your **lost feed-in tariff (`€/kWh`)** instead of the grid import price.

### Heating Circuits (Thermal Balancing)

Optional hydraulic and thermal balancing assistant under `Information.18_HeatingCircuits.*`. During stable heating cycles, the adapter captures snapshots and compares all circuits.

![Heating Circuits and Manifolds Overview](../admin/img/Tab4_Heizkreise_Verteiler.png)

* **Global Settings:** *Min. Stabilization Time (min)*, *Target Spread ΔT (K)*, *Default Pipe Cross-Section* (used to calculate water volume, flow velocity, and circulation time), and optional *Total Flow* / *Live Total Flow Sensor (l/min)*.
* **Manifolds (optional, e.g., Ground Floor / Upper Floor):** Add manifolds with dedicated supply sensors, sensor offset (`K`), and optional manifold flow sensors.
* **Individual Circuits:** Add any number of rooms/circuits with *Manifold Assignment*, *Name*, *Return Temperature Sensor* (MQTT, Zigbee, ESPHome, 1-Wire, etc.), *Sensor Offset (K)*, *Circuit Length (m)*, *Flow Rate (l/min)*, plus optional *Room Temperature Sensor* and *Room Target (°C)*.

![Individual Heating Circuit Configuration](../admin/img/Tab4_Heizkreis_Detail.png)

---

## 5. Tab 5: Data and History

Manages **automated history logging**, **custom register definitions**, and **ioBroker object tree filtering**.

![Tab Data and History – Overview](../admin/img/Tab5_Uebersicht.png)

### History & Charts (InfluxDB / SQL)

Automatically enables or disables history logging (`influxdb`, `sql`, or `history`) for the exact datapoints required by the Timeline and Chart Web Components without overwriting existing retention or interval settings.

![Automatic History Management](../admin/img/Tab5_Verlauf_History.png)

* **Target Instance:** Select your active database instance (e.g., `influxdb.1`, `sql.0`, or `history.0`).
* **Curated Datapoint Groups:**
  1. **Cycle & Mode Timeline:** Operating state (`WP_BZ_akt`), compressor (`VD1out`), PV/adapter override (`pv_boost_active`).
  2. **Temperatures, Pumps & Power:** Core temperatures, heat source temperatures (`TWE`/`TWA`), `Virtual_ZIP_Status`, pumps/valves/backup heater, live thermal & electrical power, and compressor frequency (`Hz`).
  3. **Efficiency, Energy & Counters (Long-Term):** COP/JAZ metrics, total thermal & electrical counters (`kWh`), and operating hours / compressor starts.

### Custom Values

If your controller exposes a register not included in the standard mapping, define it here. Active entries are automatically created in the **`Custom`** folder.

![Custom Datapoints](../admin/img/Tab5_Eigene_Werte.png)

* **Luxtronik ID (Index):** Register index from the controller array (tip: `Actions.Dump_Raw_To_Log` prints all raw registers of your heat pump to the log).
* **Data Source:**
  * *Telemetry (`rawValues`):* Read-only datapoints from Command `3004`.
  * *Parameter (`rawParams`):* Configuration parameters from Command `3003` — automatically created as **writable (`write: true`)**!
* **Name, Data Type, Factor & Unit:** Choose data type (`Number`, `String`, `Boolean`, `Date/Time (Unix)`), scaling factor (e.g., `0.1` or `1/3600`), and unit.

### Datapoints / Objects

Controls which datapoints and folders are created and updated in the object tree. Deselected datapoints and empty folders are cleaned up on adapter restart.

![Datapoints and Categories Selection](../admin/img/Tab5_Datenpunkte.png)

* **Automatically Hide Unsupported Hardware Parameters:** Queries controller visibility flags on startup (Command `3005`) and hides uninstalled components (cooling, solar, ventilation, unused mixing circuits).
* **Include ZWE Energy (`P1059`) in Heating & Total Energy Counters:** Adds backup heater energy (`P1059`) to heating and total energy/heat counters to match the Luxtronik WebUI energy monitor 1:1.
* **Categories & Individual Datapoints:** Toggle entire categories or individual states. System-critical states are grayed out and remain active.

![Detailed View of a Datapoint Category](../admin/img/Tab5_Datenpunkte_Detail.png)

---

## 6. Tab 6: System & Maintenance

Centralizes notifications, firmware update checks, decision logging, and `.dta` diagnostic backups.

![Tab System and Maintenance – Overview](../admin/img/Tab6_Uebersicht.png)

### Notifications (Telegram & Bell)

Continuously monitors the **Error Log**, **Shutdown Log** (including flow rate faults with a 60-minute anti-spam cooldown), and **Connection Status**.

![Notifications Configuration](../admin/img/Tab6_Benachrichtigungen.png)

* **Send Error Messages via Telegram:** Select your **Telegram instance** and optionally a specific **Recipient** (username or numeric chat ID; leave empty to broadcast to all known users).
* **Also Show Errors as Notifications (Bell):** Posts alerts directly into the native **ioBroker Notification Center** (bell icon in the top-right Admin bar).
* **"TEST: SEND LAST ERROR" Button:** Dispatches the most recent error log entry immediately across all enabled channels to verify your setup.

| ioBroker Notification Center (Bell) | Telegram Alert Message |
| :---: | :---: |
| ![ioBroker Notification Bell](../admin/img/Tab6_Glocke.png) | ![Telegram Test Alert](../admin/img/Tab6_Telegram.png) |

### Updates (Firmware)

Checks the official Alpha Innotec download portal on a schedule or on demand for new controller firmware and stores version info, update status, and release notes under `Information.12_SystemInfo`.

![Firmware Update Check](../admin/img/Tab6_Updates.png)

* **Schedule & Network Timeout:** Customizable Cron schedule (default: `0 12 * * *`). Because the official `heatpump24` server can respond slowly, a timeout of at least `120–400 seconds` is recommended.
* **Notification Channels:** Alerts you via **Telegram** and/or the **ioBroker Bell** when a new release is detected.
* **Manual Check:** Trigger anytime via `Information.12_SystemInfo.check_firmware` in the object tree.

### Decision and Simulation Log

Configures the ring buffer `Information.08_OperatingState.decision_log_json`, recording every automation decision (PV boost, cycle optimization, HUP, ZIP) as well as all **Simulation / Dry-Run** events with timestamp and reasoning.

![Decision and Simulation Log](../admin/img/Tab6_Entscheidungsprotokoll.png)

* **Max. Stored Entries:** Maximum number of log entries retained (default: `100`).
* **Retention in Hours:** Automatically purges entries older than the configured hours (default: `48 hours`; `0` = count limit only).

### Backup & Diagnostics (DTA-Luchs & OpenDTA)

Download detailed internal `.dta` diagnostic logs from the controller's built-in web server for graphical analysis.

![Backup and Diagnostics Settings](../admin/img/Tab6_Backup_Diagnose.png)

#### Manual & Scheduled DTA Downloads
* **Live DTA (`/NewProc`):** Forces the controller to generate a fresh memory dump immediately and downloads it.
* **Existing DTA (`/proclog`):** Downloads the last automatically saved `.dta` log stored on the controller.
* **Automatic DTA Backup:** Fetches live `.dta` logs on a Cron schedule (e.g., `1 0 * * *`), enforces optional max-file and retention-day limits, and saves timestamped backups (`dta_live_YYYY-MM-DDTHH-mm-ss.dta`) to the global ioBroker file storage under **Files → `0_userdata.0/luxtronik_backups`**.

> 🔍 **Recommended Tools for `.dta` Log Analysis – DTA-Luchs & OpenDTA:**
> * **[DTA-Luchs](https://dtaluchs.de/):** Modern browser-based analytics viewer for Luxtronik `.dta` files with clear KPIs, time series, and cycle breakdowns — also available for **Docker self-hosting** on your own server/NAS: **[github.com/siedi/dta-luchs](https://github.com/siedi/dta-luchs)**.
> * **[OpenDTA](https://sourceforge.net/projects/opendta/):** Classic cross-platform Java desktop analyzer.

---

## 7. Web Components (Widgets for VIS-2, Aura & WebUI)

The adapter includes **14 ready-to-use `@iobroker/web-components` widgets** that can be placed directly in **ioBroker VIS-2**, **Aura**, or **WebUI** without manually binding dozens of datapoints.

### Setup & Activation

1. Run the upload command once after installing or updating the adapter (if not performed automatically):
   ```bash
   iobroker upload luxtronik2-controller
   ```
2. Hard-reload your dashboard browser tab (**`Ctrl + F5`**).
3. Open the widget palette in **VIS-2** or **Aura**, search under **`luxtronik2-controller`**, place your desired widget, and select your adapter instance (e.g., `luxtronik2-controller.0`) in the widget settings.

### Included Widget Suite

#### Main Dashboards & Hydraulics
* **`<luxtronik-hydraulics-flow-extended>` (Hydraulics & Energy Flow Extended):** Animated live SVG of the entire system (heat pump with speed-scaled fan, 3-way valve, HUP, optional buffer tank, DHW tank with active coil & clickable ZIP loop, 1–2 configurable heating circuit blocks), full WP telemetry (thermal/electrical power, frequency, hot gas, HP/LP pressures, Live COP & JAZ), collapsible individual heating circuit balancing drawer (`18_HeatingCircuits`), PV/battery/smart meter footer, and tablet-responsive container layout.

![Hydraulics and Energy Flow Extended Widget](../admin/img/Widget_Hydraulics_Extended.png)

* **`<luxtronik-hydraulics-flow>` (Hydraulics & Energy Flow):** Compact hydraulic schematic with integrated DHW cylinder, supply/return badges, and optional quick action buttons (*ZIP*, *Heat Once*).
* **`<luxtronik-dhw-tank>` (Hot Water Tank & ZIP):** Visual DHW storage cylinder with target and recharge lines plus a circular ZIP button with an animated remaining-time countdown ring (ideal for wall-mounted hallway/bathroom tablets).
* **`<luxtronik-heating-circuits>` (Heating Circuit Balancing):** Visualizes manifolds (GF/UF), individual circuits, circulation times, heat-front progress, and balancing recommendations with *Live* vs. *Snapshot* toggle.

![Compact Hydraulics, Hot Water Tank and Heating Circuit Balancing Widgets](../admin/img/Widget_Hydraulik_Speicher_Heizkreise.png)

#### Status, Efficiency, PV, Diagnostics & Compressor Health
* **`<luxtronik-status-card>` (Status Overview):** Compact summary card with operating mode badge, supply/return temperatures, DHW status, outside temperature, COP/JAZ, and quick actions.
* **`<luxtronik-diagnostics-feed>` (Diagnostics & Fault Feed):** Event timeline for error, shutdown, and decision logs with firmware update check and optional Modbus error reset.
* **`<luxtronik-cop-cockpit>` (COP, JAZ & Cost Cockpit):** Comparison matrix for *Today / 7 Days / Month / Year* (Total, Heating, Hot Water, optional Cooling/EER) with Live COP badge and electricity/heat cost overview.
* **`<luxtronik-pv-cockpit>` (PV Surplus Cockpit):** Displays PV generation, grid balance, battery, WP share, threshold progress bar, live countdown, setpoint boost targets, sunset lock status, and plain-text explanation.
* **`<luxtronik-health-monitor>` (Compressor Health & Cycle Gauge):** Calculates average runtime per compressor start (`min/cycle`), displays active lock/delay/defrost timers contextually, and monitors daily/total flash write cycles.

![Dashboard with Status Overview, Diagnostics Feed, COP Cockpit, PV Cockpit and Compressor Health](../admin/img/Widget_Dashboard_Status_COP_PV.png)

#### History, Timeline & DTA Analytics
* **`<luxtronik-dta-analytics>` (DTA Analytics – inspired by DTA-Luchs):** 3-in-1 analytics widget with switchable views:
  * *Overview:* Current temperatures/status, 7-day vs. 30-day KPI cards with sparklines, and firmware history timeline.
  * *Time Series:* Synchronized temperature curves (`°C`), compressor frequency (`Hz`), and binary/mode signal tracks with hover crosshair, tooltip, and table toggle.
  * *KPIs / Statistics:* Daily, weekly, or monthly charts and tables for outside temperature (Min/Avg/Max), stacked runtime hours (Heating/DHW/ZWE), compressor starts, defrosts, energy, and COP.
  * Supports internal tab switching as well as external control via an ioBroker datapoint (`viewStateDp`).

![DTA Analytics Widget Overview](../admin/img/Widget_DTA_Analytics.png)

* **`<luxtronik-history-chart>` (History Chart):** Dual-Y-axis chart (temperatures `°C` on the left, HUP voltage `V` on the right) with color-coded background bands for Heating, DHW, Defrost, and ZIP.
* **`<luxtronik-cycle-timeline>` (Cycle & Mode Timeline):** 3-track live/historical timeline for Compressor, Operating Mode, and Adapter Overrides including a collapsible decision log (`decision_log_json`).

![Temperature History Chart and Cycle Timeline Widgets](../admin/img/Widget_Verlauf_Timeline.png)

#### Tuning & Schedules
* **`<luxtronik-heatcurve-tuner>` (Interactive Live Heating Curve):** Displays the active heating curve with hysteresis corridor, heating limit marker, live operating point, and a parallel-shift slider with dashed preview and *Apply* button.
* **`<luxtronik-schedule-radar>` (24h Schedule Radar):** Renders active schedules for heating setback, hot water lock windows, and circulation enable windows as 24-hour bars with a moving "Now" marker.

---

## 8. Built-in Hardware Protection Features

1. **Read-Before-Write Guard:** Before sending any native write command on Port `8889`/`8214`, the adapter checks its cache to verify whether the parameter already holds the target value, blocking redundant writes.
2. **Flash Write Counters:** Under `Information.12_SystemInfo`, `write_cycles_today` (reset at midnight) and `write_cycles_total` transparently track every physical EEPROM write operation.
3. **Firmware `.90` Crash Shield:** Automatically detects buggy manufacturer firmwares (`V1.90` / `V2.90`) and blocks network parameter writes to prevent controller crashes.
4. **Simulation / Dry-Run Mode:** Safely test all automation rules against live telemetry without touching hardware registers.

---

## 9. Troubleshooting

### 1. Raspberry Pi / ARM Installation Log Warnings
Red installation log errors mentioning **`node-gyp`**, **`serialport`**, or **`usocket`** come from optional serial sub-dependencies and can be **completely ignored**. Network communication (TCP / WebSockets) works without issues.

### 2. Raw TCP Test Script (`Test_Script.ts`)
If legacy controllers (especially V1.x) experience write timeouts (e.g., `Timeout writing TCP parameter 105`), use the standalone `Scripte/Test_Script.ts` diagnostic script:

1. 🛑 **Important:** Stop **all** running Luxtronik adapter instances in ioBroker first (set to red), as older controllers only accept a single concurrent TCP connection.
2. Copy the contents of `Scripte/Test_Script.ts` into a new **TypeScript** script inside the ioBroker JavaScript adapter.
3. Set `HOST` at the top of the script to your heat pump's IP address and run the script.
4. Check the ioBroker log to see whether raw TCP read/write succeeds (**✅ Success**) or is blocked by the controller/network (**❌ Timeout** — often caused by parallel polling from Loxone/FHEM or a hung controller network interface).
