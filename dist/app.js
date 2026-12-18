/* Local-only browser backend for 咔哒账本.
   It exposes the small slice of window.AiPhone.db the ledger uses and mirrors the
   phone host semantics: newest first, limit <= 500, stable business ids, and
   createdAt/updatedAt owned by the backend. Nothing leaves this origin. */
(function () {
  "use strict";
  const KEY = (window.KadaTheme && window.KadaTheme.STORAGE_KEY) || "kada-ledger-web-v1";
  const VERSION = 1;
  let persistent = true;
  let collections = {};
  let mirror = { theme: null };

  function clone(value) {
    if (value === undefined) return undefined;
    if (typeof structuredClone === "function") return structuredClone(value);
    return JSON.parse(JSON.stringify(value));
  }

  function cleanCollection(name, list) {
    if (!/^[a-z][a-z0-9_]*$/i.test(name) || !Array.isArray(list)) return [];
    return list.filter(row => row && typeof row === "object" && !Array.isArray(row)).map(row => clone(row));
  }

  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.version === VERSION && parsed.collections && typeof parsed.collections === "object") {
        Object.keys(parsed.collections).forEach(name => {
          collections[name] = cleanCollection(name, parsed.collections[name]);
        });
        if (parsed.meta && parsed.meta.theme) mirror = { theme: clone(parsed.meta.theme) };
      }
    }
  } catch (err) {
    persistent = false;
    collections = {};
  }

  function rows(name) {
    if (!collections[name]) collections[name] = [];
    return collections[name];
  }

  function themeMirror() {
    const settings = rows("ledger_meta").find(row => row.id === "settings");
    mirror = { theme: settings && settings.theme ? clone(settings.theme) : null };
  }

  function persist() {
    if (!persistent) return;
    themeMirror();
    try {
      localStorage.setItem(KEY, JSON.stringify({ version: VERSION, meta: mirror, collections }));
    } catch (err) {
      // Quota can happen after a write has already changed memory. Tell the app
      // clearly; the user's recovery route is backup → clear → retry.
      throw new Error("浏览器本机存储已满或不可用，请先导出备份；本次修改可能还没有保存。");
    }
  }

  function recordId(value) {
    const fromData = String(value == null ? "" : value).trim().slice(0, 120);
    return fromData || "rec_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
  }

  function nowIso() { return new Date().toISOString(); }

  function create(name, data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("无效的记录");
    const list = rows(name);
    const id = recordId(data.id);
    if (list.some(row => row.id === id)) throw new Error("记录编号重复，请刷新页面再试。");
    const now = nowIso();
    const row = Object.assign(clone(data), { id, createdAt: now, updatedAt: now });
    list.unshift(row);
    persist();
    return clone(row);
  }

  function update(name, id, patch) {
    const list = rows(name);
    const at = list.findIndex(row => row.id === String(id));
    if (at < 0) return null;
    const next = Object.assign(clone(list[at]), patch && typeof patch === "object" ? clone(patch) : {}, { id: list[at].id, updatedAt: nowIso() });
    list[at] = next;
    persist();
    return clone(next);
  }

  function remove(name, id) {
    const list = rows(name);
    const at = list.findIndex(row => row.id === String(id));
    if (at < 0) return true;
    list.splice(at, 1);
    persist();
    return true;
  }

  const db = {
    async list(name, query) {
      const wanted = query && Number.isFinite(Number(query.limit)) ? Math.trunc(Number(query.limit)) : 100;
      const limit = Math.max(1, Math.min(500, wanted));
      return clone(rows(name).slice(0, limit));
    },
    async get(name, id) {
      const row = rows(name).find(item => item.id === String(id));
      return row ? clone(row) : null;
    },
    async create(name, data) { return create(name, data); },
    async update(name, id, patch) { return update(name, id, patch); },
    async delete(name, id) { return remove(name, id); }
  };

  window.AiPhone = { db, platform: "web" };
  window.KadaWebStore = {
    key: KEY,
    db,
    readOnly: false,
    persistent: function () { return persistent; },
    themeCache: function () { return mirror.theme ? clone(mirror.theme) : null; },
    raw: function () { return clone(collections); },
    resetForTests: function () { collections = {}; mirror = { theme: null }; try { localStorage.removeItem(KEY); } catch (err) {} }
  };
})();

