# Modern Temperature Chart Card

Eine moderne, interaktive Temperatur-Verlaufskarte für Home Assistant mit temperaturabhängigem Farbverlauf, flexiblen Zeitskalierungen, zeitgewichteten Statistik-Kacheln und integriertem Live-Farbeditor.

![Modern Temperature Chart Card](modern-temp-card-dunkel.png)

## Funktionen

- **Dynamischer SVG-Farbverlauf:** Kurve und Flächenfüllung wechseln fließend die Farbe anhand frei definierbarer Temperaturschwellen (`color_thresholds`).
- **Flexible Zeiträume:** Schnelles Umschalten zwischen **24 Std**, **7 Tage**, **4 Wochen** und **12 Monate** (nutzt automatisch die Home Assistant History- und Langzeitstatistik-API).
- **Min / Max-Korridor:** Zeigt bei mehrtägigen, wöchentlichen und monatlichen Ansichten die Temperaturspanne zwischen Tages-/Stunden-Minimum und -Maximum als schattierten Bereich.
- **Präzise KPI-Kacheln:** Zeigt **Minimum** (inkl. Uhrzeit/Datum), zeitgewichteten **Durchschnitt** und **Maximum** (inkl. Uhrzeit/Datum) sowie einen aktuellen Trend-Indikator.
- **0-°C-Frostlinie:** Optionale gestrichelte Referenzlinie bei `0 °C`, sobald der sichtbare Bereich den Gefrierpunkt schneidet.
- **Interaktives Fadenkreuz:** Zeigt beim Überfahren (Maus & Touch) den exakten Zeitstempel und Temperaturwert an.
- **Visueller Editor & Live-Konfigurator:** Vollständige Unterstützung für den visuellen Dashboard-Editor von Home Assistant sowie ein integriertes Zahnrad-Menü zur Live-Anpassung von Farben und Schwellenwerten inklusive 1-Klick-YAML-Export.

---

## Installation

### Über HACS (Empfohlen)

1. Öffne **HACS** in deiner Home-Assistant-Instanz.
2. Klicke oben rechts auf das **Drei-Punkte-Menü** → **Benutzerdefinierte Repositories**.
3. Füge die URL dieses GitHub-Repositories ein:
   `https://github.com/NuvoAI/modern-temp-card`
4. Wähle als Kategorie **Dashboard** und klicke auf **Hinzufügen**.
5. Suche in HACS nach **Modern Temperature Chart Card**, installiere die Karte und lade den Browser neu.

### Manuelle Installation

1. Lade die Datei `modern-temp-card.js` aus dem [neuesten Release](https://github.com/NuvoAI/modern-temp-card/releases) herunter.
2. Kopiere sie in deinen Home-Assistant-Ordner `/config/www/modern-temp-card.js`.
3. Gehe zu **Einstellungen → Dashboards → Drei-Punkte-Menü → Ressourcen → Ressource hinzufügen**:
   - **URL:** `/local/modern-temp-card.js`
   - **Ressourcentyp:** `JavaScript-Modul`
4. Lade die Seite im Browser neu (`Strg + F5` bzw. `Cmd + Shift + R`).

---

## Konfiguration

Du kannst die Karte direkt über den visuellen Karten-Editor in Home Assistant hinzufügen und einrichten oder per YAML konfigurieren:

```yaml
type: custom:modern-temp-card
entity: sensor.aussentemperatur
title: Außentemperatur
default_range: 24h
show_minmax: true
show_frost_line: true
smooth: true
height: 215
decimals: 1
color_thresholds:
  - value: -5
    label: "Strenger Frost"
    color: "#3b82f6"
  - value: 0
    label: "Frostgrenze"
    color: "#06b6d4"
  - value: 5
    label: "Kühl"
    color: "#10b981"
  - value: 12
    label: "Mild"
    color: "#84cc16"
  - value: 18
    label: "Warm"
    color: "#f59e0b"
  - value: 24
    label: "Heiß"
    color: "#ef4444"