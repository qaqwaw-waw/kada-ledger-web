/* 咔哒账本 · 界面状态、本机存储、小票机结束动画、总结与备份 */
(function () {
  "use strict";

  const C = window.KadaCore;
  if (!C) throw new Error("KadaCore missing");
  const T = window.KadaTheme;
  if (!T) throw new Error("KadaTheme missing");

  const APP_VERSION = "1.0.0";
  const TX_LIMIT = 500;
  const NOTE_LIMIT = 40;
  const NAME_LIMIT = 8;
  const META_COLLECTION = "ledger_meta";
  const CATEGORY_COLLECTION = "ledger_cats";
  const META_ID = "settings";
  const PRINT_TOTAL_MS = 1750;
  const PULL_DISTANCE = 96;
  let PALETTE = T.categoryPalette(T.defaultTheme());
  const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  const PERIOD_LABELS = { week: "周总结", month: "月总结", quarter: "季度总结" };
  const PERIOD_EN = { week: "WEEKLY", month: "MONTHLY", quarter: "QUARTERLY" };

  const appEl = document.getElementById("app");
  const overlayEl = document.getElementById("overlay-root");
  const toastRoot = document.getElementById("toast-root");

  const state = {
    ready: false,
    bootError: "",
    view: "home",
    today: "",
    categories: [],
    meta: { sound: true, years: [], schemaVersion: 1 },
    theme: T.defaultTheme(),
    themeDraft: null,
    years: [],
    txByYear: new Map(),
    budgetsByYear: new Map(),
    ticketMonth: "",
    ticketType: "all",
    ticketCat: "all",
    summaryMode: "month",
    summaryAnchor: { week: "", month: "", quarter: "" },
    budgetMonth: "",
    sheet: null,
    printer: null,
    saving: false,
    savingOverlay: "",
    lastCatByType: { expense: "", income: "" },
    sndLog: [],
    lastExport: null
  };
  const printTimers = new Set();

  /* ---------- 基础工具 ---------- */

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, ch => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[ch]));
  }

  function nowIso() { return new Date().toISOString(); }
  function todayKey() { return C.dateKey(new Date()); }
  function txCollection(year) { return "ledger_tx_" + year; }
  function budgetCollection(year) { return "ledger_budgets_" + year; }
  function yearOfDate(key) { return String(key || "").slice(0, 4); }
  function yearOfMonth(month) { return String(month || "").slice(0, 4); }

  function timeText(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "--:--";
    return C.pad2(date.getHours()) + ":" + C.pad2(date.getMinutes());
  }

  function stampText(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    return C.dateKey(date) + " " + timeText(iso);
  }

  function compactMonth(month) { return String(month || "").replace(/\s+/g, ""); }
  function monthCn(month) { return compactMonth(month).replace(/^(\d{4})年/, "$1 · "); }

  function toast(message, kind) {
    if (!toastRoot) return;
    while (toastRoot.firstChild) toastRoot.removeChild(toastRoot.firstChild);
    const node = document.createElement("div");
    node.className = "toast" + (kind === "error" ? " error" : "");
    node.setAttribute("role", "status");
    node.textContent = message;
    toastRoot.appendChild(node);
    setTimeout(function () {
      node.classList.add("leaving");
      setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 240);
    }, kind === "error" ? 3800 : 2600);
  }

  function copyToClipboard(text) {
    return new Promise(function (resolve) {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { resolve(true); }, function () { resolve(fallbackCopy(text)); });
      } else {
        resolve(fallbackCopy(text));
      }
    });
  }
  function fallbackCopy(text) {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed"; area.style.left = "-9999px"; area.style.top = "0";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (err) { ok = false; }
    area.remove();
    return ok;
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = "noopener";
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  /* ---------- 声音：全部用 WebAudio 现场合成 ---------- */

  const Sfx = {
    ctx: null,
    enabled: function () { return !!(state.ready && state.meta && state.meta.sound !== false); },
    ensure: function () {
      if (!this.enabled()) return null;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!this.ctx) {
        try { this.ctx = new AC(); } catch (err) { return null; }
      }
      if (this.ctx.state === "suspended") {
        try { const pending = this.ctx.resume(); if (pending && pending.catch) pending.catch(function () {}); } catch (err) {}
      }
      return this.ctx;
    },
    mark: function (name, detail) {
      state.sndLog.push({ name: name, at: Date.now(), detail: detail || "" });
      if (state.sndLog.length > 80) state.sndLog.shift();
    },
    tone: function (freq, duration, volume, type, delay, slideTo) {
      const ctx = this.ensure();
      if (!ctx) return;
      const t = ctx.currentTime + (delay || 0);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type || "square";
      osc.frequency.setValueAtTime(Math.max(20, freq), t);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + duration);
      gain.gain.setValueAtTime(Math.max(0.0001, volume || 0.02), t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(t); osc.stop(t + duration + 0.03);
    },
    noise: function (duration, volume, delay, filterType, freq) {
      const ctx = this.ensure();
      if (!ctx) return;
      const frames = Math.max(1, Math.floor(ctx.sampleRate * duration));
      const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < frames; i++) data[i] = Math.random() * 2 - 1;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = filterType || "highpass";
      filter.frequency.value = freq || 1000;
      const gain = ctx.createGain();
      const t = ctx.currentTime + (delay || 0);
      gain.gain.setValueAtTime(Math.max(0.0001, volume || 0.03), t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
      source.connect(filter); filter.connect(gain); gain.connect(ctx.destination);
      source.start(t); source.stop(t + duration + 0.02);
    },
    click: function () {
      this.mark("click");
      this.tone(740, 0.022, 0.012, "square", 0);
    },
    soft: function () {
      this.mark("soft");
      this.tone(420, 0.03, 0.012, "square", 0, 300);
    },
    startPrint: function (duration) {
      this.mark("printer-start", duration);
      this.tone(120, duration / 1000, 0.016, "sawtooth", 0, 165);
      this.tone(240, duration / 1000, 0.008, "square", 0, 330);
    },
    printTick: function () {
      this.mark("printer-tick");
      this.noise(0.018, 0.018, 0, "highpass", 1800);
      this.tone(260 + Math.floor(Math.random() * 90), 0.018, 0.01, "square", 0);
    },
    tearStart: function () {
      this.mark("tear-start");
      this.noise(0.13, 0.032, 0, "highpass", 1500);
    },
    tearDone: function () {
      this.mark("tear-done");
      this.noise(0.12, 0.05, 0, "bandpass", 2100);
      this.tone(190, 0.07, 0.026, "square", 0.02, 95);
      this.tone(620, 0.035, 0.012, "square", 0.09, 840);
    }
  };

  function clearPrintTimers() {
    printTimers.forEach(function (timer) { clearTimeout(timer); clearInterval(timer); });
    printTimers.clear();
  }

  /* ---------- 数据镜像 ---------- */

  function normalizeCategory(row, index) {
    if (!row || typeof row !== "object") return null;
    const type = row.type === "income" ? "income" : row.type === "expense" ? "expense" : null;
    if (!type) return null;
    let id = String(row.id || "").trim();
    if (!id) id = C.uid("cat");
    const name = C.str(row.name, NAME_LIMIT) || "未分类";
    const icon = C.ICON_NAMES.indexOf(row.icon) >= 0 ? row.icon : "other";
    return Object.assign({}, row, {
      id: id, type: type, name: name, icon: icon,
      sort: Number.isFinite(Number(row.sort)) ? Number(row.sort) : index + 1,
      active: row.active !== false
    });
  }

  function normalizeTx(row) {
    if (!row || typeof row !== "object" || !C.validDateKey(row.occurredOn)) return null;
    const cents = Math.round(Number(row.amountCents) || 0);
    if (!Number.isFinite(cents) || cents <= 0 || cents > C.MAX_CENTS) return null;
    const type = row.type === "income" ? "income" : "expense";
    const id = String(row.id || "").trim() || C.uid("tx");
    return Object.assign({}, row, {
      id: id, type: type, amountCents: cents,
      categoryId: String(row.categoryId || "unknown"),
      note: C.str(row.note, NOTE_LIMIT),
      occurredOn: String(row.occurredOn).slice(0, 10),
      receiptNo: String(row.receiptNo || ""),
      madeAt: typeof row.madeAt === "string" && row.madeAt ? row.madeAt : (row.createdAt || "")
    });
  }

  function normalizeBudget(row) {
    if (!row || typeof row !== "object") return null;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(row.month || ""))) return null;
    const kind = row.kind === "category" ? "category" : row.kind === "total" ? "total" : null;
    if (!kind) return null;
    const cents = Math.round(Number(row.amountCents) || 0);
    if (!Number.isFinite(cents) || cents <= 0 || cents > C.MAX_CENTS) return null;
    const id = String(row.id || "").trim() || C.uid("budget");
    return Object.assign({}, row, {
      id: id, month: String(row.month), kind: kind,
      categoryId: kind === "category" ? String(row.categoryId || "") : null,
      amountCents: cents
    });
  }

  function sortCategories() {
    state.categories.sort(function (a, b) {
      if (a.type !== b.type) return a.type === "expense" ? -1 : 1;
      return (Number(a.sort) || 0) - (Number(b.sort) || 0) || String(a.name).localeCompare(String(b.name), "zh-CN");
    });
  }

  function getAllTxs() {
    let out = [];
    state.years.forEach(function (year) {
      const rows = state.txByYear.get(year);
      if (rows && rows.length) out = out.concat(rows);
    });
    return out;
  }

  function getAllBudgets() {
    let out = [];
    state.years.forEach(function (year) {
      const rows = state.budgetsByYear.get(year);
      if (rows && rows.length) out = out.concat(rows);
    });
    return out;
  }

  function findTx(id) {
    const all = getAllTxs();
    for (let i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
    return null;
  }

  function findCat(id) {
    for (let i = 0; i < state.categories.length; i++) if (state.categories[i].id === id) return state.categories[i];
    return null;
  }

  function sortTxsDesc(list) {
    return list.slice().sort(function (a, b) {
      return String(b.occurredOn).localeCompare(String(a.occurredOn))
        || String(b.madeAt || "").localeCompare(String(a.madeAt || ""))
        || String(b.id).localeCompare(String(a.id));
    });
  }

  async function dbCall(method, a, b, c2) {
    const db = window.AiPhone && window.AiPhone.db;
    if (!db || typeof db[method] !== "function") throw new Error("账本存储不可用，请确认浏览器允许本网站保存数据。");
    if (method === "list") return db.list(a, b || { limit: TX_LIMIT });
    return db[method](a, b, c2);
  }

  async function loadYear(year) {
    const rows = await Promise.all([
      dbCall("list", txCollection(year), { limit: TX_LIMIT }),
      dbCall("list", budgetCollection(year), { limit: TX_LIMIT })
    ]);
    const txs = [], budgets = [];
    (Array.isArray(rows[0]) ? rows[0] : []).forEach(function (row) { const item = normalizeTx(row); if (item) txs.push(item); });
    (Array.isArray(rows[1]) ? rows[1] : []).forEach(function (row) { const item = normalizeBudget(row); if (item) budgets.push(item); });
    state.txByYear.set(year, txs);
    state.budgetsByYear.set(year, budgets);
  }

  async function ensureYear(year) {
    if (!state.txByYear.has(year)) await loadYear(year);
    if (state.years.indexOf(year) < 0) {
      state.years.push(year);
      state.years.sort();
      state.meta.years = state.years.slice();
      await dbCall("update", META_COLLECTION, META_ID, { years: state.meta.years });
    }
  }

  async function seedDefaultCategories() {
    const created = [];
    for (const template of C.DEFAULT_CATEGORIES) {
      const row = Object.assign({}, template);
      created.push(await dbCall("create", CATEGORY_COLLECTION, row));
    }
    state.categories = created.map(normalizeCategory).filter(Boolean);
    sortCategories();
  }

  async function bootstrapData() {
    let metas = await dbCall("list", META_COLLECTION, { limit: 10 });
    let meta = Array.isArray(metas) ? metas.find(function (m) { return m && m.id === META_ID; }) : null;
    const currentYear = String(new Date().getFullYear());
    if (!meta) {
      try {
        meta = await dbCall("create", META_COLLECTION, {
          id: META_ID, sound: true, years: [currentYear], schemaVersion: 1,
          theme: T.normalize(state.meta.theme || T.readCache() || T.defaultTheme())
        });
      } catch (err) {
        meta = await dbCall("get", META_COLLECTION, META_ID);
        if (!meta) throw err;
      }
    }
    state.meta = Object.assign({ sound: true, years: [], schemaVersion: 1 }, meta);
    state.meta.years = Array.isArray(state.meta.years) ? state.meta.years.map(String).filter(function (y) { return /^\d{4}$/.test(y); }) : [];
    state.meta.sound = state.meta.sound !== false;
    activateTheme(state.meta.theme || T.readCache() || T.defaultTheme(), true);

    const catRows = await dbCall("list", CATEGORY_COLLECTION, { limit: TX_LIMIT });
    if (!Array.isArray(catRows) || !catRows.length) {
      state.categories = [];
      await seedDefaultCategories();
    } else {
      state.categories = catRows.map(normalizeCategory).filter(Boolean);
      if (!state.categories.length) await seedDefaultCategories();
      sortCategories();
    }

    const years = Array.from(new Set(state.meta.years.concat([currentYear]))).sort();
    for (const year of years) await loadYear(year);
    state.years = years;
    if (state.meta.years.indexOf(currentYear) < 0) {
      state.meta.years = years.slice();
      await dbCall("update", META_COLLECTION, META_ID, { years: state.meta.years });
    }
    const activeExpense = C.activeCategories(state.categories, "expense");
    const activeIncome = C.activeCategories(state.categories, "income");
    state.lastCatByType.expense = activeExpense[0] ? activeExpense[0].id : "";
    state.lastCatByType.income = activeIncome[0] ? activeIncome[0].id : "";
  }

  async function init() {
    state.ready = false;
    activateTheme(T.readCache() || state.theme || T.defaultTheme(), false);
    state.today = todayKey();
    const month = C.monthKeyOf(state.today);
    state.ticketMonth = month;
    state.budgetMonth = month;
    state.summaryAnchor = { week: state.today, month: state.today, quarter: state.today };
    try {
      await bootstrapData();
      state.ready = true;
      state.bootError = "";
      renderApp();
      registerTool();
      try {
        if (document.fonts && document.fonts.load) {
          await Promise.all([
            document.fonts.load('12px "Fusion Pixel"', "咔哒账本 0123456789"),
            document.fonts.load('8px "Press Start 2P"', "KADA 0123456789")
          ]);
        }
      } catch (errFont) {}
    } catch (err) {
      state.bootError = err && err.message ? err.message : String(err);
      renderBootError(state.bootError);
    }
  }

  /* ---------- 页面骨架与导航 ---------- */

  function topbarHTML() {
    return '<header class="topbar">'
      + '<div class="brand-mark">' + C.pixelIcon("banknote") + '</div>'
      + '<div class="brand-text"><span class="brand-name">咔哒账本</span><span class="brand-sub">' + (isWebHost() ? "KADA LEDGER / WEB" : "KADA LEDGER / POCKET") + '</span></div>'
      + '<div class="top-status"><i class="led"></i><span>本机</span></div>'
      + '</header>';
  }

  function dockHTML() {
    const items = [
      ["home", "账本", "home"], ["tickets", "小票夹", "reimburse"],
      ["summary", "总结", "study"], ["settings", "设置", "other"]
    ];
    return '<nav class="dock" aria-label="主导航">' + items.map(function (item) {
      return '<button type="button" class="nav-btn" data-action="nav" data-view="' + item[0] + '">'
        + C.pixelIcon(item[2]) + '<span>' + item[1] + '</span><i class="nav-dot"></i></button>';
    }).join("") + '</nav>';
  }

  function renderApp() {
    if (!state.ready) return;
    appEl.innerHTML = topbarHTML() + '<main class="screen" id="screen"></main>' + dockHTML();
    renderScreen();
    syncInert();
  }

  function renderBootError(message) {
    appEl.innerHTML = '<div class="boot-screen" style="padding-bottom:24px">'
      + '<div class="boot-mark">' + C.pixelIcon("reimburse") + '</div>'
      + '<div class="boot-sub">账本暂时翻不开</div>'
      + '<p class="page-sub" style="max-width:290px;margin:8px auto 18px">' + esc(message || (isWebHost() ? "读取本机账本时遇到了问题。请确认浏览器允许本网站保存数据。" : "读取本机账本时遇到了问题。请确认是从小手机里打开咔哒账本。")) + '</p>'
      + '<button type="button" class="btn btn-primary" data-action="retry-boot">再试一次</button>'
      + '</div>';
  }

  function renderNav() {
    const buttons = appEl.querySelectorAll(".nav-btn");
    buttons.forEach(function (button) {
      const on = button.getAttribute("data-view") === state.view;
      button.classList.toggle("active", on);
      if (on) button.setAttribute("aria-current", "page"); else button.removeAttribute("aria-current");
    });
  }

  function renderScreen() {
    if (!state.ready) return;
    const old = document.getElementById("screen");
    const previousTop = old ? old.scrollTop : 0;
    const screen = document.getElementById("screen");
    if (!screen) { renderApp(); return; }
    let html = "";
    if (state.view === "home") html = homeHTML();
    else if (state.view === "tickets") html = ticketsHTML();
    else if (state.view === "summary") html = summaryHTML();
    else html = settingsHTML();
    screen.innerHTML = html;
    screen.scrollTop = previousTop;
    renderNav();
  }

  function resetScreenScroll() {
    const screen = document.getElementById("screen");
    if (screen) screen.scrollTop = 0;
  }

  function navigate(view) {
    if (["home", "tickets", "summary", "settings"].indexOf(view) < 0) return;
    const changed = state.view !== view;
    state.view = view;
    renderScreen();
    if (changed) resetScreenScroll();
  }

  /* ---------- 小票夹与账本常用渲染片段 ---------- */

  function pipsHTML(ratio, count) {
    const total = count || 24;
    let filled = ratio <= 0 ? 0 : Math.min(total, Math.max(1, Math.ceil(ratio * total)));
    let html = '<div class="pips' + (ratio > 1 ? " over" : ratio >= 0.8 ? " near" : "") + '" aria-hidden="true">';
    for (let i = 0; i < total; i++) html += '<i class="pip' + (i < filled ? " on" : "") + '"></i>';
    return html + '</div>';
  }

  function txInMonth(tx, month) { return String(tx.occurredOn || "").slice(0, 7) === month; }

  function monthTxs(month) {
    return sortTxsDesc(getAllTxs().filter(function (tx) { return txInMonth(tx, month); }));
  }

  function ticketHTML(tx) {
    const cat = C.categoryOf(state.categories, tx.categoryId);
    const income = tx.type === "income";
    const sign = income ? "+" : "−";
    const amount = sign + "¥" + C.fmtAmount(tx.amountCents);
    const note = tx.note || "未写备注";
    return '<button type="button" class="ticket' + (income ? " income" : "") + '" data-action="open-tx" data-id="' + esc(tx.id) + '"'
      + ' aria-label="编辑' + esc(cat.name) + '小票，' + esc(amount) + '，' + esc(note) + '">'
      + '<span class="ticket-top"><span class="ticket-cat">' + C.pixelIcon(cat.icon) + esc(cat.name) + '</span>'
      + '<span class="ticket-time">入账 ' + esc(timeText(tx.madeAt)) + '</span></span>'
      + '<span class="ticket-mid"><span class="ticket-note' + (tx.note ? "" : " empty-note") + '">' + esc(note) + '</span>'
      + '<span class="ticket-amt">' + esc(amount) + '</span></span>'
      + '<span class="ticket-bottom"><span class="ticket-serial">NO. ' + esc(tx.receiptNo || "—") + '</span>'
      + '<span class="ticket-edit">改 ›</span></span>'
      + '</button>';
  }

  function miniRowHTML(tx) {
    const cat = C.categoryOf(state.categories, tx.categoryId);
    const income = tx.type === "income";
    const amount = (income ? "+" : "−") + "¥" + C.fmtAmount(tx.amountCents);
    return '<button type="button" class="mini-row" data-action="open-tx" data-id="' + esc(tx.id) + '"'
      + ' aria-label="编辑' + esc(cat.name) + '小票，' + esc(amount) + '">'
      + '<span class="cat-tile">' + C.pixelIcon(cat.icon) + '</span>'
      + '<span class="mini-main"><span class="mini-cat">' + esc(cat.name) + '</span>'
      + '<span class="mini-note">' + esc(tx.note || "未写备注") + '</span></span>'
      + '<span class="mini-side"><span class="mini-amt' + (income ? " income" : "") + '">' + esc(amount) + '</span>'
      + '<span class="mini-date">' + esc(C.shortDate(tx.occurredOn)) + '</span></span>'
      + '</button>';
  }

  /* ---------- 账本首页 ---------- */

  function homeHTML() {
    const txs = getAllTxs();
    const month = C.monthKeyOf(state.today);
    const bounds = C.monthBounds(month);
    const income = C.sumType(txs, bounds.start, bounds.end, "income");
    const expense = C.sumType(txs, bounds.start, bounds.end, "expense");
    const balance = income - expense;
    const budget = C.monthlyExpenseStatus(txs, getAllBudgets(), month);
    const recent = sortTxsDesc(txs).slice(0, 3);
    const parts = C.fmtAmount(expense).split(".");
    const monthParts = month.split("-");
    let html = "";

    html += '<section class="hero">'
      + '<div class="hero-head"><span>本月支出 <span class="hero-month">· ' + Number(monthParts[1]) + '月</span></span>'
      + '<span class="hero-code">' + esc(monthParts[1]) + ' / ' + esc(monthParts[0]) + '</span></div>'
      + '<div class="hero-amount' + (String(parts[0]).length > 6 ? " long" : "") + '" aria-label="本月支出 ' + esc(C.fmtYuan(expense)) + '">'
      + '<span class="hero-cur">¥</span><span class="hero-int' + (expense === 0 ? " hero-zero" : "") + '">' + esc(parts[0]) + '</span>'
      + '<span class="hero-dec' + (expense === 0 ? " hero-zero" : "") + '">.' + esc(parts[1]) + '</span></div>'
      + '<div class="hero-meta"><span>收入 <b class="meta-income">+' + esc(C.fmtYuan(income)) + '</b></span>'
      + '<i class="meta-dot"></i><span>结余 <b>' + esc(C.fmtDelta(balance)) + '</b></span></div>';

    if (budget.hasBudget) {
      const remaining = budget.remainingCents;
      html += '<div class="budget-mini"><div class="budget-mini-head"><span>本月预算 <b>' + esc(C.fmtYuan(budget.totalTarget)) + '</b></span>'
        + '<button type="button" class="link-btn" data-action="open-budget" data-month="' + esc(month) + '">调整 →</button></div>'
        + pipsHTML(budget.totalRatio, 24)
        + '<div class="budget-mini-foot"><span>已用 ' + esc(C.fmtPercent(budget.totalRatio)) + '</span>'
        + '<b' + (budget.over ? ' class="over-text"' : '') + '>' + (budget.over ? "已超支 " : "还剩 ") + esc(C.fmtYuan(Math.abs(remaining))) + '</b></div></div>';
    } else {
      html += '<div class="budget-mini"><div class="budget-set-line"><span>这个月还没设预算</span>'
        + '<button type="button" class="link-btn" data-action="open-budget" data-month="' + esc(month) + '">＋ 设定预算 →</button></div></div>';
    }
    html += '</section>';

    html += '<div class="home-actions">'
      + '<button type="button" class="btn btn-primary" data-action="open-tx">＋ 记一笔</button>'
      + '<button type="button" class="btn btn-ghost" data-action="nav" data-view="summary">' + C.pixelIcon("study") + '看总结</button>'
      + '</div>';

    html += '<div class="sec-head"><h2 class="sec-title">最近的小票</h2>'
      + '<button type="button" class="link-btn" data-action="nav" data-view="tickets">全部小票 →</button></div>';
    if (recent.length) {
      html += '<div class="recent-list">' + recent.map(miniRowHTML).join("") + '</div>';
    } else {
      html += '<div class="empty">'
        + '<div class="empty-icon">' + C.pixelIcon("reimburse") + '</div>'
        + '<div class="empty-title">账本还是空的</div>'
        + '<div class="empty-desc">记下第一笔，听见小票机咔哒一声。<br>它会变成今天夹进小票夹的第一张票。</div>'
        + '</div>';
    }
    html += '<div class="home-more"><span class="sec-code">SAVE SMALL · LIVE WELL</span></div>';
    return html;
  }

  /* ---------- 小票夹 ---------- */

  function ticketsHTML() {
    const month = state.ticketMonth || C.monthKeyOf(state.today);
    const bounds = C.monthBounds(month);
    const all = monthTxs(month);
    const monthExpense = C.sumType(all, bounds.start, bounds.end, "expense");
    const monthIncome = C.sumType(all, bounds.start, bounds.end, "income");
    let typed = state.ticketType === "all" ? all : all.filter(function (tx) { return tx.type === state.ticketType; });
    const optionType = state.ticketType === "income" ? "income" : "expense";
    const optionCats = C.categoriesOf(state.categories, optionType).filter(function (cat) {
      return cat.active !== false || typed.some(function (tx) { return tx.categoryId === cat.id; });
    });
    if (state.ticketCat !== "all" && !optionCats.some(function (cat) { return cat.id === state.ticketCat; })) {
      state.ticketCat = "all";
    }
    const filtered = typed.filter(function (tx) { return state.ticketCat === "all" || tx.categoryId === state.ticketCat; });

    let html = '<div class="page-head"><div><h1 class="page-title">小票夹</h1>'
      + '<p class="page-sub">撕下来的每一笔，都被好好夹在这里。</p></div>'
      + '<span class="stamp">已夹 ' + all.length + ' 张</span></div>';
    html += '<div class="month-nav">'
      + '<button type="button" class="nav-arrow" data-action="ticket-month" data-dir="-1" aria-label="上个月">‹</button>'
      + '<div class="month-label"><b>' + esc(compactMonth(C.monthLabel(month))) + '</b>'
      + '<small>支出 ' + esc(C.fmtYuan(monthExpense)) + ' · 收入 ' + esc(C.fmtYuan(monthIncome)) + '</small></div>'
      + '<button type="button" class="nav-arrow" data-action="ticket-month" data-dir="1" aria-label="下个月">›</button>'
      + '</div>';
    html += '<div class="filter-row"><div class="seg seg-sm" role="group" aria-label="小票类型">';
    [["all", "全部"], ["expense", "支出"], ["income", "收入"]].forEach(function (item) {
      const on = state.ticketType === item[0];
      html += '<button type="button" data-action="ticket-type" data-type="' + item[0] + '" class="' + (on ? "on" : "") + '" aria-pressed="' + on + '">' + item[1] + '</button>';
    });
    html += '</div><label class="select-wrap"><span class="sr-only">按分类筛选</span>'
      + '<select id="ticket-cat" class="select-input" data-change="ticket-cat" aria-label="按分类筛选">'
      + '<option value="all"' + (state.ticketCat === "all" ? " selected" : "") + '>全部分类</option>';
    optionCats.forEach(function (cat) {
      const count = typed.filter(function (tx) { return tx.categoryId === cat.id; }).length;
      html += '<option value="' + esc(cat.id) + '"' + (state.ticketCat === cat.id ? " selected" : "") + '>' + esc(cat.name) + '（' + count + '）</option>';
    });
    html += '</select><span class="select-caret"></span></label></div>';

    if (!all.length) {
      html += '<div class="empty"><div class="empty-icon">' + C.pixelIcon("reimburse") + '</div>'
        + '<div class="empty-title">这个月的小票夹还空着</div>'
        + '<div class="empty-desc">记下一笔，第一张小票就会被好好夹在这里。</div>'
        + '<button type="button" class="btn btn-primary" data-action="open-tx">＋ 记一笔</button></div>';
    } else if (!filtered.length) {
      html += '<div class="empty"><div class="empty-icon">' + C.pixelIcon("other") + '</div>'
        + '<div class="empty-title">没有符合条件的小票</div>'
        + '<div class="empty-desc">换个分类或筛选看看吧。</div>'
        + '<button type="button" class="btn btn-soft" data-action="reset-ticket-filter">查看本月全部</button></div>';
    } else {
      const groups = new Map();
      filtered.forEach(function (tx) {
        if (!groups.has(tx.occurredOn)) groups.set(tx.occurredOn, []);
        groups.get(tx.occurredOn).push(tx);
      });
      groups.forEach(function (list, date) {
        let expense = 0, income = 0;
        list.forEach(function (tx) { if (tx.type === "income") income += tx.amountCents; else expense += tx.amountCents; });
        const parts = [];
        if (expense) parts.push("支出 " + C.fmtYuan(expense));
        if (income) parts.push("收入 " + C.fmtYuan(income));
        html += '<section class="day-group"><div class="day-head"><span class="day-date"><b>'
          + (date === state.today ? "今天 · " : "") + esc(C.shortDate(date)) + '</b><span>' + esc(C.weekdayOf(date)) + '</span></span>'
          + '<span class="day-sum">' + esc(parts.join(" · ")) + '</span></div>'
          + list.map(ticketHTML).join("") + '</section>';
      });
    }
    return html;
  }

  /* ---------- 周 / 月 / 季度总结 ---------- */

  function periodAnchor(mode) {
    return state.summaryAnchor[mode] || state.today || todayKey();
  }

  function getSummaryContext(mode, anchor) {
    const actualMode = mode || state.summaryMode;
    const actualAnchor = anchor || periodAnchor(actualMode);
    const txs = getAllTxs();
    const budgets = getAllBudgets();
    const report = C.computeReport(txs, state.categories, budgets, actualMode, actualAnchor);
    const budgetMonths = actualMode === "quarter"
      ? C.monthsBetweenKeys(report.range.start, report.range.end)
      : [C.monthKeyOf(actualAnchor)];
    const budget = C.budgetStatus(txs, budgets, budgetMonths, report.range.start, report.range.end);
    return { mode: actualMode, anchor: actualAnchor, report: report, budget: budget, budgetMonths: budgetMonths };
  }

  function countNoSpendDays(start, end, allTxs) {
    const spentDays = new Set();
    allTxs.forEach(function (tx) {
      if (tx.type === "expense" && tx.occurredOn >= start && tx.occurredOn <= end) spentDays.add(tx.occurredOn);
    });
    let total = 0, cursor = start;
    while (cursor <= end && total < 400) { total++; cursor = C.addDaysKey(cursor, 1); }
    return { noSpend: Math.max(0, total - spentDays.size), total: total };
  }

  function summaryHTML() {
    const mode = state.summaryMode;
    const ctx = getSummaryContext(mode);
    const report = ctx.report, budget = ctx.budget;
    const allTxs = getAllTxs();
    const parts = C.fmtAmount(report.expense).split(".");
    const rangeCounts = allTxs.filter(function (tx) { return tx.occurredOn >= report.range.start && tx.occurredOn <= report.range.end; });
    const expenseCount = rangeCounts.filter(function (tx) { return tx.type === "expense"; }).length;
    const isEmpty = report.expense === 0 && report.income === 0;
    let html = "";

    html += '<div class="page-head"><div><h1 class="page-title">总结</h1>'
      + '<p class="page-sub">把日子翻一翻，看看钱都去哪儿了。</p></div>'
      + '<span class="stamp">已归档 ' + allTxs.length + ' 笔</span></div>';

    html += '<div class="summary-controls"><div class="seg cols-3" role="group" aria-label="总结周期">';
    [["week", "周"], ["month", "月"], ["quarter", "季度"]].forEach(function (item) {
      const on = mode === item[0];
      html += '<button type="button" data-action="summary-mode" data-mode="' + item[0] + '" class="' + (on ? "on" : "") + '" aria-pressed="' + on + '">' + item[1] + '</button>';
    });
    html += '</div><div class="period-bar">'
      + '<button type="button" class="nav-arrow" data-action="summary-shift" data-dir="-1" aria-label="上一期">‹</button>'
      + '<div class="period-title"><b>' + esc(report.range.label) + '</b><small>' + esc(report.rangeText) + '</small></div>'
      + '<button type="button" class="nav-arrow" data-action="summary-shift" data-dir="1" aria-label="下一期">›</button>'
      + '</div></div>';

    html += '<section class="report-card">'
      + '<div class="report-head"><span><b>' + PERIOD_LABELS[mode] + '</b> · 支出</span>'
      + '<span class="report-code">' + PERIOD_EN[mode] + '</span></div>'
      + '<div class="report-label">' + esc(report.rangeText) + ' · ' + expenseCount + ' 笔支出</div>'
      + '<div class="report-amount' + (String(parts[0]).length > 6 ? " long" : "") + '" aria-label="' + PERIOD_LABELS[mode] + '支出 ' + esc(C.fmtYuan(report.expense)) + '">'
      + '<span class="cur">¥</span><span class="val">' + esc(parts[0]) + '.' + esc(parts[1]) + '</span></div>'
      + '<div class="report-delta">' + esc(C.compareExpense(report.expense, report.prevExpense)) + '</div>'
      + '<div class="report-stats">'
      + '<div class="stat-cell"><span>收入</span><b class="mint">+' + esc(C.fmtYuan(report.income)) + '</b></div>'
      + '<div class="stat-cell"><span>结余</span><b>' + esc(C.fmtDelta(report.balance)) + '</b></div>'
      + '</div></section>';

    if (isEmpty) {
      html += '<div class="empty summary-empty"><div class="empty-icon">' + C.pixelIcon("reimburse") + '</div>'
        + '<div class="empty-title">这段时间还没有小票</div>'
        + '<div class="empty-desc">空白也是一种记录。<br>记下第一笔，下次总结就有东西可翻了。</div>'
        + '<button type="button" class="btn btn-primary" data-action="open-tx">＋ 记一笔</button></div>';
    }

    if (report.expenseCategories.length) {
      html += '<section class="card"><h2 class="card-title"><span>支出分类</span><span class="card-tag">BREAKDOWN</span></h2>'
        + '<div class="comp-bar" aria-hidden="true">' + report.expenseCategories.map(function (cat, index) {
          const width = report.expense > 0 ? cat.amountCents / report.expense * 100 : 0;
          return '<span class="comp-seg" style="width:' + width.toFixed(2) + '%;background:' + PALETTE[index % PALETTE.length] + '"></span>';
        }).join("") + '</div>';
      report.expenseCategories.forEach(function (cat, index) {
        const ratio = report.expense > 0 ? cat.amountCents / report.expense : 0;
        const color = PALETTE[index % PALETTE.length];
        html += '<div class="cat-row">' + C.pixelIcon(cat.icon)
          + '<div class="cat-row-main"><div class="cat-row-line"><span class="cat-row-name">' + esc(cat.name) + '</span>'
          + '<span class="cat-row-pct">' + esc(C.fmtPercent(ratio)) + '</span></div>'
          + '<div class="cat-row-bar"><i style="width:' + Math.max(2, Math.round(ratio * 100)) + '%;background:' + color + '"></i></div></div>'
          + '<span class="cat-row-amt">' + esc(C.fmtYuan(cat.amountCents)) + '</span></div>';
      });
      html += '</section>';
    }

    if (report.incomeCategories.length) {
      html += '<section class="card"><h2 class="card-title"><span>收入来源</span><span class="card-tag">INCOME</span></h2>';
      report.incomeCategories.forEach(function (cat, index) {
        const ratio = report.income > 0 ? cat.amountCents / report.income : 0;
        const color = PALETTE[(index + 2) % PALETTE.length];
        html += '<div class="cat-row income-row">' + C.pixelIcon(cat.icon)
          + '<div class="cat-row-main"><div class="cat-row-line"><span class="cat-row-name">' + esc(cat.name) + '</span>'
          + '<span class="cat-row-pct">' + esc(C.fmtPercent(ratio)) + '</span></div>'
          + '<div class="cat-row-bar"><i style="width:' + Math.max(2, Math.round(ratio * 100)) + '%;background:' + color + '"></i></div></div>'
          + '<span class="cat-row-amt">+' + esc(C.fmtYuan(cat.amountCents)) + '</span></div>';
      });
      html += '</section>';
    }

    if (report.expense > 0) {
      const trend = report.trend || [];
      const peakAmount = Math.max.apply(null, trend.map(function (bucket) { return bucket.amountCents; }).concat([0]));
      const peakIndex = trend.findIndex(function (bucket) { return bucket.amountCents === peakAmount; });
      const peakBucket = trend[peakIndex] || { label: "", amountCents: 0 };
      const title = mode === "week" ? "每日支出" : mode === "month" ? "每周走势" : "每月走势";
      html += '<section class="card"><h2 class="card-title"><span>' + title + '</span><span class="card-tag">TREND</span></h2>'
        + '<div class="chart-meta">最高：' + esc(peakBucket.label) + ' · ' + esc(C.fmtYuan(peakAmount)) + '</div>'
        + '<div class="chart-area" data-count="' + trend.length + '" aria-label="' + title + '柱状图">';
      trend.forEach(function (bucket) {
        const barHeight = bucket.amountCents > 0 ? Math.max(4, Math.round(bucket.amountCents / peakAmount * 92)) : 3;
        const isPeak = peakAmount > 0 && bucket.amountCents === peakAmount;
        html += '<div class="chart-col" title="' + esc(bucket.label + " · " + C.fmtYuan(bucket.amountCents)) + '">'
          + '<span class="chart-bar' + (isPeak ? " peak" : "") + '" style="height:' + barHeight + 'px"></span></div>';
      });
      html += '</div><div class="chart-labels" aria-hidden="true">' + trend.map(function (bucket) {
        return '<span>' + esc(bucket.label) + '</span>';
      }).join("") + '</div></section>';

      const top = report.expenseCategories[0];
      let secondLabel = "日均支出", secondValue = C.fmtYuan(Math.round(report.expense / 7));
      if (mode === "month") {
        const days = countNoSpendDays(report.range.start, report.range.end, allTxs);
        secondLabel = "没花钱的日子";
        secondValue = days.noSpend + " / " + days.total + " 天";
      } else if (mode === "quarter") {
        secondLabel = "月均支出";
        secondValue = C.fmtYuan(Math.round(report.expense / Math.max(1, ctx.budgetMonths.length)));
      }
      html += '<section class="card"><h2 class="card-title"><span>这期的小发现</span><span class="card-tag">NOTES</span></h2>'
        + '<div class="insight-grid"><div class="insight"><span>花费最多</span><b>' + esc(top.name) + ' · ' + esc(C.fmtYuan(top.amountCents)) + '</b></div>'
        + '<div class="insight"><span>' + secondLabel + '</span><b>' + esc(secondValue) + '</b></div></div></section>';
    }

    if (budget.hasBudget || budget.rows.length) {
      html += '<section class="card"><h2 class="card-title"><span>预算对照</span><span class="card-tag">BUDGET</span></h2>';
      if (budget.hasBudget) {
        const remaining = budget.totalTarget - budget.totalSpent;
        html += '<div class="budget-block"><div class="budget-line"><b>总预算</b>'
          + '<span class="used">已用 ' + esc(C.fmtYuan(budget.totalSpent)) + ' / ' + esc(C.fmtYuan(budget.totalTarget)) + '</span></div>'
          + pipsHTML(budget.totalRatio, 24)
          + '<div class="budget-foot"><span>' + esc(C.fmtPercent(budget.totalRatio)) + '</span>'
          + '<span' + (budget.over ? ' class="over"' : '') + '>' + (budget.over ? "已超支 " : "还剩 ") + esc(C.fmtYuan(Math.abs(remaining))) + '</span></div></div>';
      }
      budget.rows.forEach(function (row) {
        const cat = C.categoryOf(state.categories, row.categoryId);
        const remain = row.targetCents - row.spentCents;
        html += '<div class="budget-block"><div class="budget-line"><b>' + esc(cat.name) + '</b>'
          + '<span class="used">已用 ' + esc(C.fmtYuan(row.spentCents)) + ' / ' + esc(C.fmtYuan(row.targetCents)) + '</span></div>'
          + pipsHTML(row.ratio, 24)
          + '<div class="budget-foot"><span>' + esc(C.fmtPercent(row.ratio)) + '</span>'
          + '<span' + (row.over ? ' class="over"' : '') + '>' + (row.over ? "已超支 " : "还剩 ") + esc(C.fmtYuan(Math.abs(remain))) + '</span></div></div>';
      });
      if (mode === "week") html += '<div class="budget-tip">周总结按当月的月度预算，对照本周花费。</div>';
      else if (mode === "quarter") html += '<div class="budget-tip">按季度内三个月的月度预算合计对照。</div>';
      html += '</section>';
    }

    html += '<div class="summary-actions">'
      + '<button type="button" class="btn btn-primary" data-action="export-summary">导出总结小票</button>'
      + '<button type="button" class="btn btn-ghost" data-action="copy-summary">复制摘要</button>'
      + '</div><div class="summary-footnote">周总结从周一开始 · 导出的总结小票只含合计与分类</div>';
    return html;
  }

  /* ---------- 设置 ---------- */

  function settingsHTML() {
    const txs = getAllTxs();
    const budgets = getAllBudgets();
    const month = state.budgetMonth || C.monthKeyOf(state.today);
    const budget = C.monthlyExpenseStatus(txs, budgets, month);
    const expenseCats = C.activeCategories(state.categories, "expense");
    const soundOn = state.meta.sound !== false;
    const isWeb = isWebHost();
    const themeNow = T.normalize(state.meta.theme || state.theme);
    const themeName = themeNow.preset === "custom" ? "自定义配色" : (T.getPreset(themeNow.preset) || T.defaultTheme()).name;
    const themeSwatches = ["bg", "panel", "accent", "mint", "paper"].map(function (key) {
      return '<i title="' + esc(T.LABELS[key][0]) + '" style="background:' + themeNow.colors[key] + '"></i>';
    }).join("");
    let html = "";

    html += '<div class="page-head"><div><h1 class="page-title">设置</h1>'
      + '<p class="page-sub">把这本口袋账本，调成你顺手的样子。</p></div>'
      + '<span class="stamp">POCKET KIT</span></div>';

    html += '<section class="setting-card theme-setting-card">'
      + '<div class="setting-head"><h2 class="setting-title">外观颜色</h2><span class="setting-index">01 / THEME</span></div>'
      + '<div class="theme-setting-top"><span class="theme-dots" aria-hidden="true">' + themeSwatches + '</span>'
      + '<div class="set-copy"><div class="set-name">' + esc(themeName) + '</div>'
      + '<div class="set-desc">背景、按键、文字和小票都能换成自己喜欢的颜色。</div></div></div>'
      + '<div class="set-actions"><button type="button" class="btn btn-soft btn-block" data-action="open-theme">换颜色</button></div></section>';

    html += '<section class="setting-card budget-setting-card">'
      + '<div class="setting-head"><h2 class="setting-title">月度预算</h2><span class="setting-index">02 / BUDGET</span></div>'
      + '<div class="budget-setting-top"><div class="month-nav month-nav-sm">'
      + '<button type="button" class="nav-arrow" data-action="budget-month" data-dir="-1" aria-label="上个月">‹</button>'
      + '<div class="month-label"><b>' + esc(compactMonth(C.monthLabel(month))) + '</b><small>月度预算</small></div>'
      + '<button type="button" class="nav-arrow" data-action="budget-month" data-dir="1" aria-label="下个月">›</button></div>'
      + '<button type="button" class="btn btn-soft" data-action="open-budget" data-month="' + esc(month) + '">编辑</button></div>';
    if (budget.hasBudget) {
      const rest = budget.totalTarget - budget.totalSpent;
      html += '<div class="budget-setting-info"><b>总预算 ' + esc(C.fmtYuan(budget.totalTarget)) + '</b>'
        + pipsHTML(budget.totalRatio, 24)
        + '<span' + (budget.over ? ' class="over-text"' : '') + '>已用 ' + esc(C.fmtYuan(budget.totalSpent)) + '（' + esc(C.fmtPercent(budget.totalRatio)) + '）· '
        + (budget.over ? "已超支 " : "还剩 ") + esc(C.fmtYuan(Math.abs(rest))) + '</span>'
        + (budget.rows.length ? '<span>另有 ' + budget.rows.length + ' 项分类预算</span>' : '') + '</div>';
    } else {
      html += '<div class="budget-setting-info"><b>这个月还没设预算</b><span>给本月设个上限，花钱的时候心里有数。</span></div>';
    }
    html += '</section>';

    html += '<section class="setting-card"><div class="setting-head"><h2 class="setting-title">分类</h2><span class="setting-index">03 / CATEGORIES</span></div>'
      + '<div class="cat-preview">' + expenseCats.slice(0, 8).map(function (cat) {
        return '<span class="cat-tile" title="' + esc(cat.name) + '">' + C.pixelIcon(cat.icon) + '</span>';
      }).join("") + (expenseCats.length > 8 ? '<span class="more-tile">+' + (expenseCats.length - 8) + '</span>' : '') + '</div>'
      + '<div class="set-desc">停用、改名、换图标，或者添一个自己的分类；收入分类也在里面。</div>'
      + '<div class="set-actions"><button type="button" class="btn btn-soft btn-block" data-action="cat-manager">管理分类</button></div>'
      + '</section>';

    html += '<section class="setting-card"><div class="setting-head"><h2 class="setting-title">小票机</h2><span class="setting-index">04 / PRINTER</span></div>'
      + '<div class="set-row"><div class="set-copy"><div class="set-name">咔哒音效</div>'
      + '<div class="set-desc">出纸、撕票时的小声音。默认开着，手机静音时也会安静下来。</div></div>'
      + '<button type="button" class="switch" role="switch" aria-checked="' + soundOn + '" aria-label="咔哒音效" data-action="toggle-sound"></button></div></section>';

    html += '<section class="setting-card"><div class="setting-head"><h2 class="setting-title">数据与备份</h2><span class="setting-index">05 / BACKUP</span></div>'
      + '<div class="set-desc">' + (isWeb ? "所有小票只保存在这台设备的浏览器里，不会上传。清理浏览器数据前，记得先导出备份。" : "所有小票只存在这台小手机里，不会上传。定期导出备份，换手机也能带走。") + '</div>'
      + '<div class="set-actions"><button type="button" class="btn btn-soft" data-action="backup-export">导出备份</button>'
      + '<button type="button" class="btn btn-ghost" data-action="backup-pick">恢复备份</button></div>'
      + '<input type="file" id="backup-file" accept=".json,application/json" hidden>'
      + '<div class="set-desc" style="margin-top:9px">恢复会替换现有账本，操作前请先导出备份。</div></section>';

    if (isWeb) {
      html += '<section class="setting-card"><div class="setting-head"><h2 class="setting-title">只读查账摘要</h2><span class="setting-index">06 / LOOKUP</span></div>'
        + '<div class="tool-desc">网页版是一本独立的本地账本，不接入聊天助手；只读查账摘要仍保留在 AI 虚拟手机版里，可以按周、月或季度查看<b>合计与分类</b>，不读单笔备注。</div>'
        + '<div class="tool-ready web-note">网页版 · 不注册聊天工具</div></section>';
    } else {
      html += '<section class="setting-card"><div class="setting-head"><h2 class="setting-title">只读查账摘要</h2><span class="setting-index">06 / LOOKUP</span></div>'
        + '<div class="tool-desc">在 DSH 的「设置 → 聊天工具箱」里启用 <b>查账摘要</b> 后，聊天里的助手可以按周、月或季度读取<b>合计与分类</b>，不读取单笔备注，也不能改动这本账。</div>'
        + '<div class="tool-ready">只读摘要已登记</div></section>';
    }

    html += '<div class="settings-danger"><button type="button" class="danger-link" data-action="request-clear">清空账本…</button></div>'
      + '<div class="about"><div class="about-en">KADA LEDGER v' + APP_VERSION + (isWeb ? ' WEB' : '') + '</div>'
      + '<div>小票会消失，小日子会留下。</div></div>';
    return html;
  }

  /* ---------- 底层弹层：记一笔 / 改小票 ---------- */

  function syncInert() {
    const modal = !!(state.sheet || state.printer || state.savingOverlay);
    if (modal) {
      appEl.setAttribute("inert", "");
      appEl.setAttribute("aria-hidden", "true");
    } else {
      appEl.removeAttribute("inert");
      appEl.removeAttribute("aria-hidden");
    }
  }

  function activeCatsByType(type) {
    return C.activeCategories(state.categories, type);
  }

  function pickInitialCategory(type) {
    const list = activeCatsByType(type);
    const remembered = state.lastCatByType[type];
    if (remembered && list.some(function (cat) { return cat.id === remembered; })) return remembered;
    return list[0] ? list[0].id : "";
  }

  function openTxSheet(txId) {
    if (txId) {
      const tx = findTx(txId);
      if (!tx) { toast("这张小票找不到了", "error"); return; }
      state.form = {
        txId: tx.id, type: tx.type, amount: C.centsToInput(tx.amountCents),
        categoryId: tx.categoryId, note: tx.note || "", occurredOn: tx.occurredOn, error: ""
      };
    } else {
      const type = "expense";
      state.form = {
        txId: null, type: type, amount: "", categoryId: pickInitialCategory(type),
        note: "", occurredOn: state.today || todayKey(), error: ""
      };
    }
    state.returnSheet = null;
    state.sheet = { kind: "tx" };
    renderOverlay();
    const amount = document.getElementById("tx-amount");
    if (amount) {
      try { amount.focus({ preventScroll: true }); } catch (err) {}
    }
  }

  function syncTxDraftFromDom() {
    if (!state.form || !state.sheet || state.sheet.kind !== "tx") return;
    const a = document.getElementById("tx-amount");
    const n = document.getElementById("tx-note");
    const d = document.getElementById("tx-date");
    if (a) state.form.amount = a.value;
    if (n) state.form.note = n.value;
    if (d) state.form.occurredOn = d.value;
  }

  function closeSheet() {
    if (state.saving) return;
    if (state.sheet && state.sheet.kind === "confirm") { cancelConfirm(); return; }
    if (state.sheet && state.sheet.kind === "theme") { cancelThemeSheet(); return; }
    state.sheet = null;
    state.returnSheet = null;
    state.form = null;
    renderOverlay();
  }

  function closeOverlay() {
    if (state.savingOverlay) return;
    if (state.printer) { dismissPrinter(); return; }
    closeSheet();
  }

  function sheetShell(title, subtitle, body, foot, extraClass) {
    return '<div class="sheet-layer">'
      + '<div class="sheet-backdrop" data-action="close-sheet"></div>'
      + '<section class="sheet' + (extraClass ? " " + extraClass : "") + '" role="dialog" aria-modal="true" aria-label="' + esc(title) + '">'
      + '<div class="sheet-head"><h2 class="sheet-title">' + esc(title) + '<small>' + esc(subtitle) + '</small></h2>'
      + '<button type="button" class="sheet-close" data-action="close-sheet" aria-label="关闭">×</button></div>'
      + body + (foot || "") + '</section></div>';
  }

  function txSheetHTML() {
    const f = state.form;
    const editing = !!f.txId;
    const typeList = activeCatsByType(f.type).slice();
    const originalCat = editing ? findCat(f.categoryId) : null;
    if (editing && originalCat && originalCat.type === f.type && !typeList.some(function (cat) { return cat.id === originalCat.id; })) {
      typeList.push(originalCat);
    }
    let chosenCat = f.categoryId;
    if (!typeList.some(function (cat) { return cat.id === chosenCat; })) chosenCat = typeList[0] ? typeList[0].id : "";
    f.categoryId = chosenCat;
    const today = state.today || todayKey();
    const yesterday = C.addDaysKey(today, -1);
    const before = C.addDaysKey(today, -2);
    let body = '<form class="sheet-form" id="tx-form" data-form="tx" novalidate autocomplete="off">'
      + '<div class="sheet-body">'
      + '<div class="field"><div class="field-label"><b>金额</b></div>'
      + '<div class="amount-box"><span class="amount-cur">¥</span>'
      + '<input class="amount-input' + (f.type === "income" ? " income-cur" : "") + '" id="tx-amount" name="amount" type="text" inputmode="decimal" enterkeyhint="done" maxlength="11" placeholder="0.00" value="' + esc(f.amount) + '" aria-label="金额（元）">'
      + '</div><div class="amount-hint">' + (f.type === "income" ? "记下收到的钱，最多到分。" : "记下花出去的钱，最多到分。") + '</div></div>'
      + '<div class="field"><div class="field-label"><b>类型</b></div>'
      + '<div class="seg' + (f.type === "income" ? " income-on" : "") + '" role="group" aria-label="收支类型">'
      + '<button type="button" data-type="expense" data-action="tx-type" class="' + (f.type === "expense" ? "on" : "") + '" aria-pressed="' + (f.type === "expense") + '">支出</button>'
      + '<button type="button" data-type="income" data-action="tx-type" class="' + (f.type === "income" ? "on" : "") + '" aria-pressed="' + (f.type === "income") + '">收入</button>'
      + '</div></div>'
      + '<div class="field"><div class="field-label"><b>' + (editing ? "这张票的分类" : "放进哪个分类") + '</b><span class="field-count">' + (f.type === "income" ? "INCOME" : "EXPENSE") + '</span></div>';
    if (typeList.length) {
      body += '<div class="cat-grid">' + typeList.map(function (cat) {
        const on = cat.id === chosenCat;
        return '<button type="button" class="cat-opt' + (on ? " on" : "") + '" data-action="pick-cat" data-id="' + esc(cat.id) + '" aria-pressed="' + on + '">'
          + C.pixelIcon(cat.icon) + '<span class="cat-opt-name">' + esc(cat.name) + '</span></button>';
      }).join("") + '</div>';
    } else {
      const used = findCat(f.categoryId) ? C.categoryOf(state.categories, f.categoryId) : null;
      if (used) {
        body += '<div class="sheet-hint">这个分类已停用。' + esc(used.name) + '的小票仍然保留。</div>';
      } else {
        body += '<div class="sheet-hint">还没有可用的' + (f.type === "income" ? "收入" : "支出") + '分类，去「设置 → 管理分类」添一个吧。</div>';
      }
    }
    body += '</div>'
      + '<div class="field"><div class="field-label"><b>备注</b><span class="field-count"><span id="note-count">' + Array.from(f.note || "").length + '</span> / ' + NOTE_LIMIT + '</span></div>'
      + '<input class="text-input" id="tx-note" name="note" type="text" maxlength="' + NOTE_LIMIT + '" placeholder="例如：午饭、咖啡、工资…" value="' + esc(f.note || "") + '"></div>'
      + '<div class="field"><div class="field-label"><b>日期</b></div><div class="date-row">'
      + '<input class="text-input date-input" id="tx-date" name="occurredOn" type="date" max="' + esc(C.addDaysKey(today, 3660)) + '" value="' + esc(f.occurredOn) + '">'
      + '<button type="button" class="quick-chip' + (f.occurredOn === today ? " on" : "") + '" data-action="quick-date" data-date="' + esc(today) + '">今天</button>'
      + '<button type="button" class="quick-chip' + (f.occurredOn === yesterday ? " on" : "") + '" data-action="quick-date" data-date="' + esc(yesterday) + '">昨天</button>'
      + '</div><div class="amount-hint">也可以选「' + esc(C.shortDate(before)) + '」之前的任意日期。</div></div>'
      + (f.error ? '<div class="amount-hint" role="alert" style="color:#ffd19e">' + esc(f.error) + '</div>' : '')
      + (editing ? '<div class="sheet-del-row"><span class="sheet-del-note">这张小票要作废吗？</span><button type="button" class="btn btn-danger btn-grow" data-action="request-delete-tx" data-id="' + esc(f.txId) + '">删除小票</button></div>' : '')
      + '</div>'
      + '<div class="sheet-foot"><button type="button" class="btn btn-ghost" data-action="close-sheet">取消</button>'
      + '<button type="submit" class="btn btn-primary"' + (state.saving ? " disabled" : "") + '>' + (state.saving ? "正在收好…" : (editing ? "保存修改" : "记下这笔，出票")) + '</button></div>'
      + '</form>';
    return sheetShell(editing ? "改小票" : "记一笔", editing ? "EDIT RECEIPT" : "NEW RECEIPT", body, "", "sheet-tall");
  }

  /* ---------- 预算编辑 ---------- */

  function openBudgetSheet(month) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || "")) month = C.monthKeyOf(state.today);
    const budgets = getAllBudgets();
    function amountOf(kind, catId) {
      const row = budgets.find(function (b) { return b.month === month && b.kind === kind && (kind === "total" || b.categoryId === catId); });
      return row ? C.centsToInput(row.amountCents) : "";
    }
    const cats = {};
    const active = C.activeCategories(state.categories, "expense");
    active.forEach(function (cat) { cats[cat.id] = amountOf("category", cat.id); });
    budgets.forEach(function (b) {
      if (b.month === month && b.kind === "category" && !Object.prototype.hasOwnProperty.call(cats, b.categoryId)) {
        cats[b.categoryId] = C.centsToInput(b.amountCents);
      }
    });
    state.returnSheet = null;
    state.form = { month: month, total: amountOf("total"), cats: cats, error: "" };
    state.sheet = { kind: "budget" };
    renderOverlay();
  }

  function syncBudgetDraftFromDom() {
    if (!state.form || !state.sheet || state.sheet.kind !== "budget") return;
    const total = document.getElementById("budget-total");
    if (total) state.form.total = total.value;
    Object.keys(state.form.cats).forEach(function (id) {
      const input = document.getElementById("budget-cat-" + id);
      if (input) state.form.cats[id] = input.value;
    });
  }

  function budgetSheetHTML() {
    const f = state.form;
    const b = C.monthlyExpenseStatus(getAllTxs(), getAllBudgets(), f.month);
    const budgetedCats = Object.keys(f.cats).map(function (id) { return C.categoryOf(state.categories, id); });
    budgetedCats.sort(function (a, b2) { return (Number(a.sort) || 0) - (Number(b2.sort) || 0); });
    const totalSpent = b.totalSpent;
    let body = '<form class="sheet-form" id="budget-form" data-form="budget" novalidate autocomplete="off">'
      + '<div class="sheet-body">'
      + '<div class="sheet-hint">' + esc(compactMonth(C.monthLabel(f.month))) + ' · 本月已花 <b>' + esc(C.fmtYuan(totalSpent)) + '</b>。留空就是不设这项预算。</div>'
      + '<div class="field"><div class="field-label"><b>本月总预算</b><span class="field-count">TOTAL</span></div>'
      + '<div class="budget-money small"><span>¥</span><input id="budget-total" name="budget-total" type="text" inputmode="decimal" maxlength="11" placeholder="例如 3000" value="' + esc(f.total) + '" aria-label="本月总预算"></div></div>'
      + '<div class="field"><div class="field-label"><b>分类预算（可选）</b><span class="field-count">PER CATEGORY</span></div>';
    budgetedCats.forEach(function (cat) {
      const blank = f.cats[cat.id] === "" || f.cats[cat.id] == null;
      body += '<div class="budget-edit-row"><span class="cat-tile">' + C.pixelIcon(cat.icon) + '</span>'
        + '<label class="budget-edit-name" for="budget-cat-' + esc(cat.id) + '">' + esc(cat.name) + (cat.active === false ? "（已停用）" : "") + '</label>'
        + '<div class="budget-money"><span>¥</span><input id="budget-cat-' + esc(cat.id) + '" name="budget-cat-' + esc(cat.id) + '" type="text" inputmode="decimal" maxlength="11" placeholder="' + (blank ? "不设" : "") + '" value="' + esc(f.cats[cat.id] || "") + '" aria-label="' + esc(cat.name + "预算") + '"></div></div>';
    });
    body += '</div>'
      + '<div class="sheet-hint">分类预算用来看哪里花超了，不会重复扣减总预算。</div>'
      + (f.error ? '<div class="amount-hint" role="alert" style="color:#ffd19e">' + esc(f.error) + '</div>' : '')
      + '</div>'
      + '<div class="sheet-foot"><button type="button" class="btn btn-ghost" data-action="close-sheet">取消</button>'
      + '<button type="submit" class="btn btn-primary"' + (state.saving ? " disabled" : "") + '>' + (state.saving ? "正在保存…" : "保存预算") + '</button></div></form>';
    return sheetShell("月度预算", "MONTHLY BUDGET", body, "", "sheet-tall");
  }

  /* ---------- 分类管理 / 编辑 ---------- */

  function openManageSheet(type) {
    state.form = null;
    state.returnSheet = null;
    state.sheet = { kind: "manage", type: type === "income" ? "income" : "expense" };
    renderOverlay();
  }

  function categoryUsage(catId) {
    return getAllTxs().filter(function (tx) { return tx.categoryId === catId; }).length;
  }

  function categorySheetHTML() {
    const f = state.form;
    const editing = !!f.catId;
    const existing = editing ? findCat(f.catId) : null;
    const activeCount = activeCatsByType(f.type).length;
    const canDeactivate = existing && !(existing.active !== false && existing.type && activeCount <= 1);
    const usedCount = editing ? categoryUsage(f.catId) : 0;
    let body = '<form class="sheet-form" id="cat-form" data-form="category" novalidate autocomplete="off">'
      + '<div class="sheet-body">'
      + '<div class="field"><div class="field-label"><b>分类名字</b><span class="field-count">最多 ' + NAME_LIMIT + ' 个字</span></div>'
      + '<input class="text-input" id="cat-name" name="name" type="text" maxlength="' + NAME_LIMIT + '" placeholder="例如：宠物、旅行、副业…" value="' + esc(f.name) + '"></div>'
      + '<div class="field"><div class="field-label"><b>用在哪种账上</b></div>';
    if (editing) {
      body += '<div class="cat-type-note">' + (f.type === "income" ? "收入分类" : "支出分类") + ' · 建立后不能更换类型</div>';
    } else {
      body += '<div class="seg' + (f.type === "income" ? " income-on" : "") + '" role="group" aria-label="分类类型">'
        + '<button type="button" data-type="expense" data-action="cat-type" class="' + (f.type === "expense" ? "on" : "") + '" aria-pressed="' + (f.type === "expense") + '">支出</button>'
        + '<button type="button" data-type="income" data-action="cat-type" class="' + (f.type === "income" ? "on" : "") + '" aria-pressed="' + (f.type === "income") + '">收入</button></div>';
    }
    body += '</div>'
      + '<div class="field"><div class="field-label"><b>挑一个像素图标</b><span class="field-count">ICON</span></div><div class="icon-grid">';
    C.ICON_NAMES.forEach(function (name) {
      const on = name === f.icon;
      body += '<button type="button" class="icon-opt' + (on ? " on" : "") + '" data-action="pick-icon" data-icon="' + esc(name) + '" title="' + esc(C.ICON_LABELS[name] || name) + '" aria-label="' + esc(C.ICON_LABELS[name] || name) + '" aria-pressed="' + on + '">' + C.pixelIcon(name) + '</button>';
    });
    body += '</div></div>'
      + (f.error ? '<div class="amount-hint" role="alert" style="color:#ffd19e">' + esc(f.error) + '</div>' : '');
    if (editing) {
      body += '<div class="sheet-del-row"><div class="sheet-del-note">' + (existing && existing.active === false
        ? '已停用，旧小票仍在。'
        : usedCount > 0 ? '已有 ' + usedCount + ' 笔小票用过它，停用不会删掉小票。' : '还没有小票用它，可以直接删掉。')
        + (existing && existing.active !== false && !canDeactivate ? '<br>至少留一个启用的' + (f.type === "income" ? "收入" : "支出") + '分类。' : '')
        + '</div>';
      if (existing && existing.active === false) {
        body += '<button type="button" class="btn btn-soft btn-grow" data-action="toggle-category" data-id="' + esc(existing.id) + '">重新启用</button>';
      } else {
        body += '<button type="button" class="btn btn-danger btn-grow" data-action="request-delete-cat" data-id="' + esc(existing.id) + '"' + (canDeactivate ? "" : " disabled") + '>' + (usedCount > 0 ? "停用" : "删除") + '</button>';
      }
      body += '</div>';
    }
    body += '</div>'
      + '<div class="sheet-foot"><button type="button" class="btn btn-ghost" data-action="back-to-manage" data-type="' + esc(f.type) + '">返回</button>'
      + '<button type="submit" class="btn btn-primary"' + (state.saving ? " disabled" : "") + '>' + (state.saving ? "正在保存…" : (editing ? "保存分类" : "加进分类夹")) + '</button></div></form>';
    return sheetShell(editing ? "编辑分类" : "新建分类", editing ? "EDIT CATEGORY" : "NEW CATEGORY", body, "", "sheet-tall");
  }

  function openCategorySheet(catId, type) {
    if (catId) {
      const cat = findCat(catId);
      if (!cat) { toast("这个分类找不到了", "error"); return; }
      state.form = { catId: cat.id, name: cat.name, icon: cat.icon, type: cat.type, error: "" };
    } else {
      state.form = { catId: null, name: "", icon: "other", type: type === "income" ? "income" : "expense", error: "" };
    }
    state.sheet = { kind: "category" };
    renderOverlay();
    const name = document.getElementById("cat-name");
    if (name) { try { name.focus({ preventScroll: true }); } catch (err) {} }
  }

  function syncCategoryDraftFromDom() {
    if (!state.form || !state.sheet || state.sheet.kind !== "category") return;
    const name = document.getElementById("cat-name");
    if (name) state.form.name = name.value;
  }

  function manageSheetHTML() {
    const type = state.sheet.type;
    const cats = C.categoriesOf(state.categories, type);
    const active = cats.filter(function (cat) { return cat.active !== false; });
    const inactive = cats.filter(function (cat) { return cat.active === false; });
    function rows(list) {
      return list.map(function (cat) {
        return '<button type="button" class="manage-row" data-action="edit-category" data-id="' + esc(cat.id) + '">'
          + '<span class="cat-tile">' + C.pixelIcon(cat.icon) + '</span>'
          + '<span class="manage-name">' + esc(cat.name) + '</span>'
          + (cat.active === false ? '<span class="manage-off">已停用</span>' : '')
          + '<span class="manage-edit">编辑 ›</span></button>';
      }).join("");
    }
    let body = '<div class="sheet-scroll">'
      + '<div class="seg' + (type === "income" ? " income-on" : "") + '" role="group" aria-label="分类类型">'
      + '<button type="button" data-action="manage-type" data-type="expense" data-mode="expense" class="' + (type === "expense" ? "on" : "") + '" aria-pressed="' + (type === "expense") + '">支出分类</button>'
      + '<button type="button" data-action="manage-type" data-type="income" data-mode="income" class="' + (type === "income" ? "on" : "") + '" aria-pressed="' + (type === "income") + '">收入分类</button></div>'
      + '<div class="manage-head"><div class="manage-title">正在使用<small>' + active.length + ' 项</small></div></div>'
      + (active.length ? rows(active) : '<div class="sheet-hint">还没有启用的分类。</div>')
      + (inactive.length ? '<div class="manage-gap"></div><div class="manage-head"><div class="manage-title">已停用<small>' + inactive.length + ' 项 · 点一下可重新启用</small></div></div>' + rows(inactive) : '')
      + '<button type="button" class="btn btn-soft btn-block manage-new" data-action="new-category">＋ 新建' + (type === "income" ? "收入" : "支出") + '分类</button>'
      + '<div class="sheet-hint">停用分类不会改动旧小票；只要还有小票记得它，总结里就仍然认得出它。</div>'
      + '</div>'
      + '<div class="sheet-foot"><button type="button" class="btn btn-primary" data-action="close-sheet">收好分类夹</button></div>';
    return sheetShell("管理分类", "CATEGORY FILES", body, "", "sheet-tall");
  }

  /* ---------- 确认弹层 ---------- */

  function confirmSpec() {
    const s = state.sheet || {};
    if (s.action === "delete-tx") {
      const tx = findTx(s.txId);
      if (!tx) return null;
      const cat = C.categoryOf(state.categories, tx.categoryId);
      const amount = (tx.type === "income" ? "+" : "−") + C.fmtYuan(tx.amountCents);
      return {
        title: "取下这张小票？", subtitle: "VOID RECEIPT",
        body: '<div class="confirm-lead">' + C.pixelIcon(cat.icon) + ' ' + esc(cat.name) + ' · ' + esc(amount) + '</div>'
          + '<div class="confirm-stats"><div class="confirm-stat"><span>日期</span><b>' + esc(tx.occurredOn) + '</b></div>'
          + '<div class="confirm-stat"><span>备注</span><b>' + esc(tx.note || "未写备注") + '</b></div></div>'
          + '<div class="confirm-warn">取下的小票找不回来，这笔钱也不再计入统计。</div>',
        okLabel: "确认删除", danger: true
      };
    }
    if (s.action === "clear") {
      const txs = getAllTxs();
      const budgets = getAllBudgets();
      return {
        title: "清空账本？", subtitle: "CLEAR EVERYTHING",
        body: '<div class="confirm-lead">整本账都会翻回空白。</div>'
          + '<div class="confirm-stats"><div class="confirm-stat"><span>已记小票</span><b>' + txs.length + ' 张</b></div>'
          + '<div class="confirm-stat"><span>已设预算</span><b>' + budgets.length + ' 项</b></div></div>'
          + '<div class="confirm-warn">小票、预算、自定义分类与查账摘要都会被清空，默认分类会恢复。此操作不可撤销，建议先到「设置 → 数据与备份」导出备份。</div>',
        okLabel: "全部清空", danger: true
      };
    }
    if (s.action === "delete-cat") {
      const cat = findCat(s.catId);
      if (!cat) return null;
      const used = categoryUsage(cat.id);
      if (used > 0) {
        return {
          title: "停用这个分类？", subtitle: "ARCHIVE CATEGORY",
          body: '<div class="confirm-lead">' + C.pixelIcon(cat.icon) + ' ' + esc(cat.name) + '</div>'
            + '<div class="confirm-stats"><div class="confirm-stat"><span>用过它的小票</span><b>' + used + ' 张</b></div>'
            + '<div class="confirm-stat"><span>处理方式</span><b>隐藏分类，保留小票</b></div></div>'
            + '<div class="confirm-warn">旧小票和它们的分类不会改变；以后记新账时不再显示这个分类。想再用了，可以在「已停用」里重新启用。</div>',
          okLabel: "停用分类", danger: false
        };
      }
      return {
        title: "删除这个分类？", subtitle: "REMOVE CATEGORY",
        body: '<div class="confirm-lead">' + C.pixelIcon(cat.icon) + ' ' + esc(cat.name) + '</div>'
          + '<div class="confirm-stats"><div class="confirm-stat"><span>用过它的小票</span><b>0 张</b></div>'
          + '<div class="confirm-stat"><span>处理方式</span><b>从分类夹里移走</b></div></div>'
          + '<div class="confirm-warn">删除以后就找不回来了。</div>',
        okLabel: "删除分类", danger: true
      };
    }
    if (s.action === "restore") {
      const preview = s.preview;
      return {
        title: "恢复这份备份？", subtitle: "RESTORE BACKUP",
        body: '<div class="confirm-lead">从旧账本接着写下去。</div>'
          + '<div class="confirm-stats">'
          + '<div class="confirm-stat"><span>备份里的账</span><b>' + preview.txs.length + ' 张小票</b></div>'
          + '<div class="confirm-stat"><span>预算 / 分类</span><b>' + preview.budgets.length + ' 项 / ' + preview.categories.length + ' 个</b></div>'
          + '<div class="confirm-stat"><span>备份日期</span><b>' + esc(preview.exportedText) + '</b></div>'
          + '<div class="confirm-stat"><span>会替换</span><b>当前 ' + getAllTxs().length + ' 张小票</b></div></div>'
          + '<div class="confirm-warn">恢复会先用这份备份替换当前账本（含分类、预算和设置），旧数据不会另存。如果现在的账本也重要，请先取消并导出一份备份。</div>',
        okLabel: "恢复备份", danger: true
      };
    }
    return null;
  }

  function confirmSheetHTML() {
    const spec = confirmSpec();
    if (!spec) return "";
    return sheetShell(spec.title, spec.subtitle,
      '<div class="confirm-body">' + spec.body + '</div>',
      '<div class="sheet-foot confirm-foot"><button type="button" class="btn btn-ghost" data-action="confirm-cancel">先不要</button>'
      + '<button type="button" class="btn ' + (spec.danger ? "btn-danger" : "btn-primary") + '" data-action="confirm-ok"' + (state.saving ? " disabled" : "") + '>' + esc(state.saving ? "正在处理…" : spec.okLabel) + '</button></div>');
  }

  function cancelConfirm() {
    if (state.saving) return;
    state.sheet = state.returnSheet || null;
    state.returnSheet = null;
    renderOverlay();
  }

  /* ---------- 出票结束动画 ---------- */

  function printerVentsHTML() {
    let out = '<div class="printer-vents" aria-hidden="true">';
    for (let i = 0; i < 12; i++) {
      if (i === 4 || i === 8) out += '<span class="vent-gap"></span>';
      out += '<i' + (i % 3 === 0 ? ' class="short"' : '') + '></i>';
    }
    return out + '</div>';
  }

  function printerHTML() {
    const p = state.printer;
    if (!p) return "";
    const tx = p.tx;
    const cat = C.categoryOf(state.categories, tx.categoryId);
    const income = tx.type === "income";
    const parts = C.fmtAmount(tx.amountCents).split(".");
    const long = String(parts[0]).length > 6;
    const phase = p.phase;
    const cls = phase === "ready" ? " ready" : phase === "tearing" ? " tearing" : " printing";
    const topTitle = phase === "printing" ? "小票机正在出票…" : phase === "ready" ? "小票打好了" : "刺啦——";
    const hint = phase === "printing" ? "正在一点一点出纸…"
      : phase === "ready" ? '向上拖一下小票，或点下面的按钮 <span class="hint-arrow">↑</span>'
      : "刺啦——小票要夹进小票夹了";
    const buttonLabel = phase === "printing" ? "出票中…" : phase === "ready" ? "撕下小票 ↑" : "刺啦——";
    let html = '<div class="printer-layer' + cls + '" id="printer-layer" data-phase="' + phase + '" role="dialog" aria-modal="true" aria-label="小票机出票">'
      + '<div class="printer-top"><span class="pt-title">' + topTitle + '</span>'
      + '<button type="button" class="link-btn" data-action="skip-printer"' + (phase === "tearing" ? " disabled" : "") + '>' + (phase === "ready" ? "先收好" : "跳过动画") + '</button></div>'
      + '<div class="printer-body">'
      + '<div class="printer" aria-hidden="true"><div class="printer-head"><span class="printer-brand">KADA · MINI 01</span>'
      + '<span class="printer-leds"><i class="printer-led amber"></i><i class="printer-led green"></i><i class="printer-led"></i></span></div>'
      + '<div class="printer-plaque">THERMAL RECEIPT</div>' + printerVentsHTML() + '<div class="printer-slot"></div></div>'
      + '<div class="printer-shadow" aria-hidden="true"></div>'
      + '<div class="printer-paper-window"><div class="paper-motion" id="paper-motion">'
      + '<div class="print-receipt">'
      + '<div class="pr-brandline"><b>咔哒账本</b><span>KADA RECEIPT</span></div>'
      + '<div class="pr-meta"><span class="pr-no">NO. ' + esc(tx.receiptNo || "—") + '</span><span>' + esc(tx.occurredOn) + '</span></div>'
      + '<div class="pr-catline"><span class="pr-cat-name">' + C.pixelIcon(cat.icon) + esc(cat.name) + '</span><span class="pr-time">' + esc(timeText(tx.madeAt)) + '</span></div>'
      + '<div class="pr-amount' + (income ? " income" : "") + (long ? " long" : "") + '"><span class="pr-cur">' + (income ? "+¥" : "−¥") + '</span>' + esc(parts[0]) + '.' + esc(parts[1]) + '</div>'
      + '<div class="pr-note">' + esc(tx.note || "未写备注") + '</div>'
      + '<div class="pr-dash"></div><div class="pr-barcode" aria-hidden="true"></div>'
      + '<div class="pr-footer">' + (income ? "谢谢每一份收入" : "谢谢惠顾 · 好好生活") + '</div>'
      + '</div><div class="receipt-teeth" aria-hidden="true"></div></div></div></div>'
      + '<div class="print-hint"><div class="hint-main">' + hint + '</div>'
      + '<button type="button" class="btn btn-primary tear-btn" data-action="tear-receipt"' + (phase === "ready" ? "" : " disabled") + '>' + buttonLabel + '</button></div>'
      + '</div>';
    return html;
  }

  function copySheetHTML() {
    const text = (state.sheet && state.sheet.text) || "";
    const body = '<div class="sheet-body">'
      + '<p class="sheet-hint">' + (isWebHost() ? "浏览器没有允许账本直接写剪贴板，摘要已经展开在下面。长按文字或拖动选中即可复制。" : "这台小手机的剪贴板没有交给账本，摘要已经展开在下面。长按文字或拖动选中即可复制。") + '</p>'
      + '<textarea class="text-input copy-text" id="copy-text" readonly aria-label="查账摘要" rows="12">' + esc(text) + '</textarea>'
      + '</div>'
      + '<div class="sheet-foot"><button type="button" class="btn btn-primary btn-block" data-action="close-sheet">收好摘要</button></div>';
    return sheetShell("复制摘要", "COPY SUMMARY", body, "", "sheet-tall");
  }

  function renderOverlay() {
    let html = "";
    if (state.savingOverlay) {
      html += '<div class="sheet-layer"><div class="sheet-backdrop"></div>'
        + '<div class="sheet sheet-tall" role="status" aria-live="polite"><div class="confirm-body" style="padding:24px 18px;text-align:center;line-height:2">'
        + esc(state.savingOverlay) + '<br><span style="color:var(--dim)">' + (isWebHost() ? "请不要关掉这个页面哦" : "请不要关掉小手机哦") + '</span></div></div></div>';
    } else if (state.printer) {
      html += printerHTML();
    } else if (state.sheet) {
      const kind = state.sheet.kind;
      if (kind === "tx") html += txSheetHTML();
      else if (kind === "budget") html += budgetSheetHTML();
      else if (kind === "manage") html += manageSheetHTML();
      else if (kind === "category") html += categorySheetHTML();
      else if (kind === "confirm") html += confirmSheetHTML();
      else if (kind === "copy") html += copySheetHTML();
      else if (kind === "theme") html += themeSheetHTML();
    }
    overlayEl.innerHTML = html;
    syncInert();
  }

  function attachPrinterDrag() {
    const p = state.printer;
    const motion = document.getElementById("paper-motion");
    if (!p || p.phase !== "ready" || !motion) return;
    let startY = 0, dragY = 0, pointerId = null;
    function resetSnap() {
      motion.classList.add("snap-back");
      dragY = 0;
      motion.style.setProperty("--drag-y", "0px");
      setTimeout(function () { if (motion) motion.classList.remove("snap-back"); }, 220);
    }
    motion.addEventListener("pointerdown", function (event) {
      if (state.printer !== p || p.phase !== "ready") return;
      if (event.pointerType === "mouse" && event.button !== 0) return;
      pointerId = event.pointerId;
      startY = event.clientY;
      dragY = 0;
      motion.classList.remove("snap-back");
      try { motion.setPointerCapture(pointerId); } catch (err) {}
      event.preventDefault();
    });
    motion.addEventListener("pointermove", function (event) {
      if (pointerId == null || event.pointerId !== pointerId) return;
      dragY = Math.max(-150, Math.min(20, event.clientY - startY));
      motion.style.setProperty("--drag-y", dragY + "px");
    });
    function release(event) {
      if (pointerId == null || (event && event.pointerId !== pointerId)) return;
      pointerId = null;
      try { motion.releasePointerCapture(event.pointerId); } catch (err) {}
      if (dragY <= -PULL_DISTANCE) {
        tearReceipt();
      } else {
        resetSnap();
      }
    }
    motion.addEventListener("pointerup", release);
    motion.addEventListener("pointercancel", function (event) {
      if (pointerId == null || event.pointerId !== pointerId) return;
      pointerId = null;
      resetSnap();
    });
  }

  function startPrinter(tx) {
    clearPrintTimers();
    state.sheet = null;
    state.form = null;
    state.returnSheet = null;
    state.ticketMonth = C.monthKeyOf(tx.occurredOn);
    state.ticketType = "all";
    state.ticketCat = "all";
    state.printer = { tx: tx, phase: "printing" };
    renderScreen();
    renderOverlay();
    let reduce = false;
    try { reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (err) {}
    const total = reduce ? 350 : PRINT_TOTAL_MS;
    Sfx.startPrint(total);
    const tick = setInterval(function () {
      if (!state.printer || state.printer.phase !== "printing") return;
      Sfx.printTick();
    }, 165);
    printTimers.add(tick);
    const readyTimer = setTimeout(function () {
      if (!state.printer || state.printer.phase !== "printing") return;
      clearInterval(tick);
      printTimers.delete(tick);
      state.printer.phase = "ready";
      Sfx.mark("printer-ready");
      renderOverlay();
      attachPrinterDrag();
      const tear = overlayEl.querySelector(".tear-btn");
      if (tear) { try { tear.focus({ preventScroll: true }); } catch (err) {} }
    }, total + 80);
    printTimers.add(readyTimer);
  }

  function tearReceipt() {
    const p = state.printer;
    if (!p || p.phase !== "ready") return;
    p.phase = "tearing";
    const layer = document.getElementById("printer-layer");
    if (layer) {
      layer.classList.remove("ready");
      layer.classList.add("tearing");
      layer.setAttribute("data-phase", "tearing");
      const hint = layer.querySelector(".hint-main");
      if (hint) hint.textContent = "刺啦——小票要夹进小票夹了";
      const button = layer.querySelector(".tear-btn");
      if (button) { button.disabled = true; button.textContent = "刺啦——"; }
      const skip = layer.querySelector('[data-action="skip-printer"]');
      if (skip) skip.disabled = true;
    }
    Sfx.tearStart();
    let reduce = false;
    try { reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (err) {}
    const doneDelay = reduce ? 230 : 440;
    const soundTimer = setTimeout(function () { if (state.printer === p) Sfx.tearDone(); }, reduce ? 80 : 190);
    printTimers.add(soundTimer);
    const doneTimer = setTimeout(function () {
      if (state.printer !== p) return;
      finishTornReceipt(p.tx);
    }, doneDelay);
    printTimers.add(doneTimer);
  }

  function finishTornReceipt(tx) {
    clearPrintTimers();
    state.printer = null;
    state.view = "home";
    state.savingOverlay = "";
    renderScreen();
    resetScreenScroll();
    renderOverlay();
    toast(tx.type === "income" ? "咔哒——收入小票已经夹进小票夹。" : "刺啦——小票已夹进小票夹。");
  }

  function dismissPrinter() {
    const p = state.printer;
    if (!p || p.phase === "tearing") return;
    const tx = p.tx;
    clearPrintTimers();
    state.printer = null;
    state.view = "home";
    state.savingOverlay = "";
    renderScreen();
    resetScreenScroll();
    renderOverlay();
    toast("小票已收进账本和小票夹。");
  }
