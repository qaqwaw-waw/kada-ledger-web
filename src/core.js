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
