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
