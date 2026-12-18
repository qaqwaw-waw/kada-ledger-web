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
