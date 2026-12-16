# Modern Temperature Chart Card

Eine moderne Temperatur-Verlaufskarte für Home Assistant mit temperaturabhängigem SVG-Farbverlauf, umschaltbaren Zeitskalierungen (**24 Std**, **7 Tage**, **4 Wochen**, **12 Monate**), zeitgewichteten Statistik-Kacheln und integriertem Live-Farbeditor.

![Modern Temperature Chart Card](https://raw.githubusercontent.com/NuvoAI/modern-temp-card/main/modern-temp-card-dunkel.png)

## Highlights

- **Temperaturabhängiger Farbverlauf:** Kurve und Flächenfüllung wechseln fließend die Farbe anhand frei definierbarer Schwellenwerte.
- **Zeitgewichtete KPI-Kacheln:** Zeigt **Minimum** (mit Uhrzeit/Datum), den zeitgewichteten **Durchschnitt** und **Maximum** (mit Uhrzeit/Datum) sowie einen Trend-Indikator.
- **Min/Max-Korridor & 0-°C-Frostlinie:** Schattierte Temperaturspanne bei mehrtägigen/wöchentlichen/monatlichen Ansichten sowie gestrichelte Referenzlinie bei `0 °C`.
- **Interaktives Fadenkreuz & Live-Editor:** Exakte Werte beim Überfahren per Maus/Touch sowie ein Zahnrad-Menü zur Live-Anpassung der Farbbereiche inklusive YAML-Export.

## Beispiel-Konfiguration

Die Karte lässt sich komplett über den visuellen Karten-Editor einrichten oder per YAML konfigurieren:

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