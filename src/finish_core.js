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
