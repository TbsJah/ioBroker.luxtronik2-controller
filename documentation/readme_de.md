# ioBroker.luxtronik2-controller – Dokumentation & Konfigurationshandbuch

Nach der Installation öffnet sich die Konfigurationsoberfläche des Adapters. Sie ist übersichtlich in **6 Haupt-Reiter (Tabs)** mit aufklappbaren Themenblöcken gegliedert, sodass sowohl Einsteiger als auch fortgeschrittene Nutzer ihre Wärmepumpe schnell und sicher einrichten können.

## Inhaltsverzeichnis

1. [Reiter 1: Verbindung](#1-reiter-verbindung)
   * [Einsteigermodus, Expertenmodus & Konfigurationsprüfung](#einsteigermodus-expertenmodus--konfigurationsprüfung)
   * [Verbindungseinstellungen](#verbindungseinstellungen)
   * [Betriebsmodus & Hardware-Schreibzugriff](#betriebsmodus--hardware-schreibzugriff)
   * [Modbus TCP (Hybrid)](#modbus-tcp-hybrid)
   * [Optionen (Sprache)](#optionen-sprache)
2. [Reiter 2: Steuerung und Pumpen](#2-reiter-steuerung-und-pumpen)
   * [Vorgaben (Leerlauf - Hardware-Schutz)](#vorgaben-leerlauf---hardware-schutz)
   * [HUP Steuerung (0–10V Spreizungsregelung)](#hup-steuerung-010v-spreizungsregelung)
   * [ZIP Steuerung (Zirkulationspumpe)](#zip-steuerung-zirkulationspumpe)
3. [Reiter 3: Automatisierung und PV](#3-reiter-automatisierung-und-pv)
   * [PV-Überschuss (PV-Ready)](#pv-überschuss-pv-ready)
   * [Takt-Optimierung](#takt-optimierung)
4. [Reiter 4: Analysen und Schaltkreise](#4-reiter-analysen-und-schaltkreise)
   * [Effizienz / COP & Kostenberechnung](#effizienz--cop--kostenberechnung)
   * [Heizkreise (Thermischer Abgleich)](#heizkreise-thermischer-abgleich)
5. [Reiter 5: Daten und Verlauf](#5-reiter-daten-und-verlauf)
   * [Verlauf & Diagramme (InfluxDB / SQL)](#verlauf--diagramme-influxdb--sql)
   * [Eigene Werte (Custom)](#eigene-werte-custom)
   * [Datenpunkte / Objekte](#datenpunkte--objekte)
6. [Reiter 6: System & Wartung](#6-reiter-system--wartung)
   * [Benachrichtigungen (Telegram & Glocke)](#benachrichtigungen-telegram--glocke)
   * [Updates (Firmware)](#updates-firmware)
   * [Entscheidungs- und Simulationsprotokoll](#entscheidungs--und-simulationsprotokoll)
   * [Backup & Diagnose (DTA-Luchs & OpenDTA)](#backup--diagnose-dta-luchs--opendta)
7. [Web Components (Widgets für VIS-2, Aura & WebUI)](#7-web-components-widgets-für-vis-2-aura--webui)
8. [Eingebaute Hardware-Schutzfunktionen](#8-eingebaute-hardware-schutzfunktionen)
9. [Fehleranalyse / Troubleshooting](#9-fehleranalyse--troubleshooting)

---

## 1. Reiter: Verbindung

Auf diesem Reiter legst du die Netzwerkeinstellungen, den Betriebsmodus (Lesen, Schreiben, Modbus-Hybrid oder Simulation), die Modbus-Register sowie die Anzeigesprache fest.

![Reiter Verbindung – Übersicht](../admin/img/Tab1_Verbindung.png)

### Einsteigermodus, Expertenmodus & Konfigurationsprüfung

* **Expertenmodus:** Beim ersten Start ist der Expertenmodus deaktiviert (*Einsteigermodus*), damit die Oberfläche übersichtlich bleibt. Betriebsmodus und Sicherheitswarnungen sind immer sichtbar; erweiterte Register, Schutzzeiten, Faktoren und benutzerdefinierte Werte blendest du über diese Checkbox ein.
* **Button „Konfiguration & Sensoren prüfen“:** Prüft auf Knopfdruck alle hinterlegten Fremd-Datenpunkte (PV, Batterie, Zähler, Heizkreise) auf Existenz, Datentyp, Einheit (`W` vs. `kW`) und Aktualität, kontrolliert Schwellwerte sowie Namenskollisionen und zeigt an, welche aktiven Funktionen noch nativ ins EEPROM statt verschleißfrei ins Modbus-RAM schreiben.

### Verbindungseinstellungen

* **IP-Adresse (Host):** Lokale IP-Adresse deiner Wärmepumpe im Heimnetzwerk (z. B. `192.168.178.81`).
* **Wärmepumpen Port:** Kommunikationsport der Luxtronik-Steuerung:
  * `8889` = Standard-Port für klassische TCP-Kommunikation (bei sehr alten V1.x-Firmwares ggf. `8888`).
  * `8214` = WebSocket-Port (für neuere Anlagen ab Firmware > V3.81).
* **Abfrageintervall (Sekunden):** Zeitlicher Abstand, in dem neue Messwerte und Parameter abgerufen werden (Minimum: `10 s`, Standard: `30 s`).

> ⚠️ **Wichtiger Tipp zum Abfrageintervall:**
> Wähle diesen Wert **nicht zu gering**! Ein zu schnelles Polling flutet den internen Prozessor der Luxtronik-Steuerung permanent mit Anfragen, lastet die CPU stark aus und macht die Bedienung am Display sowie über das Netzwerk träge. Empfohlen sind **30 bis 60 Sekunden**.

### Betriebsmodus & Hardware-Schreibzugriff

Über das Dropdown-Menü legst du zentral fest, wie der Adapter mit der Wärmepumpe kommunizieren darf:

![Betriebsmodi Auswahl](../admin/img/Tab1_Betriebsmodus.png)

| Betriebsmodus | Beschreibung & Flash-Verschleiß |
| :--- | :--- |
| **🔒 Read-Only** | Reines Monitoring (**0 % Flash-Verschleiß**). Sämtliche schreibenden Optimierungen sind blockiert. |
| **✍️ Read & Write: Without Modbus** | Schreibzugriff über den nativen Port (`8889` / `8214`). Parameteränderungen werden im EEPROM/Flash der Steuerung gespeichert. |
| **⚡ Read & Write: With Modbus TCP (Hybrid)** | **Empfohlen (0 % Flash-Verschleiß):** Telemetrie wird nativ gelesen; flüchtige Parameter (Sollwerte, Parallelverschiebung, Coils) werden über Modbus TCP direkt in den Arbeitsspeicher (RAM) geschrieben. |
| **🧪 Simulation / Dry-Run** | Alle Regeln (PV, Takt-Optimierung, HUP, ZIP) rechnen live auf echten Daten, aber **alle Hardware-Schreibbefehle werden blockiert** und stattdessen im Entscheidungsprotokoll aufgezeichnet. Ideal zum gefahrlosen Testen! |

### Modbus TCP (Hybrid)

Die Luxtronik-Steuerung speichert reguläre Parameteränderungen über Port `8889`/`8214` im internen EEPROM/Flash-Speicher, der nur eine begrenzte Anzahl an Schreibzyklen verträgt. Im **Hybrid-Modus** kombiniert der Adapter beide Welten:

![Modbus TCP Holding-Register und Coils](../admin/img/Tab1_Modbus.png)

* **Modbus TCP aktivieren & Port:** Schaltet die hybride Schreibweiche ein (Standard-Port `502` – muss auch in der Luxtronik-Steuerung aktiviert sein). Beim Adapterstart prüft ein Pre-Check automatisch die Erreichbarkeit des Modbus-Servers.
* **Holding-Register (Parameter) auswählen:** Wähle per Checkbox aus, welche Sollwerte über Modbus ins RAM geschrieben werden sollen (z. B. *Außentemperatur*, *Operating mode heating/hot water*, *Heizen Endpunkt/Fußpunkt/Parallelverschiebung*, *Feste Rücklaufsolltemperatur*, *Zieltemperatur Raumthermostat*, *Hot water target*).
* **Coils (Schalter) auswählen:** Ermöglicht das direkte Schalten von Ausgängen über Modbus (z. B. *BUP*, *HUP*, *VEN*, *Zirkulationspumpe ZIP (Coil 7)*, *ZUP*, *BOSUP*, *Watchdog Modbus*, *Reset Error*).

> 💡 **Transparenz im Objektbaum:** Alle Datenpunkte, für die das hybride Schreiben per Modbus aktiv ist, erhalten im ioBroker-Objektbaum automatisch den Namenszusatz **`(Modbus)`**.

### Optionen (Sprache)

* **Sprache für Texte und Werte:** Legt fest, ob Betriebszustände, Statusmeldungen, Fehlertexte und Auswahlwerte auf **`Deutsch`** oder **`English`** in den Objektbaum geschrieben werden.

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

* **Vorgabewerte Heizen:** Deine Standardwerte für *Fußpunkt (°C)*, *Endpunkt (°C)*, *Heizen Parallelverschiebung (K)*, *Heizen Hysterese (K)* sowie *HUP Min (V)* und *HUP Nom (V)*.
* **Vorgabewerte Warmwasser:** Deine Standardwerte für *WW Soll (°C)*, *WW Hysterese (K)* sowie *HUP Min (V)* und *HUP Nom (V)*.
* **Interaktive Heizkurven-Vorschau:** Generiert live ein Diagramm deiner Heizkurve für Außentemperaturen von `-20 °C` bis `+20 °C`. _(Vielen Dank an [mnemotron.de](https://www.mnemotron.de/lux/heatcurve.html) für die Inspiration!)_

### HUP Steuerung (0–10V Spreizungsregelung)

Dynamische Spannungsregelung für steuerbare **0–10V Heizungsumwälzpumpen (HUP)** anhand der Temperaturspreizung zwischen Vorlauf und Rücklauf. Die Steuerspannung wird während eines laufenden Heiztaktes (nach mindestens 10 Minuten Verdichterlaufzeit) schrittweise nachgeregelt.

![HUP Steuerung Parameter](../admin/img/Tab2_HUP.png)

> ⚠️ **Wichtige Voraussetzungen:**
> 1. **Hardware-Check & Auto-PWM-Erkennung:** Nur aktivieren, wenn die Pumpe über ein analoges **0–10V Signal** gesteuert wird. Ist deine Anlage auf eine **PWM-Pumpe** konfiguriert (`heating_max_circ_pump_speed > 0`), erkennt der Adapter dies automatisch und überspringt die 0–10V Regelung sicherheitshalber.
> 2. **Anlagentyp:** Eine **Fußbodenheizung (FBH)** benötigt meist **3 bis 5 Kelvin**, klassische **Radiatoren** oft **7 bis 10 Kelvin** Spreizung.
> 3. **Hardware Spannungs-Faktor:** Wähle zwingend die passende Skalierung:
>    * `100` für Standard / Firmware V2.x (`1000 = 10,0 V`)
>    * `10` für neuere Firmware V3.x, z. B. LWCV 82 (`100 = 10,0 V`)

* **Ziel-Temperaturspreizung & Intervalle:** Definiere *Minimale Spreizung (K)*, *Maximale Spreizung (K)* und das *Regelintervall (Minuten)* (Standard: `10 Min`).
* **Spannungsbegrenzungen:** Definiere *Untere Grenze (V)*, *Obere Grenze (V)* und *Schrittweite (V)* (z. B. `0,25 V`).

![Beispiel für die HUP-Optimierung](../admin/img/HUP_Optimierung_de.svg)

### ZIP Steuerung (Zirkulationspumpe)

Trennt die **Auslöse-Logik** (Bewegungsmelder, Warmwasser-Kopplung, Button) sauber von der **Hardware-Ansteuerung**, damit der Warmwasserspeicher nicht unnötig auskühlt.

![ZIP Steuerung Einstellungen](../admin/img/Tab2_ZIP.png)

#### 1. Steuerungsart (`zip_control_mode`)
* **Über Luxtronik Regler (Intern):** Schaltet die Pumpe über die interne Steuerung (verursacht 4–14 Flash-Schreibvorgänge pro Lauf).
* **Über externen Aktor (z. B. Shelly) – _Empfohlen_:** Legt den internen Luxtronik-Timer still (`00:00` / `0 Min An`) und schaltet ein smartes Relais direkt in ioBroker ➔ **0 % Flash-Verschleiß!**
* **Über Modbus TCP (Hybrid):** Schaltet die Pumpe verschleißfrei direkt über **Modbus Coil 7** ➔ **0 % Flash-Verschleiß!**

#### 2. Optionen, Bewegungssensoren & Virtuelle Datenpunkte
* **ZIP Dauer an (s) / ZIP Dauer aus (s):** Laufzeit bei Auslösung (Standard: `120 s`) und Sperrzeit/Cooldown zwischen zwei Läufen (Standard: `600–1200 s`).
* **ZIP Dauer an bei Warmwasserbetrieb (s):** Lässt die ZIP bei verschleißfreier Steuerung automatisch während der Warmwasserbereitung mitlaufen.
* **Bewegungssensoren & Externe Relais:** Hinterlege beliebig viele Boolean-Datenpunkte (z. B. Bewegungsmelder in Bad/Küche) sowie bei Bedarf deine externen Relais-Datenpunkte.

> 💡 **Live-Datenpunkte unter `Information.03_Outputs`:**
> * `Virtual_ZIP_Status`: Zeigt an, ob aktuell ein Zirkulationszyklus aktiv ist (`true`/`false`).
> * `Virtual_ZIP_Remaining_Time`: **Live-Countdown in Sekunden** bis zum Ende des aktuellen ZIP-Laufs.

---

## 3. Reiter: Automatisierung und PV

Hier konfigurierst du die **PV-Überschusssteuerung** sowie die **intelligente Takt-Optimierung**.

![Reiter Automatisierung und PV – Übersicht](../admin/img/Tab3_Uebersicht.png)

### PV-Überschuss (PV-Ready)

Nutzt überschüssigen Solarstrom, um die Wärmepumpe als thermischen Speicher zu verwenden, indem die Sollwerte für Warmwasser und/oder Heizung verschleißfrei (via Modbus-RAM) angehoben werden.

![PV-Überschuss Zähler und Batterie](../admin/img/Tab3_PV_Zaehler.png)

#### 1. Netz-, Batterie- & Wärmepumpen-Leistung
* **Netzleistung / Einspeisung:** Verlinke den Datenpunkt deines Smart-Meters oder Wechselrichters, wähle die Einheit (`Watt` oder `Kilowatt`) und das Vorzeichen bei Einspeisung (`Positiv = Einspeisung` oder `Negativ = Einspeisung`).
* **Separater Netzbezug-Datenpunkt:** Nur aktivieren, wenn dein Zähler für Einspeisung und Netzbezug zwei getrennte Datenpunkte nutzt (bei Zweirichtungszählern mit `+/-` deaktiviert lassen).
* **Batterieladung zum Überschuss addieren (Wärmepumpe priorisieren):** Optionaler Datenpunkt deiner Hausbatterie (inkl. optionalem separatem Entlade-Datenpunkt). Zieht der Haus-Akku gerade Solarstrom, wird diese Leistung als nutzbarer Überschuss gewertet, sodass die Wärmepumpe zuerst thermisch beladen wird.
* **Aktuelle Leistungsaufnahme der Wärmepumpe einrechnen:** Addiert den Eigenverbrauch der Wärmepumpe zur PV-Netto-Bilanz, damit ein bereits laufender Takt den gemessenen Überschuss nicht künstlich aufhebt.

![PV-Überschuss Aktivierung und Rückfallbedingungen](../admin/img/Tab3_PV_Bedingungen.png)

#### 2. Einschalt-, Sonnenstands- & Rückfallbedingungen
* **Aktivierung:** Definiere *Überschuss-Schwellenwert (Watt)* (z. B. `2000 W`), *Mindestdauer vor Aktivierung (Minuten)* (z. B. `5 Min`), die Anhebung für *Warmwasser (+ K)* und *Heizung Parallelverschiebung (+ K)* sowie die **Boost-Priorität** (*Gleichzeitig*, *Warmwasser zuerst* oder *Heizen zuerst* – inklusive automatischer Sättigungsumleitung).
* **Neuen Boost vor Sonnenuntergang sperren:** Verhindert anhand der ioBroker-Systemkoordinaten den Start eines neuen PV-Boosts kurz vor Sonnenuntergang (konfigurierbarer *Puffer vor Sonnenuntergang in Minuten*, z. B. `120 Min`).
* **Deaktivierung (Rückfallbedingungen):**
  * **Ausschalt-Schwellenwert (Schalthysterese):** Separater Schwellenwert (z. B. `0 W`), der einen Feedback-Loop verhindert, wenn die Wärmepumpe anläuft.
  * **Verzögerung vor Rücksetzung:** Überbrückt kurzzeitige Wolkenfelder (z. B. `10 Min`).
  * **Aktiven Takt nach Reset bis zum Normalwert zu Ende fahren:** Wartet beim Wegfall der Sonne, bis der laufende Zyklus seinen regulären Zielwert erreicht hat, statt den Verdichter hart abzuwürgen.

![Funktionsweise der PV-Überschusssteuerung](../admin/img/PV.jpg)

### Takt-Optimierung

Standardmäßig behandelt die Luxtronik-Steuerung Heiz- und Warmwassertakte getrennt. Diese Funktion koordiniert beide Abläufe, sodass der Verdichter nahtlos umschaltet und unnötige Starts vermieden werden.

![Takt-Optimierung Einstellungen](../admin/img/Tab3_Taktoptimierung.png)

* **Intelligente Takt-Optimierung aktivieren:** Wenn `(WW-Soll - WW-Ist) ≥ (WW-Hysterese - 1,5 K)` und `Rücklauf ≤ Rücklauf-Soll` gilt (und keine Heizgrenze/Sperrzeit vorliegt), wird der Heizbetrieb sanft vorgezogen, indem die Parallelverschiebung temporär um `Heiz-Hysterese + 0,5 K` angehoben wird (und zurückgesetzt wird, sobald der Verdichter stabil läuft). Auch über den Datenpunkt `Actions.Regelung_Aktiv` schaltbar.
* **Heizen nach Warmwasser erzwingen:** Hält die Heizungsanforderung während der Warmwasserbereitung aktiv, damit der Verdichter im Anschluss ohne Zwischenstopp direkt weiterheizt.

> ⚠️ **Wichtiger Hinweis:** Aktiviere bei Nutzung der Takt-Optimierung unbedingt auch **„Standardwerte im Leerlauf erzwingen“** im Reiter *Steuerung und Pumpen*!

![Beispiel für die Taktoptimierung](../admin/img/Takt_Optimierung_de.svg)

---

## 4. Reiter: Analysen und Schaltkreise

Dieser Reiter bündelt die **COP-/JAZ-Effizienz- und Kostenberechnung** sowie den optionalen **hydraulisch-thermischen Abgleich deiner Heizkreise**.

![Reiter Analysen und Schaltkreise – Übersicht](../admin/img/Tab4_Uebersicht.png)

### Effizienz / COP & Kostenberechnung

Berechnet vollautomatisch die Arbeitszahl (**COP / JAZ**) über **Heute**, **Letzte 7 Tage**, **Aktueller Monat** und **Aktuelles Jahr** – aufgeschlüsselt nach **Gesamt**, **Heizen** und **Warmwasser** (sowie **Kühlen / EER**, falls unterstützt). Alle Zwischenstände werden absturzsicher in `hidden.cop_buckets` gespeichert.

![Effizienz COP und Strom-/Wärmekostenberechnung](../admin/img/Tab4_COP_Kosten.png)

* **1. Elektrische Energie (Stromverbrauch):** Wahlweise über den internen Luxtronik-Zähler oder über einen externen Gesamt-kWh-Datenpunkt (z. B. Shelly 3EM).
* **2. Thermische Energie (Wärmeerzeugung):** Wahlweise über den internen Wärmemengenzähler der Luxtronik oder über einen externen WMZ (z. B. M-Bus).
* **3. Zeitgewichtete Strom- & Wärmekostenberechnung (`Information.16_Efficiency.Costs.*`):**
  * Berechnet laufend Strom- und Wärmegestehungskosten (`ct/kWh`) wahlweise mit einem **festen Arbeitspreis (`€/kWh`)** oder einem **dynamischen Tarif-Datenpunkt** (z. B. Tibber / aWATTar – der feste Preis dient dabei als Fallback).
  * **PV-Eigenverbrauch bewerten:** Optional wird selbst verbrauchter Solarstrom statt mit dem Netzbezugspreis mit der **entgangenen Einspeisevergütung (`€/kWh`)** bewertet.

### Heizkreise (Thermischer Abgleich)

Optionaler Assistent für den hydraulischen und thermischen Abgleich unter `Information.18_HeatingCircuits.*`. Während stabiler Heiztakte erfasst der Adapter automatisch Snapshots und vergleicht alle Kreise untereinander.

![Heizkreise und Verteiler Übersicht](../admin/img/Tab4_Heizkreise_Verteiler.png)

* **Globale Parameter:** *Min. Stabilisierungszeit (Min.)*, *Ziel-Spreizung ΔT (K)*, *Standard-Rohrquerschnitt* (zur Berechnung von Wasservolumen, Strömungsgeschwindigkeit und Umlaufzeit) sowie optionaler *Gesamtdurchfluss* / *Live-Gesamtdurchfluss-Sensor (l/min)*.
* **Heizkreisverteiler (optional, z. B. EG / OG):** Hinterlege Verteiler mit eigenen Vorlaufsensoren, Sensor-Offset (`K`) und optionalem Verteiler-Durchflusssensor.
* **Einzelne Heizkreise:** Konfiguriere beliebig viele Räume/Kreise mit *Verteiler-Zuordnung*, *Name*, *Rücklauftemperatursensor* (z. B. MQTT, Zigbee, ESPHome, 1-Wire), *Sensor-Offset (K)*, *Kreislänge (m)*, *Durchfluss (l/min)* sowie optionalem *Raumtemperatursensor* und *Raum-Soll (°C)*.

![Einzelner Heizkreis Konfiguration](../admin/img/Tab4_Heizkreis_Detail.png)

---

## 5. Reiter: Daten und Verlauf

Hier verwaltest du die **automatische Datenbank-Aufzeichnung**, **benutzerdefinierte Register** sowie die **Auswahl der erzeugten ioBroker-Objekte**.

![Reiter Daten und Verlauf – Übersicht](../admin/img/Tab5_Uebersicht.png)

### Verlauf & Diagramme (InfluxDB / SQL)

Aktiviert oder deaktiviert mit wenigen Klicks die History-Aufzeichnung (`influxdb`, `sql` oder `history`) für genau die Datenpunkte, die von den Timeline- und Diagramm-Web-Components benötigt werden. Bestehende Vorhaltezeit- und Intervall-Einstellungen einzelner Datenpunkte bleiben dabei unangetastet.

![Automatische History-Verwaltung](../admin/img/Tab5_Verlauf_History.png)

* **Ziel-Instanz:** Wähle deine aktive Datenbank-Instanz (z. B. `influxdb.1`, `sql.0` oder `history.0`).
* **Kuratiere Aufzeichnungsgruppen:**
  1. **Takt- & Modus-Timeline:** Betriebszustand (`WP_BZ_akt`), Verdichter (`VD1out`), PV-/Adapter-Eingriff (`pv_boost_active`).
  2. **Temperaturen, Pumpen & Leistung:** Kerntemperaturen, Wärmequellentemperaturen (`TWE`/`TWA`), `Virtual_ZIP_Status`, Pumpen/Ventile/Heizstab, aktuelle thermische & elektrische Leistung sowie Verdichterfrequenz (`Hz`).
  3. **Effizienz, Energie & Zähler (Langzeit):** COP-/JAZ-Werte, Gesamtzähler Wärme & Strom (`kWh`) sowie Betriebsstunden & Schaltspiele.

### Eigene Werte (Custom)

Falls deine Wärmepumpe auf einem Index einen speziellen Wert liefert, der noch nicht im Standard-Mapping enthalten ist, kannst du ihn hier definieren. Alle aktiven Einträge werden automatisch im Ordner **`Custom`** angelegt.

![Benutzerdefinierte Datenpunkte](../admin/img/Tab5_Eigene_Werte.png)

* **Luxtronik-ID (Index):** Registernummer aus dem Array der Wärmepumpe (Tipp: `Actions.Dump_Raw_To_Log` schreibt alle Rohwerte deiner Anlage ins Log).
* **Datenquelle:**
  * *Messwert (`rawValues`):* Reine Lese-Datenpunkte aus Befehl `3004`.
  * *Parameter (`rawParams`):* Konfigurationswerte aus Befehl `3003` – werden automatisch **beschreibbar (`write: true`)** angelegt!
* **Name, Datentyp, Faktor & Einheit:** Wähle den Datentyp (`Zahl`, `Text`, `Wahr/Falsch`, `Datum/Uhrzeit (Unix)`), einen Umrechnungsfaktor (z. B. `0,1` oder `1/3600`) und die Einheit.

### Datenpunkte / Objekte

Steuert im Detail, welche Datenpunkte und Ordner im Objektbaum erzeugt und aktualisiert werden. Abgewählte Datenpunkte und leere Ordner werden beim Neustart des Adapters sauber bereinigt.

![Datenpunkte und Kategorien Auswahl](../admin/img/Tab5_Datenpunkte.png)

* **Nicht unterstützte Hardware-Parameter automatisch ausblenden:** Fragt beim Start die Hardware-Sichtbarkeiten ab (Befehl `3005`) und blendet nicht verbaute Komponenten (z. B. Kühlung, Solar, Lüftung, ungenutzte Mischkreise) automatisch aus.
* **ZWE-Energie (`P1059`) in Heizungs- & Gesamt-Energiezähler einrechnen:** Addiert den Heizstab-Zähler (`P1059`) zu Heizungs- und Gesamt-Strom-/Wärmemenge, um die Werte exakt an den Luxtronik-WebUI-Energiemonitor anzugleichen.
* **Kategorien & Einzel-Datenpunkte:** Schalte komplette Ordner per Klick ein/aus oder wähle einzelne Punkte gezielt ab. Systemrelevante Datenpunkte sind ausgegraut und bleiben immer aktiv.

![Detailansicht einer Datenpunkt-Kategorie](../admin/img/Tab5_Datenpunkte_Detail.png)

---

## 6. Reiter: System & Wartung

Alle Wartungs-, Alarm-, Protokoll- und Diagnosefunktionen an einem Ort.

![Reiter System und Wartung – Übersicht](../admin/img/Tab6_Uebersicht.png)

### Benachrichtigungen (Telegram & Glocke)

Überwacht kontinuierlich den **Fehlerspeicher**, den **Abschalt-Speicher** (inkl. Durchfluss-Problemen mit 60-Minuten-Anti-Spam-Schutz) sowie den **Verbindungsstatus**.

![Benachrichtigungen Konfiguration](../admin/img/Tab6_Benachrichtigungen.png)

* **Fehlermeldungen per Telegram senden:** Wähle deine **Telegram-Instanz** und optional einen spezifischen **Empfänger** (Benutzername oder numerische Chat-ID; leer = alle bekannten Nutzer).
* **Fehler auch als Benachrichtigung (Glocke) zeigen:** Schreibt Alarme zusätzlich direkt in das native **ioBroker Notification Center** (Glocken-Symbol oben rechts im Admin).
* **Button „TEST: LETZTEN FEHLER SENDEN“:** Sendet den aktuellsten Fehlereintrag sofort über die aktivierten Kanäle, um die Zustellung zu prüfen.

| ioBroker Notification Center (Glocke) | Telegram-Alarmnachricht |
| :---: | :---: |
| ![ioBroker Benachrichtigung Glocke](../admin/img/Tab6_Glocke.png) | ![Telegram Test Alarm](../admin/img/Tab6_Telegram.png) |

### Updates (Firmware)

Prüft das offizielle Alpha Innotec Download-Portal automatisch oder manuell auf neue Firmware-Versionen für deine Anlage und legt Version, Update-Status und Changelog unter `Information.12_SystemInfo` ab.

![Firmware Update Prüfung](../admin/img/Tab6_Updates.png)

* **Zeitplan & Netzwerk-Timeout:** Frei definierbarer Cron-Zeitplan (Standard: `0 12 * * *`). Da der offizielle Server (`heatpump24`) zeitweise sehr langsam antwortet, empfiehlt sich ein Timeout von mindestens `120–400 Sekunden`.
* **Benachrichtigungswege:** Informiert dich bei neuen Releases per **Telegram** und/oder **ioBroker-Glocke**.
* **Manuelle Prüfung:** Jederzeit über den Button `Information.12_SystemInfo.check_firmware` im Objektbaum auslösbar.

### Entscheidungs- und Simulationsprotokoll

Konfiguriert den Ringspeicher `Information.08_OperatingState.decision_log_json`, in dem jede Regelentscheidung (PV-Boost, Takt-Optimierung, HUP, ZIP) sowie alle Ereignisse aus dem **Simulationsmodus (Dry-Run)** mit Zeitstempel und Begründung gespeichert werden.

![Entscheidungs- und Simulationsprotokoll](../admin/img/Tab6_Entscheidungsprotokoll.png)

* **Max. gespeicherte Einträge:** Maximale Anzahl an Protokolleinträgen (Standard: `100`).
* **Aufbewahrung in Stunden:** Entfernt ältere Einträge automatisch nach der angegebenen Stundenzahl (Standard: `48 Stunden`; `0` = nur Mengenbegrenzung).

### Backup & Diagnose (DTA-Luchs & OpenDTA)

Über den internen Webserver der Luxtronik-Steuerung lassen sich detaillierte System-Logs (`.dta`-Dateien) herunterladen und grafisch auswerten.

![Backup und Diagnose Einstellungen](../admin/img/Tab6_Backup_Diagnose.png)

#### Manueller & Automatischer DTA-Download
* **Live-DTA (`/NewProc`):** Zwingt die Wärmepumpe, sofort einen frischen Speicherabzug zu generieren, und lädt ihn direkt herunter.
* **Vorhandenes DTA (`/proclog`):** Lädt die letzte automatisch auf der Anlage gespeicherte DTA-Datei herunter.
* **Automatisches DTA-Backup:** Ruft das Live-DTA-Log zeitgesteuert per Cron (z. B. `1 0 * * *`) im Hintergrund ab, bereinigt alte Dateien nach *Max. Anzahl* oder *Aufbewahrungsdauer (Tage)* und speichert alle Backups mit Zeitstempel (`dta_live_YYYY-MM-DDTHH-mm-ss.dta`) im globalen ioBroker-Dateisystem unter **Dateien → `0_userdata.0/luxtronik_backups`**.

> 🔍 **Tipp zur grafischen Auswertung der `.dta`-Dateien – DTA-Luchs & OpenDTA:**
> * **[DTA-Luchs](https://dtaluchs.de/):** Moderne, browserbasierte Analyse-Oberfläche für Luxtronik-`.dta`-Dateien mit übersichtlichen Kennzahlen, Zeitreihen und Takt-Analysen – auch als **Docker-Container zum Selbsthosten** auf deinem eigenen Server/NAS verfügbar: **[github.com/siedi/dta-luchs](https://github.com/siedi/dta-luchs)**.
> * **[OpenDTA](https://sourceforge.net/projects/opendta/):** Klassisches Desktop-Analysewerkzeug für Windows/Java.

---

## 7. Web Components (Widgets für VIS-2, Aura & WebUI)

Der Adapter bringt **14 fertige `@iobroker/web-components` Widgets** mit, die du ohne manuelles Verknüpfen Dutzender Datenpunkte direkt in **ioBroker VIS-2**, **Aura** oder der **WebUI** platzieren kannst.

### Einbindung & Aktivierung

1. Nach der Installation oder einem Update des Adapters einmalig im Terminal ausführen (falls nicht automatisch erfolgt):
   ```bash
   iobroker upload luxtronik2-controller
   ```
2. Browser-Cache im Dashboard einmal hart neu laden (**`Strg + F5`**).
3. In der Widget-Auswahl von **VIS-2** oder **Aura** unter **`luxtronik2-controller`** das gewünschte Widget auswählen und in den Widget-Einstellungen deine Adapter-Instanz (z. B. `luxtronik2-controller.0`) zuweisen.

### Übersicht der enthaltenen Widgets

#### Haupt-Dashboards & Hydraulik
* **`<luxtronik-hydraulics-flow-extended>` (Hydraulik- & Energiefluss Extended):** Animiertes Live-SVG der gesamten Anlage (WP mit drehzahlabhängigem Ventilator, 3-Wege-Ventil, HUP, optionaler Pufferspeicher, Warmwasserspeicher mit Heizwendel & klickbarer ZIP-Schleife, 1–2 konfigurierbare Heizkreis-Blöcke), ausführliche WP-Telemetrie (Leistung thermisch/elektrisch, Frequenz, Heißgas, HD/ND, Live-COP & JAZ), einklappbare Einzel-Heizkreis-Abgleichsleiste (`18_HeatingCircuits`), PV-/Batterie-/Smartmeter-Fußleiste sowie Tablet-optimiertes Responsive-Layout.

![Hydraulik- und Energiefluss Extended Widget](../admin/img/Widget_Hydraulics_Extended.png)

* **`<luxtronik-hydraulics-flow>` (Hydraulik- & Energiefluss):** Kompaktes Hydraulik-Schema mit integriertem Warmwasserspeicher, Vor-/Rücklauf-Badges und optionalen Schnellaktions-Buttons (*ZIP*, *1× Aufheizen*).
* **`<luxtronik-dhw-tank>` (Warmwasser-Speicher & ZIP):** Grafischer Speicher-Zylinder mit Soll- und Nachlade-Linie sowie rundem ZIP-Button mit animiertem Restlaufzeit-Countdown-Ring (ideal für Wandtablets in Bad oder Flur).
* **`<luxtronik-heating-circuits>` (Heizkreis-Abgleich):** Visualisiert Verteiler (EG/OG), Einzelkreise, Durchlaufzeiten, Wärmefront-Fortschritt und Abgleichsempfehlungen mit Umschaltung zwischen *Live* und *Snapshot*.

![Kompakte Hydraulik, Warmwasser-Speicher und Heizkreis-Abgleich Widgets](../admin/img/Widget_Hydraulik_Speicher_Heizkreise.png)

#### Status, Effizienz, PV, Diagnose & Verdichter-Gesundheit
* **`<luxtronik-status-card>` (Status-Übersicht):** Kompakte Hauptkachel mit Betriebsmodus, Vorlauf/Rücklauf, Warmwasser, Außentemperatur, COP/JAZ und Schnellaktionen.
* **`<luxtronik-diagnostics-feed>` (Diagnose- & Störungs-Feed):** Aufgeräumte Event-Timeline für Fehler-, Abschalt- und Entscheidungsprotokolle inkl. Firmware-Prüfung und optionalem Error-Reset.
* **`<luxtronik-cop-cockpit>` (COP-, JAZ- & Kosten-Cockpit):** Vergleichsmatrix für *Heute / 7 Tage / Monat / Jahr* (Gesamt, Heizen, Warmwasser, optional Kühlen/EER) mit Live-COP-Anzeige und Strom-/Wärmekosten-Übersicht.
* **`<luxtronik-pv-cockpit>` (PV-Überschuss-Cockpit):** Zeigt PV-Erzeugung, Netzbilanz, Batterie, WP-Anteil, Schwellen-Fortschrittsbalken, Live-Countdown, Sollwert-Anhebung, Sonnenstandssperre und Klartext-Status.
* **`<luxtronik-health-monitor>` (Verdichter-Gesundheit & Takt-Tacho):** Berechnet die durchschnittliche Laufzeit pro Verdichterstart (`min/Takt`), blendet aktive Sperr-/Verzögerungs-/Abtau-Timer kontextabhängig ein und zeigt die Flash-Schreibzyklen an.

![Dashboard mit Status-Übersicht, Diagnose-Feed, COP-Cockpit, PV-Cockpit und Verdichter-Tacho](../admin/img/Widget_Dashboard_Status_COP_PV.png)

#### Verlaufs-, Timeline- & DTA-Analysen
* **`<luxtronik-dta-analytics>` (DTA Analytics – inspiriert von DTA-Luchs):** 3-in-1-Analyse-Widget mit umschaltbaren Ansichten:
  * *Übersicht:* Aktuelle Temperaturen/Status, 7-Tage- vs. 30-Tage-KPI-Kacheln mit Sparklines und Firmware-Verlauf.
  * *Zeitreihen:* Synchronisierte Temperaturkurven (`°C`), Verdichterdrehzahl (`Hz`) und Betriebszustands-/Signalspuren mit Hover-Fadenkreuz, Tooltip und Tabellenansicht.
  * *Kennzahlen:* Tages-, Wochen- oder Monats-Diagramme und Tabellen für Außentemperatur (Min/Ø/Max), gestapelte Laufzeiten (Heizen/WW/ZWE), Starts, Abtauungen, Energie und COP.
  * Unterstützt interne Umschaltung sowie externe Steuerung über einen ioBroker-Datenpunkt (`viewStateDp`).

![DTA-Analyse Widget Übersicht](../admin/img/Widget_DTA_Analytics.png)

* **`<luxtronik-history-chart>` (Verlaufsdiagramm):** Dual-Y-Achsen-Diagramm (Temperaturen `°C` links, HUP-Spannung `V` rechts) mit farbigen Hintergrund-Bändern für Heizen, Warmwasser, Abtauen und ZIP.
* **`<luxtronik-cycle-timeline>` (Takt- & Modus-Timeline):** 3-spurige Echtzeit-/Verlaufs-Timeline für Verdichter, Anlagen-Modus und Adapter-Eingriffe inkl. ausklappbarem Entscheidungsprotokoll (`decision_log_json`).

![Temperatur-Verlaufschart und Takt- und Modus-Timeline Widgets](../admin/img/Widget_Verlauf_Timeline.png)

#### Feinabstimmung & Zeitpläne
* **`<luxtronik-heatcurve-tuner>` (Interaktive Live-Heizkurve):** Zeigt die aktuelle Heizkurve inkl. Hysterese-Korridor, Heizgrenze und Live-Arbeitspunkt sowie einem Parallelverschiebungs-Slider mit gestrichelter Vorschau und *Übernehmen*-Button.
* **`<luxtronik-schedule-radar>` (24h-Zeitschaltuhr-Radar):** Stellt die aktiven Zeitprogramme für Heizungsabsenkung, Warmwasser-Sperrzeiten und Zirkulationsfreigabe als 24h-Balken mit mitlaufendem „Jetzt“-Zeiger dar.

---

## 8. Eingebaute Hardware-Schutzfunktionen

1. **Read-Before-Write Schutz:** Vor jedem nativen Schreibbefehl über Port `8889`/`8214` prüft der Adapter im Cache, ob der Zielwert bereits auf der Steuerung gesetzt ist. Identische Werte werden komplett blockiert.
2. **Flash-Schreibzähler:** Unter `Information.12_SystemInfo` protokollieren `write_cycles_today` (Reset um Mitternacht) und `write_cycles_total` transparent jeden physischen EEPROM-Schreibzugriff.
3. **Firmware `.90` Crash-Schutzschild:** Erkennt der Adapter eine fehleranfällige Hersteller-Firmware (`V1.90` / `V2.90`), blockiert er automatisch alle Netzwerk-Schreibbefehle zum Schutz vor Abstürzen der Steuerung.
4. **Simulationsmodus (Dry-Run):** Ermöglicht das gefahrlose Testen sämtlicher Automatisierungsregeln ohne Hardware-Zugriff.

---

## 9. Fehleranalyse / Troubleshooting

### 1. Hinweis für Raspberry Pi / ARM-Nutzer (Installations-Log)
Rote Meldungen im Installations-Log zu **`node-gyp`**, **`serialport`** oder **`usocket`** stammen von optionalen Unterabhängigkeiten für serielle Kabelverbindungen und können **komplett ignoriert** werden. Die Netzwerkkommunikation (TCP / WebSockets) funktioniert ohne Einschränkungen.

### 2. Raw TCP Test-Skript (`Test_Script.ts`)
Sollte es bei älteren Steuerungen (insbesondere V1.x) zu Schreib-Timeouts kommen (z. B. `Timeout writing TCP parameter 105`), liegt im Ordner `Scripte` dieses Repositories das isolierte Test-Skript `Test_Script.ts`:

1. 🛑 **Wichtig:** Stoppe zwingend **alle** laufenden Luxtronik-Adapter-Instanzen im ioBroker (auf „Rot“ stellen), da ältere Steuerungen nur eine gleichzeitige TCP-Verbindung erlauben.
2. Kopiere den Inhalt von `Scripte/Test_Script.ts` in ein neues **TypeScript-Skript** im ioBroker JavaScript-Adapter.
3. Passe oben im Skript `HOST` an die IP-Adresse deiner Wärmepumpe an und starte das Skript.
4. Prüfe im ioBroker-Log, ob der Lese-/Schreibtest durchläuft (**✅ Erfolg**) oder vom Controller/Netzwerk blockiert wird (**❌ Timeout** – z. B. durch parallele Zugriffe von Loxone/FHEM oder eine aufgehängte Netzwerkkarte in der Wärmepumpe).
