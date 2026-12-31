const STYLE_ELEMENT_ID = 'cortex-cv-styles';

export const CORTEX_STYLES = `
:root {
  --dsh-sidebar: #151618;
  --dsh-bg: #18191c;
  --dsh-surface: #212328;
  --dsh-surface-hover: #292c32;
  --dsh-bubble-user: #2a2c32;
  --dsh-composer: #222429;
  --dsh-border: #27292f;
  --dsh-border-strong: #343841;
  --dsh-ink-1: #e7e9ed;
  --dsh-ink-2: #a0a5ae;
  --dsh-ink-3: #686d76;
  --dsh-blue: #6e93d6;
  --dsh-blue-soft: rgba(110, 147, 214, 0.14);

  --cv-void: #040709;
  --cv-chamber: #060a0e;
  --cv-bezel: #0a0f14;
  --cv-line-dim: #18232c;
  --cv-line-mid: #263644;
  --cv-ink-muted: #5e7282;
  --cv-ink-sec: #96aab8;

  --ch-bone: #e8ece6;
  --ch-acid: #c8ff00;
  --ch-acid-ink: #050804;
  --ch-bio: #2ce6a8;
  --ch-decay: #ff334b;
  --ch-bridge: #ff881a;

  --left-w: 238px;
  --right-w: 496px;
}

.cortex-root, .cortex-root * { box-sizing: border-box; }
body.is-resizing { cursor: col-resize !important; user-select: none !important; }

.cortex-root .mono, .global-overlay .mono {
  font-family: "JetBrains Mono", "Cascadia Mono", "Consolas", "SFMono-Regular", monospace;
  font-variant-numeric: tabular-nums;
  font-variant-emoji: text;
  letter-spacing: 0.03em;
}
.cortex-root .disp, .global-overlay .disp {
  font-family: "Bahnschrift", "DIN Alternate", "Arial Narrow", "PingFang SC", "Microsoft YaHei", sans-serif;
  font-variant-emoji: text;
}
.cv-bridge-ico {
  display: inline-block;
  width: 11px; height: 9px;
  vertical-align: -1px;
  shape-rendering: crispEdges;
  flex-shrink: 0;
}

/* ==================== WORKBENCH DSH SHELL ==================== */
.dsh-app {
  display: flex; flex-direction: column;
  height: 100vh; width: 100vw;
  background: var(--dsh-bg); color: var(--dsh-ink-1);
  position: relative; overflow: hidden;
  font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif;
  -webkit-font-smoothing: antialiased;
}
.dsh-menubar {
  height: 36px; flex-shrink: 0;
  background: var(--dsh-sidebar); border-bottom: 1px solid var(--dsh-border);
  display: flex; align-items: center; justify-content: space-between;
  padding: 0 12px; user-select: none;
  font-size: 12.5px; color: var(--dsh-ink-2); z-index: 95; gap: 8px;
}
.mb-left { display: flex; align-items: center; gap: 12px; flex-shrink: 0; }
.mb-brand { color: var(--dsh-ink-1); font-weight: 700; letter-spacing: 0.02em; }
.mb-menu { padding: 3px 6px; border-radius: 5px; }
.mb-right { display: flex; align-items: center; gap: 10px; }

/* Hardware Rocker Power Toggle */
.mon-power-btn {
  display: inline-flex; align-items: center; gap: 6px;
  height: 24px; padding: 0 8px;
  background: #0d1217; border: 1px solid #2b3844;
  color: var(--cv-ink-sec); font-size: 10px; font-weight: 800;
  cursor: pointer; transition: background 0.1s, border-color 0.1s, color 0.1s;
}
.mon-power-btn:hover { border-color: var(--ch-bone); color: var(--ch-bone); }
.mon-power-btn.on { border-color: var(--ch-acid); color: var(--ch-bone); background: #0a100c; }
.mps-led { width: 6px; height: 6px; background: #4a5562; display: inline-block; }
.mon-power-btn.on .mps-led { background: var(--ch-acid); box-shadow: 0 0 6px rgba(200,255,0,0.65); }
.mps-val { color: var(--ch-decay); }
.mon-power-btn.on .mps-val { color: var(--ch-acid); }

.dsh-grid {
  flex: 1; min-height: 0; display: grid;
  grid-template-columns: var(--left-w) 5px minmax(300px, 1fr) 5px var(--right-w);
  position: relative;
}
.dsh-grid.right-native {
  grid-template-columns: var(--left-w) 5px minmax(300px, 1fr) 5px 280px;
}
.pane-splitter {
  background: var(--dsh-border); cursor: col-resize; position: relative;
  transition: background 0.12s;
}
.pane-splitter:hover, .pane-splitter.dragging { background: var(--ch-acid); }
.resize-hud {
  position: fixed; top: 44px; left: 50%; transform: translateX(-50%);
  padding: 4px 12px; background: rgba(6, 10, 14, 0.94);
  border: 1px solid var(--ch-acid); color: var(--ch-acid);
  font-size: 10.5px; font-weight: 800; z-index: 140; pointer-events: none;
  opacity: 0; transition: opacity 0.12s;
}
.resize-hud.show { opacity: 1; }

/* Left ORIGIN-converged sidebar */
.dsh-left {
  background: var(--dsh-sidebar); display: flex; flex-direction: column;
  min-width: 0; min-height: 0; overflow: hidden;
}
.left-head {
  padding: 10px 10px 8px; border-bottom: 1px solid var(--dsh-border);
  display: flex; flex-direction: column; gap: 7px;
}
.left-head-row {
  display: flex; align-items: center; justify-content: space-between;
  font-size: 11px; color: var(--dsh-ink-2); font-weight: 700;
}
.left-origin-badge {
  font-size: 9px; padding: 1px 5px; background: #21242b;
  border: 1px solid #323741; color: var(--dsh-ink-2);
}
.left-filter-inp {
  width: 100%; height: 27px; padding: 0 8px;
  background: #1b1d22; border: 1px solid var(--dsh-border-strong);
  color: var(--dsh-ink-1); font-size: 11.5px; outline: none;
}
.left-filter-inp:focus { border-color: var(--dsh-blue); }
.left-root-list {
  flex: 1; overflow-y: auto; padding: 6px;
  display: flex; flex-direction: column; gap: 2px;
}
.root-item {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  padding: 6px 8px; border-radius: 6px; cursor: pointer;
  font-size: 12px; color: var(--dsh-ink-2);
  border: 1px solid transparent;
}
.root-item:hover { background: var(--dsh-surface); color: var(--dsh-ink-1); }
.root-item.active {
  background: var(--dsh-surface-hover); color: var(--dsh-ink-1);
  border-color: var(--dsh-border-strong);
}
.root-title {
  display: flex; align-items: center; gap: 6px; min-width: 0;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.root-cnt {
  flex-shrink: 0; font-size: 9.5px; padding: 1px 5px;
  background: #181a1f; border: 1px solid #2d313a; color: var(--dsh-ink-3);
}
.root-item.active .root-cnt { color: var(--ch-bio); border-color: rgba(44,230,168,0.4); }

/* Center native DSH conversation */
.dsh-center {
  background: var(--dsh-bg); display: flex; flex-direction: column;
  min-width: 0; min-height: 0; position: relative;
}
.chat-head {
  height: 40px; flex-shrink: 0; padding: 0 18px;
  border-bottom: 1px solid var(--dsh-border);
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
}
.chat-head-title {
  font-size: 13px; font-weight: 600; color: var(--dsh-ink-1);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.chat-head-meta { font-size: 10.5px; color: var(--dsh-ink-3); flex-shrink: 0; }
.chat-stream {
  flex: 1; overflow-y: auto; padding: 18px 24px 20px;
}
.stream-inner { max-width: 740px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
.stream-inner.teleport-swap { animation: chatTeleport 0.18s ease-out; }
@keyframes chatTeleport {
  0% { opacity: 0.4; transform: translateY(4px); }
  100% { opacity: 1; transform: translateY(0); }
}
.session-origin-strip {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 6px 10px; background: #13181e; border: 1px solid #22303c;
  border-left: 3px solid var(--ch-bio); font-size: 10.5px; color: var(--cv-ink-sec);
}
.session-origin-strip.ephem { border-left-color: var(--ch-decay); background: #1b1114; color: #f1b6be; }
.origin-back-btn {
  background: transparent; border: none; color: var(--ch-acid);
  cursor: pointer; font-size: 10.5px; font-weight: 800; padding: 0;
}
.user-turn { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
.user-bubble {
  max-width: 82%; padding: 9px 13px; border-radius: 12px;
  background: var(--dsh-bubble-user); color: var(--dsh-ink-1);
  font-size: 14px; line-height: 1.6;
}
.user-time { font-size: 10.5px; color: var(--dsh-ink-3); padding-right: 4px; }
.ai-turn { font-size: 14.5px; line-height: 1.76; color: var(--dsh-ink-1); }
.ai-status-row {
  display: flex; align-items: center; justify-content: space-between;
  font-size: 11.5px; color: var(--dsh-ink-3); margin-bottom: 6px; user-select: none; gap: 8px;
}
.ai-turn p { margin: 0 0 10px; }

/* Concept highlight terms (hidden when kb-off) */
.kb-on .term {
  cursor: pointer; padding: 0 3px; border-radius: 2px;
  transition: background 0.1s, color 0.1s;
}
.kb-on .term-exists {
  color: #9ef2d4; border-bottom: 1.5px solid rgba(44, 230, 168, 0.65);
  background: rgba(44, 230, 168, 0.07);
}
.kb-on .term-exists:hover {
  background: var(--ch-acid); color: var(--ch-acid-ink); border-bottom-color: var(--ch-acid);
}
.kb-on .term-spawn {
  color: #f3c1c8; border-bottom: 1.5px dashed rgba(255, 51, 75, 0.72);
}
.kb-on .term-spawn:hover { background: rgba(255, 51, 75, 0.22); color: #fff; }
.kb-off .term {
  color: inherit !important; border: none !important;
  background: transparent !important; cursor: text !important; padding: 0 !important;
}

/* Selection action pill */
.sel-pill {
  position: absolute; z-index: 70; display: none; align-items: stretch;
  background: #17191e; border: 1px solid #353b46; border-radius: 6px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.6); overflow: hidden;
}
.sel-pill.show { display: inline-flex; }
.sel-native {
  border: none; background: transparent; color: var(--dsh-ink-1);
  padding: 6px 10px; font-size: 12px; cursor: pointer;
}
.sel-native:hover { background: #262a32; }
.sel-crt-cell {
  border: none; border-left: 1px solid #2e333d; background: #0c1116;
  color: var(--ch-acid); padding: 6px 11px; font-size: 11px; font-weight: 800; cursor: pointer;
}
.sel-crt-cell:hover { background: var(--ch-acid); color: var(--ch-acid-ink); }
.sel-crt-note {
  border: none; border-left: 1px solid #2e333d; background: #0c1116;
  color: var(--ch-bio); padding: 6px 11px; font-size: 11px; font-weight: 800; cursor: pointer;
}
.sel-crt-note:hover { background: var(--ch-bio); color: #04120c; }
.kb-off .sel-crt-cell, .kb-off .sel-crt-note { display: none; }

.dsh-composer-wrap { flex-shrink: 0; padding: 8px 24px 12px; background: var(--dsh-bg); }
.dsh-composer-inner { max-width: 740px; margin: 0 auto; }
.dsh-composer-card {
  background: var(--dsh-composer); border: 1px solid var(--dsh-border-strong);
  border-radius: 16px; padding: 11px 14px 9px;
}
.dsh-textarea {
  width: 100%; background: transparent; border: none; outline: none;
  color: var(--dsh-ink-1); font-size: 13.5px; font-family: inherit; resize: none; height: 36px;
}
.dsh-textarea::placeholder { color: var(--dsh-ink-3); }
.dsh-comp-footer { display: flex; align-items: center; justify-content: space-between; margin-top: 6px; gap: 8px; }
.comp-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.comp-ws-pill { background: var(--dsh-blue-soft); color: #8eb2f0; font-size: 11.5px; padding: 3px 9px; border-radius: 6px; }
.comp-quick-pill {
  border: 1px solid #333944; background: #191c22; color: #c4cad5;
  font-size: 11px; padding: 3px 8px; border-radius: 6px; cursor: pointer;
}
.comp-quick-pill:hover { border-color: var(--ch-bio); color: var(--ch-bio); }
.comp-send {
  width: 30px; height: 30px; border-radius: 50%; border: none;
  background: #53698f; color: #fff; font-size: 14px; font-weight: 700; cursor: pointer;
}
.comp-send:hover { background: var(--dsh-blue); }

/* ==================== RIGHT PANEL: CORTEX.CV ==================== */
.dsh-right {
  min-width: 0; min-height: 0; height: 100%; width: 100%;
  background: var(--cv-void); position: relative; overflow: hidden;
  display: flex; flex-direction: column;
}
.native-right-panel {
  display: none; flex-direction: column; gap: 12px; padding: 12px 14px;
  background: var(--dsh-bg); height: 100%;
}
.kb-off .native-right-panel { display: flex; }
.kb-off .marathon-shell, .kb-off .tactical-spine { display: none !important; }
.native-card {
  background: #1e2024; border: 1px solid #2b2e34; border-radius: 10px;
  padding: 13px 14px; font-size: 12.5px; color: var(--dsh-ink-2);
}
.native-card-title { font-size: 12px; color: var(--dsh-ink-3); margin-bottom: 8px; font-weight: 600; }
.native-row { display: flex; justify-content: space-between; padding: 4px 0; }
.native-wake {
  margin-top: auto; padding: 10px 12px; background: #090d11;
  border: 1px solid #27343f; border-left: 3px solid var(--ch-acid);
  cursor: pointer; color: var(--ch-bone); font-weight: 800; font-size: 11px;
}
.native-wake:hover { background: var(--ch-acid); color: var(--ch-acid-ink); border-color: var(--ch-acid); }

.marathon-shell {
  height: 100%; width: 100%; display: flex; flex-direction: column;
  background: var(--cv-void); position: relative; padding-left: 3px;
  color: var(--ch-bone);
}
.marathon-shell::before {
  content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 3px;
  background:
    linear-gradient(180deg, var(--ch-acid) 0px, var(--ch-acid) 14px, transparent 14px),
    repeating-linear-gradient(
      180deg,
      #2d3d4a 0px, #2d3d4a 1px,
      #070a0d 1px, #070a0d 8px,
      #19232b 8px, #19232b 9px,
      #070a0d 9px, #070a0d 24px
    );
  border-right: 1px solid #151e26; z-index: 40; pointer-events: none;
}

.m-editorial-head {
  display: grid; grid-template-columns: auto minmax(0, 1fr) auto;
  background: var(--cv-bezel); border-bottom: 1px solid var(--cv-line-dim);
  box-shadow: 0 1px 0 rgba(0, 0, 0, 0.85);
  flex-shrink: 0; z-index: 32; position: relative;
}
.meh-badge {
  background: var(--ch-bone); color: #05080b;
  padding: 5px 9px; display: flex; align-items: center; gap: 7px;
  border: none; border-right: 2px solid #040709;
  position: relative; cursor: pointer; user-select: none;
  transition: background 0.1s; text-align: left;
}
.meh-badge:hover, .meh-badge.drawer-open { background: var(--ch-acid); }
.meh-badge::after {
  content: ""; position: absolute; inset: 0; pointer-events: none;
  background: repeating-linear-gradient(0deg, rgba(0,0,0,0.075) 0px, rgba(0,0,0,0.075) 1px, transparent 1px, transparent 2px);
}
.meh-wafer-svg { width: 21px; height: 21px; flex-shrink: 0; shape-rendering: crispEdges; }
.meh-id-stack { display: flex; flex-direction: column; line-height: 1.06; }
.meh-code-row { display: flex; align-items: center; gap: 3px; }
.meh-code { font-size: 13.5px; font-weight: 900; letter-spacing: 0.01em; }
.meh-caret { font-size: 8px; font-weight: 900; opacity: 0.8; }
.meh-sub { font-size: 7.4px; font-weight: 900; letter-spacing: 0.04em; opacity: 0.82; }

.meh-manifesto {
  padding: 5px 10px; display: flex; align-items: center;
  justify-content: space-between; min-width: 0; gap: 10px;
}
.meh-manifesto-main {
  flex: 1; min-width: 0; display: flex; flex-direction: column;
  justify-content: center; gap: 3px;
}
.meh-slogan {
  font-size: 11px; font-weight: 900; color: var(--ch-bone);
  letter-spacing: 0.04em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.meh-telemetry {
  font-size: 8px; line-height: 1; color: var(--cv-ink-sec);
  white-space: nowrap; flex-shrink: 0; display: inline-flex; align-items: center;
}
.cv-channel-key {
  display: flex; align-items: center; gap: 7px;
  font-size: 7.4px; font-weight: 800; color: var(--cv-ink-muted);
  white-space: nowrap; overflow: hidden;
}
.ck-item { display: inline-flex; align-items: center; gap: 3px; }
.ck-pip { width: 5px; height: 5px; display: inline-block; flex-shrink: 0; }

.meh-actions { display: flex; align-items: stretch; flex-shrink: 0; border-left: 1px solid var(--cv-line-dim); }
.meh-btn {
  border: none; border-right: 1px solid var(--cv-line-dim);
  background: #080c10; color: var(--cv-ink-sec);
  padding: 0 9px; font-size: 9px; font-weight: 800; cursor: pointer;
  transition: background 0.08s, color 0.08s; white-space: nowrap; flex-shrink: 0;
}
.meh-btn:last-child { border-right: none; }
.meh-btn:hover:not(:disabled) { background: var(--ch-bone); color: #05080b; }
.meh-btn:disabled { opacity: 0.56; cursor: wait; }
.meh-btn.k-infer { color: var(--ch-bio); letter-spacing: 0.02em; }
.meh-btn.k-infer:hover:not(:disabled) { background: var(--ch-bio); color: #04120c; }
.meh-btn.k-infer.is-busy { background: rgba(44, 230, 168, 0.16); color: var(--ch-acid); }
.meh-btn.full { color: var(--ch-bone); background: #0e151c; position: relative; }
.meh-btn.full::before {
  content: ""; position: absolute; top: 0; left: 0; right: 0; height: 2px;
  background: var(--ch-acid);
}
.meh-btn.full:hover { background: var(--ch-acid); color: var(--ch-acid-ink); }

/* 8x8 -> 16x4 Sector Addressing Drawer */
.sector-drawer {
  position: absolute; top: 38px; left: 3px; right: 0;
  max-height: calc(100% - 95px);
  background: rgba(6, 10, 14, 0.97);
  border-bottom: 2px solid var(--ch-acid);
  box-shadow: 0 18px 42px rgba(0, 0, 0, 0.92);
  z-index: 38; display: none; flex-direction: column;
}
.sector-drawer.open { display: flex; animation: drawerDrop 0.12s ease-out; }
@keyframes drawerDrop {
  0% { opacity: 0; transform: translateY(-6px); }
  100% { opacity: 1; transform: translateY(0); }
}
.sd-top { padding: 8px 10px 7px; border-bottom: 1px solid var(--cv-line-dim); display: flex; flex-direction: column; gap: 7px; }
.sd-title-row { display: flex; align-items: center; justify-content: space-between; font-size: 8.5px; font-weight: 800; color: var(--ch-acid); gap: 8px; }
.sd-close {
  border: 1px solid var(--cv-line-mid); background: #0b1117;
  color: var(--cv-ink-sec); font-size: 8px; padding: 2px 6px; cursor: pointer;
}
.sd-close:hover { background: var(--ch-bone); color: #05080b; }
.sd-wafer-bar { display: flex; gap: 10px; align-items: center; }
.sd-big-wafer {
  display: grid; grid-template-columns: repeat(16, 8px); gap: 2px;
  padding: 4px; background: #04070a; border: 1px solid var(--cv-line-mid);
  flex-shrink: 0;
}
.wf-cell { width: 8px; height: 8px; background: #101820; cursor: pointer; position: relative; }
.wf-cell.empty-slot { background: #090e13; cursor: default; opacity: 0.45; }
.wf-cell.populated { background: #294152; }
.wf-cell.has-bridge { background: #ff881a; }
.wf-cell.has-pending { box-shadow: inset 0 0 0 1px var(--ch-decay); }
.wf-cell.is-cur { background: var(--ch-acid) !important; box-shadow: 0 0 0 1px #ffffff; }
.wf-cell:hover:not(.empty-slot) { outline: 1px solid #fff; z-index: 2; }
.sd-wafer-preview {
  flex: 1; min-width: 0; font-size: 8.5px; color: var(--cv-ink-sec); line-height: 1.45;
  overflow: hidden;
}
.sd-controls { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.sd-search {
  flex: 1; min-width: 120px; height: 24px; padding: 0 7px;
  background: #0a1016; border: 1px solid var(--cv-line-mid);
  color: var(--ch-bone); font-size: 9px; outline: none;
}
.sd-search:focus { border-color: var(--ch-acid); }
.sd-filters { display: flex; gap: 4px; }
.sd-flt {
  height: 24px; padding: 0 7px; border: 1px solid var(--cv-line-mid);
  background: #0a1016; color: var(--cv-ink-sec); font-size: 8.2px; font-weight: 800;
  cursor: pointer; display: inline-flex; align-items: center; gap: 4px;
}
.sd-flt.act, .sd-flt:hover { border-color: var(--ch-acid); color: var(--ch-acid); background: #111b10; }
.sd-list { overflow-y: auto; max-height: 220px; padding: 6px 8px; display: flex; flex-direction: column; gap: 3px; }
.sd-item {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 5px 8px; background: #090f15; border: 1px solid #16222c;
  cursor: pointer; font-size: 9.5px; color: var(--cv-ink-sec);
}
.sd-item:hover { border-color: var(--ch-acid); color: var(--ch-bone); }
.sd-item.is-cur { border-left: 3px solid var(--ch-acid); background: #0f1912; color: var(--ch-bone); }
.sd-item-left { display: flex; align-items: center; gap: 7px; min-width: 0; overflow: hidden; }
.sd-item-code { color: var(--ch-acid); font-weight: 900; flex-shrink: 0; }
.sd-item-title { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sd-item-meta { display: flex; align-items: center; gap: 6px; font-size: 8px; flex-shrink: 0; }

/* Optical Visor Stage */
.bio-visor-stage {
  flex: 1; min-height: 0; position: relative; overflow: hidden;
  background: var(--cv-chamber); cursor: grab; user-select: none;
}
.bio-visor-stage:active { cursor: grabbing; }
.bio-visor-stage canvas.optic-canvas {
  position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 1;
}
.bio-visor-stage svg.local-graph-svg {
  position: absolute; inset: 0; width: 100%; height: 100%; z-index: 4; display: block;
}
.cv-corner-zero {
  position: absolute; top: 0; left: 0; width: 16px; height: 15px; z-index: 16;
  background: #080d12; border-right: 1px solid var(--cv-line-mid); border-bottom: 1px solid var(--cv-line-mid);
  font-size: 6.2px; font-weight: 900; color: var(--ch-acid);
  display: flex; align-items: center; justify-content: center; pointer-events: none;
}
.cv-ruler-top {
  position: absolute; top: 0; left: 16px; right: 0; height: 15px; z-index: 15;
  background: rgba(6, 10, 14, 0.92); border-bottom: 1px solid var(--cv-line-dim);
  pointer-events: none; overflow: hidden;
}
.cv-ruler-left {
  position: absolute; top: 15px; left: 0; bottom: 0; width: 16px; z-index: 15;
  background: rgba(6, 10, 14, 0.92); border-right: 1px solid var(--cv-line-dim);
  pointer-events: none; overflow: hidden;
}
.ruler-svg { width: 100%; height: 100%; display: block; }
.vernier-x {
  position: absolute; top: 0; bottom: 0; width: 1px; background: var(--ch-acid);
  transform: translateX(0); pointer-events: none;
}
.vernier-x-lbl {
  position: absolute; top: 1px; left: 3px; font-size: 6.5px; font-weight: 900;
  color: var(--ch-acid-ink); background: var(--ch-acid); padding: 0 2px;
}
.vernier-y {
  position: absolute; left: 0; right: 0; height: 1px; background: var(--ch-acid);
  transform: translateY(0); pointer-events: none;
}
.cv-sensor-stamp {
  position: absolute; top: 21px; left: 22px; z-index: 14; pointer-events: none;
  font-size: 7.4px; line-height: 1.4; color: var(--cv-ink-muted);
  background: rgba(5, 9, 13, 0.78); padding: 3px 6px;
  border-left: 2px solid var(--cv-line-mid);
}
.cv-sensor-stamp .hi { color: var(--ch-bone); font-weight: 800; }
.cv-sensor-stamp .lod-pill { color: var(--ch-bio); font-weight: 800; }
.cv-sensor-stamp .tier-pill { color: var(--ch-acid); font-weight: 800; }

.topo-toggle-chip {
  display: none; position: absolute; top: 20px; right: 8px; z-index: 18;
  border: 1px solid var(--cv-line-mid); background: rgba(7, 12, 17, 0.92);
  color: var(--ch-bone); font-size: 8px; font-weight: 800; padding: 3px 7px; cursor: pointer;
}
.topo-toggle-chip:hover { border-color: var(--ch-acid); color: var(--ch-acid); }
.topology-outline {
  position: absolute; top: 21px; right: 8px; z-index: 16;
  max-width: 172px; max-height: 210px; overflow-y: auto;
  overscroll-behavior: contain;
  background: rgba(5, 10, 15, 0.84); border: 1px solid #182530;
  border-right: 2px solid var(--ch-bio); padding: 5px 7px;
  font-size: 7.6px; color: var(--cv-ink-sec);
}
.topo-head { color: var(--cv-ink-muted); font-weight: 900; margin-bottom: 4px; font-size: 7px; }
.topo-row {
  padding: 2px 3px; cursor: pointer; white-space: nowrap;
  overflow: hidden; text-overflow: ellipsis;
}
.topo-row:hover { background: rgba(200,255,0,0.1); color: var(--ch-bone); }
.topo-row.act { color: var(--ch-acid); font-weight: 900; }
.topo-row.ephem { color: var(--ch-decay); }

.link-mode-banner {
  display: none; position: absolute; top: 20px; left: 50%; transform: translateX(-50%);
  z-index: 22; background: var(--ch-acid); color: var(--ch-acid-ink);
  font-size: 8.5px; font-weight: 900; padding: 3px 9px; white-space: nowrap;
}
.link-mode-banner.show { display: block; }

.visor-chroma-readout {
  position: absolute; left: 22px; bottom: 8px; z-index: 14; pointer-events: none;
  font-size: 7.4px; color: var(--cv-ink-sec); background: rgba(5, 9, 13, 0.82);
  padding: 3px 6px; border-left: 2px solid var(--ch-acid); line-height: 1.38;
}
.stage-zoom-hud {
  position: absolute; right: 8px; bottom: 8px; z-index: 16;
  display: flex; align-items: center; gap: 5px;
  background: rgba(6, 10, 14, 0.88); border: 1px solid var(--cv-line-mid);
  padding: 2px 6px; font-size: 8px; color: var(--cv-ink-sec);
}
.zoom-reset-btn {
  border: 1px solid var(--cv-line-mid); background: #0d151d;
  color: var(--ch-bone); font-size: 7.5px; padding: 1px 5px; cursor: pointer;
}
.zoom-reset-btn:hover { background: var(--ch-acid); color: var(--ch-acid-ink); border-color: var(--ch-acid); }

/* Hover Causal Spotlight & Interactive Edge Labels */
.local-graph-svg.has-hover .node-group:not(.hl-causal) { opacity: 0.28; }
.local-graph-svg.has-hover .edge-group:not(.hl-causal) { opacity: 0.14; }
.edge-label-hit { cursor: pointer; }
.edge-label-hit .edge-lbl-bg { transition: fill 0.08s, stroke 0.08s, stroke-opacity 0.08s; }
.edge-label-hit:hover .edge-lbl-bg {
  fill: rgba(16, 28, 18, 0.96);
  stroke: var(--ch-acid);
  stroke-width: 1;
  stroke-opacity: 0.95;
}
.edge-label-hit:hover .edge-lbl-txt { fill: #ffffff; }
.hover-roi { opacity: 0; transition: opacity 0.07s; }
.node-group:hover .hover-roi { opacity: 1; }
.node-lock-flash { animation: cvExposureLock 0.22s steps(3, end); }
@keyframes cvExposureLock {
  0% { opacity: 0.58; }
  50% { opacity: 0.88; }
  100% { opacity: 1; }
}
.cv-scan-sweep {
  animation: roiLockPulse 0.4s cubic-bezier(0.16, 1, 0.3, 1) forwards;
  transform-box: fill-box; transform-origin: center;
}
@keyframes roiLockPulse {
  0% { transform: scale(0.86); opacity: 0.95; }
  100% { transform: scale(1.24); opacity: 0; }
}

/* Consciousness Dock */
.marathon-dock {
  border-top: 1px solid var(--cv-line-dim); background: var(--cv-bezel);
  z-index: 24; flex-shrink: 0;
}
.transfer-strip {
  display: flex; align-items: center; justify-content: space-between;
  gap: 8px; padding: 5px 10px; border-bottom: 1px solid #131c24; background: #060a0e;
}
.prev-shell-btn {
  display: inline-flex; align-items: center; gap: 5px;
  background: transparent; border: 1px solid #1e2c38;
  color: #8297a8; padding: 2px 6px; font-size: 8px; font-weight: 800;
  cursor: pointer; flex-shrink: 0; max-width: 118px;
}
.prev-shell-btn span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.prev-shell-btn:hover:not(:disabled) { border-color: var(--ch-acid); color: var(--ch-acid); background: rgba(200,255,0,0.06); }
.prev-shell-btn:disabled { opacity: 0.45; cursor: default; }
.cortex-glyph { width: 15px; height: 15px; flex-shrink: 0; }
.transfer-track { flex: 1; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.transfer-rail-svg { width: 100%; height: 7px; display: block; }
.transfer-meta-row {
  display: flex; justify-content: space-between; align-items: center;
  font-size: 7.5px; font-weight: 800; color: var(--cv-ink-sec); white-space: nowrap; gap: 6px;
}
.tm-path { overflow: hidden; text-overflow: ellipsis; }
.tm-live { color: var(--ch-acid); flex-shrink: 0; }

.dock-identity {
  display: flex; align-items: center; justify-content: space-between;
  padding: 6px 11px 7px; gap: 8px; border-bottom: 1px solid var(--cv-line-dim); background: #080d12;
}
.dock-name-col { display: flex; flex-direction: column; min-width: 0; }
.dock-big-row { display: flex; align-items: baseline; gap: 7px; min-width: 0; }
.dock-big-name {
  font-size: 21px; font-weight: 900; line-height: 1.05; color: var(--ch-bone);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.dock-code { font-size: 9.5px; font-weight: 900; color: var(--ch-acid); flex-shrink: 0; }
.dock-sub {
  font-size: 8.1px; color: var(--cv-ink-sec); margin-top: 2px;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.dock-badge {
  font-size: 8.5px; font-weight: 900; padding: 3px 7px; flex-shrink: 0;
  border: 1px solid transparent; white-space: nowrap;
}
.dock-badge.root { background: var(--ch-bone); color: #05080b; }
.dock-badge.solid { background: rgba(44, 230, 168, 0.12); color: var(--ch-bio); border-color: rgba(44, 230, 168, 0.55); }
.dock-badge.ephem { background: rgba(255, 51, 75, 0.13); color: var(--ch-decay); border-color: rgba(255, 51, 75, 0.65); }

/* Node Note Drawer inside Consciousness Dock */
.dock-note-panel {
  border-bottom: 1px solid var(--cv-line-dim);
  background: #060b10;
}
.dock-note-panel.has-note {
  border-left: 2px solid var(--ch-bio);
}
.dock-note-panel.is-expanded.has-note {
  border-left-color: var(--ch-acid);
}
.dock-note-head {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  padding: 4px 10px; background: #070d13;
}
.dock-note-toggle {
  display: inline-flex; align-items: center; gap: 5px; min-width: 0;
  border: none; background: transparent; padding: 1px 0; cursor: pointer;
  color: #8fa5b6; font-size: 8.2px; font-weight: 800; text-align: left;
}
.dock-note-toggle:hover { color: var(--ch-bone); }
.dock-note-panel.has-note .dock-note-toggle { color: var(--ch-bio); }
.dock-note-panel.is-expanded.has-note .dock-note-toggle { color: var(--ch-acid); }
.dock-note-caret { width: 9px; display: inline-block; text-align: center; }
.dock-note-lbl { white-space: nowrap; }
.dock-note-count {
  padding: 0 4px; border: 1px solid rgba(44, 230, 168, 0.35);
  background: rgba(44, 230, 168, 0.1); color: var(--ch-bio); font-size: 7.4px;
}
.dock-note-panel.is-expanded .dock-note-count {
  border-color: rgba(200, 255, 0, 0.42); background: rgba(200, 255, 0, 0.1); color: var(--ch-acid);
}
.dock-note-empty-tag { color: #566876; font-size: 7.4px; font-weight: 700; }
.dock-note-actions { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; }
.dock-note-btn {
  border: 1px solid #22313f; background: #0b1219; color: #9db2c2;
  padding: 1.5px 6px; font-size: 7.8px; font-weight: 800; cursor: pointer;
  white-space: nowrap; transition: background 0.08s, border-color 0.08s, color 0.08s;
}
.dock-note-btn:hover { border-color: var(--ch-bone); color: var(--ch-bone); }
.dock-note-btn.is-primary {
  border-color: rgba(200, 255, 0, 0.48); background: rgba(200, 255, 0, 0.1); color: var(--ch-acid);
}
.dock-note-btn.is-primary:hover { background: var(--ch-acid); color: var(--ch-acid-ink); }
.dock-note-btn.is-danger {
  border-color: rgba(255, 51, 75, 0.42); color: #ff6b7c;
}
.dock-note-btn.is-danger:hover { background: var(--ch-decay); border-color: var(--ch-decay); color: #fff; }
.dock-note-body {
  padding: 7px 11px 8px; border-top: 1px solid #121c25;
  max-height: 148px; overflow-y: auto;
  font-size: 11.5px; line-height: 1.56; color: #d6e1ea;
  white-space: pre-wrap; word-break: break-word; user-select: text; cursor: text;
}
.dock-note-edit-wrap {
  padding: 6px 10px 7px; border-top: 1px solid #121c25;
  display: flex; flex-direction: column; gap: 4px;
}
.dock-note-textarea {
  width: 100%; min-height: 76px; max-height: 180px; resize: vertical;
  border: 1px solid rgba(200, 255, 0, 0.42); background: #04080c; color: #eaf1f6;
  padding: 6px 8px; font-family: inherit; font-size: 11.5px; line-height: 1.5;
  outline: none; box-sizing: border-box;
}
.dock-note-textarea:focus { border-color: var(--ch-acid); }
.dock-note-hint { font-size: 7.4px; color: #677b8b; }

.editorial-keys { display: flex; flex-wrap: wrap; background: #040709; }
.ed-key {
  flex: 1 1 auto; border: none; border-right: 1px solid #151f28;
  background: #090e13; color: #b6c5d1;
  padding: 8.5px 4px 8px; font-size: 9.2px; font-weight: 800;
  cursor: pointer; text-align: center; white-space: nowrap;
  position: relative; transition: background 0.07s, color 0.07s;
}
.ed-key:last-child { border-right: none; }
.ed-key::before {
  content: ""; position: absolute; left: 0; top: 0; width: 13px; height: 2px;
  background: var(--ch-bone); opacity: 0.7;
}
.ed-key.k-acid::before { background: var(--ch-acid); opacity: 1; }
.ed-key.k-bio::before { background: var(--ch-bio); opacity: 1; }
.ed-key.k-decay::before { background: var(--ch-decay); opacity: 1; }
.ed-key:hover { background: var(--ch-bone); color: #05080b; }
.ed-key.k-acid:hover, .ed-key.active { background: var(--ch-acid); color: var(--ch-acid-ink); }
.ed-key.k-bio:hover { background: var(--ch-bio); color: #04120c; }
.ed-key.k-decay:hover { background: var(--ch-decay); color: #fff; }

/* 5-Tier Responsive Rules */
.dsh-right[data-tier="xl"] .topology-outline {
  font-size: 8.2px; padding: 7px 10px; background: rgba(5, 10, 15, 0.88);
  border: 1px solid #1b2a36; border-right: 3px solid var(--ch-bio);
}
.dsh-right[data-tier="xl"] .dock-big-name { font-size: 24px; }

.dsh-right[data-tier="sm"] .ck-txt { display: none; }
.dsh-right[data-tier="sm"] .cv-channel-key { gap: 5px; }
.dsh-right[data-tier="sm"] .meh-telemetry { display: none; }
.dsh-right[data-tier="sm"] .topo-toggle-chip { display: block; }
.dsh-right[data-tier="sm"] .topology-outline { display: none; top: 42px; }
.dsh-right[data-tier="sm"] .topology-outline.force-open { display: block; }
.dsh-right[data-tier="sm"] .vcr-line-2 { display: none; }
.dsh-right[data-tier="sm"] .meh-btn { padding: 0 6px; font-size: 8.4px; }
.dsh-right[data-tier="sm"] .meh-btn.k-infer { letter-spacing: 0; }
.dsh-right[data-tier="sm"] .dock-big-name { font-size: 18px; }
.dsh-right[data-tier="sm"] .ed-key { font-size: 8.5px; padding: 8px 2px; }

.dsh-right[data-tier="xs"] .meh-manifesto { display: none; }
.dsh-right[data-tier="xs"] .m-editorial-head { grid-template-columns: 1fr auto; }
.dsh-right[data-tier="xs"] .meh-btn { padding: 0 5px; font-size: 8px; }
.dsh-right[data-tier="xs"] .meh-btn.k-infer { letter-spacing: 0; }
.dsh-right[data-tier="xs"] .topo-toggle-chip { display: block; }
.dsh-right[data-tier="xs"] .topology-outline { display: none; top: 42px; right: 6px; left: 20px; }
.dsh-right[data-tier="xs"] .topology-outline.force-open { display: block; }
.dsh-right[data-tier="xs"] .cv-sensor-stamp { display: none; }
.dsh-right[data-tier="xs"] .vcr-line-2, .dsh-right[data-tier="xs"] .vcr-line-3 { display: none; }
.dsh-right[data-tier="xs"] .transfer-strip { display: none; }
.dsh-right[data-tier="xs"] .dock-sub { display: none; }
.dsh-right[data-tier="xs"] .dock-big-name { font-size: 16px; }
.dsh-right[data-tier="xs"] .ed-key { flex: 1 1 48%; border-bottom: 1px solid #141d26; font-size: 8.2px; }

/* 48px Tactical Spine */
.tactical-spine {
  display: none; height: 100%; width: 100%;
  background: #060a0e; border-left: 2px solid #16222c;
  flex-direction: column; align-items: center; padding: 8px 0; gap: 8px; user-select: none;
}
.dsh-right[data-tier="spine"] .marathon-shell { display: none; }
.dsh-right[data-tier="spine"] .tactical-spine { display: flex; }
.sp-wafer-btn {
  width: 34px; padding: 5px 4px; background: var(--ch-bone); color: #05080b;
  border: none; cursor: pointer; display: flex; flex-direction: column; align-items: center; gap: 3px;
}
.sp-wafer-btn:hover { background: var(--ch-acid); }
.sp-code { font-size: 8px; font-weight: 900; }
.sp-ladder {
  flex: 1; width: 100%; overflow-y: auto;
  display: flex; flex-direction: column; align-items: center; padding: 6px 0;
}
.sp-conn { width: 1.5px; height: 10px; background: #263847; flex-shrink: 0; }
.sp-node-pip {
  width: 24px; height: 24px; flex-shrink: 0; background: #0b1218;
  border: 1.5px solid var(--ch-bio); color: var(--ch-bone);
  font-size: 7.5px; font-weight: 900; display: flex; align-items: center; justify-content: center;
  cursor: pointer; position: relative;
}
.sp-node-pip.is-root { background: var(--ch-bone); color: #05080b; border-color: var(--ch-bone); }
.sp-node-pip.is-ephem { border-color: var(--ch-decay); border-style: dashed; color: var(--ch-decay); }
.sp-node-pip.is-act {
  background: var(--ch-acid); color: #050804; border-color: #fff;
  box-shadow: 0 0 0 2px #060a0e, 0 0 0 3.5px var(--ch-acid);
}
.sp-node-pip:hover { transform: scale(1.1); z-index: 2; }
.sp-bot-btns { display: flex; flex-direction: column; gap: 5px; align-items: center; }
.sp-act-btn {
  width: 34px; height: 28px; background: #0c141c;
  border: 1px solid #263847; color: var(--ch-bone); font-size: 11px; font-weight: 900; cursor: pointer;
}
.sp-act-btn:hover { background: var(--ch-acid); color: #050804; border-color: var(--ch-acid); }

/* ==================== FULL-SCREEN MACRO ARRAY ==================== */
.global-overlay {
  position: fixed; inset: 36px 0 0 0;
  background: #030507; padding: 8px; z-index: 120;
  display: none; flex-direction: column; color: var(--ch-bone);
}
.global-overlay.open { display: flex; animation: crtShutter 0.16s steps(4, end); }
@keyframes crtShutter {
  0% { clip-path: inset(46% 0 46% 0); filter: brightness(2.0); }
  100% { clip-path: inset(0 0 0 0); filter: brightness(1); }
}
.global-glass {
  flex: 1; min-height: 0; display: flex; flex-direction: column;
  background: var(--cv-chamber); border: 1px solid var(--cv-line-mid);
  position: relative; overflow: hidden;
}
.gl-top {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 6px 10px; background: var(--cv-bezel); border-bottom: 1px solid var(--cv-line-dim);
  flex-shrink: 0; flex-wrap: wrap; position: relative; z-index: 30; overflow: visible;
}
.gl-brand {
  display: flex; align-items: center; gap: 6px;
  font-size: 12px; font-weight: 900; color: var(--ch-acid); letter-spacing: 0.06em;
}
.gl-mid { display: flex; align-items: center; gap: 8px; flex: 1; justify-content: center; flex-wrap: wrap; }
.gl-mid-btns { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.gl-search-inp {
  width: 170px; height: 24px; padding: 0 7px; background: #070c11;
  border: 1px solid var(--cv-line-mid); color: var(--ch-bone); font-size: 9.5px; outline: none;
}
.gl-search-inp:focus { border-color: var(--ch-acid); }
.gl-tool-btn {
  height: 24px; padding: 0 8px; background: #0a1016;
  border: 1px solid var(--cv-line-mid); color: var(--cv-ink-sec);
  font-size: 8.8px; font-weight: 800; cursor: pointer;
  display: inline-flex; align-items: center; gap: 4px; white-space: nowrap;
}
.gl-tool-btn:hover { border-color: var(--ch-bone); color: var(--ch-bone); }
.gl-tool-btn.act { background: var(--ch-acid); color: var(--ch-acid-ink); border-color: var(--ch-acid); }
.gl-tool-btn.em-expand { border-color: rgba(44, 230, 168, 0.55); color: var(--ch-bio); }
.gl-tool-btn.em-expand:hover, .gl-tool-btn.em-expand.act { background: var(--ch-bio); color: #04120c; border-color: var(--ch-bio); }
.gl-tool-btn.em-sweep { border-color: rgba(255, 136, 26, 0.65); color: var(--ch-bridge); }
.gl-tool-btn.em-sweep:hover, .gl-tool-btn.em-sweep.sweeping { background: var(--ch-bridge); color: #090500; border-color: var(--ch-bridge); }
.gl-divider { width: 1px; height: 16px; background: var(--cv-line-mid); display: inline-block; margin: 0 2px; }
.gl-export-wrap { position: relative; display: inline-flex; align-items: center; }
.gl-tool-btn.em-export { border-color: rgba(191, 255, 0, 0.35); color: var(--ch-bone); }
.gl-tool-btn.em-export:hover { border-color: var(--ch-acid); color: var(--ch-acid); }
.gl-tool-btn.em-export.act { background: var(--ch-acid); color: var(--ch-acid-ink); border-color: var(--ch-acid); }
.gl-export-menu {
  position: absolute; top: calc(100% + 5px); right: 0; z-index: 40;
  min-width: 172px; padding: 4px;
  background: rgba(8, 13, 19, 0.98);
  border: 1px solid #2b4156; border-top: 2px solid var(--ch-acid);
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.72);
  display: flex; flex-direction: column; gap: 3px;
}
.gl-export-menu[hidden] { display: none; }
.gl-export-item {
  width: 100%; height: 26px; padding: 0 8px;
  background: #0b1219; border: 1px solid transparent;
  color: var(--ch-bone); font-size: 9px; font-weight: 800;
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  cursor: pointer; text-align: left; white-space: nowrap;
}
.gl-export-item:hover {
  background: #13212f; border-color: var(--ch-acid); color: var(--ch-acid);
}
.gl-export-item-title { letter-spacing: 0.03em; }
.gl-export-item-ext { font-size: 8px; color: var(--ch-bio); font-weight: 700; }
.gl-export-item:hover .gl-export-item-ext { color: var(--ch-acid); }
.gl-top-right { display: flex; align-items: center; gap: 10px; font-size: 8.5px; color: var(--cv-ink-sec); }
.gl-close-btn {
  height: 24px; padding: 0 9px; background: #18090d; border: 1px solid var(--ch-decay);
  color: var(--ch-decay); font-size: 8.8px; font-weight: 900; cursor: pointer;
}
.gl-close-btn:hover { background: var(--ch-decay); color: #fff; }

.gl-stage {
  flex: 1; min-height: 0; position: relative; overflow: hidden;
  cursor: grab; user-select: none;
}
.gl-stage:active { cursor: grabbing; }
.gl-stage canvas.optic-canvas {
  position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 1;
}
.gl-stage svg.global-graph-svg {
  position: absolute; inset: 0; width: 100%; height: 100%; z-index: 3; display: block;
}
.global-graph-svg.has-gl-hover .gl-sector-g:not(.gl-hl) { opacity: 0.24; }
.global-graph-svg.has-gl-hover .gl-cross-g:not(.gl-hl) { opacity: 0.14; }
.gl-chip-g .gl-sel-ring { opacity: 0; pointer-events: none; }
.gl-chip-g.is-gl-selected .gl-sel-ring { opacity: 1; }
.gl-chip-g.is-gl-selected .gl-chip-bg { stroke: var(--ch-acid); stroke-width: 1.6; }
.gl-chip-g:hover .gl-chip-bg { stroke: var(--ch-bio); fill: #162432; }
.gl-head-btn:hover rect { stroke: var(--ch-bone); fill: rgba(232, 236, 230, 0.12); }
.gl-head-btn:hover path { stroke: var(--ch-bone); }
.gl-cursor-probe {
  position: absolute; top: 8px; left: 10px; z-index: 10; pointer-events: none;
  background: rgba(5, 9, 13, 0.86); border-left: 2px solid var(--ch-acid);
  padding: 3px 8px; font-size: 8.2px; color: var(--cv-ink-sec);
}

/* Floating Bottom-Right HUD Stack (Sector Notebook + Node Inspector) */
.gl-right-hud-stack {
  position: absolute; right: 16px; bottom: 16px; z-index: 18;
  width: 340px; max-width: calc(100% - 32px);
  display: flex; flex-direction: column; align-items: stretch; gap: 0;
  box-sizing: border-box; pointer-events: none;
}
.gl-right-hud-stack.has-notebook {
  top: 12px; width: 446px;
}
.gl-right-hud-stack.has-notebook.is-nb-collapsed {
  top: auto; width: 340px;
}
.gl-right-hud-stack > * { pointer-events: auto; box-sizing: border-box; width: 100%; }

.gl-notebook-panel {
  flex: 1 1 auto; min-height: 0;
  background: rgba(8, 13, 19, 0.96);
  border: 1px solid #223444; border-top: 2px solid var(--ch-bio); border-bottom: none;
  box-shadow: 0 14px 38px rgba(0, 0, 0, 0.65);
  display: flex; flex-direction: column;
  cursor: default; user-select: text;
}
.gl-notebook-panel[hidden] { display: none; }
.gl-notebook-panel.is-collapsed {
  flex: 0 0 auto;
}
.gl-notebook-panel.is-collapsed .gl-nb-head {
  border-bottom: none;
}
.gl-notebook-panel.is-collapsed .gl-nb-split {
  display: none;
}
.gl-nb-head {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 7px 11px; background: #0b131c; border-bottom: 1px solid #172532;
  flex-shrink: 0;
}
.gl-nb-title {
  font-size: 8.6px; font-weight: 900; color: var(--ch-bio);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.gl-nb-title-btn {
  background: transparent; border: none; padding: 0; margin: 0;
  text-align: left; cursor: pointer; flex: 1 1 auto; min-width: 0;
  transition: color 0.08s;
}
.gl-nb-title-btn:hover { color: var(--ch-acid); }
.gl-nb-actions { display: inline-flex; align-items: center; gap: 5px; flex-shrink: 0; }
.gl-nb-icon-btn {
  width: 24px; height: 24px; box-sizing: border-box; padding: 0; border-radius: 2px;
  border: 1px solid #243646; background: #0f1822; color: #a9becf;
  cursor: pointer; display: inline-flex; align-items: center; justify-content: center;
  transition: background 0.08s, border-color 0.08s, color 0.08s;
}
.gl-nb-icon-btn:hover { border-color: var(--ch-bone); color: var(--ch-bone); background: #16222e; }
.gl-nb-icon-btn.is-primary {
  border-color: var(--ch-acid); background: var(--ch-acid); color: var(--ch-acid-ink);
}
.gl-nb-icon-btn.is-primary:hover { filter: brightness(1.08); }
.gl-nb-icon-btn.is-danger {
  border-color: rgba(255, 51, 75, 0.45); background: rgba(255, 51, 75, 0.08); color: #ff6b7c;
}
.gl-nb-icon-btn.is-danger:hover,
.gl-nb-icon-btn.is-danger-solid {
  border-color: var(--ch-decay); background: var(--ch-decay); color: #ffffff;
}
.gl-nb-split {
  flex: 1 1 auto; min-height: 0;
  display: grid; grid-template-columns: 128px minmax(0, 1fr);
}
.gl-nb-list {
  border-right: 1px solid #162430; background: #070c12;
  overflow-y: auto; display: flex; flex-direction: column; min-height: 0;
}
.gl-nb-item {
  border: none; border-bottom: 1px solid #111b24; border-left: 2px solid transparent;
  background: transparent; color: #8da4b6;
  padding: 8px 9px; text-align: left; cursor: pointer;
  display: flex; flex-direction: column; gap: 2px;
  transition: background 0.08s, color 0.08s;
}
.gl-nb-item:hover { background: rgba(44, 230, 168, 0.06); color: #d9e6f0; }
.gl-nb-item.act {
  background: rgba(200, 255, 0, 0.08); border-left-color: var(--ch-acid); color: #f1f6fa;
}
.gl-nb-item-name {
  font-size: 11px; font-weight: 800; line-height: 1.25;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.gl-nb-item-code { font-size: 7.4px; color: #5b7386; }
.gl-nb-item.act .gl-nb-item-code { color: var(--ch-acid); }

.gl-nb-pane {
  display: flex; flex-direction: column; min-width: 0; min-height: 0;
  padding: 9px 11px;
}
.gl-nb-pane-meta {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  padding-bottom: 6px; margin-bottom: 6px; border-bottom: 1px dashed #192836;
  font-size: 8.2px; flex-shrink: 0;
}
.gl-nb-pane-name {
  color: var(--ch-bone); font-weight: 900;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.gl-nb-pane-len { color: #61788a; flex-shrink: 0; }
.gl-nb-text {
  flex: 1; overflow-y: auto; font-size: 11.8px; line-height: 1.62; color: #dbe6ef;
  white-space: pre-wrap; word-break: break-word; cursor: text;
}
.gl-nb-textarea {
  flex: 1; width: 100%; resize: none; box-sizing: border-box;
  border: 1px solid rgba(200, 255, 0, 0.48); background: #04080c; color: #edf4f9;
  padding: 7px 8px; font-family: inherit; font-size: 11.6px; line-height: 1.55;
  outline: none;
}
.gl-nb-textarea:focus { border-color: var(--ch-acid); }
.gl-nb-foot { font-size: 7.4px; color: #637a8c; margin-top: 5px; flex-shrink: 0; }

.gl-inspector-dock {
  flex-shrink: 0;
  background: rgba(8, 13, 19, 0.96);
  border: 1px solid #223444; border-top: 2px solid var(--ch-acid);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.62);
  padding: 10px 13px 12px;
  cursor: default; user-select: text;
}
.gl-insp-head {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  font-size: 8.2px; font-weight: 900; margin-bottom: 4px;
}
.gl-insp-code { color: var(--ch-acid); }
.gl-turns-lbl { color: #6e8699; font-size: 7.8px; }
.gl-turns-lbl.is-note {
  color: var(--ch-bio); padding: 0 4px; border: 1px solid rgba(44, 230, 168, 0.4);
  background: rgba(44, 230, 168, 0.1);
}
.gl-insp-title {
  font-size: 17px; font-weight: 900; line-height: 1.18;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.gl-insp-meta {
  font-size: 8.5px; margin-top: 3px;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.gls-insp-actions {
  display: flex; align-items: stretch; gap: 8px; margin-top: 10px;
}
.gls-teleport-btn,
.gls-del-btn {
  height: 30px; box-sizing: border-box; border-radius: 2px;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 10px; font-weight: 900; line-height: 1; white-space: nowrap;
  cursor: pointer; transition: filter 0.08s, background 0.08s, color 0.08s, border-color 0.08s;
}
.gls-teleport-btn {
  flex: 1 1 auto; padding: 0 12px;
  background: var(--ch-acid); color: var(--ch-acid-ink);
  border: 1px solid var(--ch-acid);
}
.gls-teleport-btn:hover { filter: brightness(1.08); }
.gls-del-btn {
  flex: 0 0 auto; padding: 0 12px;
  border: 1px solid rgba(255, 51, 75, 0.58); background: rgba(255, 51, 75, 0.1);
  color: #ff6b7c;
}
.gls-del-btn:hover { background: var(--ch-decay); border-color: var(--ch-decay); color: #ffffff; }
.gl-insp-msg-scroll {
  margin-top: 9px; padding-top: 8px; border-top: 1px solid #16232e;
  max-height: 82px; overflow-y: auto;
  font-size: 11px; color: var(--cv-ink-sec); line-height: 1.48;
}
.gl-insp-note-preview {
  display: flex; align-items: flex-start; gap: 6px;
  white-space: pre-wrap; word-break: break-word; color: #cfdce6;
}
.gl-insp-note-tag {
  flex-shrink: 0; font-size: 7.5px; font-weight: 900; color: var(--ch-bio);
  border: 1px solid rgba(44, 230, 168, 0.4); padding: 1px 4px; margin-top: 1px;
}
.gl-insp-msg-row {
  margin-bottom: 5px; padding-bottom: 5px; border-bottom: 1px dashed #1d2a36;
}
.gl-insp-msg-row:last-child { margin-bottom: 0; padding-bottom: 0; border-bottom: none; }

/* Macro Array Delete Confirmation Dialog */
.gl-del-modal-backdrop {
  position: absolute; inset: 0; z-index: 40;
  background: rgba(3, 6, 10, 0.72);
  display: flex; align-items: center; justify-content: center;
  padding: 20px;
}
.gl-del-modal-backdrop[hidden] { display: none; }
.gl-del-modal {
  width: 396px; max-width: 100%;
  background: #080d12; border: 1.5px solid var(--ch-decay);
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.78);
  padding: 14px 16px 15px;
  animation: cvHudPopIn 0.13s ease-out;
}
.gl-del-modal-title {
  color: var(--ch-decay); font-size: 10.5px; font-weight: 900; margin-bottom: 8px;
}
.gl-del-modal-body {
  font-size: 12.2px; line-height: 1.62; color: #d6e1ea; margin-bottom: 14px;
}
.gl-del-modal-body strong { color: #ffffff; font-weight: 800; }
.gl-del-modal-actions {
  display: flex; align-items: center; justify-content: flex-end; gap: 8px;
}
.gl-del-modal-cancel,
.gl-del-modal-confirm {
  height: 30px; box-sizing: border-box; padding: 0 13px; border-radius: 2px;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 10.5px; font-weight: 900; cursor: pointer;
}
.gl-del-modal-cancel {
  border: 1px solid #2b3c4b; background: #0d141c; color: #b5c6d4;
}
.gl-del-modal-cancel:hover { border-color: var(--ch-bone); color: var(--ch-bone); }
.gl-del-modal-confirm {
  border: 1px solid var(--ch-decay); background: var(--ch-decay); color: #05080b;
}
.gl-del-modal-confirm:hover { filter: brightness(1.08); }

/* Non-destructive CSS Custom Highlight API styles for live DSH chat messages */
::highlight(cortex-term-exists) {
  background-color: rgba(44, 230, 168, 0.16);
  color: #9ef2d4;
  text-decoration-line: underline;
  text-decoration-style: solid;
  text-decoration-color: rgba(44, 230, 168, 0.92);
  text-decoration-thickness: 1.5px;
}
::highlight(cortex-term-spawn) {
  background-color: rgba(255, 51, 75, 0.14);
  color: #ffb8c2;
  text-decoration-line: underline;
  text-decoration-style: dashed;
  text-decoration-color: rgba(255, 51, 75, 0.92);
  text-decoration-thickness: 1.5px;
}
.cortex-term-tip {
  position: fixed; z-index: 165; pointer-events: none;
  background: rgba(6, 10, 14, 0.96); border: 1px solid #263644;
  border-left: 2px solid var(--ch-acid);
  color: var(--ch-bone); padding: 4px 8px; font-size: 9.5px;
  max-width: 300px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  opacity: 0; transition: opacity 0.08s;
}
.cortex-term-tip.show { opacity: 1; }

/* Signal Lost & Sector Deletion UI */
.signal-lost-banner {
  position: absolute; top: 18px; left: 22px; right: 10px; z-index: 22;
  display: none; align-items: center; justify-content: space-between; gap: 8px;
  padding: 5px 9px; background: rgba(34, 6, 12, 0.94);
  border: 1px solid var(--ch-decay); border-left: 3px solid var(--ch-decay);
  color: #ffd0d6; font-size: 8.5px; font-weight: 800; pointer-events: none;
}
.signal-lost-banner.show { display: flex; }
.bio-visor-stage.signal-lost svg.local-graph-svg {
  filter: saturate(0.45) contrast(1.04);
}
.gls-signal-lost-pill {
  flex: 1 1 auto; height: 30px; box-sizing: border-box;
  display: inline-flex; align-items: center; justify-content: center; gap: 5px;
  border: 1px solid var(--ch-decay); background: rgba(255, 51, 75, 0.14);
  color: #ffb3bc; font-size: 8.8px; font-weight: 900; padding: 0 9px;
}

/* Composer Twin-Module Tactical Controls & HUD Overlays */
@keyframes cvLedPulse {
  0%, 100% { opacity: 1; box-shadow: 0 0 6px currentColor; }
  50% { opacity: 0.42; box-shadow: 0 0 2px currentColor; }
}
@keyframes cvScanSweepBtn {
  0% { transform: translateX(-120%) skewX(-22deg); }
  100% { transform: translateX(260%) skewX(-22deg); }
}
@keyframes cvHudPopIn {
  0% { opacity: 0; transform: translateY(6px) scale(0.97); }
  100% { opacity: 1; transform: translateY(0) scale(1); }
}
.cv-composer-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 9px 0 8px;
  border: 1px solid #2a3c4a;
  background:
    repeating-linear-gradient(
      0deg,
      rgba(255, 255, 255, 0.025) 0px,
      rgba(255, 255, 255, 0.025) 1px,
      transparent 1px,
      transparent 3px
    ),
    linear-gradient(135deg, #091017 0%, #0d161f 100%);
  color: #dce4ea;
  font-family: 'JetBrains Mono', Consolas, 'PingFang SC', 'Microsoft YaHei', monospace;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.03em;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  overflow: hidden;
  clip-path: polygon(5px 0, 100% 0, 100% calc(100% - 5px), calc(100% - 5px) 100%, 0 100%, 0 5px);
  transition: border-color 0.14s ease, box-shadow 0.14s ease, transform 0.12s ease, background 0.14s ease;
}
.cv-composer-glyph {
  display: none;
  width: 12px;
  height: 12px;
  flex-shrink: 0;
}
.cv-composer-btn::before {
  content: '';
  position: absolute;
  left: 0;
  top: 4px;
  bottom: 4px;
  width: 2px;
  background: #647c90;
  transition: background 0.14s ease, box-shadow 0.14s ease;
}
.cv-composer-btn::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 26px;
  background: linear-gradient(90deg, transparent, rgba(200, 255, 0, 0.22), transparent);
  transform: translateX(-140%) skewX(-22deg);
  pointer-events: none;
}
.cv-composer-btn:hover {
  border-color: #c8ff00;
  color: #f2f8ec;
  box-shadow: 0 0 12px rgba(200, 255, 0, 0.2), inset 0 0 10px rgba(200, 255, 0, 0.08);
  transform: translateY(-0.5px);
}
.cv-composer-btn:hover::before {
  background: #c8ff00;
  box-shadow: 0 0 6px #c8ff00;
}
.cv-composer-btn:hover::after {
  animation: cvScanSweepBtn 0.65s ease-out;
}
.cv-composer-btn:active {
  transform: translateY(0.5px);
}
.cv-composer-btn.is-active {
  border-color: rgba(200, 255, 0, 0.78);
  background:
    repeating-linear-gradient(
      0deg,
      rgba(200, 255, 0, 0.05) 0px,
      rgba(200, 255, 0, 0.05) 1px,
      transparent 1px,
      transparent 3px
    ),
    linear-gradient(135deg, #0d160b 0%, #13210d 100%);
  color: #c8ff00;
  box-shadow: 0 0 10px rgba(200, 255, 0, 0.18), inset 0 0 12px rgba(200, 255, 0, 0.06);
}
.cv-composer-btn.is-active::before {
  background: #c8ff00;
  box-shadow: 0 0 6px #c8ff00;
}
.cv-composer-btn.is-picking {
  border-color: #c8ff00;
  background: linear-gradient(135deg, #172408 0%, #0e1808 100%);
  color: #c8ff00;
  box-shadow: 0 0 14px rgba(200, 255, 0, 0.32);
}
.cv-composer-btn.is-picking::before {
  background: #c8ff00;
  animation: cvLedPulse 0.9s infinite;
}
.cv-composer-btn.is-lost {
  border-color: rgba(255, 51, 75, 0.8);
  background: linear-gradient(135deg, #1d090d 0%, #120609 100%);
  color: #ff6b7d;
  box-shadow: 0 0 10px rgba(255, 51, 75, 0.22);
}
.cv-composer-btn.is-lost::before {
  background: #ff334b;
  animation: cvLedPulse 1.1s infinite;
}
.cv-composer-code-pill {
  display: inline-flex;
  align-items: center;
  padding: 0 4px;
  height: 15px;
  font-size: 9.5px;
  font-weight: 900;
  line-height: 15px;
  background: #c8ff00;
  color: #050804;
  letter-spacing: 0.02em;
}
.cv-composer-btn.is-lost .cv-composer-code-pill {
  background: #ff334b;
  color: #050804;
}
.cv-composer-sub {
  font-size: 9.5px;
  font-weight: 700;
  opacity: 0.72;
}
.cv-composer-btn.is-compact {
  width: 24px;
  min-width: 24px;
  max-width: 24px;
  height: 24px;
  padding: 0;
  gap: 0;
  justify-content: center;
  border-radius: 0;
  clip-path: none;
  background: #0d1218;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-top: 2px solid #485866;
  color: #7e92a3;
  box-shadow: none;
}
.cv-composer-btn.is-compact::before,
.cv-composer-btn.is-compact::after {
  display: none;
}
.cv-composer-btn.is-compact:hover {
  background: #131b24;
  border-color: rgba(200, 255, 0, 0.55);
  border-top-color: #c8ff00;
  color: #e6ff8a;
  box-shadow: none;
}
.cv-composer-btn.is-compact .cv-composer-glyph {
  display: block;
}
.cv-composer-btn.is-compact.is-active {
  background: #0d130c;
  border-color: rgba(255, 255, 255, 0.14);
  border-top: 2px solid #c8ff00;
  color: #c8ff00;
  box-shadow: none;
}
.cv-composer-btn.is-compact.is-active:hover {
  background: #131d10;
  border-color: rgba(200, 255, 0, 0.55);
  border-top-color: #c8ff00;
}
.cv-composer-btn.is-compact.is-picking {
  border-top: 2px solid #c8ff00;
  color: #c8ff00;
  box-shadow: none;
}
.cv-composer-btn.is-compact.is-picking .cv-composer-glyph {
  animation: cvLedPulse 0.9s infinite;
}
.cv-composer-btn.is-compact.is-lost {
  background: #160a0d;
  border-color: rgba(255, 51, 75, 0.28);
  border-top: 2px solid #ff334b;
  color: #ff4d63;
  box-shadow: none;
}
.cv-composer-btn.is-compact .cv-composer-code-pill,
.cv-composer-btn.is-compact .cv-composer-sub,
.cv-composer-btn.is-compact .cv-composer-full-txt {
  display: none;
}
.cv-scan-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 7px;
  border: 1px solid #263644;
  background:
    repeating-linear-gradient(
      0deg,
      rgba(255, 255, 255, 0.02) 0px,
      rgba(255, 255, 255, 0.02) 1px,
      transparent 1px,
      transparent 3px
    ),
    #090e14;
  color: #7c92a4;
  font-family: 'JetBrains Mono', Consolas, 'PingFang SC', 'Microsoft YaHei', monospace;
  font-size: 10.5px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  overflow: hidden;
  clip-path: polygon(5px 0, 100% 0, 100% calc(100% - 5px), calc(100% - 5px) 100%, 0 100%, 0 5px);
  transition: border-color 0.14s ease, box-shadow 0.14s ease, color 0.14s ease, transform 0.12s ease;
}
.cv-scan-btn:hover {
  border-color: #2ce6a8;
  color: #d6fff0;
  transform: translateY(-0.5px);
}
.cv-scan-btn.is-on {
  border-color: rgba(44, 230, 168, 0.72);
  background:
    repeating-linear-gradient(
      0deg,
      rgba(44, 230, 168, 0.055) 0px,
      rgba(44, 230, 168, 0.055) 1px,
      transparent 1px,
      transparent 3px
    ),
    linear-gradient(135deg, #071714 0%, #0a1f1b 100%);
  color: #2ce6a8;
  box-shadow: 0 0 10px rgba(44, 230, 168, 0.16), inset 0 0 10px rgba(44, 230, 168, 0.06);
}
.cv-scan-led {
  width: 5px;
  height: 5px;
  background: #526372;
  display: inline-block;
  flex-shrink: 0;
}
.cv-scan-btn.is-on .cv-scan-led {
  background: #2ce6a8;
  color: #2ce6a8;
  animation: cvLedPulse 1.8s infinite;
}
@keyframes cvSpin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
.cv-scan-btn.is-busy {
  border-color: rgba(200, 255, 0, 0.78);
  box-shadow: 0 0 12px rgba(200, 255, 0, 0.2), inset 0 0 8px rgba(44, 230, 168, 0.08);
}
.cv-scan-spinner {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: 1.5px solid rgba(44, 230, 168, 0.24);
  border-top-color: #c8ff00;
  border-right-color: #2ce6a8;
  display: inline-block;
  flex-shrink: 0;
  animation: cvSpin 0.75s linear infinite;
}
.cv-scan-state {
  font-size: 9px;
  font-weight: 900;
  padding: 0 4px;
  height: 14px;
  line-height: 14px;
  background: rgba(124, 146, 164, 0.16);
  color: #7c92a4;
}
.cv-scan-btn.is-on .cv-scan-state {
  background: rgba(44, 230, 168, 0.22);
  color: #7affd2;
}
.cv-scan-glyph {
  display: none;
  width: 12px;
  height: 12px;
  flex-shrink: 0;
}
.cv-scan-btn.is-compact {
  width: 24px;
  min-width: 24px;
  max-width: 24px;
  height: 24px;
  padding: 0;
  gap: 0;
  justify-content: center;
  border-radius: 0;
  clip-path: none;
  background: #0d1218;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-top: 2px solid #3c4b57;
  color: #637687;
  box-shadow: none;
}
.cv-scan-btn.is-compact:hover {
  background: #131c22;
  border-color: rgba(44, 230, 168, 0.55);
  border-top-color: #2ce6a8;
  color: #8fffda;
  box-shadow: none;
}
.cv-scan-btn.is-compact.is-on {
  background: #091413;
  border-color: rgba(255, 255, 255, 0.14);
  border-top: 2px solid #2ce6a8;
  color: #2ce6a8;
  box-shadow: none;
}
.cv-scan-btn.is-compact.is-on:hover {
  background: #0e1e1c;
  border-color: rgba(44, 230, 168, 0.55);
  border-top-color: #2ce6a8;
}
.cv-scan-btn.is-compact.is-busy {
  border-top: 2px solid #c8ff00;
  box-shadow: none;
}
.cv-scan-btn.is-compact .cv-scan-lbl,
.cv-scan-btn.is-compact .cv-scan-state,
.cv-scan-btn.is-compact .cv-scan-led {
  display: none;
}
.cv-scan-btn.is-compact .cv-scan-glyph {
  display: block;
}
.cv-scan-btn.is-compact .cv-scan-spinner {
  width: 10px;
  height: 10px;
  border-radius: 0;
}
.cv-hud-popover {
  position: fixed;
  width: 306px;
  z-index: 99999;
  background:
    repeating-linear-gradient(
      0deg,
      rgba(200, 255, 0, 0.025) 0px,
      rgba(200, 255, 0, 0.025) 1px,
      transparent 1px,
      transparent 4px
    ),
    rgba(6, 11, 16, 0.98);
  border: 1px solid rgba(200, 255, 0, 0.78);
  border-top: 2px solid #c8ff00;
  box-shadow: 0 18px 42px rgba(0, 0, 0, 0.85), 0 0 22px rgba(200, 255, 0, 0.14);
  color: #e8ece6;
  font-family: 'PingFang SC', 'Microsoft YaHei', sans-serif;
  clip-path: polygon(0 0, calc(100% - 10px) 0, 100% 10px, 100% 100%, 10px 100%, 0 calc(100% - 10px));
  animation: cvHudPopIn 0.13s ease-out;
}
.cv-visor-popover {
  position: fixed;
  width: 286px;
  z-index: 99999;
  background:
    repeating-linear-gradient(
      0deg,
      rgba(200, 255, 0, 0.022) 0px,
      rgba(200, 255, 0, 0.022) 1px,
      transparent 1px,
      transparent 4px
    ),
    rgba(6, 11, 16, 0.98);
  border: 1px solid rgba(200, 255, 0, 0.72);
  border-top: 2px solid #c8ff00;
  box-shadow: 0 16px 38px rgba(0, 0, 0, 0.88), 0 0 18px rgba(200, 255, 0, 0.12);
  color: #e8ece6;
  font-family: 'PingFang SC', 'Microsoft YaHei', sans-serif;
}
.cv-vp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 5px 10px;
  background: rgba(200, 255, 0, 0.09);
  border-bottom: 1px solid rgba(200, 255, 0, 0.24);
  font-size: 9px;
  font-weight: 900;
  color: #c8ff00;
  letter-spacing: 0.04em;
}
.cv-vp-body {
  padding: 9px 11px 10px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.cv-vp-meta {
  font-size: 9.5px;
  color: #8ea5b8;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.cv-vp-field {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.cv-vp-label {
  font-size: 9px;
  font-weight: 800;
  color: #9eb3c4;
}
.cv-vp-input {
  width: 100%;
  box-sizing: border-box;
  height: 28px;
  padding: 0 8px;
  background: #04080c;
  border: 1px solid #2b3b49;
  color: #edf3f7;
  font-size: 11.5px;
  font-family: inherit;
  outline: none;
}
.cv-vp-input:focus {
  border-color: #c8ff00;
}
.cv-vp-err {
  font-size: 9px;
  color: #ff5d70;
  line-height: 1.4;
  display: none;
}
.cv-vp-err.show {
  display: block;
}
.cv-vp-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 2px;
}
.cv-vp-btn {
  border: 1px solid #2d3e4d;
  background: #0a1016;
  color: #9eb3c4;
  font-size: 10px;
  font-weight: 800;
  padding: 4px 10px;
  cursor: pointer;
}
.cv-vp-btn:hover:not(:disabled) {
  border-color: #e8ece6;
  color: #e8ece6;
}
.cv-vp-btn.primary {
  border-color: #c8ff00;
  background: #c8ff00;
  color: #060904;
}
.cv-vp-btn.primary:hover:not(:disabled) {
  background: #dcff57;
  color: #060904;
}
.cv-vp-btn:disabled {
  opacity: 0.55;
  cursor: wait;
}
.cv-hud-banner {
  position: fixed;
  top: 14px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 99998;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 13px;
  background:
    repeating-linear-gradient(
      0deg,
      rgba(200, 255, 0, 0.03) 0px,
      rgba(200, 255, 0, 0.03) 1px,
      transparent 1px,
      transparent 3px
    ),
    rgba(6, 11, 16, 0.97);
  border: 1px solid #c8ff00;
  border-left: 3px solid #c8ff00;
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.82), 0 0 18px rgba(200, 255, 0, 0.18);
  color: #e8ece6;
  font-size: 11.5px;
  font-family: 'JetBrains Mono', Consolas, 'PingFang SC', 'Microsoft YaHei', monospace;
  clip-path: polygon(0 0, calc(100% - 8px) 0, 100% 8px, 100% 100%, 0 100%);
}
.cv-row-badge {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 0 5px 0 4px;
  height: 16px;
  border: 1px solid rgba(200, 255, 0, 0.52);
  border-left: 2px solid #c8ff00;
  background: rgba(11, 19, 10, 0.92);
  color: #c8ff00;
  font-size: 9.5px;
  font-weight: 900;
  font-family: 'JetBrains Mono', Consolas, monospace;
  line-height: 14px;
  flex-shrink: 0;
  clip-path: polygon(0 0, calc(100% - 4px) 0, 100% 4px, 100% 100%, 0 100%);
}
.cv-row-badge.is-lost {
  border-color: rgba(255, 51, 75, 0.72);
  border-left-color: #ff334b;
  background: rgba(28, 7, 12, 0.92);
  color: #ff6b7d;
}

/* Toast */
.crt-toast {
  position: fixed; bottom: 18px; left: 50%; transform: translateX(-50%) translateY(10px);
  background: rgba(6, 10, 14, 0.96); border: 1px solid var(--ch-acid);
  color: var(--ch-acid); padding: 6px 14px; font-size: 10px; font-weight: 800;
  z-index: 160; pointer-events: none; opacity: 0; transition: opacity 0.14s, transform 0.14s;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.65);
}
.crt-toast.is-warn {
  background: rgba(26, 7, 12, 0.97); border-color: var(--ch-decay);
  color: #ffd0d6;
}
.crt-toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }

/* DSH Native Settings Section: CORTEX.CV */
.cv-set-root {
  display: flex; flex-direction: column; gap: 16px;
  padding: 4px 2px 24px;
  color: var(--dsw-alias-label-primary, #e6edf3);
  font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif;
  max-width: 720px;
}
.cv-set-header {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 12px;
  padding-bottom: 12px; border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(255,255,255,0.08));
}
.cv-set-title {
  font-size: 16px; font-weight: 700; margin: 0 0 4px;
  color: var(--dsw-alias-label-primary, #f0f6fc);
}
.cv-set-sub {
  font-size: 12px; line-height: 1.5; margin: 0;
  color: var(--dsw-alias-label-secondary, #8b949e);
}
.cv-set-card {
  display: flex; flex-direction: column; gap: 12px;
  padding: 14px 16px; border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1, rgba(255,255,255,0.03));
  border: 1px solid var(--dsw-alias-border-l1, rgba(255,255,255,0.09));
}
.cv-set-card-head {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
}
.cv-set-card-title {
  font-size: 13px; font-weight: 600;
  color: var(--dsw-alias-label-primary, #e6edf3);
}
.cv-set-badge {
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 11px; padding: 2px 8px; border-radius: 6px;
  background: var(--dsw-alias-bg-layer-2, rgba(255,255,255,0.06));
  border: 1px solid var(--dsw-alias-border-l1, rgba(255,255,255,0.1));
  color: var(--dsw-alias-label-secondary, #9aa4b2);
}
.cv-set-modes {
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px;
}
.cv-set-mode-btn {
  display: flex; flex-direction: column; align-items: flex-start; gap: 4px;
  padding: 10px 12px; border-radius: 8px; cursor: pointer; text-align: left;
  background: var(--dsw-alias-bg-layer-2, rgba(255,255,255,0.02));
  border: 1px solid var(--dsw-alias-border-l1, rgba(255,255,255,0.1));
  color: var(--dsw-alias-label-primary, #e6edf3);
  transition: border-color 0.14s, background 0.14s;
}
.cv-set-mode-btn:hover {
  border-color: var(--dsw-alias-border-l2, rgba(255,255,255,0.22));
}
.cv-set-mode-btn.is-active {
  border-color: var(--dsw-alias-brand-primary, #3b82f6);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #3b82f6) 11%, transparent);
}
.cv-set-mode-name { font-size: 12.5px; font-weight: 600; }
.cv-set-mode-desc {
  font-size: 11px; line-height: 1.4;
  color: var(--dsw-alias-label-secondary, #8b949e);
}
.cv-set-row {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  flex-wrap: wrap;
}
.cv-set-field {
  display: flex; flex-direction: column; gap: 6px; flex: 1; min-width: 220px;
}
.cv-set-label {
  font-size: 12px; font-weight: 500;
  color: var(--dsw-alias-label-secondary, #9aa4b2);
}
.cv-set-select {
  width: 100%; height: 34px; padding: 0 10px; border-radius: 7px;
  background: var(--dsw-alias-bg-base, #11161d);
  border: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,0.16));
  color: var(--dsw-alias-label-primary, #e6edf3);
  font-size: 12.5px; outline: none;
}
.cv-set-select:focus {
  border-color: var(--dsw-alias-brand-primary, #3b82f6);
}
.cv-set-select option,
.cv-set-select optgroup {
  background: var(--dsw-alias-bg-base, #11161d);
  color: var(--dsw-alias-label-primary, #e6edf3);
}
.cv-set-actions {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
}
.cv-set-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  height: 32px; padding: 0 13px; border-radius: 7px; cursor: pointer;
  font-size: 12px; font-weight: 600;
  background: var(--dsw-alias-bg-layer-2, rgba(255,255,255,0.06));
  border: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,0.16));
  color: var(--dsw-alias-label-primary, #e6edf3);
  transition: opacity 0.14s, border-color 0.14s;
}
.cv-set-btn:hover:not(:disabled) {
  border-color: var(--dsw-alias-label-secondary, rgba(255,255,255,0.32));
}
.cv-set-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.cv-set-btn.primary {
  background: var(--dsw-alias-brand-primary, #c8ff00);
  border-color: var(--dsw-alias-brand-primary, #c8ff00);
  color: var(--dsw-alias-bg-base, #0b0f14);
  font-weight: 700;
}
.cv-set-btn.primary:hover:not(:disabled) {
  opacity: 0.88;
}
.cv-set-toggle {
  display: inline-flex; align-items: center; gap: 8px; cursor: pointer; font-size: 12.5px;
  color: var(--dsw-alias-label-primary, #e6edf3);
}
.cv-set-status {
  font-size: 12px; padding: 8px 12px; border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, rgba(255,255,255,0.04));
  border: 1px solid var(--dsw-alias-border-l1, rgba(255,255,255,0.1));
  display: flex; flex-direction: column; gap: 6px;
}
.cv-set-status.ok { border-color: var(--dsw-alias-state-success-primary, #22c55e); }
.cv-set-status.warn { border-color: var(--dsw-alias-state-warn-primary, #f59e0b); }
.cv-set-status.err { border-color: var(--dsw-alias-state-error-primary, #ef4444); }
.cv-set-chips {
  display: flex; flex-wrap: wrap; gap: 6px;
}
.cv-set-chip {
  font-size: 11.5px; padding: 2px 8px; border-radius: 5px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #3b82f6) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary, #3b82f6) 35%, transparent);
  color: var(--dsw-alias-label-primary, #e6edf3);
}
`;

const INJECTED_STYLE_DOCS = new WeakSet<Document>();

export function ensureCortexStylesInjected(doc: Document = document): void {
  if (INJECTED_STYLE_DOCS.has(doc)) return;
  const existing = doc.getElementById(STYLE_ELEMENT_ID);
  if (existing) {
    if (existing.textContent !== CORTEX_STYLES) {
      existing.textContent = CORTEX_STYLES;
    }
    INJECTED_STYLE_DOCS.add(doc);
    return;
  }
  const styleEl = doc.createElement('style');
  styleEl.id = STYLE_ELEMENT_ID;
  styleEl.textContent = CORTEX_STYLES;
  doc.head.appendChild(styleEl);
  INJECTED_STYLE_DOCS.add(doc);
}
