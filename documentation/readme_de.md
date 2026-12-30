# ioBroker.luxtronik2-controller – Dokumentation & Konfigurationshandbuch

Nach der Installation öffnet sich die Konfigurationsoberfläche des Adapters. Sie ist übersichtlich in **6 Haupt-Reiter (Tabs)** mit aufklappbaren Themenblöcken gegliedert, sodass sowohl Einsteiger als auch fortgeschrittene Nutzer ihre Wärmepumpe schnell und sicher einrichten können.

## Inhaltsverzeichnis

1. [Reiter 1: Verbindung](#1-reiter-verbindung)
    - [Einsteigermodus, Expertenmodus & Konfigurationsprüfung](#einsteigermodus-expertenmodus--konfigurationsprüfung)
    - [Verbindungseinstellungen](#verbindungseinstellungen)
    - [Betriebsmodus & Hardware-Schreibzugriff](#betriebsmodus--hardware-schreibzugriff)
    - [Modbus TCP (Hybrid)](#modbus-tcp-hybrid)
    - [Optionen (Sprache)](#optionen-sprache)
2. [Reiter 2: Steuerung und Pumpen](#2-reiter-steuerung-und-pumpen)
    - [Vorgaben (Leerlauf - Hardware-Schutz)](#vorgaben-leerlauf---hardware-schutz)
    - [HUP Steuerung (0–10V Spreizungsregelung)](#hup-steuerung-010v-spreizungsregelung)
    - [ZIP Steuerung (Zirkulationspumpe)](#zip-steuerung-zirkulationspumpe)
3. [Reiter 3: Automatisierung und PV](#3-reiter-automatisierung-und-pv)
    - [PV-Überschuss (PV-Ready)](#pv-überschuss-pv-ready)
    - [Takt-Optimierung](#takt-optimierung)
4. [Reiter 4: Analysen und Schaltkreise](#4-reiter-analysen-und-schaltkreise)
    - [Effizienz / COP & Kostenberechnung](#effizienz--cop--kostenberechnung)
    - [Heizkreise (Thermischer Abgleich)](#heizkreise-thermischer-abgleich)
5. [Reiter 5: Daten und Verlauf](#5-reiter-daten-und-verlauf)
    - [Verlauf & Diagramme (InfluxDB / SQL)](#verlauf--diagramme-influxdb--sql)
    - [Eigene Werte (Custom)](#eigene-werte-custom)
    - [Datenpunkte / Objekte](#datenpunkte--objekte)
6. [Reiter 6: System & Wartung](#6-reiter-system--wartung)
    - [Benachrichtigungen (Telegram & Glocke)](#benachrichtigungen-telegram--glocke)
    - [Updates (Firmware)](#updates-firmware)
    - [Entscheidungs- und Simulationsprotokoll](#entscheidungs--und-simulationsprotokoll)
    - [Backup & Diagnose (DTA-Luchs & OpenDTA)](#backup--diagnose-dta-luchs--opendta)
7. [Web Components (Widgets für VIS-2, Aura & WebUI)](#7-web-components-widgets-für-vis-2-aura--webui)
8. [Eingebaute Hardware-Schutzfunktionen](#8-eingebaute-hardware-schutzfunktionen)
9. [Fehleranalyse / Troubleshooting](#9-fehleranalyse--troubleshooting)

---

## 1. Reiter: Verbindung

Auf diesem Reiter legst du die Netzwerkeinstellungen, den Betriebsmodus (Lesen, Schreiben, Modbus-Hybrid oder Simulation), die Modbus-Register sowie die Anzeigesprache fest.

![Reiter Verbindung – Übersicht](../admin/img/Tab1_Verbindung.png)

### Einsteigermodus, Expertenmodus & Konfigurationsprüfung

- **Expertenmodus:** Beim ersten Start ist der Expertenmodus deaktiviert (_Einsteigermodus_), damit die Oberfläche übersichtlich bleibt. Betriebsmodus und Sicherheitswarnungen sind immer sichtbar; erweiterte Register, Schutzzeiten, Faktoren und benutzerdefinierte Werte blendest du über diese Checkbox ein.
- **Button „Konfiguration & Sensoren prüfen“:** Prüft auf Knopfdruck alle hinterlegten Fremd-Datenpunkte (PV, Batterie, Zähler, Heizkreise) auf Existenz, Datentyp, Einheit (`W` vs. `kW`) und Aktualität, kontrolliert Schwellwerte sowie Namenskollisionen und zeigt an, welche aktiven Funktionen noch nativ ins EEPROM statt verschleißfrei ins Modbus-RAM schreiben.

### Verbindungseinstellungen

- **IP-Adresse (Host):** Lokale IP-Adresse deiner Wärmepumpe im Heimnetzwerk (z. B. `192.168.178.81`).
- **Wärmepumpen Port:** Kommunikationsport der Luxtronik-Steuerung:
    - `8889` = Standard-Port für klassische TCP-Kommunikation (bei sehr alten V1.x-Firmwares ggf. `8888`).
    - `8214` = WebSocket-Port (für neuere Anlagen ab Firmware > V3.81).
- **Abfrageintervall (Sekunden):** Zeitlicher Abstand, in dem neue Messwerte und Parameter abgerufen werden (Minimum: `10 s`, Standard: `30 s`).

> ⚠️ **Wichtiger Tipp zum Abfrageintervall:**
> Wähle diesen Wert **nicht zu gering**! Ein zu schnelles Polling flutet den internen Prozessor der Luxtronik-Steuerung permanent mit Anfragen, lastet die CPU stark aus und macht die Bedienung am Display sowie über das Netzwerk träge. Empfohlen sind **30 bis 60 Sekunden**.

### Betriebsmodus & Hardware-Schreibzugriff

Über das Dropdown-Menü legst du zentral fest, wie der Adapter mit der Wärmepumpe kommunizieren darf:

![Betriebsmodi Auswahl](../admin/img/Tab1_Betriebsmodus.png)

| Betriebsmodus                                 | Beschreibung & Flash-Verschleiß                                                                                                                                                                                               |
| :-------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **🔒 Read-Only**                              | Reines Monitoring (**0 % Flash-Verschleiß**). Sämtliche schreibenden Optimierungen sind blockiert.                                                                                                                            |
| **✍️ Read & Write: Without Modbus**           | Schreibzugriff über den nativen Port (`8889` / `8214`). Parameteränderungen werden im EEPROM/Flash der Steuerung gespeichert.                                                                                                 |
| **⚡ Read & Write: With Modbus TCP (Hybrid)** | **Empfohlen (0 % Flash-Verschleiß):** Telemetrie wird nativ gelesen; flüchtige Parameter (Sollwerte, Parallelverschiebung, Coils, V3.9x SHI-Register) werden über Modbus TCP direkt in den Arbeitsspeicher (RAM) geschrieben. |
| **🧪 Simulation / Dry-Run**                   | Alle Regeln (PV, Takt-Optimierung, HUP, ZIP) rechnen live auf echten Daten, aber **alle Hardware-Schreibbefehle werden blockiert** und stattdessen im Entscheidungsprotokoll aufgezeichnet. Ideal zum gefahrlosen Testen!     |

### Modbus TCP (Hybrid)

Die Luxtronik-Steuerung speichert reguläre Parameteränderungen über Port `8889`/`8214` im internen EEPROM/Flash-Speicher, der nur eine begrenzte Anzahl an Schreibzyklen verträgt. Im **Hybrid-Modus** kombiniert der Adapter beide Welten:

![Modbus TCP Holding-Register und Coils](../admin/img/Tab1_Modbus.png)

- **Modbus TCP aktivieren & Port:** Schaltet die hybride Schreibweiche ein (Standard-Port `502` – muss auch in der Luxtronik-Steuerung aktiviert sein). Beim Adapterstart prüft ein Pre-Check automatisch, ob das klassische Legacy-Mapping (`0..23`) oder das moderne **V3.9x Smart Home Interface (SHI, `10000+`)** aktiv ist.
- **Zyklisches Modbus-Lesen aktivieren (`modbus_poll_enabled`):** Steuert, ob aktivierte Modbus-Register in jedem Polling-Zyklus gelesen werden. Ist die Option deaktiviert (oder keine Register-Checkbox aktiv), baut der Adapter im Poll keine TCP-Verbindung auf Port `502` auf; explizite Schreibbefehle bleiben weiterhin möglich.
- **Holding-Register (Parameter) auswählen:** Wähle per Checkbox aus, welche Sollwerte über Modbus ins RAM geschrieben werden sollen (z. B. _Außentemperatur_, _Operating mode heating/hot water_, _Heizen Endpunkt/Fußpunkt/Parallelverschiebung_, _Feste Rücklaufsolltemperatur_, _Zieltemperatur Raumthermostat_, _Hot water target_).
- **V3.9x SHI – Direkte RAM-Register (`10000+`):** Aktiviert transparente 1:1-Datenpunkte im Ordner **`Modbus_SHI`** (siehe unten).
- **Coils (Schalter) auswählen:** Ermöglicht das direkte Lesen/Schalten von Ausgängen über Modbus (z. B. _BUP_, _HUP_, _VEN_, _ZUP_, _BOSUP_, _Watchdog Modbus_, _Reset Error_).

> 💡 **Transparenz im Objektbaum:** Alle Datenpunkte, für die das hybride Schreiben per Modbus aktiv ist, erhalten im ioBroker-Objektbaum automatisch den Namenszusatz **`(Modbus)`**.

#### V3.9x Smart Home Interface (SHI, Register `10000+`) – Transparenz & Parallelbetrieb

Auf neueren Luxtronik-Steuerungen (ab Firmware V3.90) unterstützt der Adapter neben den Komfort-Mappings in `Settings.*` auch den direkten, transparenten 1:1-Zugriff auf die flüchtigen RAM-Register im Ordner **`Modbus_SHI`**:

- **Gekoppelte Modus-Register & zusätzliche RAM-Register:** Bei Komfort-Schreibbefehlen über `Settings.*` (z. B. `heating_temperature` oder `temperature_hot_water_target`) setzt der Adapter das passende SHI-Modus-Register (`10000` für Heizen, `10005` für Warmwasser) transaktional mit automatischem Rollback – ohne dabei eine ggf. extern gesetzte Heizungssperre (`10065`) still zurückzusetzen. Über **`Modbus_SHI.*`** stehen zusätzlich alle wichtigen SHI-Register **ohne versteckte Zusatz-Schreibvorgänge** direkt zum Lesen und 1:1-Schreiben bereit:
    - Heizen: `10000` (Modus), `10001` (Rücklauf-Sollwert in °C), `10002` (Heizungs-Offset in K, getrennt von der dauerhaften Parallelverschiebung)
    - Warmwasser: `10005` (Modus), `10006` (Warmwasser-Sollwert in °C), `10007` (Warmwasser-Offset in K), `10071` (Extra-Warmwasser)
    - Leistungsbegrenzung im RAM (z. B. § 14a EnWG statt Flash `P1158`/`P1159`): `10040` (Modus: `0` = Aus, `1` = Soft-Limit, `2` = Hard-Limit) und `10041` (Leistungsgrenze in `kW`, 0,1 kW Auflösung, 0–30 kW)
    - Sperren: `10050` (Heizen), `10051` (Warmwasser), `10052` (Kühlen), `10053` (Schwimmbad), `10065` (Heizungssperre)
    - Zirkulation: `10070` (ZIP-Anforderung)
- **ZIP-Ausgang vs. Anforderung:** `Information.03_Outputs.ZIPout` zeigt im SHI-Modus stets den **echten Hardware-Ausgang** der Wärmepumpe (`C0046`) und wird nicht mehr von Holding `10070` überdeckt. Die SHI-Anforderung liegt separat auf `Modbus_SHI.shi_zip_request` (`10070`).

> ⚠️ **Wichtiger Hinweis zum SHI-Watchdog (10-Minuten-Timeout) bei Parallelbetrieb mit `evcc`, § 14a EnWG oder eigenen Skripten:**
> Auf Luxtronik-V3.9x-Steuerungen setzt **jeder** Modbus-Zugriff – auch das reine zyklische Lesen ganz anderer Register – den internen 10-Minuten-SHI-Timeout zurück. Schreibt ein zweites System (z. B. `evcc` oder eine separate Modbus-Instanz) SHI-Vorgaben und hängt sich auf, hält ein zyklisch per Modbus lesender Adapter diese Vorgaben dauerhaft am Leben, sodass die Rückfallsicherung der Wärmepumpe nicht greift.
> **Empfehlung:** Wenn ein externes EMS die Wärmepumpe direkt über Modbus steuert, deaktiviere in diesem Adapter entweder **„Zyklisches Modbus-Lesen aktivieren“** oder schalte Modbus TCP hier komplett aus (reines Monitoring über den nativen Port `8889`).

### Optionen (Sprache)

- **Sprache für Texte und Werte:** Legt fest, ob Betriebszustände, Statusmeldungen, Fehlertexte und Auswahlwerte auf **`Deutsch`** oder **`English`** in den Objektbaum geschrieben werden.

![Sprachauswahl im Reiter Verbindung](../admin/img/Tab1_Optionen_Sprache.png)

![Vergleich übersetzter Statuswerte im ioBroker Objektbaum](../admin/img/Objekte.png)

![Vollständiger ioBroker Objektbaum (Actions und Information)](../admin/img/Objekte_DE.png)

---

## 2. Reiter: Steuerung und Pumpen

In diesem Reiter sind die grundlegenden Regelparameter für den Leerlauf-Schutz sowie die Pumpensteuerungen (**HUP** und **ZIP**) in drei übersichtlichen Bereichen zusammengefasst.

![Reiter Steuerung und Pumpen – Übersicht](../admin/img/Tab2_Uebersicht.png)

### Vorgaben (Leerlauf - Hardware-Schutz)

Um den internen Flash-Speicher zu schonen, greift der Adapter bei aktiven Optimierungen (z. B. Takt-Optimierung oder HUP-Steuerung) nur während eines laufenden Taktes ein. Sobald die Wärmepumpe in den **Leerlauf (Standby)** wechselt, setzt diese Funktion alle temporär veränderten Parameter automatisch auf deine sicheren Originalwerte zurück.

![Leerlauf-Vorgaben Heizen und Warmwasser](../admin/img/Tab2_Vorgaben.png)

> 💡 **Dringende Empfehlung:** Aktiviere **„Standardwerte im Leerlauf erzwingen“** unbedingt, wenn du die **intelligente Takt-Optimierung** und/oder die **dynamische HUP-Steuerung** nutzt!

- **Vorgabewerte Heizen:** Deine Standardwerte für _Fußpunkt (°C)_, _Endpunkt (°C)_, _Heizen Parallelverschiebung (K)_, _Heizen Hysterese (K)_ sowie _HUP Min (V)_ und _HUP Nom (V)_.
- **Vorgabewerte Warmwasser:** Deine Standardwerte für _WW Soll (°C)_, _WW Hysterese (K)_ sowie _HUP Min (V)_ und _HUP Nom (V)_.
- **Interaktive Heizkurven-Vorschau:** Generiert live ein Diagramm deiner Heizkurve für Außentemperaturen von `-20 °C` bis `+20 °C`. _(Vielen Dank an [mnemotron.de](https://www.mnemotron.de/lux/heatcurve.html) für die Inspiration!)_

### HUP Steuerung (0–10V Spreizungsregelung)

Dynamische Spannungsregelung für steuerbare **0–10V Heizungsumwälzpumpen (HUP)** anhand der Temperaturspreizung zwischen Vorlauf und Rücklauf. Die Steuerspannung wird während eines laufenden Heiztaktes (nach mindestens 10 Minuten Verdichterlaufzeit) schrittweise nachgeregelt.

![HUP Steuerung Parameter](../admin/img/Tab2_HUP.png)

> ⚠️ **Wichtige Voraussetzungen:**
>
> 1. **Hardware-Check & Auto-PWM-Erkennung:** Nur aktivieren, wenn die Pumpe über ein analoges **0–10V Signal** gesteuert wird. Ist deine Anlage auf eine **PWM-Pumpe** konfiguriert (`heating_max_circ_pump_speed > 0`), erkennt der Adapter dies automatisch und überspringt die 0–10V Regelung sicherheitshalber.
> 2. **Anlagentyp:** Eine **Fußbodenheizung (FBH)** benötigt meist **3 bis 5 Kelvin**, klassische **Radiatoren** oft **7 bis 10 Kelvin** Spreizung.
> 3. **Hardware Spannungs-Faktor:** Wähle zwingend die passende Skalierung:
>     - `100` für Standard / Firmware V2.x (`1000 = 10,0 V`)
>     - `10` für neuere Firmware V3.x, z. B. LWCV 82 (`100 = 10,0 V`)

- **Ziel-Temperaturspreizung & Intervalle:** Definiere _Minimale Spreizung (K)_, _Maximale Spreizung (K)_ und das _Regelintervall (Minuten)_ (Standard: `10 Min`).
- **Spannungsbegrenzungen:** Definiere _Untere Grenze (V)_, _Obere Grenze (V)_ und _Schrittweite (V)_ (z. B. `0,25 V`).

![Beispiel für die HUP-Optimierung](../admin/img/HUP_Optimierung_de.svg)

### ZIP Steuerung (Zirkulationspumpe)

Trennt die **Auslöse-Logik** (Bewegungsmelder, Warmwasser-Kopplung, Button) sauber von der **Hardware-Ansteuerung**, damit der Warmwasserspeicher nicht unnötig auskühlt.

![ZIP Steuerung Einstellungen](../admin/img/Tab2_ZIP.png)

#### 1. Steuerungsart (`zip_control_mode`)

- **Über Luxtronik Regler (Intern):** Schaltet die Pumpe über die interne Steuerung (verursacht 4–14 Flash-Schreibvorgänge pro Lauf).
- **Über externen Aktor (z. B. Shelly) – _Empfohlen_:** Legt den internen Luxtronik-Timer still (`00:00` / `0 Min An`) und schaltet ein smartes Relais direkt in ioBroker ➔ **0 % Flash-Verschleiß!**
- **Über Modbus TCP (Hybrid):** Schaltet die Pumpe verschleißfrei über **Legacy Coil 7** bzw. im V3.9x-SHI-Modus über **Holding `10070`** ➔ **0 % Flash-Verschleiß!** Der echte Hardware-Ausgang `Information.03_Outputs.ZIPout` bleibt dabei separat. Etwa **5 Sekunden** nach dem Einschalten liest der Adapter das Anforderungsregister zurück und vergleicht es mit `ZIPout`: Hat die Wärmepumpe `10070` selbstständig wieder auf `0` gesetzt (z. B. während einer laufenden ZIP-Pausenzeit) und bleibt `ZIPout` aus, werden Timer und `Virtual_ZIP_Status` sauber zurückgesetzt (`modbusFeedback: "rejected"` in `Information.12_SystemInfo.zip_status_json`).

#### 2. Optionen, Bewegungssensoren & Virtuelle Datenpunkte

- **ZIP Dauer an (s) / ZIP Dauer aus (s):** Laufzeit bei Auslösung (Standard: `120 s`) und Sperrzeit/Cooldown zwischen zwei Läufen (Standard: `600–1200 s`).
- **ZIP Dauer an bei Warmwasserbetrieb (s):** Lässt die ZIP bei verschleißfreier Steuerung automatisch während der Warmwasserbereitung mitlaufen.
- **Bewegungssensoren & Externe Relais:** Hinterlege beliebig viele Boolean-Datenpunkte (z. B. Bewegungsmelder in Bad/Küche) sowie bei Bedarf deine externen Relais-Datenpunkte.

> 💡 **Live-Datenpunkte unter `Information.03_Outputs`:**
>
> - `Virtual_ZIP_Status`: Zeigt an, ob aktuell ein Zirkulationszyklus aktiv ist (`true`/`false`).
> - `Virtual_ZIP_Remaining_Time`: **Live-Countdown in Sekunden** bis zum Ende des aktuellen ZIP-Laufs.

---

## 3. Reiter: Automatisierung und PV

Hier konfigurierst du die **PV-Überschusssteuerung** sowie die **intelligente Takt-Optimierung**.

![Reiter Automatisierung und PV – Übersicht](../admin/img/Tab3_Uebersicht.png)

### PV-Überschuss (PV-Ready)

Nutzt überschüssigen Solarstrom, um die Wärmepumpe als thermischen Speicher zu verwenden, indem die Sollwerte für Warmwasser und/oder Heizung verschleißfrei (via Modbus-RAM) angehoben werden.

![PV-Überschuss Zähler und Batterie](../admin/img/Tab3_PV_Zaehler.png)

#### 1. Netz-, Batterie- & Wärmepumpen-Leistung

- **Netzleistung / Einspeisung:** Verlinke den Datenpunkt deines Smart-Meters oder Wechselrichters, wähle die Einheit (`Watt` oder `Kilowatt`) und das Vorzeichen bei Einspeisung (`Positiv = Einspeisung` oder `Negativ = Einspeisung`).
- **Separater Netzbezug-Datenpunkt:** Nur aktivieren, wenn dein Zähler für Einspeisung und Netzbezug zwei getrennte Datenpunkte nutzt (bei Zweirichtungszählern mit `+/-` deaktiviert lassen).
- **Batterieladung zum Überschuss addieren (Wärmepumpe priorisieren):** Optionaler Datenpunkt deiner Hausbatterie (inkl. optionalem separatem Entlade-Datenpunkt). Zieht der Haus-Akku gerade Solarstrom, wird diese Leistung als nutzbarer Überschuss gewertet, sodass die Wärmepumpe zuerst thermisch beladen wird.
- **Aktuelle Leistungsaufnahme der Wärmepumpe einrechnen:** Addiert den Eigenverbrauch der Wärmepumpe zur PV-Netto-Bilanz, damit ein bereits laufender Takt den gemessenen Überschuss nicht künstlich aufhebt.

![PV-Überschuss Aktivierung und Rückfallbedingungen](../admin/img/Tab3_PV_Bedingungen.png)

#### 2. Einschalt-, Sonnenstands- & Rückfallbedingungen

- **Aktivierung:** Definiere _Überschuss-Schwellenwert (Watt)_ (z. B. `2000 W`), _Mindestdauer vor Aktivierung (Minuten)_ (z. B. `5 Min`), die Anhebung für _Warmwasser (+ K)_ und _Heizung Parallelverschiebung (+ K)_ sowie die **Boost-Priorität** (_Gleichzeitig_, _Warmwasser zuerst_ oder _Heizen zuerst_ – inklusive automatischer Sättigungsumleitung).
- **Neuen Boost vor Sonnenuntergang sperren:** Verhindert anhand der ioBroker-Systemkoordinaten den Start eines neuen PV-Boosts kurz vor Sonnenuntergang (konfigurierbarer _Puffer vor Sonnenuntergang in Minuten_, z. B. `120 Min`).
- **Deaktivierung (Rückfallbedingungen):**
    - **Ausschalt-Schwellenwert (Schalthysterese):** Separater Schwellenwert (z. B. `0 W`), der einen Feedback-Loop verhindert, wenn die Wärmepumpe anläuft.
    - **Verzögerung vor Rücksetzung:** Überbrückt kurzzeitige Wolkenfelder (z. B. `10 Min`).
    - **Aktiven Takt nach Reset bis zum Normalwert zu Ende fahren:** Wartet beim Wegfall der Sonne, bis der laufende Zyklus seinen regulären Zielwert erreicht hat, statt den Verdichter hart abzuwürgen.

![Funktionsweise der PV-Überschusssteuerung](../admin/img/PV.jpg)

### Takt-Optimierung

Standardmäßig behandelt die Luxtronik-Steuerung Heiz- und Warmwassertakte getrennt. Diese Funktion koordiniert beide Abläufe, sodass der Verdichter nahtlos umschaltet und unnötige Starts vermieden werden.

![Takt-Optimierung Einstellungen](../admin/img/Tab3_Taktoptimierung.png)

- **Intelligente Takt-Optimierung aktivieren:** Wenn `(WW-Soll - WW-Ist) ≥ (WW-Hysterese - 1,5 K)` und `Rücklauf ≤ Rücklauf-Soll` gilt (und keine Heizgrenze/Sperrzeit vorliegt), wird der Heizbetrieb sanft vorgezogen, indem die Parallelverschiebung temporär um `Heiz-Hysterese + 0,5 K` angehoben wird (und zurückgesetzt wird, sobald der Verdichter stabil läuft). Auch über den Datenpunkt `Actions.Regelung_Aktiv` schaltbar.
- **Heizen nach Warmwasser erzwingen:** Hält die Heizungsanforderung während der Warmwasserbereitung aktiv, damit der Verdichter im Anschluss ohne Zwischenstopp direkt weiterheizt.

> ⚠️ **Wichtiger Hinweis:** Aktiviere bei Nutzung der Takt-Optimierung unbedingt auch **„Standardwerte im Leerlauf erzwingen“** im Reiter _Steuerung und Pumpen_!

![Beispiel für die Taktoptimierung](../admin/img/Takt_Optimierung_de.svg)

---

## 4. Reiter: Analysen und Schaltkreise

Dieser Reiter bündelt die **COP-/JAZ-Effizienz- und Kostenberechnung** sowie den optionalen **hydraulisch-thermischen Abgleich deiner Heizkreise**.

![Reiter Analysen und Schaltkreise – Übersicht](../admin/img/Tab4_Uebersicht.png)

### Effizienz / COP & Kostenberechnung

Berechnet vollautomatisch die Arbeitszahl (**COP / JAZ**) über **Heute**, **Letzte 7 Tage**, **Aktueller Monat** und **Aktuelles Jahr** – aufgeschlüsselt nach **Gesamt**, **Heizen** und **Warmwasser** (sowie **Kühlen / EER**, falls unterstützt). Alle Zwischenstände werden absturzsicher in `hidden.cop_buckets` gespeichert.

![Effizienz COP und Strom-/Wärmekostenberechnung](../admin/img/Tab4_COP_Kosten.png)

- **1. Elektrische Energie (Stromverbrauch):** Wahlweise über den internen Luxtronik-Zähler oder über einen externen Gesamt-kWh-Datenpunkt (z. B. Shelly 3EM).
- **2. Thermische Energie (Wärmeerzeugung):** Wahlweise über den internen Wärmemengenzähler der Luxtronik oder über einen externen WMZ (z. B. M-Bus).
- **3. Zeitgewichtete Strom- & Wärmekostenberechnung (`Information.16_Efficiency.Costs.*`):**
    - Berechnet laufend Strom- und Wärmegestehungskosten (`ct/kWh`) wahlweise mit einem **festen Arbeitspreis (`€/kWh`)** oder einem **dynamischen Tarif-Datenpunkt** (z. B. Tibber / aWATTar – der feste Preis dient dabei als Fallback).
    - **PV-Eigenverbrauch bewerten:** Optional wird selbst verbrauchter Solarstrom statt mit dem Netzbezugspreis mit der **entgangenen Einspeisevergütung (`€/kWh`)** bewertet.

### Heizkreise (Thermischer Abgleich)

Optionaler Assistent für den hydraulischen und thermischen Abgleich unter `Information.18_HeatingCircuits.*`. Während stabiler Heiztakte erfasst der Adapter automatisch Snapshots und vergleicht alle Kreise untereinander.

![Heizkreise und Verteiler Übersicht](../admin/img/Tab4_Heizkreise_Verteiler.png)

- **Globale Parameter:** _Min. Stabilisierungszeit (Min.)_, _Ziel-Spreizung ΔT (K)_, _Standard-Rohrquerschnitt_ (zur Berechnung von Wasservolumen, Strömungsgeschwindigkeit und Umlaufzeit) sowie optionaler _Gesamtdurchfluss_ / _Live-Gesamtdurchfluss-Sensor (l/min)_.
- **Heizkreisverteiler (optional, z. B. EG / OG):** Hinterlege Verteiler mit eigenen Vorlaufsensoren, Sensor-Offset (`K`) und optionalem Verteiler-Durchflusssensor.
- **Einzelne Heizkreise:** Konfiguriere beliebig viele Räume/Kreise mit _Verteiler-Zuordnung_, _Name_, _Rücklauftemperatursensor_ (z. B. MQTT, Zigbee, ESPHome, 1-Wire), _Sensor-Offset (K)_, _Kreislänge (m)_, _Durchfluss (l/min)_ sowie optionalem _Raumtemperatursensor_ und _Raum-Soll (°C)_.

![Einzelner Heizkreis Konfiguration](../admin/img/Tab4_Heizkreis_Detail.png)

---

## 5. Reiter: Daten und Verlauf

Hier verwaltest du die **automatische Datenbank-Aufzeichnung**, **benutzerdefinierte Register** sowie die **Auswahl der erzeugten ioBroker-Objekte**.

![Reiter Daten und Verlauf – Übersicht](../admin/img/Tab5_Uebersicht.png)

### Verlauf & Diagramme (InfluxDB / SQL)

Aktiviert oder deaktiviert mit wenigen Klicks die History-Aufzeichnung (`influxdb`, `sql` oder `history`) für genau die Datenpunkte, die von den Timeline- und Diagramm-Web-Components benötigt werden. Bestehende Vorhaltezeit- und Intervall-Einstellungen einzelner Datenpunkte bleiben dabei unangetastet.

![Automatische History-Verwaltung](../admin/img/Tab5_Verlauf_History.png)

- **Ziel-Instanz:** Wähle deine aktive Datenbank-Instanz (z. B. `influxdb.1`, `sql.0` oder `history.0`).
- **Kuratiere Aufzeichnungsgruppen:**
    1. **Takt- & Modus-Timeline:** Betriebszustand (`WP_BZ_akt`), Verdichter (`VD1out`), PV-/Adapter-Eingriff (`pv_boost_active`).
    2. **Temperaturen, Pumpen & Leistung:** Kerntemperaturen, Wärmequellentemperaturen (`TWE`/`TWA`), `Virtual_ZIP_Status`, Pumpen/Ventile/Heizstab, aktuelle thermische & elektrische Leistung sowie Verdichterfrequenz (`Hz`).
    3. **Effizienz, Energie & Zähler (Langzeit):** COP-/JAZ-Werte, Gesamtzähler Wärme & Strom (`kWh`) sowie Betriebsstunden & Schaltspiele.

### Eigene Werte (Custom)

Falls deine Wärmepumpe auf einem Index einen speziellen Wert liefert, der noch nicht im Standard-Mapping enthalten ist, kannst du ihn hier definieren. Alle aktiven Einträge werden automatisch im Ordner **`Custom`** angelegt.

![Benutzerdefinierte Datenpunkte](../admin/img/Tab5_Eigene_Werte.png)

- **Luxtronik-ID (Index):** Registernummer aus dem Array der Wärmepumpe (Tipp: `Actions.Dump_Raw_To_Log` schreibt alle Rohwerte deiner Anlage ins Log).
- **Datenquelle:**
    - _Messwert (`rawValues`):_ Reine Lese-Datenpunkte aus Befehl `3004`.
    - _Parameter (`rawParams`):_ Konfigurationswerte aus Befehl `3003` – werden automatisch **beschreibbar (`write: true`)** angelegt!
- **Name, Datentyp, Faktor & Einheit:** Wähle den Datentyp (`Zahl`, `Text`, `Wahr/Falsch`, `Datum/Uhrzeit (Unix)`), einen Umrechnungsfaktor (z. B. `0,1` oder `1/3600`) und die Einheit.

### Datenpunkte / Objekte

Steuert im Detail, welche Datenpunkte und Ordner im Objektbaum erzeugt und aktualisiert werden. Abgewählte Datenpunkte und leere Ordner werden beim Neustart des Adapters sauber bereinigt.

![Datenpunkte und Kategorien Auswahl](../admin/img/Tab5_Datenpunkte.png)

- **Nicht unterstützte Hardware-Parameter automatisch ausblenden:** Fragt beim Start die Hardware-Sichtbarkeiten ab (Befehl `3005`) und blendet nicht verbaute Komponenten (z. B. Kühlung, Solar, Lüftung, ungenutzte Mischkreise) automatisch aus.
- **ZWE-Energie (`P1059`) in Heizungs- & Gesamt-Energiezähler einrechnen:** Addiert den Heizstab-Zähler (`P1059`) zu Heizungs- und Gesamt-Strom-/Wärmemenge, um die Werte exakt an den Luxtronik-WebUI-Energiemonitor anzugleichen.
- **Kategorien & Einzel-Datenpunkte:** Schalte komplette Ordner per Klick ein/aus oder wähle einzelne Punkte gezielt ab. Systemrelevante Datenpunkte sind ausgegraut und bleiben immer aktiv.

![Detailansicht einer Datenpunkt-Kategorie](../admin/img/Tab5_Datenpunkte_Detail.png)

---

## 6. Reiter: System & Wartung

Alle Wartungs-, Alarm-, Protokoll- und Diagnosefunktionen an einem Ort.

![Reiter System und Wartung – Übersicht](../admin/img/Tab6_Uebersicht.png)

### Benachrichtigungen (Telegram & Glocke)

Überwacht kontinuierlich den **Fehlerspeicher**, den **Abschalt-Speicher** (inkl. Durchfluss-Problemen mit 60-Minuten-Anti-Spam-Schutz) sowie den **Verbindungsstatus**.

![Benachrichtigungen Konfiguration](../admin/img/Tab6_Benachrichtigungen.png)

- **Fehlermeldungen per Telegram senden:** Wähle deine **Telegram-Instanz** und optional einen spezifischen **Empfänger** (Benutzername oder numerische Chat-ID; leer = alle bekannten Nutzer).
- **Fehler auch als Benachrichtigung (Glocke) zeigen:** Schreibt Alarme zusätzlich direkt in das native **ioBroker Notification Center** (Glocken-Symbol oben rechts im Admin).
- **Button „TEST: LETZTEN FEHLER SENDEN“:** Sendet den aktuellsten Fehlereintrag sofort über die aktivierten Kanäle, um die Zustellung zu prüfen.

|               ioBroker Notification Center (Glocke)               |                Telegram-Alarmnachricht                 |
| :---------------------------------------------------------------: | :----------------------------------------------------: |
| ![ioBroker Benachrichtigung Glocke](../admin/img/Tab6_Glocke.png) | ![Telegram Test Alarm](../admin/img/Tab6_Telegram.png) |

### Updates (Firmware)

Prüft das offizielle Alpha Innotec Download-Portal automatisch oder manuell auf neue Firmware-Versionen für deine Anlage und legt Version, Update-Status und Changelog unter `Information.12_SystemInfo` ab.

![Firmware Update Prüfung](../admin/img/Tab6_Updates.png)

- **Zeitplan & Netzwerk-Timeout:** Frei definierbarer Cron-Zeitplan (Standard: `0 12 * * *`). Da der offizielle Server (`heatpump24`) zeitweise sehr langsam antwortet, empfiehlt sich ein Timeout von mindestens `120–400 Sekunden`.
- **Benachrichtigungswege:** Informiert dich bei neuen Releases per **Telegram** und/oder **ioBroker-Glocke**.
- **Manuelle Prüfung:** Jederzeit über den Button `Information.12_SystemInfo.check_firmware` im Objektbaum auslösbar.

### Entscheidungs- und Simulationsprotokoll

Konfiguriert den Ringspeicher `Information.08_OperatingState.decision_log_json`, in dem jede Regelentscheidung (PV-Boost, Takt-Optimierung, HUP, ZIP) sowie alle Ereignisse aus dem **Simulationsmodus (Dry-Run)** mit Zeitstempel und Begründung gespeichert werden.

![Entscheidungs- und Simulationsprotokoll](../admin/img/Tab6_Entscheidungsprotokoll.png)

- **Max. gespeicherte Einträge:** Maximale Anzahl an Protokolleinträgen (Standard: `100`).
- **Aufbewahrung in Stunden:** Entfernt ältere Einträge automatisch nach der angegebenen Stundenzahl (Standard: `48 Stunden`; `0` = nur Mengenbegrenzung).

### Backup & Diagnose (DTA-Luchs & OpenDTA)

Über den internen Webserver der Luxtronik-Steuerung lassen sich detaillierte System-Logs (`.dta`-Dateien) herunterladen und grafisch auswerten.

![Backup und Diagnose Einstellungen](../admin/img/Tab6_Backup_Diagnose.png)

#### Manueller & Automatischer DTA-Download

- **Live-DTA (`/NewProc`):** Zwingt die Wärmepumpe, sofort einen frischen Speicherabzug zu generieren, und lädt ihn direkt herunter.
- **Vorhandenes DTA (`/procdta`):** Lädt die letzte automatisch auf der Anlage gespeicherte DTA-Datei herunter.
- **Automatisches DTA-Backup:** Ruft das Live-DTA-Log zeitgesteuert per Cron (z. B. `1 0 * * *`) im Hintergrund ab, bereinigt alte Dateien nach _Max. Anzahl_ oder _Aufbewahrungsdauer (Tage)_ und speichert alle Backups mit Zeitstempel (`dta_live_YYYY-MM-DDTHH-mm-ss.dta`) im globalen ioBroker-Dateisystem unter **Dateien → `0_userdata.0/luxtronik_backups`**.

> 🔍 **Tipp zur grafischen Auswertung der `.dta`-Dateien – DTA-Luchs & OpenDTA:**
>
> - **[DTA-Luchs](https://dtaluchs.de/):** Moderne, browserbasierte Analyse-Oberfläche für Luxtronik-`.dta`-Dateien mit übersichtlichen Kennzahlen, Zeitreihen und Takt-Analysen – auch als **Docker-Container zum Selbsthosten** auf deinem eigenen Server/NAS verfügbar: **[github.com/siedi/dta-luchs](https://github.com/siedi/dta-luchs)**.
> - **[OpenDTA](https://sourceforge.net/projects/opendta/):** Klassisches Desktop-Analysewerkzeug für Windows/Java.

---

## 7. Web Components (Widgets für VIS-2, Aura & WebUI)

Der Adapter bringt **14 fertige `@iobroker/web-components` Widgets** mit, die du ohne manuelles Verknüpfen Dutzender Datenpunkte direkt in **ioBroker VIS-2**, **Aura** oder der **WebUI** platzieren kannst.

### Einbindung & Aktivierung

1. Nach der Installation oder einem Update des Adapters einmalig im Terminal ausführen (falls nicht automatisch erfolgt):
    ```bash
    iobroker upload luxtronik2-controller
    ```
