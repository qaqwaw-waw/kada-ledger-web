/* 咔哒账本 · 外观配色。浏览器与构建脚本共用，无第三方依赖。 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.KadaTheme = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const STORAGE_KEY = "kada-ledger-web-v1";
  const COLOR_KEYS = ["bg", "panel", "ink", "accent", "mint", "warn", "danger", "paper", "paperInk"];
  const LABELS = {
    bg: ["背景", "最外层的底色"],
    panel: ["卡片", "卡片、本子和弹层的底色"],
    ink: ["文字", "主要文字的颜色"],
    accent: ["按钮", "主按钮、选中项与强调色"],
    mint: ["收入", "收入数字与小票的入账色"],
    warn: ["提醒", "预算提醒与警示文字"],
    danger: ["危险", "删除、清空一类操作"],
    paper: ["小票纸", "账本里小票的纸张底色"],
    paperInk: ["小票字", "小票上打印的墨色"]
  };
  const PRESETS = [
    {
      id: "lcd", name: "夜光液晶", desc: "黑绿收银机 · 原味",
      colors: { bg: "#05100b", panel: "#0c2116", ink: "#dff7d2", accent: "#c7f36b", mint: "#8fe1c3", warn: "#ffc15a", danger: "#ff9d86", paper: "#c9f2c8", paperInk: "#07180e" }
    },
    {
      id: "cream", name: "奶油纸页", desc: "米白纸页 · 焦糖墨水",
      colors: { bg: "#efe5cf", panel: "#fffaf0", ink: "#24352c", accent: "#a94a20", mint: "#1b7a67", warn: "#8a5a00", danger: "#b33e2d", paper: "#fff8e3", paperInk: "#37251a" }
    },
    {
      id: "night", name: "蓝夜墨水", desc: "深靛蓝 · 薄荷荧光",
      colors: { bg: "#08111e", panel: "#101d30", ink: "#dce9f6", accent: "#79e0c7", mint: "#a3c5ff", warn: "#ffc46b", danger: "#ff9b8a", paper: "#dbe8f0", paperInk: "#0e2232" }
    },
    {
      id: "berry", name: "莓果汽水", desc: "淡莓粉 · 葡萄墨色",
      colors: { bg: "#f5e6ed", panel: "#fff6fa", ink: "#3d2738", accent: "#ad3568", mint: "#237b6c", warn: "#8c5700", danger: "#b0343e", paper: "#fff4ee", paperInk: "#432333" }
    }
  ];
  const HEX = /^#[0-9a-f]{6}$/i;

  function clone(obj) { return Object.assign({}, obj); }
  function getPreset(id) { return PRESETS.find(function (p) { return p.id === id; }) || null; }
  function color(value, fallback) { return typeof value === "string" && HEX.test(value) ? value.toLowerCase() : fallback; }
  function defaultTheme() { return { preset: "lcd", colors: clone(PRESETS[0].colors) }; }

  function normalize(raw) {
    if (!raw || typeof raw !== "object") return defaultTheme();
    const preset = getPreset(raw.preset);
    if (preset) return { preset: preset.id, colors: clone(preset.colors) };
    const colors = raw.colors && typeof raw.colors === "object" ? raw.colors : {};
    const out = {};
    for (const key of COLOR_KEYS) out[key] = color(colors[key], PRESETS[0].colors[key]);
    return { preset: "custom", colors: out };
  }

  function readCache() {
    try {
      if (typeof localStorage === "undefined") return null;
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const saved = JSON.parse(raw);
      return saved && saved.meta && saved.meta.theme ? saved.meta.theme : null;
    } catch (e) { return null; }
  }

  function rgb(hex) {
    const c = color(hex, "#000000");
    return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
  }
  function byte(n) { return Math.max(0, Math.min(255, Math.round(n))); }
  function toHex(arr) { return "#" + arr.map(function (n) { return byte(n).toString(16).padStart(2, "0"); }).join(""); }
  function mix(a, b, weight) {
    const A = rgb(a), B = rgb(b);
    return toHex([A[0] + (B[0] - A[0]) * weight, A[1] + (B[1] - A[1]) * weight, A[2] + (B[2] - A[2]) * weight]);
  }
  function rgbList(hex) { return rgb(hex).join(", "); }
  function luminance(hex) {
    return rgb(hex).map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); })
      .reduce(function (sum, v, i) { return sum + v * [0.2126, 0.7152, 0.0722][i]; }, 0);
  }
  function contrast(a, b) { const A = luminance(a), B = luminance(b); return (Math.max(A, B) + 0.05) / (Math.min(A, B) + 0.05); }
  function pickOn(bg) {
    const dark = "#07130d", light = "#fffbf3";
    return contrast(dark, bg) >= contrast(light, bg) ? dark : light;
  }

  function tokensFor(theme) {
    const t = normalize(theme);
    const c = t.colors;
    const dark = luminance(c.bg) < 0.32;
    const shade = dark ? c.bg : c.ink;
    const lineShade = dark ? c.bg : c.ink;
    const t0 = {};
    t0["--bg"] = c.bg;
    t0["--bg-deep"] = dark ? mix(c.bg, "#000000", 0.5) : mix(c.bg, c.ink, 0.16);
    t0["--bg-top"] = mix(c.panel, c.accent, dark ? 0.045 : 0.07);
    t0["--bg-mid"] = mix(c.bg, c.panel, dark ? 0.35 : 0.45);
    t0["--panel"] = c.panel;
    t0["--panel-hi"] = dark ? mix(c.panel, c.accent, 0.06) : mix(c.panel, c.accent, 0.055);
    t0["--panel-low"] = mix(c.panel, c.bg, 0.36);
    t0["--panel-tint"] = mix(c.panel, c.accent, dark ? 0.08 : 0.12);
    t0["--surface-top"] = mix(c.panel, c.accent, dark ? 0.035 : 0.06);
    t0["--surface-mid"] = mix(c.panel, c.bg, 0.36);
    t0["--field"] = mix(c.bg, c.panel, 0.46);
    t0["--field-low"] = mix(c.bg, c.panel, 0.26);
    t0["--ink"] = c.ink;
    t0["--muted"] = mix(c.ink, c.bg, dark ? 0.30 : 0.25);
    t0["--dim"] = mix(c.ink, c.bg, dark ? 0.50 : 0.40);
    t0["--faint"] = mix(c.ink, c.bg, dark ? 0.68 : 0.58);
    t0["--line-soft"] = mix(lineShade, dark ? c.mint : c.ink, dark ? 0.16 : 0.18);
    t0["--line"] = mix(lineShade, dark ? c.mint : c.ink, dark ? 0.30 : 0.31);
    t0["--line-strong"] = mix(lineShade, dark ? c.mint : c.ink, dark ? 0.48 : 0.46);
    t0["--accent"] = c.accent;
    t0["--accent-hi"] = mix(c.accent, "#ffffff", 0.30);
    t0["--accent-shade"] = mix(c.accent, shade, 0.32);
    t0["--accent-dark"] = mix(c.accent, shade, dark ? 0.48 : 0.40);
    t0["--accent-deep"] = mix(c.accent, shade, dark ? 0.62 : 0.52);
    t0["--accent-rgb"] = rgbList(c.accent);
    t0["--on-accent"] = pickOn(c.accent);
    t0["--mint"] = c.mint;
    t0["--mint-hi"] = mix(c.mint, "#ffffff", 0.25);
    t0["--mint-deep"] = mix(c.mint, shade, dark ? 0.55 : 0.36);
    t0["--mint-rgb"] = rgbList(c.mint);
    t0["--warn"] = c.warn;
    t0["--warn-mid"] = mix(c.warn, c.accent, 0.25);
    t0["--warn-bg"] = dark ? mix(c.bg, c.warn, 0.20) : mix(c.panel, c.warn, 0.12);
    t0["--warn-pale"] = mix(c.warn, "#fffaf0", 0.55);
    t0["--on-warn-pale"] = pickOn(t0["--warn-pale"]);
    t0["--danger"] = c.danger;
    t0["--danger-bg"] = dark ? mix(c.bg, c.danger, 0.13) : mix(c.panel, c.danger, 0.10);
    t0["--danger-line"] = dark ? mix(c.bg, c.danger, 0.48) : mix(c.panel, c.danger, 0.42);
    t0["--danger-ink"] = dark ? mix(c.danger, c.ink, 0.35) : mix(c.danger, c.ink, 0.18);
    t0["--paper"] = c.paper;
    t0["--paper-hi"] = mix(c.paper, "#ffffff", 0.25);
    t0["--paper-ink"] = c.paperInk;
    t0["--paper-soft"] = mix(c.paperInk, c.paper, 0.32);
    t0["--paper-mid"] = mix(c.paperInk, c.paper, 0.24);
    t0["--paper-dim"] = mix(c.paperInk, c.paper, 0.48);
    t0["--paper-faint"] = mix(c.paperInk, c.paper, 0.62);
    t0["--paper-line"] = mix(c.paperInk, c.paper, 0.22);
    t0["--paper-income"] = mix(c.paperInk, c.mint, dark ? 0.38 : 0.52);
    t0["--paper-ink-rgb"] = rgbList(c.paperInk);
    t0["--panel-rgb"] = rgbList(c.panel);
    t0["--shadow"] = t0["--bg-deep"];
    t0["--device-border"] = mix(c.panel, c.ink, dark ? 0.36 : 0.46);
    t0["--device-edge"] = mix(c.bg, c.panel, 0.40);
    t0["--device-hi"] = mix(c.panel, c.ink, 0.28);
    t0["--device-mid"] = mix(c.panel, c.ink, 0.18);
    t0["--device-low"] = mix(c.panel, c.ink, 0.10);
    t0["--device-deep"] = mix(c.panel, c.ink, 0.05);
    t0["--printer-glow"] = mix(c.panel, c.accent, 0.08);
    t0["--scrim"] = dark ? "rgba(0, 0, 0, .72)" : "rgba(38, 27, 17, .42)";
    t0["--color-scheme"] = dark ? "dark" : "light";
    return t0;
  }

  function cssText(theme, indent) {
    const tokens = tokensFor(theme), pad = indent || "";
    return Object.keys(tokens).map(function (key) { return pad + key + ": " + tokens[key] + ";"; }).join("\n");
  }

  function apply(theme) {
    const t = normalize(theme), tokens = tokensFor(t), root = document.documentElement;
    Object.keys(tokens).forEach(function (key) { root.style.setProperty(key, tokens[key]); });
    root.setAttribute("data-theme", t.preset);
    root.style.colorScheme = tokens["--color-scheme"];
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", t.colors.bg);
    return t;
  }

  // Nine distinguishable colours for summary bars, derived from the user's
  // palette. Both brighter tints and deeper shades keep charts readable on
  // either a light or dark page.
  function categoryPalette(theme) {
    const c = normalize(theme).colors;
    return [
      c.accent, c.mint, c.warn,
      mix(c.accent, c.bg, 0.35), mix(c.mint, c.bg, 0.35), mix(c.warn, c.bg, 0.35),
      mix(c.accent, c.ink, 0.35), mix(c.mint, c.ink, 0.35), mix(c.warn, c.ink, 0.35)
    ];
  }

  return {
    STORAGE_KEY: STORAGE_KEY, COLOR_KEYS: COLOR_KEYS, LABELS: LABELS, PRESETS: PRESETS,
    getPreset: getPreset, defaultTheme: defaultTheme, normalize: normalize, tokensFor: tokensFor,
    cssText: cssText, apply: apply, readCache: readCache, rgb: rgb, mix: mix,
    luminance: luminance, contrast: contrast, pickOn: pickOn, categoryPalette: categoryPalette
  };
});