/* 咔哒账本 · 无 DOM 的规则与计算（日期 / 金额 / 分类 / 预算 / 周期汇总） */
(function (global) {
  "use strict";

  const MIN_YEAR = 2000;
  const MAX_CENTS = 999999999; // ¥9,999,999.99

  // 12 × 12 单色像素图标。# 为亮像素。
  const ICON_GRIDS = {
    food: [
      "............", "...#....#...", "..#....#....", "...#....#...", "..#....#....",
      ".##########.", ".#........#.", "..#......#..", "..########..", "...######...", "....####....", "............"
    ],
    transit: [
      "............", "..########..", "..########..", "..#..#...#..", "..#......#..", "..########..",
      "..#..#...#..", "..#......#..", "..#..#...#..", "..########..", "...#....#...", "............"
    ],
    shop: [
      "............", "....####....", "...#....#...", "...#....#...", "..########..", "..#......#..",
      "..#..##..#..", "..#......#..", "..#......#..", "..#......#..", "..########..", "............"
    ],
    home: [
      ".....###....", "....#####...", "...#######..", "..#########.", ".##########.", ".#........#.",
      ".#..#..#..#.", ".#..#..#..#.", ".#..#..#..#.", ".#..#..#..#.", ".#........#.", "............"
    ],
    fun: [
      "............", "..########..", ".##########.", ".###.##.###.", ".###.##.###.", ".##########.",
      ".##.#..#.##.", ".##......##.", "..#......#..", "..##....##..", "...#....#...", "............"
    ],
    health: [
      "............", ".....###....", "....#####...", "....#####...", ".##########.", ".###.##.###.",
      ".##..##..##.", ".###.##.###.", ".##########.", "....#####...", "....#####...", "............"
    ],
    study: [
      "............", "..####..####", ".#...##....#", ".#...##....#", ".#...###...#", ".#...##....#",
      ".#...##....#", ".#...##....#", "..####..####", "............", "............", "............"
    ],
    gift: [
      "............", "...#....#...", "..########..", "....####....", "..########..", "..#..#...#..",
      "..########..", "..#..#...#..", "..#..#...#..", "..#..#...#..", "..########..", "............"
    ],
    phone: [
      "....####....", "...######...", "...######...", "...##..##...", "...##..##...", "...##..##...",
      "...##..##...", "...##..##...", "...######...", "...######...", "....####....", "............"
    ],
    other: [
      "............", "............", "............", "............", ".##..##..##.", ".##..##..##.",
      ".##..##..##.", "............", "............", "............", "............", "............"
    ],
    banknote: [
      "............", "............", "..########..", ".#........#.", ".#.##.##..#.", ".#........#.",
      ".#.##.##..#.", ".#........#.", "..########..", "............", "............", "............"
    ],
    star: [
      ".....###....", "....#####...", "....#####...", "###########.", ".##########.", "..########..",
      "...######...", "..###..###..", "..##....##..", ".##......##.", "............", "............"
    ],
    work: [
      "....####....", "...##..##...", ".##########.", ".##########.", ".#........#.", ".#..#..#..#.",
      ".#........#.", ".#........#.", ".#........#.", ".##########.", "............", "............"
    ],
    invest: [
      "............", "............", "..........##", ".........##.", "........##..", ".......##...",
      "..#...##....", "..##.##.....", "...###......", "....#.......", ".##########.", "............"
    ],
    reimburse: [
      "..########..", "..#......#..", "..#.####.#..", "..#......#..", "..#.####.#..", "..#......#..",
      "..#.####.#..", "..#......#..", "..#......#..", "..########..", "...#....#...", "............"
    ],
    envelope: [
      "............", ".####..####.", "..#......#..", "..#..##..#..", "..#..##..#..", "..#......#..",
      "..#.####.#..", "..#......#..", "..#......#..", "..#......#..", "..########..", "............"
    ],
    plus: [
      "............", "............", ".....###....", ".....###....", ".....###....", ".##########.",
      ".##########.", ".##########.", ".....###....", ".....###....", ".....###....", "............"
    ],
    book: [
      "............", "..#########.", "..#.......#.", "..#.##.##.#.", "..#.......#.", "..#.##.##.#.",
      "..#.......#.", "..#.##.##.#.", "..#.......#.", "..#########.", "............", "............"
    ],
    ticket: [
      "............", ".##########.", ".#........#.", ".#.######.#.", ".#........#.", ".#.####...#.",
      ".#........#.", ".#.######.#.", ".#........#.", ".##########.", "............", "............"
    ],
    bars: [
      "............", "............", "...#.....#..", "...#.....#..", "...#..#..#..", "...#..#..#..",
      "...#..#..#..", "...#..#..#..", ".##########.", ".##########.", "............", "............"
    ],
    sliders: [
      "............", "....#.......", ".##########.", "....#.......", "............", "......#.....",
      ".##########.", "......#.....", "............", "..#.........", ".##########.", "..#........."
    ],
    chevronL: [
      "............", "........###.", ".......###..", "......###...", ".....###....", "....###.....",
      ".....###....", "......###...", ".......###..", "........###.", "............", "............"
    ],
    chevronR: [
      "............", ".###........", "..###.......", "...###......", "....###.....", ".....###....",
      "....###.....", "...###......", "..###.......", ".###........", "............", "............"
    ],
    close: [
      "............", ".##......##.", "..##....##..", "...##..##...", "....####....", ".....###....",
      "....####....", "...##..##...", "..##....##..", ".##......##.", "............", "............"
    ],
    check: [
      "............", ".........##.", "........###.", ".......###..", "..##..###...", "..#####.....",
      "...###......", "....#.......", "............", "............", "............", "............"
    ],
    download: [
      "......##....", ".....####...", "....######..", "...########.", "......##....", "......##....",
      "......##....", "......##....", "..##########", "..#........#", "............", "............"
    ],
    upload: [
      "......##....", ".....####...", "....######..", "...########.", "............", "......##....",
      "......##....", "......##....", "..##########", "..#........#", "............", "............"
    ],
    warning: [
      "............", ".##########.", ".#........#.", ".#...##...#.", ".#...##...#.", ".#...##...#.",
      ".#...##...#.", ".#........#.", ".#...##...#.", ".##########.", "............", "............"
    ],
    pencil: [
      "..........#.", ".........##.", "........##..", ".......##...", "......##....", ".....##.....",
      "....##......", "...##.......", "..##........", ".##.........", ".#..........", "............"
    ],
    trash: [
      "...######...", "...#....#...", ".##########.", ".#........#.", ".#.#.##.#.#.", ".#........#.",
      ".#.#.##.#.#.", ".#........#.", ".##########.", "............", "............", "............"
    ]
  };

  const ICON_NAMES = ["food", "transit", "shop", "home", "fun", "health", "study", "gift", "phone", "banknote", "star", "work", "invest", "reimburse", "envelope", "other"];
  const ICON_LABELS = {
    food: "餐食", transit: "出行", shop: "购物", home: "居家", fun: "娱乐", health: "健康",
    study: "学习", gift: "心意", phone: "通讯", banknote: "金钱", star: "奖励", work: "工作",
    invest: "理财", reimburse: "票据", envelope: "红包", other: "其他"
  };
  const ICON_PATHS = {};
  function buildIconPaths() {
    for (const [name, rows] of Object.entries(ICON_GRIDS)) {
      if (rows.length !== 12 || rows.some(row => row.length !== 12)) throw new Error("像素图标网格必须为 12×12：" + name);
      let d = "";
      rows.forEach((row, y) => {
        for (let x = 0; x < row.length; x++) if (row[x] === "#") d += "M" + x + " " + y + "h1v1h-1z";
      });
      ICON_PATHS[name] = d;
    }
  }
  buildIconPaths();

  function pixelIcon(name, cls) {
    const safe = Object.prototype.hasOwnProperty.call(ICON_PATHS, name) ? name : "other";
    return '<svg class="pxi' + (cls ? " " + cls : "") + '" viewBox="0 0 12 12" aria-hidden="true" focusable="false" shape-rendering="crispEdges"><path d="' + ICON_PATHS[safe] + '"/></svg>';
  }

  const DEFAULT_CATEGORIES = [
    { id: "exp-food", type: "expense", name: "餐饮", icon: "food", sort: 1, active: true },
    { id: "exp-transit", type: "expense", name: "交通", icon: "transit", sort: 2, active: true },
    { id: "exp-shop", type: "expense", name: "购物", icon: "shop", sort: 3, active: true },
    { id: "exp-home", type: "expense", name: "居家", icon: "home", sort: 4, active: true },
    { id: "exp-fun", type: "expense", name: "娱乐", icon: "fun", sort: 5, active: true },
    { id: "exp-health", type: "expense", name: "医疗", icon: "health", sort: 6, active: true },
    { id: "exp-study", type: "expense", name: "学习", icon: "study", sort: 7, active: true },
    { id: "exp-gift", type: "expense", name: "人情", icon: "gift", sort: 8, active: true },
    { id: "exp-phone", type: "expense", name: "通讯", icon: "phone", sort: 9, active: true },
    { id: "exp-other", type: "expense", name: "其他", icon: "other", sort: 10, active: true },
    { id: "inc-salary", type: "income", name: "工资", icon: "banknote", sort: 1, active: true },
    { id: "inc-bonus", type: "income", name: "奖金", icon: "star", sort: 2, active: true },
    { id: "inc-work", type: "income", name: "兼职", icon: "work", sort: 3, active: true },
    { id: "inc-invest", type: "income", name: "理财", icon: "invest", sort: 4, active: true },
    { id: "inc-reimburse", type: "income", name: "报销", icon: "reimburse", sort: 5, active: true },
    { id: "inc-redpacket", type: "income", name: "红包", icon: "envelope", sort: 6, active: true },
    { id: "inc-other", type: "income", name: "其他", icon: "other", sort: 7, active: true }
  ];

  const pad2 = value => String(value).padStart(2, "0");
  function dateKey(date) {
    return date.getFullYear() + "-" + pad2(date.getMonth() + 1) + "-" + pad2(date.getDate());
  }
  function parseKey(key) {
    const parts = String(key || "").slice(0, 10).split("-").map(Number);
    if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return new Date(NaN);
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }
  function validDateKey(key) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(key || ""))) return false;
    const date = parseKey(key);
    return !Number.isNaN(date.getTime()) && dateKey(date) === key;
  }
  function addDaysKey(key, amount) {
    const date = parseKey(key);
    date.setDate(date.getDate() + amount);
    return dateKey(date);
  }
  function monthKeyOf(key) { return String(key || "").slice(0, 7); }
  function monthKeyFromDate(date) { return date.getFullYear() + "-" + pad2(date.getMonth() + 1); }
  function daysInMonth(year, month) { return new Date(year, month, 0).getDate(); }
  function shiftMonth(monthKey, amount) {
    const parts = String(monthKey).split("-").map(Number);
    const date = new Date(parts[0], parts[1] - 1 + amount, 1);
    return monthKeyFromDate(date);
  }
  function monthBounds(monthKey) {
    const parts = String(monthKey).split("-").map(Number);
    return {
      start: parts[0] + "-" + pad2(parts[1]) + "-01",
      end: parts[0] + "-" + pad2(parts[1]) + "-" + pad2(daysInMonth(parts[0], parts[1]))
    };
  }
  function monthLabel(monthKey) {
    const parts = String(monthKey).split("-").map(Number);
    return parts[0] + "年 " + parts[1] + "月";
  }
  function monthShort(monthKey) {
    const parts = String(monthKey).split("-").map(Number);
    return parts[1] + "月";
  }
  function startOfWeekKey(key) {
    const date = parseKey(key);
    const offset = (date.getDay() + 6) % 7; // 周一为一周开始
    date.setDate(date.getDate() - offset);
    return dateKey(date);
  }
  const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];
  function weekdayOf(key) { return WEEKDAYS[parseKey(key).getDay()]; }
  function shortDate(key) {
    const date = parseKey(key);
    return (date.getMonth() + 1) + "月" + date.getDate() + "日";
  }
  function longDate(key) {
    const date = parseKey(key);
    return date.getFullYear() + "年" + (date.getMonth() + 1) + "月" + date.getDate() + "日 · 周" + WEEKDAYS[date.getDay()];
  }
  function rangeText(start, end) {
    const a = parseKey(start), b = parseKey(end);
    if (a.getFullYear() === b.getFullYear()) {
      if (a.getMonth() === b.getMonth()) return a.getFullYear() + "年" + (a.getMonth() + 1) + "月" + a.getDate() + "日 – " + b.getDate() + "日";
      return a.getFullYear() + "年" + (a.getMonth() + 1) + "月" + a.getDate() + "日 – " + (b.getMonth() + 1) + "月" + b.getDate() + "日";
    }
    return a.getFullYear() + "年" + (a.getMonth() + 1) + "月" + a.getDate() + "日 – " + b.getFullYear() + "年" + (b.getMonth() + 1) + "月" + b.getDate() + "日";
  }
  function getPeriodRange(mode, anchorKey) {
    const date = parseKey(anchorKey);
    if (Number.isNaN(date.getTime())) throw new Error("无效日期");
    let start, end, label, prevAnchor;
    if (mode === "week") {
      start = startOfWeekKey(anchorKey);
      end = addDaysKey(start, 6);
      label = rangeText(start, end);
      prevAnchor = addDaysKey(start, -7);
    } else if (mode === "month") {
      const month = monthKeyOf(anchorKey);
      const bounds = monthBounds(month);
      start = bounds.start; end = bounds.end; label = monthLabel(month);
      prevAnchor = shiftMonth(month, -1) + "-01";
    } else if (mode === "quarter") {
      const year = date.getFullYear();
      const q = Math.floor(date.getMonth() / 3);
      const startMonth = q * 3 + 1;
      start = year + "-" + pad2(startMonth) + "-01";
      end = monthBounds(year + "-" + pad2(startMonth + 2)).end;
      label = year + "年 Q" + (q + 1);
      const prev = new Date(year, q * 3 - 3, 1);
      prevAnchor = monthKeyFromDate(prev) + "-01";
    } else {
      throw new Error("未知周期");
    }
    const prev = getPeriodRangeBase(mode, prevAnchor);
    return Object.assign({ mode, anchor: anchorKey, start, end, label }, prev);
  }
  function getPeriodRangeBase(mode, anchorKey) {
    const date = parseKey(anchorKey);
    let start, end, label;
    if (mode === "week") {
      start = startOfWeekKey(anchorKey); end = addDaysKey(start, 6); label = rangeText(start, end);
    } else if (mode === "month") {
      const bounds = monthBounds(monthKeyOf(anchorKey));
      start = bounds.start; end = bounds.end; label = monthLabel(monthKeyOf(anchorKey));
    } else {
      const year = date.getFullYear();
      const q = Math.floor(date.getMonth() / 3);
      const startMonth = q * 3 + 1;
      start = year + "-" + pad2(startMonth) + "-01";
      end = monthBounds(year + "-" + pad2(startMonth + 2)).end;
      label = year + "年 Q" + (q + 1);
    }
    return { prevStart: start, prevEnd: end, prevLabel: label };
  }
  function shiftPeriodAnchor(mode, anchorKey, direction) {
    if (mode === "week") return addDaysKey(startOfWeekKey(anchorKey), direction * 7);
    if (mode === "month") return shiftMonth(monthKeyOf(anchorKey), direction) + "-01";
    if (mode === "quarter") {
      const date = parseKey(anchorKey);
      const qStart = new Date(date.getFullYear(), Math.floor(date.getMonth() / 3) * 3 + direction * 3, 1);
      return dateKey(qStart);
    }
    return anchorKey;
  }
  function monthsBetweenKeys(startKey, endKey) {
    const startMonth = monthKeyOf(startKey), endMonth = monthKeyOf(endKey);
    const out = [];
    let current = startMonth;
    for (let guard = 0; guard < 120; guard++) {
      out.push(current);
      if (current === endMonth) break;
      current = shiftMonth(current, 1);
    }
    return out;
  }

  function fmtAmount(cents) {
    const value = Math.abs(Math.round(Number(cents) || 0));
    const whole = Math.floor(value / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return whole + "." + pad2(value % 100);
  }
  function fmtYuan(cents) { return "¥" + fmtAmount(cents); }
  function fmtSigned(cents, signFirst) {
    const value = Math.round(Number(cents) || 0);
    const mark = value > 0 ? "+" : value < 0 ? "−" : "";
    return signFirst === false ? "¥" + mark + fmtAmount(value) : mark + "¥" + fmtAmount(value);
  }
  function fmtDelta(cents) {
    const value = Math.round(Number(cents) || 0);
    return (value > 0 ? "+" : value < 0 ? "−" : "") + "¥" + fmtAmount(Math.abs(value));
  }
  function fmtPercent(ratio) {
    if (!Number.isFinite(ratio)) return "0%";
    const value = Math.max(0, ratio) * 100;
    return (value >= 100 ? Math.round(value) : Math.round(value * 10) / 10) + "%";
  }
  function parseYuanToCents(raw) {
    let text = String(raw == null ? "" : raw).trim().replace(/[¥￥,\s]/g, "");
    if (!text) return null;
    if (text.startsWith(".")) text = "0" + text;
    if (!/^\d{1,8}(\.\d{1,2})?$/.test(text)) return null;
    const parts = text.split(".");
    const cents = Number(parts[0]) * 100 + Number(((parts[1] || "") + "00").slice(0, 2));
    if (!Number.isSafeInteger(cents) || cents <= 0 || cents > MAX_CENTS) return null;
    return cents;
  }
  function centsToInput(cents) {
    if (!cents) return "";
    const value = Math.round(cents);
    return (value % 100 === 0) ? String(value / 100) : (value / 100).toFixed(2).replace(/0$/, "");
  }
  function compareExpense(cur, prev) {
    if (!prev && !cur) return "上期也没有支出记录";
    if (!prev) return "上期没有支出记录";
    if (!cur) return "上期支出 " + fmtYuan(prev);
    const diff = cur - prev;
    if (diff === 0) return "与上期持平";
    const pct = Math.round(Math.abs(diff) / prev * 100);
    return "比上期" + (diff > 0 ? "多" : "少") + " " + fmtYuan(Math.abs(diff)) + "（" + pct + "%）";
  }

  function isExpense(tx) { return tx && tx.type === "expense"; }
  function isIncome(tx) { return tx && tx.type === "income"; }
  function inRange(tx, start, end) {
    const key = String(tx && tx.occurredOn || "");
    return key >= start && key <= end;
  }
  function sumType(txs, start, end, type) {
    let sum = 0;
    for (const tx of txs) if (tx.type === type && inRange(tx, start, end)) sum += Math.round(Number(tx.amountCents) || 0);
    return sum;
  }
  function categoriesOf(categories, type) {
    return categories.filter(c => c.type === type).slice().sort((a, b) => (Number(a.sort) || 0) - (Number(b.sort) || 0) || String(a.name).localeCompare(String(b.name), "zh-CN"));
  }
  function activeCategories(categories, type) { return categoriesOf(categories, type).filter(c => c.active !== false); }
  function categoryOf(categories, id) {
    return categories.find(c => c.id === id) || { id: id || "unknown", type: "expense", name: "未分类", icon: "other", active: false };
  }
  function aggregateCategories(txs, categories, start, end, type) {
    const sums = new Map();
    for (const tx of txs) {
      if (tx.type !== type || !inRange(tx, start, end)) continue;
      const key = tx.categoryId || "unknown";
      sums.set(key, (sums.get(key) || 0) + Math.round(Number(tx.amountCents) || 0));
    }
    return Array.from(sums, ([categoryId, amountCents]) => Object.assign({ categoryId, amountCents }, categoryOf(categories, categoryId)))
      .sort((a, b) => b.amountCents - a.amountCents);
  }
  function trendBuckets(txs, mode, start, end) {
    const buckets = [];
    if (mode === "week") {
      let current = start;
      for (let index = 0; index < 7; index++) {
        buckets.push({ start: current, end: current, label: "周" + weekdayOf(current), amountCents: sumType(txs, current, current, "expense") });
        current = addDaysKey(current, 1);
      }
    } else if (mode === "month") {
      let current = start;
      while (current <= end) {
        const next = addDaysKey(current, 7);
        const stop = next > end ? end : addDaysKey(next, -1);
        const label = parseKey(current).getDate() + "-" + parseKey(stop).getDate();
        buckets.push({ start: current, end: stop, label, amountCents: sumType(txs, current, stop, "expense") });
        current = next;
      }
    } else {
      const months = monthsBetweenKeys(start, end);
      for (const month of months) {
        const bounds = monthBounds(month);
        buckets.push({ start: bounds.start, end: bounds.end, label: monthShort(month), amountCents: sumType(txs, bounds.start, bounds.end, "expense") });
      }
    }
    return buckets;
  }
  function budgetsFor(budgets, months, kind, categoryId) {
    return budgets.filter(b => b.month && months.includes(b.month) && b.kind === kind && (kind === "total" || !categoryId || b.categoryId === categoryId));
  }
  function budgetStatus(txs, budgets, months, windowStart, windowEnd) {
    const totalTarget = budgetsFor(budgets, months, "total").reduce((sum, b) => sum + Math.round(Number(b.amountCents) || 0), 0);
    const totalSpent = sumType(txs, windowStart, windowEnd, "expense");
    const byCategory = new Map();
    for (const budget of budgetsFor(budgets, months, "category")) {
      if (!budget.categoryId) continue;
      byCategory.set(budget.categoryId, (byCategory.get(budget.categoryId) || 0) + Math.round(Number(budget.amountCents) || 0));
    }
    const rows = Array.from(byCategory, ([categoryId, targetCents]) => {
      const name = categoryOf([], categoryId); // 名称由调用方补全
      const spentCents = txs.filter(tx => tx.type === "expense" && tx.categoryId === categoryId && inRange(tx, windowStart, windowEnd))
        .reduce((sum, tx) => sum + Math.round(Number(tx.amountCents) || 0), 0);
      return { categoryId, targetCents, spentCents, remainingCents: targetCents - spentCents, ratio: targetCents > 0 ? spentCents / targetCents : 0, over: spentCents > targetCents };
    }).sort((a, b) => Number(b.over) - Number(a.over) || b.ratio - a.ratio);
    return {
      totalTarget, totalSpent, remainingCents: totalTarget - totalSpent,
      totalRatio: totalTarget > 0 ? totalSpent / totalTarget : 0,
      hasBudget: totalTarget > 0, over: totalTarget > 0 && totalSpent > totalTarget, rows
    };
  }
  function monthlyExpenseStatus(txs, budgets, monthKey) {
    const bounds = monthBounds(monthKey);
    return budgetStatus(txs, budgets, [monthKey], bounds.start, bounds.end);
  }
  function computeReport(txs, categories, budgets, mode, anchorKey) {
    const range = getPeriodRange(mode, anchorKey);
    const prevAnchor = shiftPeriodAnchor(mode, anchorKey, -1);
    const prevRange = getPeriodRange(mode, prevAnchor);
    const expense = sumType(txs, range.start, range.end, "expense");
    const income = sumType(txs, range.start, range.end, "income");
    return {
      range,
      expense, income, balance: income - expense,
      prevExpense: sumType(txs, prevRange.start, prevRange.end, "expense"),
      prevIncome: sumType(txs, prevRange.start, prevRange.end, "income"),
      expenseCategories: aggregateCategories(txs, categories, range.start, range.end, "expense"),
      incomeCategories: aggregateCategories(txs, categories, range.start, range.end, "income"),
      trend: trendBuckets(txs, mode, range.start, range.end),
      rangeText: range.label,
      prevText: prevRange.label
    };
  }

  function uid(prefix) {
    const bytes = new Uint8Array(6);
    if (global.crypto && global.crypto.getRandomValues) global.crypto.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    let tail = "";
    for (const byte of bytes) tail += byte.toString(16).padStart(2, "0");
    return (prefix || "id") + "-" + Date.now().toString(36) + "-" + tail;
  }
  function str(value, max) { return String(value == null ? "" : value).replace(/\s+/g, " ").trim().slice(0, max || 200); }
  function clampInt(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.max(min, Math.min(max, Math.round(number)));
  }

  global.KadaCore = {
    MIN_YEAR, MAX_CENTS, ICON_GRIDS, ICON_NAMES, ICON_LABELS, ICON_PATHS, DEFAULT_CATEGORIES,
    pixelIcon, pad2, dateKey, parseKey, validDateKey, addDaysKey, monthKeyOf, monthKeyFromDate,
    daysInMonth, shiftMonth, monthBounds, monthLabel, monthShort, startOfWeekKey, weekdayOf,
    shortDate, longDate, rangeText, getPeriodRange, shiftPeriodAnchor, monthsBetweenKeys,
    fmtAmount, fmtYuan, fmtSigned, fmtDelta, fmtPercent, parseYuanToCents, centsToInput, compareExpense,
    isExpense, isIncome, inRange, sumType, categoriesOf, activeCategories, categoryOf, aggregateCategories,
    trendBuckets, budgetStatus, monthlyExpenseStatus, computeReport, uid, str, clampInt
  };
})(typeof window !== "undefined" ? window : globalThis);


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


