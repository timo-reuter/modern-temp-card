/**
 * Modern Temperature Chart Card for Home Assistant (v2.1)
 * - 3-line KPI cards (Minimum, Durchschnitt, Maximum) aligned right under timeframe tabs
 * - Time-weighted average calculation & exact Min/Max timestamps
 * - Monotone cubic Hermite spline (Fritsch-Carlson) with dynamic SVG gradient
 * - Timeframes: 24h, 7d, 4w, 12m with Min/Max corridor & 0 °C frost line
 * - Live threshold configurator (Name, Farbe, °C) + YAML export + HA UI Editor
 */

const DEFAULT_THRESHOLDS = [
  { value: -5, label: 'Strenger Frost', color: '#3b82f6' },
  { value: 0,  label: 'Frostgrenze',    color: '#06b6d4' },
  { value: 5,  label: 'Kühl',           color: '#10b981' },
  { value: 12, label: 'Mild',           color: '#84cc16' },
  { value: 18, label: 'Warm',           color: '#f59e0b' },
  { value: 24, label: 'Heiß',           color: '#ef4444' }
];

const RANGES = [
  { id: '24h', label: '24 Std',    subtitle: 'Verlauf der letzten 24 Stunden · Stündlich' },
  { id: '7d',  label: '7 Tage',    subtitle: 'Verlauf der letzten 7 Tage · Stündlich' },
  { id: '4w',  label: '4 Wochen',  subtitle: 'Verlauf der letzten 4 Wochen · Täglich' },
  { id: '12m', label: '12 Monate', subtitle: 'Jahresverlauf (12 Monate) · Wöchentlich' }
];

class ModernTempCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._config = {};
    this._hass = null;
    this._activeRange = '24h';
    this._cache = {};
    this._points = [];
    this._loading = false;
    this._error = null;
    this._settingsOpen = false;
    this._uid = 'mtc-' + Math.random().toString(36).slice(2, 9);
  }

  static getStubConfig(hass) {
    let defaultEntity = '';
    if (hass && hass.states) {
      const tempEntity = Object.keys(hass.states).find(
        (eid) => eid.startsWith('sensor.') && hass.states[eid].attributes?.device_class === 'temperature'
      );
      if (tempEntity) defaultEntity = tempEntity;
    }
    return {
      entity: defaultEntity || 'sensor.aussentemperatur',
      title: 'Außentemperatur',
      default_range: '24h',
      show_minmax: true,
      show_frost_line: true,
      smooth: true,
      height: 215,
      color_thresholds: DEFAULT_THRESHOLDS.map((t) => ({ ...t }))
    };
  }

  static getConfigElement() {
    return document.createElement('modern-temp-card-editor');
  }

  setConfig(config) {
    if (!config || !config.entity) {
      throw new Error('Bitte eine Temperatur-Entität (entity) angeben.');
    }

    const thresholds = Array.isArray(config.color_thresholds) && config.color_thresholds.length > 0
      ? config.color_thresholds.map((t) => ({
          value: Number(t.value),
          label: t.label ? String(t.label) : '',
          color: String(t.color)
        }))
      : DEFAULT_THRESHOLDS.map((t) => ({ ...t }));

    thresholds.sort((a, b) => a.value - b.value);

    const prevEntity = this._config?.entity;
    const prevDefaultRange = this._config?.default_range;

    this._config = {
      entity: config.entity,
      title: config.title || '',
      default_range: config.default_range || '24h',
      show_minmax: config.show_minmax !== false,
      show_frost_line: config.show_frost_line !== false,
      smooth: config.smooth !== false,
      height: Number(config.height) || 215,
      decimals: config.decimals !== undefined ? Number(config.decimals) : 1,
      color_thresholds: thresholds
    };

    if (!prevDefaultRange || prevDefaultRange !== this._config.default_range) {
      this._activeRange = this._config.default_range;
    }

    if (prevEntity && prevEntity !== this._config.entity) {
      this._cache = {};
    }

    this._renderSkeleton();
    this._updateLiveHeader();

    if (this._hass) {
      this._loadData(true);
    }
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._config.entity) return;

    this._updateLiveHeader();

    const cacheKey = `${this._config.entity}_${this._activeRange}`;
    const cached = this._cache[cacheKey];
    const ttl = this._activeRange === '24h' ? 60 * 1000 : 5 * 60 * 1000;

    if (!cached || Date.now() - cached.fetchedAt > ttl) {
      if (!this._loading) {
        this._loadData(false);
      }
    } else if (this._activeRange === '24h' && this._points.length > 0) {
      const liveVal = this._getCurrentNumericState();
      if (liveVal !== null) {
        const last = this._points[this._points.length - 1];
        if (Math.abs(last.val - liveVal) >= 0.05) {
          this._points.push({
            ts: Date.now(),
            val: liveVal,
            min: liveVal,
            max: liveVal,
            hasRange: false
          });
          this._renderChart();
        }
      }
    }
  }

  getCardSize() {
    return 5;
  }

  getGridOptions() {
    return {
      columns: 'full',
      rows: 5,
      min_columns: 6,
      min_rows: 4
    };
  }

  _getCurrentNumericState() {
    if (!this._hass || !this._config.entity) return null;
    const stateObj = this._hass.states[this._config.entity];
    if (!stateObj) return null;
    const num = parseFloat(stateObj.state);
    return Number.isFinite(num) ? num : null;
  }

  _formatTemp(val, decimals = this._config.decimals) {
    if (val === null || val === undefined || !Number.isFinite(val)) return '--';
    return val.toFixed(decimals).replace('.', ',');
  }

  _getColorForTemp(temp) {
    const list = this._config.color_thresholds;
    if (!list || list.length === 0) return '#10b981';
    if (temp <= list[0].value) return list[0].color;
    if (temp >= list[list.length - 1].value) return list[list.length - 1].color;

    for (let i = 0; i < list.length - 1; i++) {
      const low = list[i];
      const high = list[i + 1];
      if (temp >= low.value && temp <= high.value) {
        const span = high.value - low.value;
        const t = span === 0 ? 0 : (temp - low.value) / span;
        return this._interpolateHex(low.color, high.color, t);
      }
    }
    return list[list.length - 1].color;
  }

  _getZoneLabelForTemp(temp) {
    const list = this._config.color_thresholds;
    if (!list || list.length === 0) return '';
    let matched = list[0];
    for (let i = 0; i < list.length; i++) {
      if (temp >= list[i].value) {
        matched = list[i];
      } else {
        break;
      }
    }
    return matched.label || '';
  }

  _interpolateHex(hex1, hex2, t) {
    const parse = (h) => {
      const clean = h.replace('#', '');
      const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
      const num = parseInt(full, 16);
      return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
    };
    const [r1, g1, b1] = parse(hex1);
    const [r2, g2, b2] = parse(hex2);
    const r = Math.round(r1 + (r2 - r1) * t);
    const g = Math.round(g1 + (g2 - g1) * t);
    const b = Math.round(b1 + (b2 - b1) * t);
    return `rgb(${r}, ${g}, ${b})`;
  }

  _calcNiceScale(minVal, maxVal) {
    let rawSpan = maxVal - minVal;
    if (rawSpan < 1.2) rawSpan = 1.2;
    const margin = rawSpan * 0.12;
    const targetMin = minVal - margin;
    const targetMax = maxVal + margin;
    const span = targetMax - targetMin;

    const niceSteps = [0.5, 1, 2, 2.5, 5, 10];
    let step = niceSteps[niceSteps.length - 1];
    for (const s of niceSteps) {
      if (span / s <= 5.5) {
        step = s;
        break;
      }
    }

    const yMin = Math.floor(targetMin / step) * step;
    const yMax = Math.ceil(targetMax / step) * step;
    const ticks = [];
    for (let v = yMin; v <= yMax + step * 0.01; v += step) {
      ticks.push(Math.round(v * 100) / 100);
    }

    return { yMin, yMax, ticks };
  }

  _calcTimeWeightedStats(points, showCorridor) {
    if (!points || points.length === 0) {
      return { min: null, minTs: null, max: null, maxTs: null, avg: null };
    }

    let minVal = Infinity;
    let minTs = points[0].ts;
    let maxVal = -Infinity;
    let maxTs = points[0].ts;

    for (const p of points) {
      const low = showCorridor ? p.min : p.val;
      const high = showCorridor ? p.max : p.val;
      if (low < minVal) {
        minVal = low;
        minTs = p.ts;
      }
      if (high > maxVal) {
        maxVal = high;
        maxTs = p.ts;
      }
    }

    if (points.length === 1) {
      return { min: minVal, minTs, max: maxVal, maxTs, avg: points[0].val };
    }

    let weightedSum = 0;
    let totalDuration = 0;

    for (let i = 0; i < points.length - 1; i++) {
      const dt = Math.max(0, points[i + 1].ts - points[i].ts);
      if (dt > 0) {
        const segmentAvg = (points[i].val + points[i + 1].val) / 2;
        weightedSum += segmentAvg * dt;
        totalDuration += dt;
      }
    }

    const avg = totalDuration > 0
      ? weightedSum / totalDuration
      : points.reduce((s, p) => s + p.val, 0) / points.length;

    return { min: minVal, minTs, max: maxVal, maxTs, avg };
  }

  _formatStatTimestamp(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    if (this._activeRange === '24h') {
      return 'um ' + d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    }
    if (this._activeRange === '7d') {
      return d.toLocaleString('de-DE', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
    }
    return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' });
  }

  _renderSkeleton() {
    if (this._initialized) {
      this._syncRangeButtons();
      this._renderSettingsPanel();
      return;
    }
    this._initialized = true;

    this.shadowRoot.innerHTML = `
      <style>
        :host {
          display: block;
          --mtc-bg: var(--ha-card-background, var(--card-background-color, #18191c));
          --mtc-surface: rgba(255, 255, 255, 0.035);
          --mtc-surface-hover: rgba(255, 255, 255, 0.075);
          --mtc-border: var(--divider-color, rgba(255, 255, 255, 0.08));
          --mtc-text: var(--primary-text-color, #f3f4f6);
          --mtc-muted: var(--secondary-text-color, #9ca3af);
          --mtc-radius: var(--ha-card-border-radius, 18px);
          --mtc-accent: #10b981;
        }

        ha-card {
          background: var(--mtc-bg);
          color: var(--mtc-text);
          border-radius: var(--mtc-radius);
          border: 1px solid var(--mtc-border);
          padding: 20px 24px 16px 24px;
          box-sizing: border-box;
          font-family: var(--paper-font-body1_-_font-family, system-ui, -apple-system, sans-serif);
          overflow: hidden;
          position: relative;
        }

        .ambient-glow {
          position: absolute;
          top: -70px;
          left: -50px;
          width: 280px;
          height: 220px;
          border-radius: 50%;
          background: var(--mtc-accent);
          opacity: 0.11;
          filter: blur(55px);
          pointer-events: none;
          transition: background 0.4s ease;
        }

        .top-row {
          position: relative;
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 12px;
          flex-wrap: wrap;
        }

        .identity {
          display: flex;
          align-items: center;
          gap: 14px;
        }

        .icon-badge {
          width: 42px;
          height: 42px;
          border-radius: 12px;
          display: flex;
          align-items: center;
          justify-content: center;
          background: rgba(16, 185, 129, 0.12);
          border: 1px solid rgba(16, 185, 129, 0.35);
          color: var(--mtc-accent);
          flex-shrink: 0;
          transition: all 0.3s ease;
        }

        .title-stack {
          display: flex;
          flex-direction: column;
          gap: 2px;
        }

        .card-title {
          font-size: 1.08rem;
          font-weight: 700;
          letter-spacing: -0.01em;
          color: var(--mtc-text);
        }

        .card-subtitle {
          font-size: 0.78rem;
          color: var(--mtc-muted);
        }

        .controls {
          display: flex;
          align-items: center;
          gap: 8px;
        }

        .range-tabs {
          display: inline-flex;
          background: rgba(0, 0, 0, 0.25);
          border: 1px solid var(--mtc-border);
          border-radius: 11px;
          padding: 3px;
          gap: 2px;
        }

        .range-btn {
          appearance: none;
          border: none;
          background: transparent;
          color: var(--mtc-muted);
          font-size: 0.78rem;
          font-weight: 600;
          padding: 5px 12px;
          border-radius: 8px;
          cursor: pointer;
          transition: all 0.2s ease;
        }

        .range-btn:hover {
          color: var(--mtc-text);
          background: var(--mtc-surface-hover);
        }

        .range-btn.active {
          background: rgba(255, 255, 255, 0.12);
          color: #ffffff;
          box-shadow: 0 2px 6px rgba(0, 0, 0, 0.25);
        }

        .gear-btn {
          appearance: none;
          border: 1px solid var(--mtc-border);
          background: rgba(0, 0, 0, 0.25);
          color: var(--mtc-muted);
          width: 32px;
          height: 32px;
          border-radius: 10px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          transition: all 0.2s ease;
        }

        .gear-btn:hover,
        .gear-btn.active {
          color: var(--mtc-text);
          background: var(--mtc-surface-hover);
          border-color: var(--mtc-accent);
        }

        .hero-row {
          position: relative;
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 16px;
          margin-top: 16px;
          flex-wrap: wrap;
        }

        .current-block {
          display: flex;
          align-items: center;
          gap: 14px;
          flex-wrap: wrap;
        }

        .current-temp {
          font-size: 2.65rem;
          font-weight: 700;
          line-height: 1;
          letter-spacing: -0.03em;
          font-variant-numeric: tabular-nums;
          color: var(--mtc-accent);
          transition: color 0.3s ease;
        }

        .current-unit {
          font-size: 1.25rem;
          font-weight: 500;
          color: var(--mtc-muted);
          margin-left: 2px;
        }

        .trend-pill {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 5px 12px;
          border-radius: 999px;
          background: var(--mtc-surface);
          border: 1px solid var(--mtc-border);
          font-size: 0.78rem;
          font-weight: 600;
          color: var(--mtc-text);
        }

        .kpi-cards {
          display: flex;
          align-items: stretch;
          gap: 10px;
          flex-wrap: nowrap;
        }

        .kpi-box {
          flex: 1 1 0;
          min-width: 0;
          background: var(--mtc-surface);
          border: 1px solid var(--mtc-border);
          border-radius: 12px;
          padding: 10px 14px;
          display: flex;
          flex-direction: column;
          gap: 4px;
        }

        .kpi-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          font-size: 0.74rem;
          color: var(--mtc-muted);
        }

        .kpi-dot {
          width: 7px;
          height: 7px;
          border-radius: 50%;
          flex-shrink: 0;
        }

        .kpi-val {
          font-size: 1.08rem;
          font-weight: 700;
          color: var(--mtc-text);
          font-variant-numeric: tabular-nums;
        }

        .kpi-sub {
          font-size: 0.71rem;
          color: var(--mtc-muted);
          font-variant-numeric: tabular-nums;
        }

        .chart-wrapper {
          position: relative;
          width: 100%;
          margin-top: 16px;
          user-select: none;
          touch-action: pan-y;
        }

        svg {
          width: 100%;
          height: auto;
          display: block;
          overflow: visible;
        }

        .grid-line {
          stroke: var(--mtc-border);
          stroke-width: 1;
        }

        .axis-label {
          fill: var(--mtc-muted);
          font-size: 11px;
          font-variant-numeric: tabular-nums;
        }

        .frost-line {
          stroke: #38bdf8;
          stroke-width: 1.2;
          stroke-dasharray: 4 4;
          opacity: 0.55;
        }

        .frost-badge-bg {
          fill: rgba(56, 189, 248, 0.16);
          stroke: rgba(56, 189, 248, 0.45);
          stroke-width: 0.8;
        }

        .frost-badge-text {
          fill: #7dd3fc;
          font-size: 9.5px;
          font-weight: 600;
        }

        @keyframes pulseHalo {
          0%, 100% { r: 7; opacity: 0.35; }
          50% { r: 11; opacity: 0.1; }
        }

        .live-halo {
          animation: pulseHalo 2.6s ease-in-out infinite;
        }

        .tooltip {
          position: absolute;
          top: 8px;
          left: 0;
          pointer-events: none;
          background: rgba(17, 19, 24, 0.92);
          backdrop-filter: blur(10px);
          -webkit-backdrop-filter: blur(10px);
          border: 1px solid rgba(255, 255, 255, 0.14);
          border-radius: 10px;
          padding: 8px 11px;
          font-size: 0.78rem;
          color: #f9fafb;
          box-shadow: 0 8px 20px rgba(0, 0, 0, 0.4);
          opacity: 0;
          transform: translateY(-4px);
          transition: opacity 0.12s ease, transform 0.12s ease;
          z-index: 10;
          white-space: nowrap;
        }

        .tooltip.visible {
          opacity: 1;
          transform: translateY(0);
        }

        .tooltip-time {
          color: #9ca3af;
          font-size: 0.72rem;
          margin-bottom: 3px;
        }

        .tooltip-main {
          display: flex;
          align-items: center;
          gap: 6px;
          font-size: 0.95rem;
          font-weight: 700;
        }

        .tooltip-dot {
          width: 8px;
          height: 8px;
          border-radius: 50%;
        }

        .tooltip-sub {
          margin-top: 3px;
          font-size: 0.72rem;
          color: #d1d5db;
        }

        .legend-bar {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          margin-top: 10px;
          padding-top: 12px;
          border-top: 1px solid var(--mtc-border);
          flex-wrap: wrap;
        }

        .pill-legend {
          display: flex;
          align-items: center;
          gap: 8px;
          flex-wrap: wrap;
        }

        .legend-chip {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 4px 10px;
          border-radius: 999px;
          background: var(--mtc-surface);
          border: 1px solid var(--mtc-border);
          font-size: 0.73rem;
          color: var(--mtc-muted);
          font-variant-numeric: tabular-nums;
        }

        .legend-chip-dot {
          width: 7px;
          height: 7px;
          border-radius: 50%;
          flex-shrink: 0;
        }

        .corridor-hint {
          font-size: 0.72rem;
          color: var(--mtc-muted);
        }

        .status-overlay {
          position: absolute;
          inset: 0;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 0.85rem;
          color: var(--mtc-muted);
          background: rgba(0, 0, 0, 0.18);
          border-radius: 12px;
          pointer-events: none;
        }

        .settings-panel {
          display: none;
          margin-top: 12px;
          padding: 12px;
          border-radius: 12px;
          background: var(--mtc-surface);
          border: 1px solid var(--mtc-border);
        }

        .settings-panel.open {
          display: block;
        }

        .settings-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          margin-bottom: 10px;
          font-size: 0.82rem;
          font-weight: 600;
        }

        .threshold-list {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(215px, 1fr));
          gap: 8px;
        }

        .threshold-item {
          display: flex;
          align-items: center;
          gap: 6px;
          background: rgba(0, 0, 0, 0.22);
          border: 1px solid var(--mtc-border);
          border-radius: 8px;
          padding: 5px 8px;
        }

        .threshold-item input[type="color"] {
          width: 22px;
          height: 22px;
          border: none;
          background: transparent;
          padding: 0;
          cursor: pointer;
          flex-shrink: 0;
        }

        .threshold-item input[type="text"] {
          width: 90px;
          background: transparent;
          border: none;
          border-bottom: 1px solid var(--mtc-border);
          color: var(--mtc-text);
          font-size: 0.78rem;
          padding: 2px;
        }

        .threshold-item input[type="number"] {
          width: 44px;
          background: transparent;
          border: none;
          border-bottom: 1px solid var(--mtc-border);
          color: var(--mtc-text);
          font-size: 0.8rem;
          padding: 2px;
          text-align: right;
        }

        .threshold-item span {
          font-size: 0.75rem;
          color: var(--mtc-muted);
        }

        .del-btn {
          margin-left: auto;
          background: transparent;
          border: none;
          color: var(--mtc-muted);
          cursor: pointer;
          font-size: 0.95rem;
          padding: 0 3px;
        }

        .del-btn:hover {
          color: #ef4444;
        }

        .settings-actions {
          display: flex;
          gap: 8px;
          margin-top: 10px;
          flex-wrap: wrap;
        }

        .mini-btn {
          background: var(--mtc-surface-hover);
          border: 1px solid var(--mtc-border);
          color: var(--mtc-text);
          border-radius: 8px;
          padding: 5px 10px;
          font-size: 0.76rem;
          font-weight: 600;
          cursor: pointer;
        }

        .mini-btn.primary {
          background: var(--primary-color, #3b82f6);
          border-color: transparent;
          color: #fff;
        }
      </style>

      <ha-card>
        <div class="ambient-glow" id="ambient-glow"></div>

        <div class="top-row">
          <div class="identity">
            <div class="icon-badge" id="icon-badge">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0z"></path>
              </svg>
            </div>
            <div class="title-stack">
              <span class="card-title" id="card-title">Temperatur</span>
              <span class="card-subtitle" id="card-subtitle">Verlauf der letzten 24 Stunden · Stündlich</span>
            </div>
          </div>

          <div class="controls">
            <div class="range-tabs" id="range-tabs">
              ${RANGES.map((r) => `<button class="range-btn" data-range="${r.id}">${r.label}</button>`).join('')}
            </div>
            <button class="gear-btn" id="gear-btn" title="Farbbereiche & YAML anpassen">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <circle cx="12" cy="12" r="3"></circle>
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
              </svg>
            </button>
          </div>
        </div>

        <div class="hero-row">
          <div class="current-block">
            <div class="current-temp" id="current-temp">
              --<span class="current-unit" id="current-unit">°C</span>
            </div>
            <div class="trend-pill" id="trend-pill">→ Stabil</div>
          </div>

          <div class="kpi-cards" id="kpi-cards"></div>
        </div>

        <div class="chart-wrapper" id="chart-wrapper">
          <div class="tooltip" id="tooltip"></div>
          <svg id="chart-svg" viewBox="0 0 860 ${this._config.height}"></svg>
          <div class="status-overlay" id="status-overlay" style="display:none;">Lade Verlaufsdaten...</div>
        </div>

        <div class="legend-bar">
          <div class="pill-legend" id="pill-legend"></div>
          <span class="corridor-hint" id="corridor-hint"></span>
        </div>

        <div class="settings-panel" id="settings-panel"></div>
      </ha-card>
    `;

    this.shadowRoot.querySelectorAll('.range-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const range = btn.getAttribute('data-range');
        if (range && range !== this._activeRange) {
          this._activeRange = range;
          this._syncRangeButtons();
          this._loadData(false);
        }
      });
    });

    this.shadowRoot.getElementById('gear-btn').addEventListener('click', () => {
      this._settingsOpen = !this._settingsOpen;
      this.shadowRoot.getElementById('gear-btn').classList.toggle('active', this._settingsOpen);
      this.shadowRoot.getElementById('settings-panel').classList.toggle('open', this._settingsOpen);
      if (this._settingsOpen) this._renderSettingsPanel();
    });

    const svg = this.shadowRoot.getElementById('chart-svg');
    svg.addEventListener('pointermove', (e) => this._handlePointerMove(e));
    svg.addEventListener('pointerleave', () => this._hideTooltip());

    this._syncRangeButtons();
  }

  _syncRangeButtons() {
    this.shadowRoot.querySelectorAll('.range-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-range') === this._activeRange);
    });
    const rangeObj = RANGES.find((r) => r.id === this._activeRange);
    const subEl = this.shadowRoot.getElementById('card-subtitle');
    if (subEl && rangeObj) {
      subEl.textContent = rangeObj.subtitle;
    }
  }

  _updateLiveHeader() {
    if (!this._initialized || !this._hass) return;
    const stateObj = this._hass.states[this._config.entity];
    const titleEl = this.shadowRoot.getElementById('card-title');
    const tempEl = this.shadowRoot.getElementById('current-temp');
    const badgeEl = this.shadowRoot.getElementById('icon-badge');
    const glowEl = this.shadowRoot.getElementById('ambient-glow');

    const title = this._config.title || stateObj?.attributes?.friendly_name || this._config.entity;
    const unit = stateObj?.attributes?.unit_of_measurement || '°C';
    titleEl.textContent = title;

    const val = this._getCurrentNumericState();
    if (val !== null) {
      const color = this._getColorForTemp(val);
      tempEl.innerHTML = `${this._formatTemp(val)}<span class="current-unit">${unit}</span>`;
      tempEl.style.color = color;
      badgeEl.style.color = color;
      badgeEl.style.borderColor = color;
      badgeEl.style.background = 'rgba(255, 255, 255, 0.04)';
      glowEl.style.background = color;
    } else {
      tempEl.innerHTML = `--<span class="current-unit">${unit}</span>`;
      tempEl.style.color = 'var(--mtc-muted)';
    }

    this._updateTrendPill(val);
  }

  _updateTrendPill(liveVal) {
    const pillEl = this.shadowRoot?.getElementById('trend-pill');
    if (!pillEl) return;

    const current = liveVal !== null ? liveVal : this._points?.[this._points.length - 1]?.val;
    if (current === null || current === undefined || !Number.isFinite(current)) {
      pillEl.textContent = '→ Stabil';
      return;
    }

    let arrow = '→';
    let trendWord = 'Stabil';

    if (this._points && this._points.length >= 2) {
      const last = this._points[this._points.length - 1];
      const lookbackMs = this._activeRange === '24h' ? 90 * 60 * 1000 : 0;
      let ref = this._points[this._points.length - 2];

      if (lookbackMs > 0) {
        const targetTs = last.ts - lookbackMs;
        for (let i = this._points.length - 2; i >= 0; i--) {
          ref = this._points[i];
          if (this._points[i].ts <= targetTs) break;
        }
      }

      const delta = current - ref.val;
      if (delta >= 0.4) {
        arrow = '↗';
        trendWord = 'Steigend';
      } else if (delta <= -0.4) {
        arrow = '↘';
        trendWord = 'Fallend';
      }
    }

    const zone = this._getZoneLabelForTemp(current);
    pillEl.textContent = zone ? `${arrow} ${trendWord} · ${zone}` : `${arrow} ${trendWord}`;
  }

  async _loadData(forceRefresh) {
    if (!this._hass || !this._config.entity) return;

    const cacheKey = `${this._config.entity}_${this._activeRange}`;
    const ttl = this._activeRange === '24h' ? 60 * 1000 : 5 * 60 * 1000;

    if (!forceRefresh && this._cache[cacheKey] && Date.now() - this._cache[cacheKey].fetchedAt < ttl) {
      this._points = this._cache[cacheKey].points;
      this._renderChart();
      return;
    }

    this._loading = true;
    this._error = null;
    this._setOverlay('Lade Verlaufsdaten...');

    const now = new Date();
    let start;
    let period = null;

    if (this._activeRange === '24h') {
      start = new Date(now.getTime() - 24 * 3600 * 1000);
    } else if (this._activeRange === '7d') {
      start = new Date(now.getTime() - 7 * 24 * 3600 * 1000);
      period = 'hour';
    } else if (this._activeRange === '4w') {
      start = new Date(now.getTime() - 28 * 24 * 3600 * 1000);
      period = 'day';
    } else {
      start = new Date(now.getTime() - 365 * 24 * 3600 * 1000);
      period = 'week';
    }

    try {
      let points = [];

      if (period) {
        const statsRes = await this._hass.callWS({
          type: 'recorder/statistics_during_period',
          start_time: start.toISOString(),
          end_time: now.toISOString(),
          statistic_ids: [this._config.entity],
          period,
          types: ['mean', 'min', 'max']
        });

        const rawStats = statsRes?.[this._config.entity] || [];
        points = rawStats
          .map((row) => {
            const ts = typeof row.start === 'number' ? row.start : new Date(row.start).getTime();
            const val = row.mean !== null && row.mean !== undefined ? Number(row.mean) : Number(row.state);
            const min = row.min !== null && row.min !== undefined ? Number(row.min) : val;
            const max = row.max !== null && row.max !== undefined ? Number(row.max) : val;
            return { ts, val, min, max, hasRange: row.min !== null && row.max !== null };
          })
          .filter((p) => Number.isFinite(p.val))
          .sort((a, b) => a.ts - b.ts);
      }

      if (points.length === 0) {
        const histRes = await this._hass.callWS({
          type: 'history/history_during_period',
          start_time: start.toISOString(),
          end_time: now.toISOString(),
          entity_ids: [this._config.entity],
          minimal_response: true,
          significant_changes_only: false
        });

        const rawHist = histRes?.[this._config.entity] || [];
        const parsed = rawHist
          .map((item) => {
            const val = parseFloat(item.s ?? item.state);
            const ts = item.lu ? item.lu * 1000 : new Date(item.last_updated || item.last_changed).getTime();
            return { ts, val };
          })
          .filter((p) => Number.isFinite(p.val) && Number.isFinite(p.ts))
          .sort((a, b) => a.ts - b.ts);

        if (parsed.length > 0) {
          if (parsed[0].ts < start.getTime()) {
            parsed[0].ts = start.getTime();
          }

          if (this._activeRange === '24h' && parsed.length <= 240) {
            points = parsed.map((p) => ({
              ts: p.ts,
              val: p.val,
              min: p.val,
              max: p.val,
              hasRange: false
            }));
          } else {
            const targetBuckets = this._activeRange === '24h' ? 96 : 64;
            points = this._downsampleSmooth(parsed, targetBuckets);
          }
        }
      }

      if (this._activeRange === '24h') {
        const liveVal = this._getCurrentNumericState();
        if (liveVal !== null) {
          points.push({ ts: now.getTime(), val: liveVal, min: liveVal, max: liveVal, hasRange: false });
        }
      }

      this._points = points;
      this._cache[cacheKey] = { fetchedAt: Date.now(), points };
      this._setOverlay(points.length === 0 ? 'Keine Verlaufsdaten im Zeitraum vorhanden.' : null);
      this._renderChart();
    } catch (err) {
      console.error('ModernTempCard Error:', err);
      this._error = err?.message || 'Fehler beim Laden der Daten';
      this._setOverlay(this._error);
    } finally {
      this._loading = false;
    }
  }

  _downsampleSmooth(samples, maxPoints) {
    if (samples.length <= maxPoints) {
      return samples.map((s) => ({ ts: s.ts, val: s.val, min: s.val, max: s.val, hasRange: false }));
    }
    const step = (samples[samples.length - 1].ts - samples[0].ts) / maxPoints;
    const result = [];
    let idx = 0;

    for (let b = 0; b < maxPoints; b++) {
      const bStart = samples[0].ts + b * step;
      const bEnd = bStart + step;
      const vals = [];
      let tsSum = 0;

      while (idx < samples.length && samples[idx].ts <= bEnd) {
        vals.push(samples[idx].val);
        tsSum += samples[idx].ts;
        idx++;
      }

      if (vals.length > 0) {
        const sum = vals.reduce((a, c) => a + c, 0);
        result.push({
          ts: tsSum / vals.length,
          val: sum / vals.length,
          min: Math.min(...vals),
          max: Math.max(...vals),
          hasRange: this._activeRange !== '24h' && vals.length > 1
        });
      }
    }
    return result;
  }

  _setOverlay(msg) {
    const el = this.shadowRoot?.getElementById('status-overlay');
    if (!el) return;
    if (msg) {
      el.textContent = msg;
      el.style.display = 'flex';
    } else {
      el.style.display = 'none';
    }
  }

  _renderChart() {
    const svg = this.shadowRoot.getElementById('chart-svg');
    const kpiEl = this.shadowRoot.getElementById('kpi-cards');
    const legendEl = this.shadowRoot.getElementById('pill-legend');
    const hintEl = this.shadowRoot.getElementById('corridor-hint');

    const thresholds = this._config.color_thresholds;
    legendEl.innerHTML = thresholds
      .map((t) => {
        const title = t.label ? `${t.label} (${t.value} °C)` : `${t.value} °C`;
        return `<span class="legend-chip"><span class="legend-chip-dot" style="background:${t.color}"></span>${title}</span>`;
      })
      .join('');

    if (!this._points || this._points.length < 2) {
      svg.innerHTML = '';
      kpiEl.innerHTML = '';
      return;
    }

    const W = 860;
    const H = this._config.height;
    const padL = 42;
    const padR = 16;
    const padT = 14;
    const padB = 26;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const showCorridor = this._config.show_minmax && this._activeRange !== '24h' && this._points.some((p) => p.hasRange);
    hintEl.textContent = showCorridor ? 'Schattierter Bereich: Min / Max Spanne' : '';

    const stats = this._calcTimeWeightedStats(this._points, showCorridor);
    const stateObj = this._hass?.states[this._config.entity];
    const unit = stateObj?.attributes?.unit_of_measurement || '°C';

    const minColor = this._getColorForTemp(stats.min);
    const avgColor = this._getColorForTemp(stats.avg);
    const maxColor = this._getColorForTemp(stats.max);

    kpiEl.innerHTML = `
      <div class="kpi-box">
        <div class="kpi-head">
          <span>Minimum</span>
          <span class="kpi-dot" style="background:${minColor}"></span>
        </div>
        <div class="kpi-val">${this._formatTemp(stats.min)} ${unit}</div>
        <div class="kpi-sub">${this._formatStatTimestamp(stats.minTs)}</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-head">
          <span>Durchschnitt</span>
          <span class="kpi-dot" style="background:${avgColor}"></span>
        </div>
        <div class="kpi-val">${this._formatTemp(stats.avg)} ${unit}</div>
        <div class="kpi-sub">Ø Zeitraum</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-head">
          <span>Maximum</span>
          <span class="kpi-dot" style="background:${maxColor}"></span>
        </div>
        <div class="kpi-val">${this._formatTemp(stats.max)} ${unit}</div>
        <div class="kpi-sub">${this._formatStatTimestamp(stats.maxTs)}</div>
      </div>
    `;

    this._updateTrendPill(this._getCurrentNumericState());

    const { yMin, yMax, ticks } = this._calcNiceScale(stats.min, stats.max);
    const ySpan = Math.max(0.5, yMax - yMin);

    const toY = (val) => padT + plotH - ((val - yMin) / ySpan) * plotH;
    const minTs = this._points[0].ts;
    const maxTs = this._points[this._points.length - 1].ts;
    const tsSpan = Math.max(1, maxTs - minTs);
    const toX = (ts) => padL + ((ts - minTs) / tsSpan) * plotW;

    this._coords = this._points.map((p) => ({
      ...p,
      x: toX(p.ts),
      y: toY(p.val),
      yMin: toY(p.min),
      yMax: toY(p.max)
    }));

    let gridSvg = '';
    for (const val of ticks) {
      const y = toY(val);
      gridSvg += `
        <line class="grid-line" x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" />
        <text class="axis-label" x="${padL - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end">${val.toFixed(1).replace('.', ',')}°</text>
      `;
    }

    let frostSvg = '';
    if (this._config.show_frost_line && yMin < 0 && yMax > 0) {
      const fy = toY(0);
      frostSvg = `
        <line class="frost-line" x1="${padL}" y1="${fy.toFixed(1)}" x2="${W - padR}" y2="${fy.toFixed(1)}" />
        <rect class="frost-badge-bg" x="${W - padR - 34}" y="${(fy - 14).toFixed(1)}" width="34" height="13" rx="4" />
        <text class="frost-badge-text" x="${W - padR - 17}" y="${(fy - 4.5).toFixed(1)}" text-anchor="middle">0 °C</text>
      `;
    }

    const xLabelCount = 7;
    let xAxisSvg = '';
    for (let i = 0; i <= xLabelCount; i++) {
      const ratio = i / xLabelCount;
      const ts = minTs + tsSpan * ratio;
      const x = padL + plotW * ratio;
      const label = i === xLabelCount && this._activeRange === '24h' ? 'Jetzt' : this._formatAxisDate(ts);
      const anchor = i === 0 ? 'start' : i === xLabelCount ? 'end' : 'middle';
      xAxisSvg += `<text class="axis-label" x="${x.toFixed(1)}" y="${H - 6}" text-anchor="${anchor}">${label}</text>`;
    }

    const sortedDesc = [...thresholds].sort((a, b) => b.value - a.value);
    const stopsSvg = sortedDesc
      .map((t) => {
        const ratio = Math.max(0, Math.min(1, (yMax - t.value) / ySpan));
        return `<stop offset="${(ratio * 100).toFixed(2)}%" stop-color="${t.color}" />`;
      })
      .join('');

    const linePath = this._buildPath(this._coords.map((c) => ({ x: c.x, y: c.y })), this._config.smooth);
    const areaPath = `${linePath} L ${this._coords[this._coords.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${this._coords[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;

    let corridorSvg = '';
    if (showCorridor) {
      const upper = this._buildPath(this._coords.map((c) => ({ x: c.x, y: c.yMax })), this._config.smooth);
      const lowerReversed = [...this._coords].reverse().map((c) => ({ x: c.x, y: c.yMin }));
      const lower = this._buildPath(lowerReversed, this._config.smooth).replace(/^M/, 'L');
      corridorSvg = `<path d="${upper} ${lower} Z" fill="url(#${this._uid}-grad)" opacity="0.16" />`;
    }

    const lastPt = this._coords[this._coords.length - 1];
    const lastColor = this._getColorForTemp(lastPt.val);

    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = `
      <defs>
        <linearGradient id="${this._uid}-grad" gradientUnits="userSpaceOnUse" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}">
          ${stopsSvg}
        </linearGradient>
        <linearGradient id="${this._uid}-area-fade" gradientUnits="userSpaceOnUse" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.30" />
          <stop offset="100%" stop-color="#ffffff" stop-opacity="0.01" />
        </linearGradient>
        <mask id="${this._uid}-area-mask">
          <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="url(#${this._uid}-area-fade)" />
        </mask>
        <filter id="${this._uid}-glow" x="-10%" y="-20%" width="120%" height="140%">
          <feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="#000000" flood-opacity="0.35" />
        </filter>
      </defs>

      ${gridSvg}
      ${frostSvg}
      ${xAxisSvg}

      ${corridorSvg}
      <path d="${areaPath}" fill="url(#${this._uid}-grad)" mask="url(#${this._uid}-area-mask)" />
      <path d="${linePath}" fill="none" stroke="url(#${this._uid}-grad)" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" filter="url(#${this._uid}-glow)" />

      <circle class="live-halo" cx="${lastPt.x.toFixed(1)}" cy="${lastPt.y.toFixed(1)}" r="8" fill="${lastColor}" />
      <circle cx="${lastPt.x.toFixed(1)}" cy="${lastPt.y.toFixed(1)}" r="4.3" fill="${lastColor}" stroke="#111318" stroke-width="2" />

      <g id="${this._uid}-hover" style="display:none;">
        <line id="${this._uid}-crosshair" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}" stroke="rgba(255,255,255,0.28)" stroke-width="1" stroke-dasharray="3 3" />
        <circle id="${this._uid}-hover-dot" cx="0" cy="0" r="5" fill="#fff" stroke="#111318" stroke-width="2" />
      </g>
    `;
  }

  _buildPath(pts, smooth) {
    if (!pts || pts.length === 0) return '';
    if (pts.length === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;

    const clean = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const prev = clean[clean.length - 1];
      if (Math.abs(pts[i].x - prev.x) < 0.8) {
        clean[clean.length - 1] = {
          x: i === pts.length - 1 ? pts[i].x : prev.x,
          y: pts[i].y
        };
      } else {
        clean.push(pts[i]);
      }
    }

    if (!smooth || clean.length < 3) {
      return clean.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    }

    const n = clean.length;
    const dx = new Array(n - 1);
    const dy = new Array(n - 1);
    const slope = new Array(n - 1);

    for (let i = 0; i < n - 1; i++) {
      dx[i] = clean[i + 1].x - clean[i].x;
      dy[i] = clean[i + 1].y - clean[i].y;
      slope[i] = dy[i] / dx[i];
    }

    const m = new Array(n);
    m[0] = slope[0];
    m[n - 1] = slope[n - 2];

    for (let i = 1; i < n - 1; i++) {
      if (slope[i - 1] * slope[i] <= 0) {
        m[i] = 0;
      } else {
        const w1 = 2 * dx[i] + dx[i - 1];
        const w2 = dx[i] + 2 * dx[i - 1];
        m[i] = (w1 + w2) / (w1 / slope[i - 1] + w2 / slope[i]);
      }
    }

    for (let i = 0; i < n - 1; i++) {
      if (slope[i] === 0) {
        m[i] = 0;
        m[i + 1] = 0;
      } else {
        const alpha = m[i] / slope[i];
        const beta = m[i + 1] / slope[i];
        const s = alpha * alpha + beta * beta;
        if (s > 9) {
          const tau = 3 / Math.sqrt(s);
          m[i] = tau * alpha * slope[i];
          m[i + 1] = tau * beta * slope[i];
        }
      }
    }

    let d = `M ${clean[0].x.toFixed(1)} ${clean[0].y.toFixed(1)}`;
    for (let i = 0; i < n - 1; i++) {
      const thirdDx = dx[i] / 3;
      const cp1x = clean[i].x + thirdDx;
      const cp1y = clean[i].y + m[i] * thirdDx;
      const cp2x = clean[i + 1].x - thirdDx;
      const cp2y = clean[i + 1].y - m[i + 1] * thirdDx;
      d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${clean[i + 1].x.toFixed(1)} ${clean[i + 1].y.toFixed(1)}`;
    }
    return d;
  }

  _formatAxisDate(ts) {
    const d = new Date(ts);
    if (this._activeRange === '24h') {
      return d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    }
    if (this._activeRange === '7d' || this._activeRange === '4w') {
      return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
    }
    return d.toLocaleDateString('de-DE', { month: 'short', year: '2-digit' });
  }

  _formatTooltipDate(ts) {
    const d = new Date(ts);
    if (this._activeRange === '24h') {
      return d.toLocaleString('de-DE', { weekday: 'short', hour: '2-digit', minute: '2-digit' }) + ' Uhr';
    }
    if (this._activeRange === '7d') {
      return d.toLocaleString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    }
    return d.toLocaleDateString('de-DE', { day: '2-digit', month: 'long', year: 'numeric' });
  }

  _handlePointerMove(e) {
    if (!this._coords || this._coords.length === 0) return;
    const svg = this.shadowRoot.getElementById('chart-svg');
    const tooltip = this.shadowRoot.getElementById('tooltip');
    const hoverGroup = this.shadowRoot.getElementById(`${this._uid}-hover`);
    const crosshair = this.shadowRoot.getElementById(`${this._uid}-crosshair`);
    const dot = this.shadowRoot.getElementById(`${this._uid}-hover-dot`);

    const rect = svg.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * 860;

    let nearest = this._coords[0];
    let minDist = Math.abs(relX - nearest.x);
    for (let i = 1; i < this._coords.length; i++) {
      const dist = Math.abs(relX - this._coords[i].x);
      if (dist < minDist) {
        minDist = dist;
        nearest = this._coords[i];
      }
    }

    const color = this._getColorForTemp(nearest.val);
    const stateObj = this._hass?.states[this._config.entity];
    const unit = stateObj?.attributes?.unit_of_measurement || '°C';

    hoverGroup.style.display = 'block';
    crosshair.setAttribute('x1', nearest.x.toFixed(1));
    crosshair.setAttribute('x2', nearest.x.toFixed(1));
    dot.setAttribute('cx', nearest.x.toFixed(1));
    dot.setAttribute('cy', nearest.y.toFixed(1));
    dot.setAttribute('fill', color);

    const rangeLine = nearest.hasRange
      ? `<div class="tooltip-sub">Min ${this._formatTemp(nearest.min)}${unit} · Max ${this._formatTemp(nearest.max)}${unit}</div>`
      : '';

    tooltip.innerHTML = `
      <div class="tooltip-time">${this._formatTooltipDate(nearest.ts)}</div>
      <div class="tooltip-main">
        <span class="tooltip-dot" style="background:${color}"></span>
        <span>${this._formatTemp(nearest.val)} ${unit}</span>
      </div>
      ${rangeLine}
    `;

    tooltip.classList.add('visible');
    const pxX = (nearest.x / 860) * rect.width;
    const tipWidth = tooltip.offsetWidth || 130;
    const leftPos = pxX + tipWidth + 16 > rect.width ? Math.max(8, pxX - tipWidth - 12) : pxX + 12;
    tooltip.style.left = `${leftPos}px`;
  }

  _hideTooltip() {
    const tooltip = this.shadowRoot?.getElementById('tooltip');
    const hoverGroup = this.shadowRoot?.getElementById(`${this._uid}-hover`);
    if (tooltip) tooltip.classList.remove('visible');
    if (hoverGroup) hoverGroup.style.display = 'none';
  }

  _renderSettingsPanel() {
    const panel = this.shadowRoot.getElementById('settings-panel');
    if (!panel) return;

    panel.innerHTML = `
      <div class="settings-header">
        <span>Temperatur-Farbbereiche & Beschriftung (Live-Vorschau)</span>
      </div>
      <div class="threshold-list" id="threshold-list">
        ${this._config.color_thresholds
          .map(
            (t, idx) => `
          <div class="threshold-item" data-idx="${idx}">
            <input type="color" value="${t.color}" data-idx="${idx}" />
            <input type="text" value="${t.label || ''}" placeholder="Bereich" data-label-idx="${idx}" />
            <input type="number" step="0.5" value="${t.value}" data-idx="${idx}" />
            <span>°C</span>
            ${this._config.color_thresholds.length > 2 ? `<button class="del-btn" data-del="${idx}" title="Entfernen">×</button>` : ''}
          </div>
        `
          )
          .join('')}
      </div>
      <div class="settings-actions">
        <button class="mini-btn" id="add-threshold-btn">+ Schwelle</button>
        <button class="mini-btn" id="reset-threshold-btn">Standardfarben</button>
        <button class="mini-btn primary" id="copy-yaml-btn">YAML für Dashboard kopieren</button>
      </div>
    `;

    panel.querySelectorAll('input[type="color"]').forEach((inp) => {
      inp.addEventListener('input', (e) => {
        const idx = Number(e.target.getAttribute('data-idx'));
        this._config.color_thresholds[idx].color = e.target.value;
        this._updateLiveHeader();
        this._renderChart();
      });
    });

    panel.querySelectorAll('[data-label-idx]').forEach((inp) => {
      inp.addEventListener('input', (e) => {
        const idx = Number(e.target.getAttribute('data-label-idx'));
        this._config.color_thresholds[idx].label = e.target.value;
        this._updateLiveHeader();
        this._renderChart();
      });
    });

    panel.querySelectorAll('input[type="number"]').forEach((inp) => {
      inp.addEventListener('change', (e) => {
        const idx = Number(e.target.getAttribute('data-idx'));
        this._config.color_thresholds[idx].value = Number(e.target.value);
        this._config.color_thresholds.sort((a, b) => a.value - b.value);
        this._renderSettingsPanel();
        this._updateLiveHeader();
        this._renderChart();
      });
    });

    panel.querySelectorAll('[data-del]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const idx = Number(e.target.getAttribute('data-del'));
        this._config.color_thresholds.splice(idx, 1);
        this._renderSettingsPanel();
        this._updateLiveHeader();
        this._renderChart();
      });
    });

    panel.querySelector('#add-threshold-btn').addEventListener('click', () => {
      const last = this._config.color_thresholds[this._config.color_thresholds.length - 1];
      this._config.color_thresholds.push({
        value: (last?.value ?? 20) + 5,
        label: 'Extrem',
        color: '#ec4899'
      });
      this._renderSettingsPanel();
      this._renderChart();
    });

    panel.querySelector('#reset-threshold-btn').addEventListener('click', () => {
      this._config.color_thresholds = DEFAULT_THRESHOLDS.map((t) => ({ ...t }));
      this._renderSettingsPanel();
      this._updateLiveHeader();
      this._renderChart();
    });

    panel.querySelector('#copy-yaml-btn').addEventListener('click', async (e) => {
      const yaml = this._generateYaml();
      try {
        await navigator.clipboard.writeText(yaml);
        e.target.textContent = 'Kopiert!';
        setTimeout(() => {
          e.target.textContent = 'YAML für Dashboard kopieren';
        }, 2000);
      } catch {
        prompt('YAML kopieren:', yaml);
      }
    });
  }

  _generateYaml() {
    const thresholdsYaml = this._config.color_thresholds
      .map((t) => `  - value: ${t.value}\n    label: "${t.label || ''}"\n    color: "${t.color}"`)
      .join('\n');

    return `type: custom:modern-temp-card
entity: ${this._config.entity}
title: ${this._config.title || 'Außentemperatur'}
default_range: ${this._activeRange}
show_minmax: ${this._config.show_minmax}
show_frost_line: ${this._config.show_frost_line}
smooth: ${this._config.smooth}
height: ${this._config.height}
color_thresholds:
${thresholdsYaml}`;
  }
}

