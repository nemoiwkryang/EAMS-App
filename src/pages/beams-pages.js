/* BetterEAMS Desktop — page polish layer for plan / timetable / grades pages.
 * Injected by src/preload-eams.js into the page's main world.
 * Reuses the BetterEAMS visual language (tokens, pills, cards, tables).
 */
(() => {
  "use strict";
  if (window.top !== window.self) return;

  const APP_VERSION = "1.0.0";

  const PATHS = {
    plan: /\/eams\/myPlanCompl\.action$/i,
    timetable: /\/eams\/courseTableForStd(?:!courseTable)?\.action$/i,
    grades: /\/eams\/teach\/grade\/course\/person!historyCourseGrade\.action$/i,
  };

  const mode = PATHS.plan.test(location.pathname)
    ? "plan"
    : PATHS.timetable.test(location.pathname)
      ? "timetable"
      : PATHS.grades.test(location.pathname)
        ? "grades"
        : "";

  if (!mode) return;

  const clean = (text) =>
    String(text || "")
      .replace(/\u00a0/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  const esc = (text) =>
    String(text == null ? "" : text).replace(/[&<>"']/g, (ch) => {
      switch (ch) {
        case "&":
          return "&amp;";
        case "<":
          return "&lt;";
        case ">":
          return "&gt;";
        case '"':
          return "&quot;";
        default:
          return "&#39;";
      }
    });

  const toNumber = (text) => {
    const m = clean(text).match(/-?\d+(?:\.\d+)?/);
    return m ? Number(m[0]) : 0;
  };

  const debounce = (fn, wait) => {
    let timer = null;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), wait);
    };
  };

  const PAGE_CSS = `
    :root {
      --beams-bg: #ffffff;
      --beams-panel: #f7f8fa;
      --beams-page: #eef2f7;
      --beams-text: #172033;
      --beams-muted: #637083;
      --beams-border: #d8dee8;
      --beams-accent: #0f766e;
      --beams-accent-soft: #d8f3ee;
      --beams-danger: #b42318;
      --beams-warning: #b45309;
      --beams-open: #0f766e;
      --beams-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
    }
    html, body {
      background: var(--beams-page) !important;
      color: var(--beams-text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif !important;
      font-size: 12px;
      line-height: 1.5;
    }
    body {
      margin: 0 !important;
      padding: 0 16px 28px !important;
      min-height: 100vh;
      box-sizing: border-box;
    }
    body * { box-sizing: border-box; }
    a { color: var(--beams-accent); text-decoration: none; }
    a:hover { text-decoration: underline; }
    .beams-muted { color: var(--beams-muted); }
    .beams-mono { font-family: var(--beams-mono); }

    /* ---- shared components ---- */
    .beams-pill {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      border-radius: 999px;
      padding: 1px 8px;
      font-size: 11px;
      line-height: 1.55;
      font-weight: 500;
      white-space: nowrap;
      background: #eef2f7;
      color: #475569;
    }
    .beams-pill.is-ok { background: #dcfce7; color: #047857; }
    .beams-pill.is-warn { background: #fef3c7; color: #92400e; }
    .beams-pill.is-danger { background: #fee2e2; color: #b42318; }
    .beams-pill.is-info { background: #e0f2fe; color: #075985; }
    .beams-pill.is-accent { background: var(--beams-accent-soft); color: var(--beams-accent); }

    .beams-chip {
      display: inline-flex;
      align-items: baseline;
      gap: 4px;
      border: 1px solid var(--beams-border);
      border-radius: 999px;
      padding: 2px 9px;
      background: #fff;
      color: var(--beams-muted);
      font-size: 11px;
      line-height: 1.5;
    }
    .beams-chip b { color: var(--beams-text); font-weight: 600; }

    .beams-hero-title {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .beams-hero-icon {
      width: 32px;
      height: 28px;
      flex: 0 0 auto;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border-radius: 6px;
      background: var(--beams-accent);
      color: #fff;
      font-weight: 700;
      font-size: 12px;
      letter-spacing: 0.2px;
    }
    .beams-hero-title-main { min-width: 0; }
    .beams-hero-title-main strong {
      display: block;
      font-size: 15px;
      line-height: 1.3;
      color: var(--beams-text);
    }
    .beams-hero-title-main span {
      display: block;
      color: var(--beams-muted);
      font-size: 11px;
    }

    .beams-stat {
      border: 1px solid var(--beams-border);
      border-radius: 8px;
      background: #f8fafc;
      padding: 8px 10px;
      min-width: 0;
    }
    .beams-stat-label { color: var(--beams-muted); font-size: 11px; }
    .beams-stat-value {
      font-size: 20px;
      font-weight: 800;
      letter-spacing: -0.3px;
      line-height: 1.25;
      color: var(--beams-text);
    }
    .beams-stat-value small {
      font-size: 11px;
      font-weight: 500;
      color: var(--beams-muted);
      letter-spacing: 0;
    }
    .beams-stat-sub { font-size: 11px; color: var(--beams-muted); margin-top: 2px; }
    .beams-bar {
      height: 5px;
      border-radius: 999px;
      background: #e2e8f0;
      overflow: hidden;
      margin-top: 6px;
    }
    .beams-bar > i {
      display: block;
      height: 100%;
      border-radius: inherit;
      background: var(--beams-accent);
    }

    .beams-search {
      height: 30px;
      min-width: 220px;
      border: 1px solid var(--beams-border);
      border-radius: 6px;
      padding: 0 9px;
      font: inherit;
      color: var(--beams-text);
      background: #fff;
      outline: none;
    }
    .beams-search:focus {
      border-color: var(--beams-accent);
      box-shadow: 0 0 0 2px rgba(15, 118, 110, 0.16);
    }

    .beams-note {
      display: flex;
      align-items: flex-start;
      gap: 7px;
      border: 1px solid var(--beams-border);
      border-radius: 8px;
      background: #fff;
      padding: 8px 10px;
      margin: 8px 0;
      color: var(--beams-muted);
      font-size: 11px;
      line-height: 1.6;
    }
    .beams-note::before {
      content: "说明";
      flex: 0 0 auto;
      border-radius: 999px;
      padding: 0 7px;
      background: var(--beams-accent-soft);
      color: var(--beams-accent);
      font-size: 10px;
      font-weight: 600;
      line-height: 1.65;
    }
    .beams-note font { color: inherit !important; }

    /* ---- EAMS toolbar restyle (plan / timetable) ---- */
    .toolbar {
      display: flex !important;
      align-items: center;
      gap: 10px;
      padding: 9px 12px !important;
      margin: 12px 0 10px !important;
      background: #fff !important;
      border: 1px solid var(--beams-border) !important;
      border-radius: 8px;
      box-shadow: 0 1px 4px rgba(15, 23, 42, 0.06);
      clear: both;
    }
    .toolbar .toolbar-line { display: none !important; }
    .toolbar .toolbar-title {
      display: flex;
      align-items: center;
      gap: 8px;
      flex: 1 1 auto;
      min-width: 0;
    }
    .toolbar .toolbar-title strong {
      font-size: 14px !important;
      color: var(--beams-text);
      font-weight: 700;
      white-space: normal;
    }
    .toolbar .toolbar-icon { display: none !important; }
    .toolbar .toolbar-items {
      display: flex;
      align-items: center;
      gap: 6px;
      flex: 0 0 auto;
    }
    .toolbar .toolbar-item {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      height: 28px;
      padding: 0 10px !important;
      border: 1px solid var(--beams-border);
      border-radius: 6px;
      background: #fff;
      color: var(--beams-text);
      font-size: 12px;
      cursor: pointer;
    }
    .toolbar .toolbar-item:hover {
      border-color: var(--beams-accent);
      color: var(--beams-accent);
      background: var(--beams-accent-soft);
    }
    .toolbar .toolbar-separator { display: none !important; }
    .toolbar .toolbar-msg { display: none !important; }

    /* =====================================================
       PLAN PAGE (myPlanCompl.action)
       ===================================================== */
    body > table.infoTable { display: none !important; }
    .beams-plan-hero {
      background: #fff;
      border: 1px solid var(--beams-border);
      border-radius: 8px;
      padding: 12px 14px;
      margin: 0 0 10px;
      box-shadow: 0 1px 4px rgba(15, 23, 42, 0.06);
    }
    .beams-plan-hero-top {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .beams-plan-hero-meta {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
    }
    .beams-plan-stats {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 8px;
      margin-top: 10px;
    }
    .beams-plan-chips {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-top: 10px;
    }
    .beams-plan-tools {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      background: #fff;
      border: 1px solid var(--beams-border);
      border-radius: 8px;
      padding: 8px 10px;
      margin: 0 0 10px;
      box-shadow: 0 1px 4px rgba(15, 23, 42, 0.04);
    }
    .beams-plan-tools input[type="search"] {
      height: 30px;
      min-width: 220px;
      flex: 1 1 220px;
      border: 1px solid var(--beams-border);
      border-radius: 6px;
      padding: 0 9px;
      font: inherit;
      color: var(--beams-text);
      background: #fff;
      outline: none;
    }
    .beams-plan-tools input[type="search"]:focus {
      border-color: var(--beams-accent);
      box-shadow: 0 0 0 2px rgba(15, 118, 110, 0.16);
    }
    .beams-plan-tools label {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      color: var(--beams-muted);
      font-size: 12px;
      cursor: pointer;
      white-space: nowrap;
    }
    .beams-plan-tools .beams-plan-count {
      margin-left: auto;
      color: var(--beams-muted);
      font-size: 11px;
      white-space: nowrap;
    }

    #chartView { margin-top: 0; }
    .formTable {
      width: 100%;
      border-collapse: separate !important;
      border-spacing: 0 !important;
      background: #fff;
      border: 1px solid var(--beams-border) !important;
      border-color: var(--beams-border) !important;
      border-radius: 8px;
      overflow: visible;
      box-shadow: 0 1px 4px rgba(15, 23, 42, 0.04);
    }
    .formTable td, .formTable th {
      border-color: #edf1f6 !important;
    }
    .formTable tr.beams-plan-head td {
      background: #f8fafc !important;
      color: #475569;
      font-size: 11px;
      font-weight: 600;
      padding: 8px 8px !important;
      border-top: 0 !important;
      border-left: 0 !important;
      border-right: 1px solid #edf1f6 !important;
      border-bottom: 1px solid var(--beams-border) !important;
      white-space: nowrap;
    }
    .formTable tr.beams-plan-head td:first-child { border-top-left-radius: 8px; }
    .formTable tr.beams-plan-head td:last-child { border-top-right-radius: 8px; border-right: 0 !important; }

    .formTable tr.beams-group-row td {
      background: #f7f8fa !important;
      border-top: 1px solid var(--beams-border) !important;
      border-bottom: 1px solid var(--beams-border) !important;
      border-left: 0 !important;
      border-right: 1px solid #edf1f6 !important;
      padding: 9px 8px !important;
      vertical-align: middle;
    }
    .formTable tr.beams-group-row td:last-child { border-right: 0 !important; }
    .formTable tr.beams-group-row td.beams-cred-cell {
      text-align: center !important;
      white-space: nowrap;
    }
    .formTable td.beams-num-cell {
      text-align: center !important;
      font-variant-numeric: tabular-nums;
    }
    .formTable tr.beams-group-row td:first-child {
      text-align: left !important;
      padding-left: 12px !important;
      font-weight: 600;
      color: var(--beams-text);
    }
    .beams-group-title { color: var(--beams-text); }
    .beams-group-note {
      display: block;
      margin-top: 2px;
      color: var(--beams-muted);
      font-weight: 400;
      font-size: 10.5px;
    }
    .beams-cred {
      display: flex;
      align-items: baseline;
      justify-content: center;
      gap: 2px;
      font-size: 13px;
      font-weight: 700;
      color: var(--beams-text);
    }
    .beams-cred span:last-child {
      color: var(--beams-muted);
      font-weight: 500;
      font-size: 11px;
    }
    .beams-group-bar {
      width: 68px;
      height: 4px;
      margin: 5px auto 0;
      border-radius: 999px;
      background: #e2e8f0;
      overflow: hidden;
    }
    .beams-group-bar > i {
      display: block;
      height: 100%;
      border-radius: inherit;
      background: var(--beams-accent);
    }
    .beams-status-pills {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      justify-content: center;
    }
    .formTable tr.beams-group-row td.beams-status-cell {
      text-align: center !important;
    }

    .formTable tr.beams-plan-row td {
      padding: 6px 8px !important;
      border-top: 0 !important;
      border-left: 0 !important;
      border-right: 1px solid #edf1f6 !important;
      border-bottom: 1px solid #edf1f6 !important;
      background: #fff;
    }
    .formTable tr.beams-plan-row td:last-child { border-right: 0 !important; }
    .formTable tr.beams-plan-row:hover td { background: #f0fdfa; }
    .formTable tr.beams-plan-row:last-child td { border-bottom: 0 !important; }
    .formTable tr.beams-plan-row:last-child td:first-child { border-bottom-left-radius: 8px; }
    .formTable tr.beams-plan-row:last-child td:last-child { border-bottom-right-radius: 8px; }
    .formTable td.beams-code-cell {
      font-family: var(--beams-mono);
      font-size: 11px;
      color: #475569;
    }
    .formTable td.beams-name-cell {
      color: var(--beams-text);
      font-weight: 500;
      text-align: left !important;
      padding-left: 10px !important;
    }
    .formTable td.beams-remark-cell {
      text-align: left !important;
      padding-left: 10px !important;
      color: var(--beams-muted);
      font-size: 11px;
      white-space: pre-line;
    }
    .formTable tr.beams-outside-row td {
      padding: 6px 8px !important;
      border-top: 0 !important;
      border-left: 0 !important;
      border-right: 1px solid #edf1f6 !important;
      border-bottom: 1px solid #edf1f6 !important;
      background: #fff;
    }
    .formTable tr.beams-outside-row td:last-child { border-right: 0 !important; }
    .formTable tr.beams-outside-row:hover td { background: #f0fdfa; }
    .formTable tr.beams-outside-row:last-child td { border-bottom: 0 !important; }
    body > h2 {
      text-align: left !important;
      margin: 16px 0 8px !important;
      padding-left: 9px;
      border-left: 3px solid var(--beams-accent);
      font-size: 14px !important;
      font-weight: 700;
      color: var(--beams-text) !important;
    }

    /* =====================================================
       TIMETABLE PAGE (courseTableForStd!courseTable.action)
       ===================================================== */
    .beams-tt-bar {
      background: #fff !important;
      border: 1px solid var(--beams-border) !important;
      border-radius: 8px;
      padding: 7px 10px !important;
      margin: 0 0 10px;
      height: auto !important;
      color: var(--beams-text) !important;
      box-shadow: 0 1px 4px rgba(15, 23, 42, 0.04);
      overflow: visible;
    }
    .beams-tt-bar form {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px 12px;
    }
    .beams-tt-bar form > div {
      float: none !important;
      margin: 0 !important;
      height: auto !important;
      line-height: 1.5 !important;
      display: inline-flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 5px;
    }
    .beams-tt-bar label.title,
    .beams-tt-bar label {
      color: var(--beams-muted) !important;
      font-size: 11px !important;
      font-weight: 500 !important;
    }
    .beams-tt-bar select,
    .beams-tt-bar input.calendar-text {
      height: 30px;
      border: 1px solid var(--beams-border);
      border-radius: 6px;
      background: #fff;
      color: var(--beams-text);
      padding: 0 8px;
      font-size: 12px;
      outline: none;
    }
    .beams-tt-bar select:focus,
    .beams-tt-bar input.calendar-text:focus {
      border-color: var(--beams-accent);
      box-shadow: 0 0 0 2px rgba(15, 118, 110, 0.16);
    }
    .beams-tt-bar input[type="submit"] {
      height: 30px;
      padding: 0 12px;
      border: 1px solid var(--beams-accent);
      border-radius: 6px;
      background: var(--beams-accent);
      color: #fff;
      font-size: 12px;
      cursor: pointer;
    }
    .beams-tt-bar input[type="submit"]:hover { filter: brightness(0.96); }

    table.indexpanel {
      width: 100%;
      background: transparent !important;
      border: 0 !important;
    }
    table.indexpanel td.index_content { padding: 0 !important; }

    #contentDiv > pre {
      margin: 8px 0 !important;
      padding: 5px 9px !important;
      border: 1px dashed var(--beams-border);
      border-radius: 6px;
      background: #f8fafc;
      color: var(--beams-muted);
      font: 11px/1.5 "SFMono-Regular", Menlo, Consolas, monospace;
      white-space: pre-wrap;
    }
    #contentDiv > strong {
      display: flex;
      align-items: center;
      gap: 6px;
      margin: 14px 0 6px !important;
      padding-left: 9px;
      border-left: 3px solid var(--beams-accent);
      font-size: 13px !important;
      font-weight: 700;
      color: var(--beams-text);
    }
    #contentDiv > br { display: none; }

    #manualArrangeCourseTable {
      width: 100% !important;
      table-layout: fixed;
      border-collapse: separate !important;
      border-spacing: 0 !important;
      background: #fff;
      border: 1px solid var(--beams-border) !important;
      border-color: var(--beams-border) !important;
      border-radius: 8px;
      overflow: hidden;
      box-shadow: 0 1px 4px rgba(15, 23, 42, 0.04);
    }
    #manualArrangeCourseTable thead th {
      background: #f8fafc !important;
      color: #475569 !important;
      font-size: 12px !important;
      font-weight: 600;
      padding: 8px 4px !important;
      border-top: 0 !important;
      border-left: 0 !important;
      border-right: 1px solid #edf1f6 !important;
      border-bottom: 1px solid var(--beams-border) !important;
      text-align: center;
    }
    #manualArrangeCourseTable thead th font { font-size: 12px !important; }
    #manualArrangeCourseTable thead th:first-child {
      width: 96px;
      color: var(--beams-muted) !important;
      font-size: 11px !important;
      border-right: 1px solid var(--beams-border);
    }
    #manualArrangeCourseTable thead th:last-child { border-right: 0; }
    #manualArrangeCourseTable tbody td {
      height: 46px;
      padding: 3px !important;
      vertical-align: top;
      border-top: 0 !important;
      border-left: 0 !important;
      border-right: 1px solid #edf1f6 !important;
      border-bottom: 1px solid #edf1f6 !important;
      background: #fff !important;
    }
    #manualArrangeCourseTable tbody td:last-child { border-right: 0 !important; }
    #manualArrangeCourseTable tbody tr:last-child td { border-bottom: 0 !important; }
    #manualArrangeCourseTable td.beams-period-cell {
      background: #f8fafc !important;
      vertical-align: middle !important;
      text-align: center;
      padding: 4px 2px !important;
    }
    .beams-period-name {
      display: block;
      font-size: 11px;
      font-weight: 600;
      color: #475569;
      line-height: 1.35;
    }
    .beams-period-time {
      display: block;
      margin-top: 2px;
      font-size: 10px;
      color: var(--beams-muted);
      line-height: 1.3;
    }
    #manualArrangeCourseTable td.infoTitle {
      padding: 3px !important;
      background: #fff !important;
      cursor: default;
    }
    .beams-tt-cards {
      display: flex;
      flex-direction: column;
      gap: 3px;
      height: 100%;
    }
    .beams-tt-card {
      flex: 1 1 auto;
      min-height: 0;
      display: flex;
      flex-direction: column;
      gap: 1px;
      padding: 4px 6px;
      border-left: 3px solid var(--tt-border, #0284c7);
      border-radius: 6px;
      background: var(--tt-bg, #e0f2fe);
      color: var(--tt-text, #075985);
      box-shadow: 0 1px 3px rgba(15, 23, 42, 0.06);
      overflow: hidden;
    }
    .beams-tt-card-title {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 4px;
    }
    .beams-tt-card-title strong {
      font-size: 11.5px;
      font-weight: 600;
      line-height: 1.3;
      overflow-wrap: anywhere;
    }
    .beams-tt-code {
      font-family: var(--beams-mono);
      font-size: 9.5px;
      opacity: 0.82;
    }
    .beams-tt-meta {
      font-size: 10px;
      line-height: 1.35;
      opacity: 0.88;
      overflow-wrap: anywhere;
    }
    .beams-tt-conflict .beams-tt-card {
      box-shadow: inset 0 0 0 1px #f2b8b5, 0 1px 3px rgba(15, 23, 42, 0.06);
    }
    .beams-tt-conflict-badge {
      align-self: flex-start;
      margin-top: 1px;
      border-radius: 999px;
      padding: 0 5px;
      background: #fee2e2;
      color: #b42318;
      font-size: 9px;
      font-weight: 600;
      line-height: 1.5;
    }

    #contentDiv table.gridtable:not(#manualArrangeCourseTable) {
      width: 100%;
      table-layout: auto !important;
      border-collapse: separate !important;
      border-spacing: 0 !important;
      background: #fff;
      border: 1px solid var(--beams-border) !important;
      border-color: var(--beams-border) !important;
      border-radius: 8px;
      overflow: hidden;
      margin: 0 0 8px;
      font-size: 12px;
      box-shadow: 0 1px 4px rgba(15, 23, 42, 0.04);
    }
    #contentDiv table.gridtable:not(#manualArrangeCourseTable) th {
      background: #f8fafc !important;
      color: #475569;
      font-size: 11px;
      font-weight: 600;
      padding: 7px 8px !important;
      border-top: 0 !important;
      border-left: 0 !important;
      border-right: 1px solid #edf1f6 !important;
      border-bottom: 1px solid var(--beams-border) !important;
      text-align: left;
      white-space: nowrap;
    }
    #contentDiv table.gridtable:not(#manualArrangeCourseTable) th[width] { width: auto !important; }
    #contentDiv table.gridtable:not(#manualArrangeCourseTable) td[width] { width: auto !important; }
    #contentDiv table.gridtable:not(#manualArrangeCourseTable) th:last-child { border-right: 0 !important; }
    #contentDiv table.gridtable:not(#manualArrangeCourseTable) td {
      padding: 6px 8px !important;
      border-top: 0 !important;
      border-left: 0 !important;
      border-right: 1px solid #f1f4f8 !important;
      border-bottom: 1px solid #edf1f6 !important;
      vertical-align: middle;
      color: var(--beams-text);
      text-align: left;
    }
    #contentDiv table.gridtable:not(#manualArrangeCourseTable) td.beams-col-center,
    #contentDiv table.gridtable:not(#manualArrangeCourseTable) th.beams-col-center {
      text-align: center;
    }
    #contentDiv table.gridtable:not(#manualArrangeCourseTable) td:last-child { border-right: 0 !important; }
    #contentDiv table.gridtable:not(#manualArrangeCourseTable) tr:last-child td { border-bottom: 0 !important; }
    #contentDiv table.gridtable:not(#manualArrangeCourseTable) tbody tr:nth-child(even) td { background: #fafbfd; }
    #contentDiv table.gridtable:not(#manualArrangeCourseTable) tbody tr:hover td { background: #f0fdfa; }
    #contentDiv table.gridtable:not(#manualArrangeCourseTable) a { color: var(--beams-accent); }

    /* =====================================================
       GRADES PAGE (historyCourseGrade.action)
       ===================================================== */
    .ajax_container:empty { display: none !important; }
    .ajax_container.beams-section-title {
      display: flex !important;
      align-items: center;
      gap: 7px;
      margin: 16px 0 8px !important;
      padding-left: 9px;
      border-left: 3px solid var(--beams-accent);
      font-size: 14px !important;
      font-weight: 700;
      color: var(--beams-text);
      text-align: left !important;
    }
    .beams-count-badge {
      border-radius: 999px;
      padding: 1px 8px;
      background: var(--beams-accent-soft);
      color: var(--beams-accent);
      font-size: 11px;
      font-weight: 600;
    }
    .beams-grades-hero {
      background: #fff;
      border: 1px solid var(--beams-border);
      border-radius: 8px;
      padding: 12px 14px;
      margin: 12px 0 10px;
      box-shadow: 0 1px 4px rgba(15, 23, 42, 0.06);
    }
    .beams-grades-hero-top {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .beams-grades-hero-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    .beams-grades-stats {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
      gap: 8px;
      margin-top: 10px;
    }

    body > table.gridtable {
      width: 100%;
      border-collapse: separate !important;
      border-spacing: 0 !important;
      background: #fff;
      border: 1px solid var(--beams-border);
      border-radius: 8px;
      overflow: hidden;
      box-shadow: 0 1px 4px rgba(15, 23, 42, 0.04);
    }
    table.beams-grades-summary th {
      background: #f8fafc !important;
      color: #475569;
      font-size: 11px;
      font-weight: 600;
      padding: 7px 10px !important;
      border-top: 0 !important;
      border-left: 0 !important;
      border-right: 1px solid #edf1f6 !important;
      border-bottom: 1px solid var(--beams-border) !important;
      text-align: center;
    }
    table.beams-grades-summary th:last-child { border-right: 0 !important; }
    table.beams-grades-summary td {
      padding: 6px 10px !important;
      border-top: 0 !important;
      border-left: 0 !important;
      border-right: 1px solid #edf1f6 !important;
      border-bottom: 1px solid #edf1f6 !important;
      text-align: center;
      color: var(--beams-text);
    }
    table.beams-grades-summary td:last-child { border-right: 0 !important; }
    table.beams-grades-summary tr.beams-year-row td {
      background: #f7f8fa !important;
      text-align: left !important;
      padding: 8px 10px !important;
      color: var(--beams-text);
      font-weight: 600;
    }
    .beams-year-title { margin-right: 8px; }
    .beams-year-chips {
      display: inline-flex;
      flex-wrap: wrap;
      gap: 5px;
      vertical-align: middle;
    }
    table.beams-grades-summary tr.beams-total-row th {
      background: var(--beams-accent-soft) !important;
      color: var(--beams-accent) !important;
      font-weight: 700;
      padding: 7px 10px !important;
      text-align: center;
      border-top: 1px solid #b7e4dd;
    }
    table.beams-grades-summary tr.beams-total-row th:first-child { text-align: left; }
    table.beams-grades-summary tr.beams-stat-time-row th {
      background: #fff !important;
      color: var(--beams-muted) !important;
      font-weight: 400;
      font-size: 10px;
      text-align: right;
      padding: 5px 10px !important;
      border-bottom: 0;
    }

    .beams-grades-table {
      width: 100%;
      border-collapse: separate !important;
      border-spacing: 0 !important;
      background: #fff;
      border: 1px solid var(--beams-border);
      border-radius: 8px;
      overflow: visible;
      font-size: 12px;
      box-shadow: 0 1px 4px rgba(15, 23, 42, 0.04);
    }
    .beams-grades-table thead {
      position: sticky;
      top: 0;
      z-index: 5;
    }
    .beams-grades-table thead tr.beams-filter-row th {
      background: #fff !important;
      padding: 5px 5px !important;
      border-top: 0 !important;
      border-left: 0 !important;
      border-right: 1px solid #f1f4f8 !important;
      border-bottom: 1px solid #edf1f6 !important;
    }
    .beams-grades-table thead tr.beams-filter-row th:last-child { border-right: 0 !important; }
    .beams-filter-row input {
      width: 100%;
      height: 26px;
      border: 1px solid var(--beams-border);
      border-radius: 6px;
      padding: 0 6px;
      font-size: 11px;
      color: var(--beams-text);
      background: #fff;
      outline: none;
    }
    .beams-filter-row input:focus {
      border-color: var(--beams-accent);
      box-shadow: 0 0 0 2px rgba(15, 118, 110, 0.14);
    }
    .beams-grades-table thead tr.beams-label-row th {
      background: #f8fafc !important;
      color: #475569;
      font-size: 11px;
      font-weight: 600;
      padding: 7px 8px !important;
      border-top: 0 !important;
      border-left: 0 !important;
      border-right: 1px solid #edf1f6 !important;
      border-bottom: 1px solid var(--beams-border) !important;
      white-space: nowrap;
      cursor: pointer;
    }
    .beams-grades-table thead tr.beams-label-row th:last-child { border-right: 0 !important; }
    .beams-grades-table thead tr.beams-label-row th:hover {
      color: var(--beams-accent);
      background: #f0fdfa !important;
    }
    .beams-grades-table tbody td {
      padding: 7px 8px !important;
      border-top: 0 !important;
      border-left: 0 !important;
      border-right: 1px solid #f1f4f8 !important;
      border-bottom: 1px solid #edf1f6 !important;
      vertical-align: middle;
      color: var(--beams-text);
    }
    .beams-grades-table tbody td:last-child { border-right: 0 !important; }
    .beams-grades-table tbody tr:last-child td { border-bottom: 0; }
    .beams-grades-table tbody tr:nth-child(even) td { background: #fafbfd; }
    .beams-grades-table tbody tr:hover td { background: #f0fdfa; }
    .beams-cell-year { color: var(--beams-muted); font-size: 11px; white-space: nowrap; }
    .beams-cell-mono {
      font-family: var(--beams-mono);
      font-size: 11px;
      color: var(--beams-muted);
      white-space: nowrap;
    }
    .beams-cell-name { font-weight: 600; color: var(--beams-text); }
    .beams-cell-credit { text-align: center; font-weight: 700; }
    .beams-cell-gp { text-align: center; }
    .beams-cell-time { font-size: 10.5px; color: var(--beams-muted); white-space: nowrap; }
    .beams-gpa { color: var(--beams-accent); font-weight: 700; }

    .beams-grade-chip {
      display: inline-flex;
      align-items: baseline;
      justify-content: center;
      min-width: 40px;
      border-radius: 999px;
      padding: 2px 8px;
      font-size: 12px;
      font-weight: 700;
      line-height: 1.4;
      white-space: nowrap;
    }
    .beams-grade-chip small {
      margin-left: 2px;
      font-size: 9.5px;
      font-weight: 500;
      opacity: 0.8;
    }
    .is-grade-a { background: #dcfce7; color: #047857; }
    .is-grade-b { background: #e0f2fe; color: #075985; }
    .is-grade-c { background: #fef3c7; color: #92400e; }
    .is-grade-d { background: #fee2e2; color: #b42318; }
    .is-grade-p { background: #eef2f7; color: #475569; }

    .beams-tag {
      display: inline-flex;
      align-items: center;
      border-radius: 999px;
      padding: 1px 7px;
      font-size: 11px;
      line-height: 1.5;
      background: #eef2f7;
      color: #475569;
      white-space: nowrap;
      font-weight: 500;
    }
    .beams-tag.is-stage { background: #fef3c7; color: #92400e; }

    @media print {
      html, body { background: #fff !important; padding: 0 !important; }
      .toolbar, .beams-plan-hero, .beams-plan-tools, .beams-grades-hero, .beams-note { display: none !important; }
      body > table.infoTable { display: table !important; }
    }
  `;

  function boot() {
    if (document.documentElement.dataset.beamsPages) return;
    document.documentElement.dataset.beamsPages = APP_VERSION;

    const style = document.createElement("style");
    style.id = "beams-pages-style";
    style.textContent = PAGE_CSS;
    (document.head || document.documentElement).appendChild(style);

    if (mode === "plan") {
      document.title = "培养方案 - EAMS";
      enhancePlan();
    } else if (mode === "timetable") {
      document.title = "我的课表 - EAMS";
      initTimetable();
    } else if (mode === "grades") {
      document.title = "成绩查询 - EAMS";
      enhanceGrades();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }

  /* =====================================================================
   * PLAN PAGE
   * ===================================================================== */
  function enhancePlan() {
    const infoTable = document.querySelector("body > table.infoTable") || document.querySelector("table.infoTable");
    if (!infoTable) return;

    const kv = {};
    Array.from(infoTable.querySelectorAll("tr")).forEach((tr) => {
      const cells = Array.from(tr.children);
      for (let i = 0; i + 1 < cells.length; i += 2) {
        const label = clean(cells[i].textContent).replace(/[:：]\s*$/, "");
        const value = clean(cells[i + 1].textContent);
        if (label) kv[label] = value;
      }
    });

    const creditRaw = kv["要求学分/完成学分/实修学分"] || kv["要求学分/完成学分/实修学分"] || "";
    const creditParts = creditRaw.split("/").map((part) => clean(part));
    const requiredCredits = toNumber(creditParts[0]);
    const completedCredits = toNumber(creditParts[1]);
    const actualCredits = toNumber(creditParts[2] ?? creditParts[1]);
    const gpa = clean(kv["GPA"] || "--");
    const auditText = clean(kv["审核结果"] || "");
    const auditTime = clean(kv["审核时间"] || "");
    const major = clean(kv["专业/专业方向"] || "");
    const department = clean(kv["院系"] || "");
    const gradeYear = clean(kv["年级"] || "");
    const pct = requiredCredits > 0 ? Math.min(100, Math.round((completedCredits / requiredCredits) * 100)) : 0;
    const auditPass = auditText && !/未通过|不通过|预审/.test(auditText) && /通过/.test(auditText);
    const auditClass = auditPass ? "is-ok" : auditText ? "is-warn" : "is-neutral";

    const chips = [
      ["学号", kv["学号"]],
      ["姓名", kv["姓名"]],
      ["院系", department],
      ["专业", major],
      ["学历层次", kv["学历层次"]],
      ["学生类别", kv["学生类别"]],
      ["年级", gradeYear],
      ["审核时间", auditTime],
      ["选择方向", kv["选择方向"]],
    ].filter(([, value]) => value);

    const hero = document.createElement("section");
    hero.className = "beams-plan-hero";
    hero.innerHTML = `
      <div class="beams-plan-hero-top">
        <div class="beams-hero-title">
          <div class="beams-hero-icon" aria-hidden="true">BE</div>
          <div class="beams-hero-title-main">
            <strong>培养方案完成情况</strong>
            <span>${esc([department, major, gradeYear ? gradeYear + "级" : ""].filter(Boolean).join(" · ") || "上海科技大学教务系统")}</span>
          </div>
        </div>
        <div class="beams-plan-hero-meta">
          ${auditText ? `<span class="beams-pill ${auditClass}">${esc(auditText)}</span>` : ""}
          ${kv["备注"] ? `<span class="beams-chip">${esc(kv["备注"])}</span>` : ""}
        </div>
      </div>
      <div class="beams-plan-stats">
        <div class="beams-stat">
          <div class="beams-stat-label">学分完成进度</div>
          <div class="beams-stat-value">${esc(completedCredits)}<small> / ${esc(requiredCredits)} 学分</small></div>
          <div class="beams-bar"><i style="width:${pct}%"></i></div>
          <div class="beams-stat-sub">完成 ${pct}% · 实修 ${esc(actualCredits)} 学分</div>
        </div>
        <div class="beams-stat">
          <div class="beams-stat-label">要求学分</div>
          <div class="beams-stat-value">${esc(requiredCredits)}</div>
          <div class="beams-stat-sub">培养方案规定总学分</div>
        </div>
        <div class="beams-stat">
          <div class="beams-stat-label">完成学分</div>
          <div class="beams-stat-value">${esc(completedCredits)}</div>
          <div class="beams-stat-sub">已计入培养方案学分</div>
        </div>
        <div class="beams-stat">
          <div class="beams-stat-label">平均绩点 GPA</div>
          <div class="beams-stat-value">${esc(gpa)}</div>
          <div class="beams-stat-sub">累计平均绩点</div>
        </div>
      </div>
      ${chips.length ? `<div class="beams-plan-chips">${chips.map(([label, value]) => `<span class="beams-chip">${esc(label)} <b>${esc(value)}</b></span>`).join("")}</div>` : ""}
    `;
    infoTable.parentNode.insertBefore(hero, infoTable);

    const tools = document.createElement("section");
    tools.className = "beams-plan-tools";
    tools.innerHTML = `
      <input type="search" id="beams-plan-search" placeholder="搜索课程名称、课程序号、课程代码、备注..." autocomplete="off">
      <label><input type="checkbox" id="beams-plan-only-missing"> 只看未完成</label>
      <span class="beams-plan-count" id="beams-plan-count"></span>
    `;
    hero.parentNode.insertBefore(tools, hero.nextSibling);

    const mainTable = document.querySelector("#chartView table.formTable");
    if (mainTable) enhancePlanMainTable(mainTable);
    Array.from(document.querySelectorAll("table.formTable")).forEach((table) => {
      if (table !== mainTable) enhancePlanOutsideTable(table);
    });

    const courseRows = Array.from(document.querySelectorAll(".beams-plan-row"));
    const groupRows = Array.from(document.querySelectorAll(".beams-group-row"));
    const searchInput = document.getElementById("beams-plan-search");
    const onlyMissing = document.getElementById("beams-plan-only-missing");
    const countNode = document.getElementById("beams-plan-count");

    courseRows.forEach((row) => {
      row.dataset.beamsSearch = clean(row.textContent).toLowerCase();
    });

    function applyPlanFilter() {
      const query = clean(searchInput.value).toLowerCase();
      const missingOnly = onlyMissing.checked;
      const active = Boolean(query) || missingOnly;
      let shown = 0;
      courseRows.forEach((row) => {
        const isMissing = row.dataset.passed !== "1";
        const match = (!query || (row.dataset.beamsSearch || "").includes(query)) && (!missingOnly || isMissing);
        row.style.display = match ? "" : "none";
        if (match) shown += 1;
      });
      groupRows.forEach((group) => {
        if (!active) {
          group.style.display = "";
          return;
        }
        const groupId = group.dataset.groupId;
        const hasVisible = courseRows.some(
          (row) => row.dataset.groupId === groupId && row.style.display !== "none"
        );
        const selfMatch = Boolean(query) && clean(group.textContent).toLowerCase().includes(query);
        group.style.display = hasVisible || selfMatch ? "" : "none";
      });
      if (countNode) {
        countNode.textContent = active
          ? `显示 ${shown} / ${courseRows.length} 门课程`
          : `共 ${courseRows.length} 门课程`;
      }
    }
    if (countNode) countNode.textContent = `共 ${courseRows.length} 门课程`;
    searchInput.addEventListener("input", applyPlanFilter);
    onlyMissing.addEventListener("change", applyPlanFilter);
  }

  function renderPlanStatus(statusText) {
    const text = clean(statusText);
    if (!text) return "";
    const pills = [];
    if (/^是$/.test(text)) {
      pills.push('<span class="beams-pill is-ok">已通过</span>');
      return `<div class="beams-status-pills">${pills.join("")}</div>`;
    }
    const re = /缺\s*\d+(?:\.\d+)?(?:\s*[分门])?|审核标准课组要求|是|[^\s]+/g;
    const parts = text.match(re) || [];
    parts.forEach((part) => {
      if (/^缺\s*\d/.test(part)) {
        pills.push(`<span class="beams-pill is-warn">${esc(part)}</span>`);
      } else if (/^是$/.test(part)) {
        pills.push('<span class="beams-pill is-ok">已通过</span>');
      } else {
        pills.push(`<span class="beams-pill">${esc(part)}</span>`);
      }
    });
    return `<div class="beams-status-pills">${pills.join("")}</div>`;
  }

  function enhancePlanMainTable(table) {
    let groupId = 0;
    const rows = Array.from(table.querySelectorAll("tr"));
    rows.forEach((tr) => {
      const cells = Array.from(tr.children);
      const text = clean(tr.textContent);
      if (tr.classList.contains("darkColumn")) {
        tr.classList.add("beams-group-row");
        groupId += 1;
        tr.dataset.groupId = String(groupId);
        // title cell: separate note (all children spans) from main title
        const titleTd = cells[0];
        if (titleTd) {
          const noteNode = titleTd.querySelector("span");
          // avoid double processing
          if (!titleTd.classList.contains("beams-group-title-cell")) {
            titleTd.classList.add("beams-group-title-cell");
            const noteText = noteNode ? clean(noteNode.textContent) : "";
            let mainText = clean(titleTd.textContent);
            if (noteText && mainText.endsWith(noteText)) {
              mainText = clean(mainText.slice(0, mainText.length - noteText.length));
            }
            titleTd.innerHTML =
              `<span class="beams-group-title">${esc(mainText)}</span>` +
              (noteText ? `<span class="beams-group-note">${esc(noteText)}</span>` : "");
          }
        }
        if (cells.length >= 6) {
          const required = toNumber(cells[1].textContent);
          const completed = toNumber(cells[2].textContent);
          const pct = required > 0 ? Math.min(100, Math.round((completed / required) * 100)) : completed > 0 ? 100 : 0;
          cells[1].classList.add("beams-num-cell");
          cells[2].classList.add("beams-cred-cell");
          cells[3].classList.add("beams-num-cell");
          if (!cells[2].dataset.beamsDone) {
            cells[2].dataset.beamsDone = "1";
            cells[2].innerHTML = `<div class="beams-cred"><span>${esc(completed)}</span></div><div class="beams-group-bar" title="${esc(completed)} / ${esc(required)} 学分"><i style="width:${pct}%"></i></div>`;
          }
          const groupStatusCell = cells[5];
          if (groupStatusCell && !groupStatusCell.dataset.beamsStatus) {
            groupStatusCell.dataset.beamsStatus = "1";
            groupStatusCell.classList.add("beams-status-cell");
            groupStatusCell.innerHTML = renderPlanStatus(groupStatusCell.textContent);
          }
        }
        if (cells[6]) cells[6].classList.add("beams-remark-cell");
        return;
      }
      if (/^\d+$/.test(clean(cells[0] ? cells[0].textContent : "")) && cells.length >= 9) {
        tr.classList.add("beams-plan-row");
        tr.dataset.groupId = String(groupId);
        cells[1] && cells[1].classList.add("beams-code-cell");
        cells[2] && cells[2].classList.add("beams-name-cell");
        [0, 3, 4, 5].forEach((idx) => cells[idx] && cells[idx].classList.add("beams-num-cell"));
        const gradeText = clean(cells[6] ? cells[6].textContent : "");
        if (cells[6]) {
          cells[6].innerHTML =
            gradeText && gradeText !== "--"
              ? `<span class="beams-pill is-accent">${esc(gradeText)}</span>`
              : '<span class="beams-muted">--</span>';
        }
        const passedText = clean(cells[7] ? cells[7].textContent : "");
        const passed = /^是/.test(passedText);
        tr.dataset.passed = passed ? "1" : "0";
        if (cells[7]) {
          cells[7].innerHTML = passed
            ? '<span class="beams-pill is-ok">是</span>'
            : `<span class="beams-pill is-danger">${esc(passedText || "否")}</span>`;
        }
        if (cells[8]) cells[8].classList.add("beams-remark-cell");
        return;
      }
      if (/序号|课程序号|课程名称/.test(text) && /要求学分|完成学分/.test(text)) {
        tr.classList.add("beams-plan-head");
      }
    });
  }

  function enhancePlanOutsideTable(table) {
    const rows = Array.from(table.querySelectorAll("tr"));
    rows.forEach((tr) => {
      const cells = Array.from(tr.children);
      const text = clean(tr.textContent);
      if (/课程序号|课程代码|课程名称/.test(text) && /课程类别|学期/.test(text)) {
        tr.classList.add("beams-plan-head");
        return;
      }
      if (cells.length >= 7 && clean(cells[0].textContent)) {
        tr.classList.add("beams-outside-row");
        cells[1] && cells[1].classList.add("beams-code-cell");
        cells[2] && cells[2].classList.add("beams-name-cell");
        const gradeText = clean(cells[4].textContent);
        if (cells[4]) {
          cells[4].innerHTML = gradeText
            ? `<span class="beams-pill is-accent">${esc(gradeText)}</span>`
            : "";
        }
        const category = clean(cells[5].textContent);
        if (cells[5]) {
          cells[5].innerHTML = category
            ? `<span class="beams-tag${/阶段/.test(category) ? " is-stage" : ""}">${esc(category)}</span>`
            : "";
        }
        if (cells[6]) cells[6].classList.add("beams-muted");
      }
    });
  }

  /* =====================================================================
   * TIMETABLE PAGE
   * ===================================================================== */
  const TT_PALETTE = [
    { bg: "#e0f2fe", border: "#0284c7", text: "#075985" },
    { bg: "#dcfce7", border: "#059669", text: "#047857" },
    { bg: "#fef3c7", border: "#d97706", text: "#92400e" },
    { bg: "#ede9fe", border: "#7c3aed", text: "#5b21b6" },
    { bg: "#fce7f3", border: "#db2777", text: "#9d174d" },
    { bg: "#ccfbf1", border: "#0d9488", text: "#115e59" },
    { bg: "#ffedd5", border: "#ea580c", text: "#9a3412" },
  ];

  function paletteFor(key) {
    let hash = 0;
    const text = String(key || "");
    for (let i = 0; i < text.length; i += 1) {
      hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
    }
    return TT_PALETTE[hash % TT_PALETTE.length];
  }

  function parseActivities(rawHtml) {
    const lines = String(rawHtml || "")
      .split(/<br\s*\/?>/i)
      .map((line) => clean(line.replace(/<[^>]+>/g, "")))
      .filter(Boolean);
    const activities = [];
    let current = null;
    lines.forEach((line) => {
      const weekMatch = line.match(/^[（(](.+)[)）]$/);
      if (weekMatch && current) {
        const inner = weekMatch[1];
        const comma = inner.indexOf(",");
        const weeks = (comma >= 0 ? inner.slice(0, comma) : inner).trim();
        const room = comma >= 0 ? inner.slice(comma + 1).trim() : "";
        current.weeks = weeks;
        current.room = room;
        return;
      }
      let name = line;
      let code = "";
      let teacher = "";
      const full = line.match(/^(.*?)\s*[（(]([^()（）]+)[)）]\s*[（(]([^()（）]+)[)）]\s*$/);
      if (full) {
        name = full[1].trim();
        code = full[2].trim();
        teacher = full[3].trim();
      } else {
        const partial = line.match(/^(.*?)\s*[（(]([^()（）]+)[)）]\s*$/);
        if (partial) {
          name = partial[1].trim();
          code = partial[2].trim();
        }
      }
      current = { name, code, teacher, weeks: "", room: "" };
      activities.push(current);
    });
    return activities;
  }

  function initTimetable() {
    const form = document.getElementById("courseTableForm");
    if (form && form.parentElement) {
      form.parentElement.classList.add("beams-tt-bar");
    }
    enhanceTimetable();
    const content = document.getElementById("contentDiv");
    if (content) {
      const observer = new MutationObserver(
        debounce(() => {
          enhanceTimetable();
        }, 60)
      );
      observer.observe(content, { childList: true, subtree: true });
    }
    window.addEventListener("load", () => enhanceTimetable());
  }

  let ttEnhancing = false;

  function enhanceTimetable() {
    if (ttEnhancing) return;
    ttEnhancing = true;
    try {
      if (!document.title || !document.title.includes("我的课表")) document.title = "我的课表 - EAMS";
      const content = document.getElementById("contentDiv");
      if (!content) return;
      const table = document.getElementById("manualArrangeCourseTable");
      if (table) enhanceTimetableTable(table);
      content.querySelectorAll("table.gridtable:not(#manualArrangeCourseTable)").forEach((grid) => {
        if (!grid.classList.contains("beams-grid")) grid.classList.add("beams-grid");
        markCenteredColumns(grid);
      });
    } finally {
      ttEnhancing = false;
    }
  }

  function markCenteredColumns(grid) {
    if (!grid || grid.dataset.beamsCols) return;
    grid.dataset.beamsCols = "1";
    const headCells = Array.from(grid.querySelectorAll("thead th"));
    const centered = new Set();
    headCells.forEach((th, idx) => {
      const title = clean(th.textContent);
      if (/^(序号|学分|门数|获得学分数|平均绩点|绩点|学期)$/.test(title)) centered.add(idx + 1);
    });
    if (!centered.size) return;
    grid.querySelectorAll("tr").forEach((tr) => {
      Array.from(tr.children).forEach((cell, idx) => {
        if (centered.has(idx + 1)) cell.classList.add("beams-col-center");
      });
    });
  }

  function enhanceTimetableTable(table) {
    Array.from(table.querySelectorAll("tbody tr")).forEach((tr) => {
      const firstTd = tr.children[0];
      if (!firstTd || firstTd.tagName !== "TD") return;
      if (firstTd.classList.contains("beams-period-cell")) return;
      firstTd.classList.add("beams-period-cell");
      firstTd.removeAttribute("bgcolor");
      const raw = clean(firstTd.textContent);
      const match = raw.match(/^(第.+?节)\s*(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/);
      if (match) {
        firstTd.innerHTML =
          `<span class="beams-period-name">${esc(match[1])}</span>` +
          `<span class="beams-period-time">${esc(match[2])}–${esc(match[3])}</span>`;
      } else {
        firstTd.innerHTML = `<span class="beams-period-name">${esc(raw)}</span>`;
      }
      firstTd.removeAttribute("style");
    });

    Array.from(table.querySelectorAll("td.infoTitle")).forEach((td) => {
      if (td.dataset.beamsCard === "1" && td.querySelector(".beams-tt-cards")) return;
      const rawHtml = td.dataset.beamsRaw || td.innerHTML;
      td.dataset.beamsRaw = rawHtml;
      const bg = String(td.style.backgroundColor || "").toLowerCase().replace(/\s+/g, "");
      const conflict = td.dataset.beamsConflict === "1" || bg === "red" || bg === "rgb(255,0,0)";
      if (conflict) td.dataset.beamsConflict = "1";
      const activities = parseActivities(rawHtml);
      if (!activities.length) return;
      const cards = activities
        .map((activity) => {
          const palette = paletteFor(activity.code || activity.name);
          const metaParts = [];
          if (activity.weeks) metaParts.push(esc(activity.weeks));
          if (activity.room) metaParts.push(esc(activity.room));
          return `
            <div class="beams-tt-card" style="--tt-bg:${palette.bg};--tt-border:${palette.border};--tt-text:${palette.text}">
              <div class="beams-tt-card-title">
                <strong>${esc(activity.name)}</strong>
                ${activity.code ? `<span class="beams-tt-code">${esc(activity.code)}</span>` : ""}
              </div>
              ${activity.teacher ? `<div class="beams-tt-meta">${esc(activity.teacher)}</div>` : ""}
              ${metaParts.length ? `<div class="beams-tt-meta">${metaParts.join(" · ")}</div>` : ""}
              ${conflict ? '<span class="beams-tt-conflict-badge">时间冲突</span>' : ""}
            </div>
          `;
        })
        .join("");
      td.innerHTML = `<div class="beams-tt-cards">${cards}</div>`;
      td.dataset.beamsCard = "1";
      td.classList.add("beams-tt-filled");
      if (conflict) td.classList.add("beams-tt-conflict");
      td.style.backgroundColor = "";
    });
  }

  /* =====================================================================
   * GRADES PAGE
   * ===================================================================== */
  function renderGradeChip(text) {
    const raw = clean(text);
    if (!raw) return '<span class="beams-muted">—</span>';
    let base = raw;
    let detail = "";
    const match = raw.match(/^([A-Za-z]+(?:\+|-)?)\s*[（(]([^)）]+)[)）]$/);
    if (match) {
      base = match[1].toUpperCase();
      detail = match[2];
    }
    const upper = base.toUpperCase();
    let cls = "is-grade-p";
    if (/^A/.test(upper)) cls = "is-grade-a";
    else if (/^B/.test(upper)) cls = "is-grade-b";
    else if (/^C/.test(upper)) cls = "is-grade-c";
    else if (/^[DF]/.test(upper)) cls = "is-grade-d";
    else if (/^P/.test(upper)) cls = "is-grade-p";
    const label = detail ? `${esc(base)}<small>${esc(detail)}</small>` : esc(base);
    return `<span class="beams-grade-chip ${cls}">${label}</span>`;
  }

  function wrapGradeNotes() {
    Array.from(document.querySelectorAll("font")).forEach((font) => {
      const color = String(font.getAttribute("color") || "").toLowerCase();
      if (color !== "red") return;
      const text = clean(font.textContent);
      if (text.startsWith("★")) {
        const note = document.createElement("div");
        note.className = "beams-note";
        font.parentNode.insertBefore(note, font);
        const rest = text.replace(/^★[：:]\s*/, "");
        font.textContent = "标记「阶段」的课程：" + rest;
        note.appendChild(font);
        while (note.nextSibling && note.nextSibling.nodeType === Node.TEXT_NODE) {
          note.appendChild(note.nextSibling);
        }
      } else if (text.startsWith("*")) {
        const note = document.createElement("div");
        note.className = "beams-note";
        note.innerHTML = `<span>${esc(text)}</span>`;
        font.parentNode.replaceChild(note, font);
      }
    });
  }

  function enhanceGrades() {
    const summaryTable = document.querySelector("body > table.gridtable");
    const gradeTable =
      document.querySelector("#stdGradeForm table.gridtable") ||
      Array.from(document.querySelectorAll("table.gridtable")).find((t) => t !== summaryTable) ||
      null;

    if (summaryTable) summaryTable.classList.add("beams-grades-summary");

    // parse summary stats
    let totalCount = "--";
    let totalCredits = "--";
    let totalGpa = "--";
    const summaryRows = summaryTable ? Array.from(summaryTable.querySelectorAll("tbody tr")) : [];
    summaryRows.forEach((tr) => {
      const cells = Array.from(tr.children);
      const text = clean(tr.textContent);
      if (text.includes("在校汇总")) {
        const vals = cells.slice(1).map((cell) => clean(cell.textContent));
        if (vals[0]) totalCount = vals[0];
        if (vals[1]) totalCredits = vals[1];
        if (vals[2]) totalGpa = vals[2];
      }
    });

    if (summaryTable) {
      summaryRows.forEach((tr) => {
        const cells = Array.from(tr.children);
        const text = clean(tr.textContent);
        if (cells.length === 1 && cells[0].colSpan >= 5) {
          tr.classList.add("beams-year-row");
          const match = text.match(
            /^([\d-]+学年)\s*门数[:：]\s*(\d+)\s*总学分[:：]\s*([\d.]+)\s*年平均绩点[:：]\s*([\d.]+)/
          );
          if (match && !cells[0].dataset.beamsFormatted) {
            cells[0].dataset.beamsFormatted = "1";
            cells[0].innerHTML =
              `<span class="beams-year-title">${esc(match[1])}</span>` +
              `<span class="beams-year-chips">` +
              `<span class="beams-chip">门数 <b>${esc(match[2])}</b></span>` +
              `<span class="beams-chip">总学分 <b>${esc(match[3])}</b></span>` +
              `<span class="beams-chip">年平均绩点 <b>${esc(match[4])}</b></span>` +
              `</span>`;
          }
          return;
        }
        if (text.includes("在校汇总")) {
          tr.classList.add("beams-total-row");
          return;
        }
        if (text.includes("统计时间")) {
          tr.classList.add("beams-stat-time-row");
          return;
        }
        if (cells.length >= 5) {
          tr.classList.add("beams-sem-row");
          if (cells[1] && !cells[1].dataset.beamsFormatted) {
            cells[1].dataset.beamsFormatted = "1";
            const sem = clean(cells[1].textContent);
            cells[1].innerHTML = sem ? `<span class="beams-pill is-info">第${esc(sem)}学期</span>` : "";
          }
        }
      });
    }

    wrapGradeNotes();

    const gradeRows = gradeTable ? Array.from(gradeTable.querySelectorAll("tbody tr")) : [];
    const countEdge = { count: gradeRows.length };

    if (gradeTable) {
      gradeTable.classList.add("beams-grades-table");
      Array.from(gradeTable.querySelectorAll("thead tr")).forEach((tr) => {
        if (tr.querySelector("input")) {
          tr.classList.add("beams-filter-row");
          Array.from(tr.querySelectorAll("th")).forEach((th) => {
            const input = th.querySelector("input");
            if (input) {
              const label = th.getAttribute("title") || "";
              input.placeholder = label ? `${label}` : "筛选";
            }
          });
        } else if (tr.querySelector("th")) {
          tr.classList.add("beams-label-row");
        }
      });

      gradeRows.forEach((tr) => {
        const cells = Array.from(tr.children);
        if (cells.length < 10) return;
        cells[0].classList.add("beams-cell-year");
        const sem = clean(cells[1].textContent);
        cells[1].innerHTML = sem ? `<span class="beams-pill is-info">${esc(sem)}</span>` : "";
        cells[2].classList.add("beams-cell-mono");
        cells[3].classList.add("beams-cell-mono");

        const nameTd = cells[4];
        const star = Array.from(nameTd.querySelectorAll("span")).find((node) =>
          clean(node.textContent).includes("★")
        );
        const hasStar = Boolean(star);
        const nameText = clean(nameTd.textContent.replace(/★/g, ""));
        nameTd.innerHTML =
          `${hasStar ? '<span class="beams-tag is-stage" title="阶段课程">阶段</span> ' : ""}` +
          `<span class="beams-cell-name">${esc(nameText)}</span>`;

        const category = clean(cells[5].textContent);
        cells[5].innerHTML = category
          ? `<span class="beams-tag${/阶段/.test(category) ? " is-stage" : ""}">${esc(category)}</span>`
          : "";

        cells[6].classList.add("beams-cell-credit");
        cells[7].innerHTML = renderGradeChip(cells[7].textContent);
        cells[8].classList.add("beams-cell-gp");
        const gp = clean(cells[8].textContent);
        cells[8].innerHTML = gp ? `<span class="beams-gpa">${esc(gp)}</span>` : '<span class="beams-muted">—</span>';
        cells[9].classList.add("beams-cell-time");
        cells[9].textContent = clean(cells[9].textContent);
        tr.dataset.beamsSearch = clean(tr.textContent).toLowerCase();
      });
    }

    // style section title container ("成绩列表")
    let titleNode = null;
    Array.from(document.querySelectorAll(".ajax_container")).forEach((el) => {
      if (clean(el.textContent)) {
        el.classList.add("beams-section-title");
        titleNode = el;
      }
    });

    // hero
    const hero = document.createElement("section");
    hero.className = "beams-grades-hero";
    hero.innerHTML = `
      <div class="beams-grades-hero-top">
        <div class="beams-hero-title">
          <div class="beams-hero-icon" aria-hidden="true">BE</div>
          <div class="beams-hero-title-main">
            <strong>成绩查询</strong>
            <span>历史课程成绩与 GPA 汇总</span>
          </div>
        </div>
        <div class="beams-grades-hero-actions">
          <input type="search" class="beams-search" id="beams-grade-search" placeholder="搜索课程名 / 课程代码 / 类别..." autocomplete="off">
        </div>
      </div>
      <div class="beams-grades-stats">
        <div class="beams-stat">
          <div class="beams-stat-label">已修门数</div>
          <div class="beams-stat-value">${esc(totalCount)}</div>
          <div class="beams-stat-sub">在校汇总课程门数</div>
        </div>
        <div class="beams-stat">
          <div class="beams-stat-label">已获学分</div>
          <div class="beams-stat-value">${esc(totalCredits)}</div>
          <div class="beams-stat-sub">在校汇总获得学分</div>
        </div>
        <div class="beams-stat">
          <div class="beams-stat-label">平均绩点 GPA</div>
          <div class="beams-stat-value">${esc(totalGpa)}</div>
          <div class="beams-stat-sub">在校汇总平均绩点</div>
        </div>
        <div class="beams-stat">
          <div class="beams-stat-label">成绩记录</div>
          <div class="beams-stat-value">${esc(countEdge.count)}<small> 条</small></div>
          <div class="beams-stat-sub">当前成绩列表条目</div>
        </div>
      </div>
    `;
    document.body.insertBefore(hero, document.body.firstChild);

    if (titleNode) {
      const badge = document.createElement("span");
      badge.className = "beams-count-badge";
      badge.id = "beams-grade-count";
      badge.textContent = `${gradeRows.length} 条`;
      titleNode.appendChild(badge);
    }

    const search = document.getElementById("beams-grade-search");
    const countBadge = document.getElementById("beams-grade-count");
    const applySearch = () => {
      const query = clean(search.value).toLowerCase();
      let shown = 0;
      gradeRows.forEach((row) => {
        const match = !query || (row.dataset.beamsSearch || "").includes(query);
        row.style.display = match ? "" : "none";
        if (match) shown += 1;
      });
      if (countBadge) {
        countBadge.textContent = query ? `显示 ${shown} / ${gradeRows.length} 条` : `${gradeRows.length} 条`;
      }
    };
    if (search) search.addEventListener("input", applySearch);
  }
})();