/* 咔哒账本 · 配色编辑器与实时主题切换（仅网页版构建）。 */

  function isWebHost() {
    return !!(window.AiPhone && window.AiPhone.platform === "web");
  }

  function cloneTheme(theme) {
    const n = T.normalize(theme);
    return { preset: n.preset, colors: Object.assign({}, n.colors) };
  }

  function paintTheme(theme) {
    const normalized = T.normalize(theme);
    T.apply(normalized);
    PALETTE = T.categoryPalette(normalized);
    return normalized;
  }

  // Apply a saved/active theme. Empty values are normalized, never trusted as CSS.
  function activateTheme(theme, storeOnMeta) {
    const normalized = paintTheme(theme);
    state.theme = cloneTheme(normalized);
    if (storeOnMeta) state.meta.theme = cloneTheme(normalized);
    return normalized;
  }

  function applyThemePreview(theme) {
    return paintTheme(theme);
  }

  function themeDisplayName(theme) {
    const t = T.normalize(theme);
    if (t.preset === "custom") return "自定义配色";
    const preset = T.getPreset(t.preset) || T.defaultTheme();
    return preset.name;
  }

  function themeContrastChecks(n) {
    const c = n.colors;
    return [
      { label: "正文 / 背景", ratio: T.contrast(c.ink, c.bg), major: true },
      { label: "正文 / 卡片", ratio: T.contrast(c.ink, c.panel), major: true },
      { label: "小票字 / 小票纸", ratio: T.contrast(c.paperInk, c.paper), major: true },
      { label: "按钮 / 背景", ratio: T.contrast(c.accent, c.bg), major: false },
      { label: "按钮字 / 按钮", ratio: T.contrast(T.pickOn(c.accent), c.accent), major: true }
    ];
  }

  function themeContrastHTML(theme) {
    const n = T.normalize(theme);
    return themeContrastChecks(n).map(function (check) {
      const level = check.major ? (check.ratio >= 4.5 ? "good" : check.ratio >= 3 ? "care" : "low") : (check.ratio >= 3 ? "good" : "low");
      const word = level === "good" ? "清晰" : level === "care" ? "偏低" : "太淡";
      return '<span class="theme-contrast-item ' + level + '" title="' + check.label + '对比度 ' + check.ratio.toFixed(1) + ':1 · ' + word + '">'
        + '<i></i>' + esc(check.label) + '<b>' + check.ratio.toFixed(1) + '</b></span>';
    }).join("");
  }

  function themeSwatchDots(colors) {
    return ["bg", "panel", "accent", "mint", "paper"].map(function (key) {
      return '<i style="background:' + colors[key] + '"></i>';
    }).join("");
  }

  function openThemeSheet() {
    if (state.saving) return;
    state.themeDraft = cloneTheme(state.meta.theme || state.theme);
    state.returnSheet = null;
    state.sheet = { kind: "theme" };
    renderOverlay();
  }

  function cancelThemeSheet() {
    if (state.saving) return;
    state.themeDraft = null;
    state.sheet = null;
    state.form = null;
    state.returnSheet = null;
    activateTheme(state.theme || T.defaultTheme(), true);
    renderOverlay();
  }

  function chooseThemePreset(presetId) {
    if (!state.themeDraft || !state.sheet || state.sheet.kind !== "theme") return;
    const preset = T.getPreset(presetId);
    if (!preset) return;
    state.themeDraft = { preset: preset.id, colors: Object.assign({}, preset.colors) };
    applyThemePreview(state.themeDraft);
    Sfx.click();
    rerenderSheetKeepScroll();
  }

  function themePreviewHTML() {
    return '<div class="theme-preview" aria-label="配色实时预览">'
      + '<div class="theme-preview-top"><span>十月 · 本月支出</span><span class="theme-preview-led"><i></i>本机</span></div>'
      + '<div class="theme-preview-amount"><small>¥</small>128<span>.50</span></div>'
      + '<div class="theme-preview-stats"><span>收入 <b>+¥5,000.00</b></span><span>预算剩 <b>72%</b></span></div>'
      + '<div class="theme-preview-row"><span class="theme-preview-button">记一笔</span>'
      + '<span class="theme-preview-receipt"><span><b>午饭</b><small>餐饮 · 12:30</small></span><strong>−35.50</strong></span></div>'
      + '<div class="theme-preview-warning">提醒：本月预算已用 78%</div></div>';
  }

  function themeSheetHTML() {
    const d = T.normalize(state.themeDraft || state.theme);
    let presets = T.PRESETS.map(function (preset) {
      const on = d.preset === preset.id;
      return '<button type="button" class="theme-preset' + (on ? " on" : "") + '" data-action="theme-preset" data-preset="' + esc(preset.id) + '" aria-pressed="' + on + '">'
        + '<span class="theme-preset-dots" aria-hidden="true">' + themeSwatchDots(preset.colors) + '</span>'
        + '<span class="theme-preset-copy"><b>' + esc(preset.name) + '</b><small>' + esc(preset.desc) + '</small></span></button>';
    }).join("");
    const colors = T.COLOR_KEYS.map(function (key) {
      return '<label class="theme-color-row" for="theme-color-' + key + '">'
        + '<span class="theme-color-swatch" data-theme-swatch="' + key + '" style="background:' + d.colors[key] + '"></span>'
        + '<span class="theme-color-copy"><b>' + esc(T.LABELS[key][0]) + '</b><small>' + esc(T.LABELS[key][1]) + '</small></span>'
        + '<input type="color" id="theme-color-' + key + '" data-theme-color="' + key + '" value="' + d.colors[key] + '" aria-label="自定义' + esc(T.LABELS[key][0]) + '颜色"></label>';
    }).join("");
    const body = '<div class="sheet-body theme-sheet-body">'
      + '<p class="theme-intro">时间紧就选一套现成的；想更合眼缘，下面每处颜色都能单独改。改完点「保存配色」才会写进这本账本。</p>'
      + '<div class="theme-pick-head"><b>现成的配色</b><span id="theme-draft-name">' + esc(themeDisplayName(d)) + '</span></div>'
      + '<div class="theme-presets" role="group" aria-label="预设配色">' + presets + '</div>'
      + '<div class="theme-pick-head"><b>自己调色</b><span>点色块选颜色</span></div>'
      + '<div class="theme-colors">' + colors + '</div>'
      + '<div class="theme-contrast" id="theme-contrast" aria-label="配色对比度">' + themeContrastHTML(d) + '</div>'
      + '<p class="theme-contrast-note">数字是对比度：正文小字建议到 4.5 才看清。太低仍可保存，但可能读起来费劲。</p>'
      + '<div class="theme-pick-head"><b>看一眼效果</b><span>实时预览</span></div>'
      + themePreviewHTML()
      + '</div>';
    const foot = '<div class="sheet-foot"><button type="button" class="btn btn-ghost" data-action="close-sheet">取消</button>'
      + '<button type="button" class="btn btn-primary btn-grow" data-action="theme-save">保存配色</button></div>';
    return sheetShell("换颜色", "POCKET PALETTE", body, foot, "sheet-tall theme-sheet");
  }

  function syncThemeDraftUI() {
    if (!state.themeDraft) return;
    const d = T.normalize(state.themeDraft);
    const name = document.getElementById("theme-draft-name");
    if (name) name.textContent = themeDisplayName(d);
    document.querySelectorAll(".theme-sheet .theme-preset").forEach(function (button) {
      const on = button.getAttribute("data-preset") === d.preset;
      button.classList.toggle("on", on);
      button.setAttribute("aria-pressed", on ? "true" : "false");
    });
    document.querySelectorAll(".theme-sheet [data-theme-swatch]").forEach(function (swatch) {
      const key = swatch.getAttribute("data-theme-swatch");
      if (d.colors[key]) swatch.style.background = d.colors[key];
    });
    const contrast = document.getElementById("theme-contrast");
    if (contrast) contrast.innerHTML = themeContrastHTML(d);
  }

  function onThemeColorInput(el) {
    if (!state.themeDraft || !state.sheet || state.sheet.kind !== "theme") return;
    const key = el.getAttribute("data-theme-color");
    if (T.COLOR_KEYS.indexOf(key) < 0) return;
    // Keep picked colours when switching from a preset to hand-tuning.
    const colors = Object.assign({}, T.normalize(state.themeDraft).colors);
    colors[key] = String(el.value || "").toLowerCase();
    state.themeDraft = { preset: "custom", colors: colors };
    applyThemePreview(state.themeDraft);
    syncThemeDraftUI();
  }

  async function submitTheme() {
    if (state.saving || !state.themeDraft) return;
    const draft = cloneTheme(state.themeDraft);
    state.saving = true;
    state.savingOverlay = "正在收好新配色…";
    renderOverlay();
    try {
      const saved = await dbCall("update", META_COLLECTION, META_ID, { theme: draft });
      if (!saved) throw new Error("外观设置没有存进这本账本");
      state.saving = false;
      state.savingOverlay = "";
      state.themeDraft = null;
      state.sheet = null;
      state.form = null;
      state.returnSheet = null;
      state.meta = Object.assign({}, state.meta, { theme: draft });
      activateTheme(draft, true);
      renderScreen();
      renderOverlay();
      Sfx.click();
      toast("新配色收好了。");
    } catch (err) {
      state.saving = false;
      state.savingOverlay = "";
      state.themeDraft = draft;
      applyThemePreview(draft);
      renderOverlay();
      toast("配色没有保存成功：" + errText(err), "error");
    }
  }


  /* ---------- 数据读写与提交 ---------- */

  function errText(err) {
    return err && err.message ? err.message : String(err || "未知错误");
  }

  async function loadReportYears(mode, anchor, persist) {
    const range = C.getPeriodRange(mode, anchor);
    const years = Array.from(new Set([range.start.slice(0, 4), range.end.slice(0, 4), range.prevStart.slice(0, 4), range.prevEnd.slice(0, 4)]));
    for (const year of years.sort()) {
      if (persist) {
        await ensureYear(year);
      } else if (!state.txByYear.has(year)) {
        await loadYear(year);
        if (state.years.indexOf(year) < 0) state.years.push(year);
      }
    }
  }

  async function reloadVisibleYears() {
    for (const year of state.years.slice()) await loadYear(year);
  }

  async function submitTx() {
    if (state.saving) return;
    syncTxDraftFromDom();
    const f = state.form;
    if (!f) return;
    function fail(message) {
      f.error = message;
      state.saving = false;
      renderOverlay();
      const node = document.querySelector('[data-form="tx"] [role="alert"]');
      if (node) node.scrollIntoView({ block: "nearest" });
    }
    const cents = C.parseYuanToCents(f.amount);
    if (cents == null) { fail("金额要写成数字，最多两位小数；不能是 0。"); return; }
    if (!C.validDateKey(f.occurredOn)) { fail("日期好像不太对，重新选一个吧。"); return; }
    const year = yearOfDate(f.occurredOn);
    if (Number(year) < 2000 || Number(year) > 2099) { fail("账本只收 2000 到 2099 年的小票。"); return; }
    const category = findCat(f.categoryId);
    if (!category || category.type !== f.type) { fail("请先选一个这笔记账能用的分类。"); return; }
    const existing = f.txId ? findTx(f.txId) : null;
    if (f.txId && !existing) { fail("这张小票找不到了，可能已经被删掉。"); return; }
    if (category.active === false && !(existing && existing.categoryId === category.id)) {
      fail("这个分类已经停用，换一个还在用的分类吧。");
      return;
    }
    const note = C.str(f.note, NOTE_LIMIT);

    state.saving = true;
    f.error = "";
    renderOverlay();
    try {
      await ensureYear(year);
      const rows = state.txByYear.get(year) || [];
      let savedTx = null;
      let wasNew = false;
      if (existing) {
        const oldYear = yearOfDate(existing.occurredOn);
        if (year === oldYear) {
          const saved = normalizeTx(await dbCall("update", txCollection(year), existing.id, {
            type: f.type, amountCents: cents, categoryId: category.id, note: note, occurredOn: f.occurredOn
          }));
          if (!saved) throw new Error("小票保存后格式不对，刷新账本再试一次。");
          const idx = rows.findIndex(function (tx) { return tx.id === existing.id; });
          if (idx >= 0) rows[idx] = saved;
          savedTx = saved;
        } else {
          if (rows.length >= TX_LIMIT) throw new Error("这一年的小票已经攒满 500 张，换到别的一年再试吧。");
          const moved = {
            id: existing.id, type: f.type, amountCents: cents, categoryId: category.id, note: note,
            occurredOn: f.occurredOn, receiptNo: existing.receiptNo || "", madeAt: existing.madeAt || nowIso()
          };
          const created = normalizeTx(await dbCall("create", txCollection(year), moved));
          if (!created) throw new Error("小票移到新日期后格式不对，请刷新账本再看一眼。");
          await dbCall("delete", txCollection(oldYear), existing.id);
          const oldRows = state.txByYear.get(oldYear) || [];
          state.txByYear.set(oldYear, oldRows.filter(function (tx) { return tx.id !== existing.id; }));
          rows.push(created);
          savedTx = created;
        }
      } else {
        if (rows.length >= TX_LIMIT) throw new Error("这一年的小票已经攒满 500 张，换到别的一年再试吧。");
        wasNew = true;
        const sameDay = rows.filter(function (tx) { return tx.occurredOn === f.occurredOn; }).length + 1;
        const receiptNo = "K" + f.occurredOn.replace(/-/g, "").slice(2) + "-" + String(sameDay).padStart(3, "0");
        const created = normalizeTx(await dbCall("create", txCollection(year), {
          id: C.uid("tx"), type: f.type, amountCents: cents, categoryId: category.id, note: note,
          occurredOn: f.occurredOn, receiptNo: receiptNo, madeAt: nowIso()
        }));
        if (!created) throw new Error("小票没有写清楚，请再记一次。");
        rows.push(created);
        savedTx = created;
      }
      state.lastCatByType[f.type] = category.id;
      state.saving = false;
      if (wasNew && savedTx) {
        startPrinter(savedTx);
      } else {
        state.sheet = null;
        state.form = null;
        state.returnSheet = null;
        renderScreen();
        renderOverlay();
        toast("小票已经改好了。");
      }
    } catch (err) {
      state.saving = false;
      if (state.form === f) { f.error = errText(err); renderOverlay(); }
      toast("没记成：" + errText(err), "error");
    }
  }

  async function submitBudget() {
    if (state.saving) return;
    syncBudgetDraftFromDom();
    const f = state.form;
    if (!f) return;
    const desired = [];
    function fail(message) { f.error = message; state.saving = false; renderOverlay(); }
    const totalText = String(f.total || "").trim();
    if (totalText) {
      const cents = C.parseYuanToCents(totalText);
      if (cents == null) { fail("总预算要写成大于 0 的数字，最多两位小数。"); return; }
      desired.push({ kind: "total", categoryId: null, amountCents: cents });
    }
    for (const id of Object.keys(f.cats || {})) {
      const raw = String(f.cats[id] || "").trim();
      if (!raw) continue;
      const cents = C.parseYuanToCents(raw);
      if (cents == null) { fail("分类预算要写成大于 0 的数字，最多两位小数；不设就留空。"); return; }
      desired.push({ kind: "category", categoryId: id, amountCents: cents });
    }
    const year = yearOfMonth(f.month);
    state.saving = true;
    f.error = "";
    renderOverlay();
    try {
      await ensureYear(year);
      const rows = state.budgetsByYear.get(year) || [];
      state.budgetsByYear.set(year, rows);
      const coll = budgetCollection(year);
      function keyOf(row) { return row.kind + "|" + (row.kind === "category" ? row.categoryId : ""); }
      const wanted = new Map(desired.map(function (row) { return [keyOf(row), row]; }));
      const oldRows = rows.filter(function (row) { return row.month === f.month; });
      for (const old of oldRows) {
        if (!wanted.has(keyOf(old))) {
          await dbCall("delete", coll, old.id);
          const idx = rows.findIndex(function (row) { return row.id === old.id; });
          if (idx >= 0) rows.splice(idx, 1);
          wanted.delete(keyOf(old));
        }
      }
      for (const want of desired) {
        const old = rows.find(function (row) { return row.month === f.month && keyOf(row) === keyOf(want); });
        if (old) {
          if (old.amountCents === want.amountCents) continue;
          const saved = normalizeBudget(await dbCall("update", coll, old.id, { amountCents: want.amountCents }));
          if (saved) old.amountCents = saved.amountCents;
        } else {
          if (rows.length >= TX_LIMIT) throw new Error("预算记录已经很多了，先清理一些旧预算吧。");
          const created = normalizeBudget(await dbCall("create", coll, {
            id: C.uid("budget"), month: f.month, kind: want.kind, categoryId: want.categoryId, amountCents: want.amountCents
          }));
          if (!created) throw new Error("预算没有保存成功，请再试一次。");
          rows.push(created);
        }
      }
      state.saving = false;
      state.sheet = null;
      state.form = null;
      state.returnSheet = null;
      renderScreen();
      renderOverlay();
      toast("预算收好了。");
    } catch (err) {
      state.saving = false;
      if (state.form === f) { f.error = errText(err); renderOverlay(); }
      toast("预算没存成：" + errText(err), "error");
    }
  }

  async function submitCategory() {
    if (state.saving) return;
    syncCategoryDraftFromDom();
    const f = state.form;
    if (!f) return;
    const name = C.str(f.name, NAME_LIMIT);
    function fail(message) { f.error = message; state.saving = false; renderOverlay(); }
    if (!name) { fail("先给分类起个名字吧。"); return; }
    if (C.ICON_NAMES.indexOf(f.icon) < 0) { fail("挑一个图标吧。"); return; }
    const duplicate = state.categories.some(function (cat) { return cat.type === f.type && cat.id !== f.catId && cat.name === name; });
    if (duplicate) { fail("这个类型里已经有同名分类了，换个名字吧。"); return; }
    state.saving = true;
    f.error = "";
    renderOverlay();
    try {
      if (f.catId) {
        const existing = findCat(f.catId);
        if (!existing) throw new Error("这个分类找不到了。");
        const saved = normalizeCategory(await dbCall("update", CATEGORY_COLLECTION, existing.id, { name: name, icon: f.icon }), 0);
        if (!saved) throw new Error("分类保存后格式不对。");
        Object.assign(existing, { name: saved.name, icon: saved.icon });
        sortCategories();
        state.saving = false;
        state.form = null;
        state.sheet = { kind: "manage", type: existing.type };
        renderOverlay();
        toast("分类已经改好了。");
      } else {
        const siblings = C.categoriesOf(state.categories, f.type);
        const maxSort = siblings.reduce(function (max, cat) { return Math.max(max, Number(cat.sort) || 0); }, 0);
        const saved = normalizeCategory(await dbCall("create", CATEGORY_COLLECTION, {
          id: C.uid("cat"), type: f.type, name: name, icon: f.icon, sort: maxSort + 1, active: true
        }), siblings.length);
        if (!saved) throw new Error("分类没有保存成功，请再试一次。");
        state.categories.push(saved);
        sortCategories();
        state.saving = false;
        state.form = null;
        state.sheet = { kind: "manage", type: f.type };
        renderOverlay();
        toast("新分类夹进分类夹了。");
      }
    } catch (err) {
      state.saving = false;
      if (state.form === f) { f.error = errText(err); renderOverlay(); }
      toast("分类没存成：" + errText(err), "error");
    }
  }

  async function reenableCategory(catId) {
    if (state.saving) return;
    const cat = findCat(catId);
    if (!cat) { toast("这个分类找不到了", "error"); return; }
    state.saving = true;
    renderOverlay();
    try {
      const saved = normalizeCategory(await dbCall("update", CATEGORY_COLLECTION, cat.id, { active: true }), 0);
      if (!saved) throw new Error("分类更新后格式不对");
      cat.active = true;
      state.saving = false;
      renderOverlay();
      toast("「" + cat.name + "」重新启用了。");
    } catch (err) {
      state.saving = false;
      renderOverlay();
      toast("没能启用分类：" + errText(err), "error");
    }
  }

  async function toggleLedgerSound() {
    const before = state.meta.sound !== false;
    try {
      const saved = await dbCall("update", META_COLLECTION, META_ID, { sound: !before });
      state.meta.sound = saved && typeof saved.sound === "boolean" ? saved.sound : !before;
      renderScreen();
      if (state.meta.sound) { Sfx.click(); toast("咔哒音效打开了。"); } else toast("咔哒音效关掉了，小票机照常出票。");
    } catch (err) {
      state.meta.sound = before;
      renderScreen();
      toast("音效设置没存成：" + errText(err), "error");
    }
  }

  function buildSummaryText(mode) {
    const ctx = getSummaryContext(mode);
    const report = ctx.report, budget = ctx.budget;
    const lines = [];
    lines.push("咔哒账本 · " + PERIOD_LABELS[ctx.mode]);
    lines.push(report.rangeText);
    lines.push("支出 " + C.fmtYuan(report.expense));
    lines.push("收入 " + C.fmtYuan(report.income));
    lines.push("结余 " + C.fmtSigned(report.balance));
    lines.push("较上期支出：" + C.compareExpense(report.expense, report.prevExpense));
    if (budget.hasBudget) {
      lines.push("总预算 " + C.fmtYuan(budget.totalTarget) + "，已用 " + C.fmtPercent(budget.totalRatio) + (budget.over ? "，已超支 " + C.fmtYuan(Math.abs(budget.remainingCents)) : "，还剩 " + C.fmtYuan(budget.remainingCents)));
    }
    budget.rows.forEach(function (row) {
      const cat = C.categoryOf(state.categories, row.categoryId);
      lines.push("预算 · " + cat.name + " " + C.fmtYuan(row.targetCents) + "，已用 " + C.fmtPercent(row.ratio) + (row.over ? "，已超支 " + C.fmtYuan(Math.abs(row.remainingCents)) : "，还剩 " + C.fmtYuan(row.remainingCents)));
    });
    lines.push("");
    lines.push("支出分类：");
    if (!report.expenseCategories.length) lines.push("这段时间还没有支出记录");
    else report.expenseCategories.forEach(function (item) {
      const ratio = report.expense > 0 ? item.amountCents / report.expense : 0;
      lines.push("· " + item.name + " " + C.fmtYuan(item.amountCents) + "（" + C.fmtPercent(ratio) + "）");
    });
    if (report.incomeCategories.length) {
      lines.push("");
      lines.push("收入分类：");
      report.incomeCategories.forEach(function (item) { lines.push("· " + item.name + " " + C.fmtYuan(item.amountCents)); });
    }
    lines.push("");
    lines.push("—— 只含合计与分类，不含单笔备注 ——");
    return lines.join("\n");
  }

  async function copySummary() {
    const text = buildSummaryText(state.summaryMode);
    const ok = await copyToClipboard(text);
    if (ok) { toast("摘要已经复制好了。"); return; }
    state.sheet = { kind: "copy", text: text };
    renderOverlay();
    const box = document.getElementById("copy-text");
    if (box) {
      try {
        box.focus({ preventScroll: true });
        box.select();
        box.setSelectionRange(0, box.value.length);
      } catch (err) {}
    }
    toast("已把摘要展开，长按文字就可以复制。");
  }

  function exportLedgerBackup() {
    const data = {
      app: "kada-ledger", format: "kada-ledger-backup", version: 1, exportedAt: nowIso(),
      meta: { sound: state.meta.sound !== false, theme: T.normalize(state.meta.theme || state.theme) },
      categories: state.categories.map(function (cat) {
        return { id: cat.id, type: cat.type, name: cat.name, icon: cat.icon, sort: cat.sort, active: cat.active !== false };
      }),
      transactions: getAllTxs().map(function (tx) {
        return { id: tx.id, type: tx.type, amountCents: tx.amountCents, categoryId: tx.categoryId, note: tx.note || "", occurredOn: tx.occurredOn, receiptNo: tx.receiptNo || "", madeAt: tx.madeAt || "" };
      }),
      budgets: getAllBudgets().map(function (b) {
        return { id: b.id, month: b.month, kind: b.kind, categoryId: b.kind === "category" ? b.categoryId : null, amountCents: b.amountCents };
      })
    };
    const now = new Date();
    const stamp = C.dateKey(now).replace(/-/g, "") + "-" + C.pad2(now.getHours()) + C.pad2(now.getMinutes());
    downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }), "kada-ledger-backup-" + stamp + ".json");
    toast("备份已经导出，收好它吧。");
  }

  function parseLedgerBackup(text) {
    let data;
    try { data = JSON.parse(String(text || "")); } catch (err) { throw new Error("这不是有效的 JSON 备份文件"); }
    if (!data || typeof data !== "object" || data.app !== "kada-ledger" || data.format !== "kada-ledger-backup" || data.version !== 1) {
      throw new Error("这不是咔哒账本的备份文件");
    }
    if (!Array.isArray(data.categories) || !Array.isArray(data.transactions) || !Array.isArray(data.budgets)) {
      throw new Error("备份缺少分类、小票或预算清单");
    }
    if (data.categories.length > TX_LIMIT) throw new Error("备份里的分类超过 500 个，装不下");
    const categories = [], catIds = new Set(), catNames = new Set();
    const txCountByYear = new Map(), budgetCountByYear = new Map();
    for (let i = 0; i < data.categories.length; i++) {
      const raw = data.categories[i];
      const id = raw && typeof raw.id === "string" ? raw.id.trim() : "";
      if (!id || id.length > 120) throw new Error("备份里第 " + (i + 1) + " 个分类的编号不对");
      if (catIds.has(id)) throw new Error("备份里有重复的分类编号");
      const cat = normalizeCategory(raw, i);
      if (!cat || (raw.type !== "expense" && raw.type !== "income")) throw new Error("备份里第 " + (i + 1) + " 个分类类型不对");
      if (!String(raw.name || "").trim()) throw new Error("备份里第 " + (i + 1) + " 个分类没有名字");
      if (catNames.has(cat.type + "|" + cat.name)) throw new Error("备份里有重复的分类名：" + cat.name);
      catIds.add(id); catNames.add(cat.type + "|" + cat.name); categories.push(cat);
    }
    const activeExpense = categories.filter(function (c) { return c.type === "expense" && c.active !== false; }).length;
    const activeIncome = categories.filter(function (c) { return c.type === "income" && c.active !== false; }).length;
    if (!activeExpense || !activeIncome) throw new Error("备份里至少要各有一个启用的支出和收入分类");
    const catMap = new Map(categories.map(function (c) { return [c.id, c]; }));
    const transactions = [], txIds = new Set();
    for (let i = 0; i < data.transactions.length; i++) {
      const raw = data.transactions[i];
      if (!raw || typeof raw !== "object") throw new Error("备份里第 " + (i + 1) + " 张小票格式不对");
      const id = typeof raw.id === "string" ? raw.id.trim() : "";
      if (!id || id.length > 120) throw new Error("备份里第 " + (i + 1) + " 张小票的编号不对");
      if (txIds.has(id)) throw new Error("备份里有重复的小票编号");
      if (raw.type !== "expense" && raw.type !== "income") throw new Error("备份里第 " + (i + 1) + " 张小票收支类型不对");
      if (!Number.isFinite(raw.amountCents) || Math.round(raw.amountCents) !== raw.amountCents || raw.amountCents <= 0 || raw.amountCents > C.MAX_CENTS) throw new Error("备份里第 " + (i + 1) + " 张小票金额不对");
      if (!C.validDateKey(raw.occurredOn) || Number(yearOfDate(raw.occurredOn)) < 2000 || Number(yearOfDate(raw.occurredOn)) > 2099) throw new Error("备份里第 " + (i + 1) + " 张小票日期不对");
      const cat = catMap.get(String(raw.categoryId || ""));
      if (!cat) throw new Error("备份里第 " + (i + 1) + " 张小票引用了不存在的分类");
      if (cat.type !== raw.type) throw new Error("备份里第 " + (i + 1) + " 张小票的分类类型不对");
      const tx = normalizeTx(raw);
      if (!tx) throw new Error("备份里第 " + (i + 1) + " 张小票格式不对");
      tx.id = id; tx.madeAt = typeof raw.madeAt === "string" ? raw.madeAt : ""; tx.receiptNo = C.str(raw.receiptNo || "", 40);
      const year = yearOfDate(tx.occurredOn);
      txCountByYear.set(year, (txCountByYear.get(year) || 0) + 1);
      if (txCountByYear.get(year) > TX_LIMIT) throw new Error(year + " 年的小票超过 500 张，备份装不下");
      txIds.add(id); transactions.push(tx);
    }
    const budgets = [], budgetIds = new Set();
    for (let i = 0; i < data.budgets.length; i++) {
      const raw = data.budgets[i];
      if (!raw || typeof raw !== "object") throw new Error("备份里第 " + (i + 1) + " 项预算格式不对");
      const id = typeof raw.id === "string" ? raw.id.trim() : "";
      if (!id || id.length > 120) throw new Error("备份里第 " + (i + 1) + " 项预算的编号不对");
      if (budgetIds.has(id)) throw new Error("备份里有重复的预算编号");
      if (raw.kind !== "total" && raw.kind !== "category") throw new Error("备份里第 " + (i + 1) + " 项预算类型不对");
      if (!Number.isFinite(raw.amountCents) || Math.round(raw.amountCents) !== raw.amountCents || raw.amountCents <= 0 || raw.amountCents > C.MAX_CENTS) throw new Error("备份里第 " + (i + 1) + " 项预算金额不对");
      if (raw.kind === "category") {
        const cat = catMap.get(String(raw.categoryId || ""));
        if (!cat || cat.type !== "expense") throw new Error("备份里第 " + (i + 1) + " 项分类预算引用了不存在的支出分类");
      }
      const budget = normalizeBudget(raw);
      if (!budget) throw new Error("备份里第 " + (i + 1) + " 项预算格式不对");
      budget.id = id;
      const year = yearOfMonth(budget.month);
      budgetCountByYear.set(year, (budgetCountByYear.get(year) || 0) + 1);
      if (budgetCountByYear.get(year) > TX_LIMIT) throw new Error(year + " 年的预算超过 500 项，备份装不下");
      budgetIds.add(id); budgets.push(budget);
    }
    const exported = data.exportedAt ? new Date(data.exportedAt) : null;
    const exportedText = exported && !Number.isNaN(exported.getTime()) ? C.dateKey(exported) + " " + C.pad2(exported.getHours()) + ":" + C.pad2(exported.getMinutes()) : "未注明";
    const themeRaw = data.meta && data.meta.theme && typeof data.meta.theme === "object" ? data.meta.theme : null;
    return { transactions: transactions, txs: transactions, budgets: budgets, categories: categories, meta: { sound: !(data.meta && data.meta.sound === false), theme: themeRaw ? T.normalize(themeRaw) : null }, exportedText: exportedText };
  }

  async function handleBackupFile(file) {
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) { toast("备份文件太大了，读起来不安全。", "error"); return; }
    try {
      const text = await file.text();
      const preview = parseLedgerBackup(text);
      if (state.saving) return;
      state.returnSheet = null;
      state.sheet = { kind: "confirm", action: "restore", preview: preview };
      renderOverlay();
    } catch (err) {
      toast("备份没读成：" + errText(err), "error");
    }
  }

  async function clearAllData() {
    for (const year of state.years.slice()) {
      const txs = state.txByYear.get(year) || [];
      const budgets = state.budgetsByYear.get(year) || [];
      for (const tx of txs) await dbCall("delete", txCollection(year), tx.id);
      for (const b of budgets) await dbCall("delete", budgetCollection(year), b.id);
    }
    for (const cat of state.categories.slice()) await dbCall("delete", CATEGORY_COLLECTION, cat.id);
    await dbCall("delete", META_COLLECTION, META_ID);
    state.categories = [];
    state.txByYear = new Map();
    state.budgetsByYear = new Map();
    state.years = [];
    state.meta = { sound: state.meta.sound !== false, years: [], schemaVersion: 1, theme: T.normalize(state.theme) };
    state.lastCatByType = { expense: "", income: "" };
    await bootstrapData();
  }

  async function replaceAllFromBackup(preview) {
    for (const year of state.years.slice()) {
      const txs = state.txByYear.get(year) || [];
      const budgets = state.budgetsByYear.get(year) || [];
      for (const tx of txs) await dbCall("delete", txCollection(year), tx.id);
      for (const b of budgets) await dbCall("delete", budgetCollection(year), b.id);
    }
    for (const cat of state.categories.slice()) await dbCall("delete", CATEGORY_COLLECTION, cat.id);
    await dbCall("delete", META_COLLECTION, META_ID);

    state.categories = [];
    state.txByYear = new Map();
    state.budgetsByYear = new Map();
    state.years = [];
    for (const source of preview.categories) {
      const saved = await dbCall("create", CATEGORY_COLLECTION, {
        id: source.id, type: source.type, name: source.name, icon: source.icon, sort: source.sort, active: source.active !== false
      });
      state.categories.push(normalizeCategory(saved, state.categories.length) || source);
    }
    sortCategories();
    const years = Array.from(new Set(preview.transactions.map(function (tx) { return yearOfDate(tx.occurredOn); })
      .concat(preview.budgets.map(function (b) { return yearOfMonth(b.month); })))).sort();
    const nextTheme = preview.meta.theme ? T.normalize(preview.meta.theme) : T.normalize(state.meta.theme || state.theme);
    const meta = { id: META_ID, sound: preview.meta.sound !== false, years: years, schemaVersion: 1, theme: nextTheme };
    const savedMeta = await dbCall("create", META_COLLECTION, meta);
    state.meta = Object.assign({ sound: true, years: [], schemaVersion: 1 }, savedMeta || meta);
    state.meta.years = years.slice();
    state.meta.sound = preview.meta.sound !== false;
    activateTheme(state.meta.theme, true);
    state.years = years.slice();
    for (const year of years) { state.txByYear.set(year, []); state.budgetsByYear.set(year, []); }
    for (const tx of preview.transactions) {
      const year = yearOfDate(tx.occurredOn);
      const saved = await dbCall("create", txCollection(year), {
        id: tx.id, type: tx.type, amountCents: tx.amountCents, categoryId: tx.categoryId, note: tx.note,
        occurredOn: tx.occurredOn, receiptNo: tx.receiptNo || "", madeAt: tx.madeAt || ""
      });
      (state.txByYear.get(year)).push(normalizeTx(saved) || tx);
    }
    for (const b of preview.budgets) {
      const year = yearOfMonth(b.month);
      const saved = await dbCall("create", budgetCollection(year), {
        id: b.id, month: b.month, kind: b.kind, categoryId: b.kind === "category" ? b.categoryId : null, amountCents: b.amountCents
      });
      (state.budgetsByYear.get(year)).push(normalizeBudget(saved) || b);
    }
  }


  /* ---------- 确认后的真实改动 ---------- */

  async function confirmOk() {
    if (state.saving) return;
    const s = state.sheet;
    if (!s || s.kind !== "confirm") return;
    if (s.action === "delete-tx") {
      const tx = findTx(s.txId);
      if (!tx) { state.sheet = null; renderOverlay(); toast("这张小票已经不在了。", "error"); return; }
      state.saving = true;
      state.savingOverlay = "正在轻轻取下这张小票…";
      renderOverlay();
      try {
        const year = yearOfDate(tx.occurredOn);
        await dbCall("delete", txCollection(year), tx.id);
        state.txByYear.set(year, (state.txByYear.get(year) || []).filter(function (row) { return row.id !== tx.id; }));
        state.saving = false;
        state.savingOverlay = "";
        state.sheet = null; state.form = null; state.returnSheet = null;
        renderScreen(); renderOverlay();
        toast("小票已取下，不再计入统计。");
      } catch (err) {
        state.saving = false; state.savingOverlay = "";
        try { await bootstrapData(); } catch (errReload) {}
        state.sheet = null; state.form = null; state.returnSheet = null;
        renderScreen(); renderOverlay();
        toast("没能取下小票：" + errText(err), "error");
      }
      return;
    }
    if (s.action === "clear") {
      state.saving = true;
      state.savingOverlay = "正在把整本账翻回空白…";
      renderOverlay();
      try {
        await clearAllData();
        state.saving = false; state.savingOverlay = "";
        resetUiAfterBulkChange();
        toast("账本已经清空，默认分类又回来了。");
      } catch (err) {
        state.saving = false; state.savingOverlay = "";
        try { await bootstrapData(); } catch (errReload) {}
        resetUiAfterBulkChange();
        toast("清空没有全部完成：" + errText(err) + "，已重新读取当前账本。", "error");
      }
      return;
    }
    if (s.action === "delete-cat") {
      const cat = findCat(s.catId);
      if (!cat) { state.sheet = { kind: "manage", type: "expense" }; renderOverlay(); toast("这个分类找不到了。", "error"); return; }
      const used = categoryUsage(cat.id);
      const activeCount = activeCatsByType(cat.type).length;
      if (cat.active !== false && activeCount <= 1) {
        state.sheet = state.returnSheet || null; state.returnSheet = null; renderOverlay();
        toast("至少留一个启用的分类，这本账才记得下去。", "error");
        return;
      }
      state.saving = true;
      state.savingOverlay = used > 0 ? "正在把这个分类收进停用夹…" : "正在从分类夹里取走…";
      renderOverlay();
      try {
        if (used > 0) {
          const saved = normalizeCategory(await dbCall("update", CATEGORY_COLLECTION, cat.id, { active: false }), 0);
          if (!saved) throw new Error("分类停用后格式不对");
          cat.active = false;
        } else {
          await dbCall("delete", CATEGORY_COLLECTION, cat.id);
          state.categories = state.categories.filter(function (row) { return row.id !== cat.id; });
          for (const type of ["expense", "income"]) {
            if (state.lastCatByType[type] === cat.id) state.lastCatByType[type] = pickInitialCategory(type);
          }
        }
        state.saving = false; state.savingOverlay = "";
        state.form = null; state.returnSheet = null;
        state.sheet = { kind: "manage", type: cat.type };
        renderScreen(); renderOverlay();
        toast(used > 0 ? "分类已停用，旧小票还在原处。" : "分类已经从分类夹里取走了。");
      } catch (err) {
        state.saving = false; state.savingOverlay = "";
        try { await bootstrapData(); } catch (errReload) {}
        state.sheet = state.returnSheet || { kind: "manage", type: cat.type };
        state.returnSheet = null;
        renderScreen(); renderOverlay();
        toast("分类没有改成功：" + errText(err), "error");
      }
      return;
    }
    if (s.action === "restore") {
      const preview = s.preview;
      state.saving = true;
      state.savingOverlay = "正在把备份一页一页装回账本…";
      renderOverlay();
      try {
        await replaceAllFromBackup(preview);
        state.saving = false; state.savingOverlay = "";
        resetUiAfterBulkChange();
        toast("备份已经恢复，小票、分类和预算都回来了。");
      } catch (err) {
        state.saving = false; state.savingOverlay = "";
        try { await bootstrapData(); } catch (errReload) {}
        resetUiAfterBulkChange();
        toast("恢复没有走完：" + errText(err) + "，已重新读取当前账本。", "error");
      }
    }
  }

  function resetUiAfterBulkChange() {
    state.sheet = null; state.form = null; state.returnSheet = null; state.printer = null;
    state.saving = false; state.savingOverlay = "";
    state.view = "home";
    state.today = todayKey();
    const month = C.monthKeyOf(state.today);
    state.ticketMonth = month; state.budgetMonth = month;
    state.ticketType = "all"; state.ticketCat = "all";
    state.summaryMode = "month";
    state.summaryAnchor = { week: state.today, month: state.today, quarter: state.today };
    state.lastExport = null;
    renderScreen(); resetScreenScroll(); renderOverlay();
  }

  /* ---------- 总结小票 PNG ---------- */

  // The exported PNG is drawn on a light receipt by default, but it follows
  // whichever paper / paper-ink / accent / mint / warning colours are active.
  function summaryArtTheme(theme) {
    const n = T.normalize(theme);
    const c = n.colors, paper = c.paper, ink = c.paperInk;
    function readableOn(base, color, target) {
      let out = color, w = 0;
      while (T.contrast(out, base) < target && w < 0.9) {
        w += 0.1;
        out = T.mix(color, base === ink ? paper : ink, w);
      }
      return out;
    }
    const A = {
      paper: paper, ink: ink,
      muted: T.mix(ink, paper, 0.36), faint: T.mix(ink, paper, 0.56),
      line: T.mix(ink, paper, 0.30), track: T.mix(ink, paper, 0.17), trackStrong: T.mix(ink, paper, 0.26),
      box: T.mix(paper, ink, 0.07), boxLine: T.mix(ink, paper, 0.30),
      dark: ink, headerText: paper, headerMuted: T.mix(paper, ink, 0.38),
      headerAccent: readableOn(ink, c.accent, 3.0),
      headerDotA: T.mix(paper, ink, 0.32), headerDotB: readableOn(ink, c.accent, 3.0),
      stampBg: T.mix(ink, paper, 0.08),
      accent: readableOn(paper, c.accent, 3.0), mint: readableOn(paper, c.mint, 3.0),
      warn: readableOn(paper, c.warn, 4.5),
      warnMid: readableOn(paper, T.mix(c.warn, c.accent, 0.25), 3.0),
      bar: readableOn(paper, c.mint, 2.6),
      barMuted: readableOn(paper, T.mix(c.mint, paper, 0.36), 2.4),
      rest: T.mix(ink, paper, 0.56),
      income: readableOn(paper, c.mint, 4.5)
    };
    const palette = T.categoryPalette(n).map(function (color) { return readableOn(paper, color, 2.4); });
    return { colors: A, palette: palette };
  }

  function artFont(c, size, weight, family) {
    c.font = (weight || "normal") + " " + size + "px \"" + (family || "Fusion Pixel") + "\", \"Microsoft YaHei\", sans-serif";
  }

  function artFitText(c, text, x, y, maxWidth, startSize, weight, family, color) {
    let size = startSize;
    while (size > 11) {
      artFont(c, size, weight, family);
      if (c.measureText(text).width <= maxWidth) break;
      size -= 1;
    }
    c.fillStyle = color; c.fillText(text, x, y);
    return size;
  }

  function createSummaryArt(mode) {
    const ctx = getSummaryContext(mode);
    const report = ctx.report, budget = ctx.budget;
    const ART_COLORS = summaryArtTheme(state.meta.theme || state.theme).colors;
    const ART_PALETTE = summaryArtTheme(state.meta.theme || state.theme).palette;
    const W = 375, PAD = 20, CW = W - PAD * 2;
    const blocks = [];
    let y = 0;
    function add(h, draw) { blocks.push({ top: y, h: h, draw: draw }); y += h; }

    add(94, function (c, top) {
      c.fillStyle = ART_COLORS.dark; c.fillRect(0, top, W, 94);
      for (let i = 0; i < 6; i++) { c.fillStyle = i % 2 ? ART_COLORS.headerDotA : ART_COLORS.headerDotB; c.fillRect(W - PAD - i * 6, top + 12, 3, 3); }
      artFont(c, 7, "normal", "Press Start 2P"); c.fillStyle = ART_COLORS.headerMuted; c.textAlign = "left"; c.fillText("KADA LEDGER / POCKET", PAD, top + 26);
      artFont(c, 25, "bold", "Fusion Pixel"); c.fillStyle = ART_COLORS.paper; c.fillText("咔哒账本", PAD, top + 59);
      artFont(c, 11, "normal", "Fusion Pixel"); c.fillStyle = ART_COLORS.headerMuted; c.fillText("小票会消失，小日子会留下。", PAD, top + 79);
      const bw = 72, bx = W - PAD - bw, by = top + 37;
      c.fillStyle = ART_COLORS.stampBg; c.fillRect(bx, by, bw, 27);
      c.strokeStyle = ART_COLORS.headerAccent; c.lineWidth = 2; c.strokeRect(bx + 1, by + 1, bw - 2, 25);
      artFont(c, 8, "normal", "Press Start 2P"); c.fillStyle = ART_COLORS.headerAccent; c.textAlign = "center";
      c.fillText(PERIOD_EN[mode], bx + bw / 2, by + 18);
      c.textAlign = "left";
    });

    add(196, function (c, top) {
      c.textAlign = "left"; artFont(c, 15, "bold"); c.fillStyle = ART_COLORS.ink;
      c.fillText(PERIOD_LABELS[mode] + "小票", PAD, top + 25);
      artFont(c, 11); c.fillStyle = ART_COLORS.muted;
      const range = report.rangeText;
      artFitText(c, range, PAD, top + 45, CW, 11, "normal");
      artFont(c, 11); c.fillStyle = ART_COLORS.muted; c.fillText("支出合计", PAD, top + 72);
      const amount = C.fmtAmount(report.expense);
      artFont(c, 17, "bold"); c.fillStyle = ART_COLORS.ink; c.fillText("¥", PAD, top + 113);
      artFitText(c, amount, PAD + 18, top + 115, CW - 18, 38, "bold", "Fusion Pixel", ART_COLORS.ink);
      artFont(c, 11); c.fillStyle = ART_COLORS.muted; c.fillText(C.compareExpense(report.expense, report.prevExpense), PAD, top + 136);
      const boxW = (CW - 8) / 2, boxTop = top + 148, boxH = 40;
      const boxes = [
        { x: PAD, label: "收入", value: "+" + C.fmtYuan(report.income), color: ART_COLORS.income },
        { x: PAD + boxW + 8, label: "结余", value: C.fmtDelta(report.balance), color: report.balance < 0 ? ART_COLORS.warn : ART_COLORS.ink }
      ];
      boxes.forEach(function (box) {
        c.fillStyle = ART_COLORS.box; c.fillRect(box.x, boxTop, boxW, boxH);
        c.strokeStyle = ART_COLORS.boxLine; c.lineWidth = 1; c.strokeRect(box.x + 0.5, boxTop + 0.5, boxW - 1, boxH - 1);
        artFont(c, 10); c.fillStyle = ART_COLORS.muted; c.fillText(box.label, box.x + 8, boxTop + 15);
        c.textAlign = "right"; artFont(c, 13, "bold"); c.fillStyle = box.color;
        let fs = 13; while (fs > 9 && c.measureText(box.value).width > boxW - 16) { fs -= 1; artFont(c, fs, "bold"); }
        c.fillText(box.value, box.x + boxW - 8, boxTop + 33); c.textAlign = "left";
      });
    });

    const budgetRows = budget.rows || [];
    if (budget.hasBudget || budgetRows.length) {
      add(60 + (budget.hasBudget ? 58 : 0) + budgetRows.length * 46 + 8, function (c, top) {
        c.textAlign = "left"; artFont(c, 13, "bold"); c.fillStyle = ART_COLORS.ink; c.fillText("预算对照", PAD, top + 24);
        artFont(c, 10); c.fillStyle = ART_COLORS.muted; c.textAlign = "right";
        c.fillText(mode === "week" ? "按当月预算" : mode === "quarter" ? "三个月预算合计" : "月度预算", W - PAD, top + 24);
        let yy = top + 44;
        if (budget.hasBudget) {
          c.textAlign = "left"; artFont(c, 11); c.fillStyle = ART_COLORS.ink;
          c.fillText("已用 " + C.fmtYuan(budget.totalSpent) + " / " + C.fmtYuan(budget.totalTarget), PAD, yy);
          c.textAlign = "right"; c.fillStyle = budget.over ? ART_COLORS.warn : ART_COLORS.muted; c.fillText(C.fmtPercent(budget.totalRatio), W - PAD, yy);
          const barTop = yy + 10, barH = 8;
          c.fillStyle = ART_COLORS.track; c.fillRect(PAD, barTop, CW, barH);
          const ratio = Math.min(1, Math.max(0, budget.totalRatio || 0));
          c.fillStyle = budget.over ? ART_COLORS.warn : budget.totalRatio > 0.8 ? ART_COLORS.warnMid : ART_COLORS.bar;
          c.fillRect(PAD, barTop, Math.round(CW * ratio), barH);
          c.textAlign = "left"; artFont(c, 11); c.fillStyle = budget.over ? ART_COLORS.warn : ART_COLORS.muted;
          c.fillText((budget.over ? "已超支 " : "还剩 ") + C.fmtYuan(Math.abs(budget.remainingCents)), PAD, yy + 36);
          yy += 58;
        }
        budgetRows.forEach(function (row) {
          const cat = C.categoryOf(state.categories, row.categoryId);
          c.textAlign = "left"; c.fillStyle = ART_COLORS.ink;
          artFitText(c, cat.name, PAD, yy, 112, 12, "bold");
          c.textAlign = "right"; artFont(c, 10); c.fillStyle = ART_COLORS.muted;
          c.fillText("已用 " + C.fmtYuan(row.spentCents) + " / " + C.fmtYuan(row.targetCents), W - PAD, yy);
          c.textAlign = "left"; c.fillStyle = ART_COLORS.track; c.fillRect(PAD, yy + 8, CW, 4);
          const ratio = Math.min(1, Math.max(0, row.ratio || 0));
          c.fillStyle = row.over ? ART_COLORS.warn : row.ratio > 0.8 ? ART_COLORS.warnMid : ART_COLORS.bar;
          c.fillRect(PAD, yy + 8, Math.round(CW * ratio), 4);
          artFont(c, 10); c.fillStyle = row.over ? ART_COLORS.warn : ART_COLORS.muted;
          c.fillText(C.fmtPercent(row.ratio) + " · " + (row.over ? "已超支 " : "还剩 ") + C.fmtYuan(Math.abs(row.remainingCents)), PAD, yy + 27);
          yy += 46;
        });
      });
    }

    let expRows = report.expenseCategories.slice(0, 12);
    const expRest = report.expenseCategories.slice(12);
    if (expRest.length) expRows = expRows.concat([{ name: "其余 " + expRest.length + " 个分类", amountCents: expRest.reduce(function (s, item) { return s + item.amountCents; }, 0), rest: true }]);
    add(44 + Math.max(1, expRows.length) * 34 + 10, function (c, top) {
      c.textAlign = "left"; artFont(c, 14, "bold"); c.fillStyle = ART_COLORS.ink; c.fillText("支出分类", PAD, top + 24);
      artFont(c, 10); c.fillStyle = ART_COLORS.muted; c.textAlign = "right"; c.fillText("占比 / 金额", W - PAD, top + 24); c.textAlign = "left";
      if (!expRows.length) {
        artFont(c, 12); c.fillStyle = ART_COLORS.muted; c.fillText("这段时间还没有支出记录。", PAD, top + 56);
        return;
      }
      expRows.forEach(function (item, i) {
        const yy = top + 52 + i * 34, color = item.rest ? ART_COLORS.rest : ART_PALETTE[i % ART_PALETTE.length];
        const ratio = report.expense > 0 ? item.amountCents / report.expense : 0;
        c.fillStyle = color; c.fillRect(PAD, yy - 10, 8, 8);
        artFont(c, 13, "bold"); c.fillStyle = ART_COLORS.ink; c.fillText(String(item.name), PAD + 15, yy);
        const amt = C.fmtYuan(item.amountCents);
        const pct = C.fmtPercent(ratio);
        c.textAlign = "right"; artFont(c, 10); c.fillStyle = ART_COLORS.muted; c.fillText(pct, W - PAD - 112, yy);
        artFont(c, 13, "bold"); c.fillStyle = ART_COLORS.ink; c.fillText(amt, W - PAD, yy);
        c.fillStyle = ART_COLORS.track; c.fillRect(PAD + 15, yy + 8, CW - 15, 3);
        c.fillStyle = color; c.fillRect(PAD + 15, yy + 8, Math.round((CW - 15) * Math.min(1, ratio)), 3);
        c.textAlign = "left";
      });
    });

    let incRows = report.incomeCategories.slice(0, 6);
    const incRest = report.incomeCategories.slice(6);
    if (incRest.length) incRows = incRows.concat([{ name: "其余 " + incRest.length + " 个来源", amountCents: incRest.reduce(function (s, item) { return s + item.amountCents; }, 0), rest: true }]);
    if (incRows.length) {
      add(44 + incRows.length * 30 + 10, function (c, top) {
        c.textAlign = "left"; artFont(c, 14, "bold"); c.fillStyle = ART_COLORS.ink; c.fillText("收入来源", PAD, top + 24);
        incRows.forEach(function (item, i) {
          const yy = top + 50 + i * 30, color = item.rest ? ART_COLORS.rest : ART_COLORS.income;
          c.fillStyle = color; c.fillRect(PAD, yy - 10, 8, 8);
          artFont(c, 13); c.fillStyle = ART_COLORS.ink; c.fillText(String(item.name), PAD + 15, yy);
          c.textAlign = "right"; c.fillStyle = ART_COLORS.income; artFont(c, 13, "bold"); c.fillText("+" + C.fmtYuan(item.amountCents), W - PAD, yy);
          c.textAlign = "left";
        });
      });
    }

    if (report.trend.length) {
      add(134, function (c, top) {
        c.textAlign = "left"; artFont(c, 14, "bold"); c.fillStyle = ART_COLORS.ink; c.fillText("支出趋势", PAD, top + 24);
        artFont(c, 10); c.fillStyle = ART_COLORS.muted; c.textAlign = "right";
        c.fillText(mode === "week" ? "每天" : mode === "month" ? "每七天" : "每月", W - PAD, top + 24); c.textAlign = "left";
        const base = top + 108, chartH = 56, n = report.trend.length;
        const slot = CW / n, bw = Math.max(6, Math.min(26, slot - 8));
        const max = Math.max.apply(null, report.trend.map(function (b) { return b.amountCents; }).concat([1]));
        c.fillStyle = ART_COLORS.line; c.fillRect(PAD, base, CW, 1);
        report.trend.forEach(function (bucket, i) {
          const bh = bucket.amountCents > 0 ? Math.max(3, Math.round(bucket.amountCents / max * chartH)) : 1;
          const bx = PAD + i * slot + (slot - bw) / 2;
          c.fillStyle = bucket.amountCents > 0 ? (bucket.amountCents === max ? ART_COLORS.bar : ART_COLORS.barMuted) : ART_COLORS.trackStrong;
          c.fillRect(Math.round(bx), base - bh, Math.max(2, Math.round(bw)), bh);
          c.textAlign = "center"; artFont(c, 9); c.fillStyle = ART_COLORS.muted;
          const label = mode === "week" ? bucket.label.replace("周", "") : bucket.label;
          c.fillText(label, bx + bw / 2, base + 15);
        });
        c.textAlign = "left";
      });
    }

    add(78, function (c, top) {
      c.strokeStyle = ART_COLORS.line; c.lineWidth = 1; c.setLineDash([4, 4]); c.beginPath(); c.moveTo(PAD, top + 11); c.lineTo(W - PAD, top + 11); c.stroke(); c.setLineDash([]);
      c.textAlign = "center"; artFont(c, 12, "bold"); c.fillStyle = ART_COLORS.ink;
      c.fillText("小票会消失，小日子会留下。", W / 2, top + 35);
      artFont(c, 10); c.fillStyle = ART_COLORS.muted;
      c.fillText("只含合计与分类，不含单笔备注 · " + C.shortDate(state.today), W / 2, top + 53);
      artFont(c, 6, "normal", "Press Start 2P"); c.fillStyle = ART_COLORS.faint;
      c.fillText("KADA LEDGER · KEEP THE LITTLE DAYS", W / 2, top + 68); c.textAlign = "left";
    });

    const height = Math.ceil(y + 18);
    return {
      width: W, height: height,
      draw: function (c) {
        c.fillStyle = ART_COLORS.paper; c.fillRect(0, 0, W, height);
        c.textBaseline = "alphabetic";
        blocks.forEach(function (block) { block.draw(c, block.top); });
        c.strokeStyle = ART_COLORS.ink; c.lineWidth = 2; c.strokeRect(3, 3, W - 6, height - 6);
      }
    };
  }

  async function exportSummaryPNG() {
    const now = Date.now();
    if (state.lastExport && now - state.lastExport.at < 2500) return;
    state.lastExport = { at: now, mode: state.summaryMode };
    try {
      if (document.fonts && document.fonts.load) {
        try {
          await Promise.race([
            Promise.all([
              document.fonts.load('13px "Fusion Pixel"', "咔哒账本 0123456789 ¥"),
              document.fonts.load('7px "Press Start 2P"', "KADA LEDGER 0123456789")
            ]),
            new Promise(function (resolve) { setTimeout(resolve, 1800); })
          ]);
        } catch (errFont) {}
      }
      const art = createSummaryArt(state.summaryMode);
      const canvas = document.createElement("canvas");
      canvas.width = art.width * 2; canvas.height = art.height * 2;
      canvas.setAttribute("aria-hidden", "true");
      const c = canvas.getContext("2d");
      if (!c) throw new Error("当前环境不支持画布");
      c.scale(2, 2); art.draw(c);
      const blob = await new Promise(function (resolve) {
        if (canvas.toBlob) canvas.toBlob(resolve, "image/png");
        else { try { fetch(canvas.toDataURL("image/png")).then(function (r) { return r.blob(); }).then(resolve).catch(function () { resolve(null); }); } catch (err) { resolve(null); } }
      });
      if (!blob) throw new Error("图片没有生成出来");
      const stamp = C.dateKey(new Date()).replace(/-/g, "");
      const filename = "kada-ledger-" + state.summaryMode + "-" + stamp + ".png";
      downloadBlob(blob, filename);
      toast("总结小票已经导出为图片。");
    } catch (err) {
      state.lastExport = null;
      toast("没能导出图片：" + errText(err), "error");
    }
  }

  /* ---------- 只读查账工具 ---------- */

  function toolSummaryPayload(args) {
    const input = args && typeof args === "object" ? args : {};
    const periodAliases = { week: "week", weekly: "week", "周": "week", month: "month", monthly: "month", "月": "month", quarter: "quarter", quarterly: "quarter", "季度": "quarter", "季": "quarter" };
    const key = String(input.period == null ? "month" : input.period).trim().toLowerCase();
    const mode = periodAliases[key];
    if (!mode) return { success: false, error: "period 只能是 week、month 或 quarter。" };
    const anchor = input.anchorDate == null || input.anchorDate === "" ? todayKey() : String(input.anchorDate).trim();
    if (!C.validDateKey(anchor)) return { success: false, error: "anchorDate 必须是 YYYY-MM-DD 格式的有效日期。" };
    const year = Number(anchor.slice(0, 4));
    if (year < 2000 || year > 2099) return { success: false, error: "anchorDate 的年份需要在 2000 到 2099 之间。" };
    return { mode: mode, anchor: anchor };
  }

  async function getLedgerSummaryForTool(args) {
    try {
      const input = toolSummaryPayload(args);
      if (input.success === false) return input;
      const mode = input.mode, anchor = input.anchor;
      await loadReportYears(mode, anchor, false);
      const ctx = getSummaryContext(mode, anchor);
      const report = ctx.report, b = ctx.budget;
      function pct(part, whole) { return whole > 0 ? Math.round(part / whole * 1000) / 10 : 0; }
      function catList(list, total, icon) {
        return list.map(function (item) {
          const row = { id: item.categoryId, name: item.name, amountCents: item.amountCents, amount: C.fmtYuan(item.amountCents), percent: pct(item.amountCents, total) };
          if (icon) row.icon = item.icon;
          return row;
        });
      }
      const data = {
        period: mode, periodName: PERIOD_LABELS[mode],
        range: { start: report.range.start, end: report.range.end, label: report.rangeText },
        anchorDate: anchor,
        totalExpenseCents: report.expense, totalExpense: C.fmtYuan(report.expense),
        totalIncomeCents: report.income, totalIncome: C.fmtYuan(report.income),
        balanceCents: report.balance, balance: C.fmtDelta(report.balance),
        previousExpenseCents: report.prevExpense,
        expenseComparison: C.compareExpense(report.expense, report.prevExpense),
        expenseByCategory: catList(report.expenseCategories, report.expense, true),
        incomeByCategory: catList(report.incomeCategories, report.income, true),
        expenseTrend: report.trend.map(function (bucket) { return { label: bucket.label, start: bucket.start, end: bucket.end, amountCents: bucket.amountCents, amount: C.fmtYuan(bucket.amountCents) }; }),
        budget: null,
        privacy: "只读摘要：仅包含合计、分类、预算完成度，不含单笔备注或小票明细。"
      };
      if (b.hasBudget || b.rows.length) {
        data.budget = {
          totalTargetCents: b.totalTarget, totalTarget: C.fmtYuan(b.totalTarget),
          totalSpentCents: b.totalSpent, totalSpent: C.fmtYuan(b.totalSpent),
          remainingCents: b.remainingCents, remaining: C.fmtYuan(Math.abs(b.remainingCents)),
          over: b.over, usedPercent: pct(b.totalSpent, b.totalTarget),
          budgetMonths: ctx.budgetMonths,
          scope: mode === "week" ? "周总结以当月的月度预算对照本周支出。" : mode === "quarter" ? "季度汇总取季度内各月的月度预算合计。" : "月度预算。",
          byCategory: b.rows.map(function (row) {
            const cat = C.categoryOf(state.categories, row.categoryId);
            return { id: row.categoryId, name: cat.name, targetCents: row.targetCents, spentCents: row.spentCents, remainingCents: row.remainingCents, over: row.over, usedPercent: pct(row.spentCents, row.targetCents) };
          })
        };
        if (!b.hasBudget) data.budget.totalTargetCents = null;
      }
      return { success: true, data: data, userNotice: "已读取 " + report.rangeText + " 的" + PERIOD_LABELS[mode] + "（只读合计与分类）。" };
    } catch (err) {
      return { success: false, error: "读取账本摘要时出错：" + errText(err) };
    }
  }

  function registerTool() {
    const tools = window.AiPhone && window.AiPhone.tools;
    if (!tools || typeof tools.handle !== "function") return;
    try {
      tools.handle("getLedgerSummary", async function (args) { return getLedgerSummaryForTool(args); });
    } catch (err) {
      toast("只读摘要没有登记成功，其他记账功能仍可使用。", "error");
    }
  }

  /* ---------- 操作分发 ---------- */

  function rerenderSheetKeepScroll() {
    const selectors = ".sheet-body, .sheet-scroll";
    const old = overlayEl.querySelector(selectors);
    const top = old ? old.scrollTop : 0;
    renderOverlay();
    const next = overlayEl.querySelector(selectors);
    if (next && top) next.scrollTop = top;
  }

  async function showSummary(mode, anchor) {
    if (!["week", "month", "quarter"].includes(mode)) return;
    if (state._summaryBusy) return;
    state._summaryBusy = true;
    try {
      await loadReportYears(mode, anchor, false);
      const changed = state.view !== "summary";
      state.summaryMode = mode;
      state.summaryAnchor[mode] = anchor;
      state.view = "summary";
      renderScreen();
      if (changed) resetScreenScroll();
    } catch (err) {
      toast("总结没翻出来：" + errText(err), "error");
    } finally { state._summaryBusy = false; }
  }

  async function shiftTicketMonth(dir) {
    if (state._ticketBusy) return;
    state._ticketBusy = true;
    try {
      const target = C.shiftMonth(state.ticketMonth || C.monthKeyOf(state.today), dir);
      await loadReportYears("month", target + "-01", false);
      state.ticketMonth = target; state.ticketCat = "all";
      renderScreen();
    } catch (err) { toast("小票夹没翻过去：" + errText(err), "error"); }
    finally { state._ticketBusy = false; }
  }

  async function shiftBudgetMonth(dir) {
    if (state._budgetBusy) return;
    state._budgetBusy = true;
    try {
      const target = C.shiftMonth(state.budgetMonth || C.monthKeyOf(state.today), dir);
      await loadReportYears("month", target + "-01", false);
      state.budgetMonth = target;
      renderScreen();
    } catch (err) { toast("预算月份没翻过去：" + errText(err), "error"); }
    finally { state._budgetBusy = false; }
  }

  function onAction(el) {
    const action = el.getAttribute("data-action");
    const dir = Number(el.getAttribute("data-dir")) || 1;
    switch (action) {
      case "nav": {
        const view = el.getAttribute("data-view");
        if (view === "summary") { showSummary(state.summaryMode, periodAnchor(state.summaryMode)); return; }
        Sfx.click(); navigate(view); return;
      }
      case "retry-boot": init(); return;
      case "open-tx": openTxSheet(el.getAttribute("data-id") || null); return;
      case "open-budget": openBudgetSheet(el.getAttribute("data-month") || state.budgetMonth); return;
      case "ticket-month": shiftTicketMonth(dir); return;
      case "ticket-type": state.ticketType = el.getAttribute("data-type") || "all"; state.ticketCat = "all"; renderScreen(); return;
      case "reset-ticket-filter": state.ticketType = "all"; state.ticketCat = "all"; renderScreen(); return;
      case "summary-mode": { const mode = el.getAttribute("data-mode"); showSummary(mode, state.summaryAnchor[mode] || state.today || todayKey()); return; }
      case "summary-shift": showSummary(state.summaryMode, C.shiftPeriodAnchor(state.summaryMode, periodAnchor(state.summaryMode), dir)); return;
      case "export-summary": exportSummaryPNG(); return;
      case "copy-summary": copySummary(); return;
      case "budget-month": shiftBudgetMonth(dir); return;
      case "open-theme": openThemeSheet(); return;
      case "theme-preset": chooseThemePreset(el.getAttribute("data-preset")); return;
      case "theme-reset": chooseThemePreset("lcd"); return;
      case "theme-save": submitTheme(); return;
      case "cat-manager": openManageSheet("expense"); return;
      case "toggle-sound": toggleLedgerSound(); return;
      case "backup-export": exportLedgerBackup(); return;
      case "backup-pick": { const file = document.getElementById("backup-file"); if (file) file.click(); return; }
      case "request-clear": state.returnSheet = null; state.sheet = { kind: "confirm", action: "clear" }; renderOverlay(); return;
      case "close-sheet": closeSheet(); return;
      case "tx-type": {
        if (!state.form || !state.sheet || state.sheet.kind !== "tx") return;
        syncTxDraftFromDom();
        const type = el.getAttribute("data-type") === "income" ? "income" : "expense";
        if (state.form.type !== type) {
          state.form.type = type;
          const original = state.form.txId ? findTx(state.form.txId) : null;
          const originalCat = original && original.type === type ? original.categoryId : "";
          state.form.categoryId = originalCat && findCat(originalCat) ? originalCat : pickInitialCategory(type);
          state.form.error = "";
          rerenderSheetKeepScroll();
        }
        return;
      }
      case "pick-cat": syncTxDraftFromDom(); state.form.categoryId = el.getAttribute("data-id") || ""; state.form.error = ""; rerenderSheetKeepScroll(); return;
      case "quick-date": syncTxDraftFromDom(); state.form.occurredOn = el.getAttribute("data-date") || state.today; state.form.error = ""; rerenderSheetKeepScroll(); return;
      case "request-delete-tx": syncTxDraftFromDom(); state.returnSheet = state.sheet; state.sheet = { kind: "confirm", action: "delete-tx", txId: el.getAttribute("data-id") }; renderOverlay(); return;
      case "confirm-cancel": cancelConfirm(); return;
      case "confirm-ok": confirmOk(); return;
      case "back-to-manage": state.form = null; state.returnSheet = null; state.sheet = { kind: "manage", type: el.getAttribute("data-type") === "income" ? "income" : "expense" }; renderOverlay(); return;
      case "manage-type": state.sheet = { kind: "manage", type: el.getAttribute("data-type") === "income" ? "income" : "expense" }; state.form = null; rerenderSheetKeepScroll(); return;
      case "new-category": openCategorySheet(null, state.sheet && state.sheet.type); return;
      case "edit-category": openCategorySheet(el.getAttribute("data-id")); return;
      case "cat-type": {
        if (!state.form || !state.sheet || state.sheet.kind !== "category" || state.form.catId) return;
        syncCategoryDraftFromDom();
        state.form.type = el.getAttribute("data-type") === "income" ? "income" : "expense";
        state.form.error = "";
        rerenderSheetKeepScroll();
        return;
      }
      case "pick-icon": syncCategoryDraftFromDom(); state.form.icon = el.getAttribute("data-icon") || "other"; state.form.error = ""; rerenderSheetKeepScroll(); return;
      case "toggle-category": reenableCategory(el.getAttribute("data-id")); return;
      case "request-delete-cat": state.returnSheet = state.sheet; state.sheet = { kind: "confirm", action: "delete-cat", catId: el.getAttribute("data-id") }; renderOverlay(); return;
      case "skip-printer": dismissPrinter(); return;
      case "tear-receipt": tearReceipt(); return;
      default: return;
    }
  }

  function submitDataForm(form) {
    if (!form || state.saving) return;
    const dataForm = form.getAttribute("data-form");
    if (dataForm === "tx") submitTx();
    else if (dataForm === "budget") submitBudget();
    else if (dataForm === "category") submitCategory();
  }

  function bindEvents() {
    document.addEventListener("click", function (event) {
      // The phone embeds custom apps in a sandbox without allow-forms, so the
      // browser drops the native submit event. Handle the primary button here
      // (and suppress the blocked default) so every sheet still saves.
      const submitEl = event.target && event.target.closest ? event.target.closest('button[type="submit"]') : null;
      if (submitEl) {
        if (submitEl.disabled) return;
        const form = submitEl.closest("form[data-form]");
        if (form) {
          event.preventDefault();
          try { submitDataForm(form); } catch (err) { toast("保存没成功：" + errText(err), "error"); }
          return;
        }
      }
      const el = event.target && event.target.closest ? event.target.closest("[data-action]") : null;
      if (!el || el.disabled) return;
      try { onAction(el); } catch (err) { toast("操作出了点小问题：" + errText(err), "error"); }
    });
    document.addEventListener("submit", function (event) {
      const form = event.target;
      if (!form || !form.getAttribute) return;
      const dataForm = form.getAttribute("data-form");
      if (!dataForm) return;
      event.preventDefault();
      submitDataForm(form);
    });
    document.addEventListener("input", function (event) {
      const el = event.target;
      if (!el || !el.id) return;
      if (el.matches && el.matches("input[data-theme-color]")) {
        onThemeColorInput(el);
      } else if (el.id === "tx-note") {
        if (state.form) state.form.note = el.value;
        const count = document.getElementById("note-count");
        if (count) count.textContent = String(Array.from(el.value).length);
      } else if (el.id === "tx-amount" && state.form) state.form.amount = el.value;
    });
    document.addEventListener("change", function (event) {
      const el = event.target;
      if (!el) return;
      if (el.matches && el.matches("input[data-theme-color]")) {
        onThemeColorInput(el); return;
      }
      if (el.id === "ticket-cat" && el.getAttribute("data-change") === "ticket-cat") {
        state.ticketCat = el.value || "all"; renderScreen(); return;
      }
      if (el.id === "backup-file") {
        const file = el.files && el.files[0] ? el.files[0] : null;
        el.value = "";
        if (file) handleBackupFile(file);
      }
    });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Enter" && event.target && event.target.matches && event.target.matches("form[data-form] input")) {
        const form = event.target.closest("form[data-form]");
        if (form) {
          event.preventDefault();
          try { submitDataForm(form); } catch (err) { toast("保存没成功：" + errText(err), "error"); }
        }
        return;
      }
      if (event.key === "Escape") {
        if (state.printer || state.sheet || state.savingOverlay) {
          event.preventDefault();
          closeOverlay();
        }
      }
    });
    window.addEventListener("beforeunload", function () { clearPrintTimers(); });
  }

  bindEvents();
  init();
})();