class ModernTempCardEditor extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._config = {};
    this._hass = null;
  }

  setConfig(config) {
    this._config = {
      color_thresholds: DEFAULT_THRESHOLDS.map((t) => ({ ...t })),
      ...config
    };
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
  }

  _emitChange() {
    this.dispatchEvent(
      new CustomEvent('config-changed', {
        detail: { config: this._config },
        bubbles: true,
        composed: true
      })
    );
  }

  _render() {
    const tempEntities = this._hass
      ? Object.keys(this._hass.states).filter(
          (eid) => eid.startsWith('sensor.') && this._hass.states[eid].attributes?.device_class === 'temperature'
        )
      : [];

    this.shadowRoot.innerHTML = `
      <style>
        .editor {
          display: flex;
          flex-direction: column;
          gap: 12px;
          padding: 8px 0;
          font-family: inherit;
        }
        .row {
          display: flex;
          flex-direction: column;
          gap: 4px;
        }
        .row-inline {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
        }
        label {
          font-size: 0.85rem;
          font-weight: 600;
          color: var(--primary-text-color);
        }
        input[type="text"], input[type="number"], select {
          padding: 8px 10px;
          border-radius: 8px;
          border: 1px solid var(--divider-color, #444);
          background: var(--card-background-color, #1c1c1e);
          color: var(--primary-text-color, #fff);
          font-size: 0.9rem;
        }
        .thresholds {
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .t-row {
          display: flex;
          align-items: center;
          gap: 8px;
        }
        .t-row input[type="text"] {
          width: 120px;
        }
        .t-row input[type="number"] {
          width: 70px;
        }
      </style>
      <div class="editor">
        <div class="row">
          <label>Entität (Temperatur-Sensor)</label>
          <input type="text" id="ed-entity" list="temp-entities" value="${this._config.entity || ''}" placeholder="sensor.aussentemperatur" />
          <datalist id="temp-entities">
            ${tempEntities.map((eid) => `<option value="${eid}">${this._hass.states[eid].attributes?.friendly_name || eid}</option>`).join('')}
          </datalist>
        </div>

        <div class="row">
          <label>Kartentitel</label>
          <input type="text" id="ed-title" value="${this._config.title || ''}" placeholder="Außentemperatur" />
        </div>

        <div class="row">
          <label>Standard-Zeitraum beim Öffnen</label>
          <select id="ed-range">
            ${RANGES.map((r) => `<option value="${r.id}" ${(this._config.default_range || '24h') === r.id ? 'selected' : ''}>${r.label}</option>`).join('')}
          </select>
        </div>

        <div class="row-inline">
          <label>Min/Max-Korridor anzeigen (7T / 4W / 12M)</label>
          <input type="checkbox" id="ed-minmax" ${this._config.show_minmax !== false ? 'checked' : ''} />
        </div>

        <div class="row-inline">
          <label>0 °C Frostlinie anzeigen</label>
          <input type="checkbox" id="ed-frost" ${this._config.show_frost_line !== false ? 'checked' : ''} />
        </div>

        <div class="row">
          <label>Temperatur-Farbschwellen</label>
          <div class="thresholds">
            ${(this._config.color_thresholds || [])
              .map(
                (t, i) => `
              <div class="t-row">
                <input type="color" data-tcolor="${i}" value="${t.color}" />
                <input type="text" data-tlabel="${i}" value="${t.label || ''}" placeholder="Bezeichnung" />
                <input type="number" step="0.5" data-tval="${i}" value="${t.value}" />
                <span>°C</span>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      </div>
    `;

    this.shadowRoot.getElementById('ed-entity').addEventListener('change', (e) => {
      this._config = { ...this._config, entity: e.target.value.trim() };
      this._emitChange();
    });

    this.shadowRoot.getElementById('ed-title').addEventListener('input', (e) => {
      this._config = { ...this._config, title: e.target.value };
      this._emitChange();
    });

    this.shadowRoot.getElementById('ed-range').addEventListener('change', (e) => {
      this._config = { ...this._config, default_range: e.target.value };
      this._emitChange();
    });

    this.shadowRoot.getElementById('ed-minmax').addEventListener('change', (e) => {
      this._config = { ...this._config, show_minmax: e.target.checked };
      this._emitChange();
    });

    this.shadowRoot.getElementById('ed-frost').addEventListener('change', (e) => {
      this._config = { ...this._config, show_frost_line: e.target.checked };
      this._emitChange();
    });

    this.shadowRoot.querySelectorAll('[data-tcolor]').forEach((el) => {
      el.addEventListener('input', (e) => {
        const idx = Number(e.target.getAttribute('data-tcolor'));
        const next = this._config.color_thresholds.map((item, i) =>
          i === idx ? { ...item, color: e.target.value } : item
        );
        this._config = { ...this._config, color_thresholds: next };
        this._emitChange();
      });
    });

    this.shadowRoot.querySelectorAll('[data-tlabel]').forEach((el) => {
      el.addEventListener('input', (e) => {
        const idx = Number(e.target.getAttribute('data-tlabel'));
        const next = this._config.color_thresholds.map((item, i) =>
          i === idx ? { ...item, label: e.target.value } : item
        );
        this._config = { ...this._config, color_thresholds: next };
        this._emitChange();
      });
    });

    this.shadowRoot.querySelectorAll('[data-tval]').forEach((el) => {
      el.addEventListener('change', (e) => {
        const idx = Number(e.target.getAttribute('data-tval'));
        const next = this._config.color_thresholds
          .map((item, i) => (i === idx ? { ...item, value: Number(e.target.value) } : item))
          .sort((a, b) => a.value - b.value);
        this._config = { ...this._config, color_thresholds: next };
        this._emitChange();
        this._render();
      });
    });
  }
}

customElements.define('modern-temp-card', ModernTempCard);
customElements.define('modern-temp-card-editor', ModernTempCardEditor);

window.customCards = window.customCards || [];
window.customCards.push({
  type: 'modern-temp-card',
  name: 'Modern Temperature Chart Card',
  description: 'Moderne Temperatur-Verlaufskarte mit zeitgewichtetem Durchschnitt, KPI-Boxen, Farbverlauf und Min/Max-Korridor.'
});