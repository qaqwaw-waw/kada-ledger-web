import { launch, sleep } from "./cdp.mjs";

const c = await launch({ port: 9223, width: 412, height: 915 });
function ok(cond, msg) { if (!cond) throw new Error("ASSERT FAILED: " + msg); console.log("  PASS " + msg); }
async function waitFor(expr, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { if (await c.evaluate("!!(" + expr + ")")) return; } catch (_) {}
    await sleep(100);
  }
  throw new Error("Timeout: " + expr + "\n" + (await c.evaluate("document.body.innerText")).slice(0, 1800));
}
async function click(sel) {
  const hit = await c.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true; })()`);
  if (!hit) throw new Error("Missing target " + sel);
  await sleep(150);
}
async function token(name) { return await c.evaluate(`getComputedStyle(document.documentElement).getPropertyValue(${JSON.stringify(name)}).trim()`); }
async function shot(name) { console.log("  screenshot " + await c.screenshot(name)); }
try {
  await c.navigate("http://127.0.0.1:4173/?nosw=1");
  await waitFor("document.querySelector('.nav-btn') && document.fonts.status === 'loaded'");
  ok(await c.evaluate("document.documentElement.dataset.theme") === "lcd", "fresh profile starts in 夜光液晶");
  ok(await token("--bg") === "#05100b", "default CSS variable is applied");
  await click('[data-action="nav"][data-view="settings"]');
  await waitFor("document.querySelector('.theme-setting-card')");
  let body = (await c.evaluate("document.body.innerText")).replace(/\s+/g, " ");
  ok(body.includes("外观颜色") && body.includes("换颜色") && body.includes("夜光液晶"), "settings shows theme card with current theme");
  await shot("web-02-settings-default");
  await click('[data-action="open-theme"]');
  await waitFor("document.querySelector('.theme-sheet')");
  body = (await c.evaluate("document.body.innerText")).replace(/\s+/g, " ");
  ok(body.includes("现成的配色") && body.includes("自己调色") && body.includes("看一眼效果"), "theme sheet has preset / custom / preview sections");
  ok(await c.evaluate("document.querySelectorAll('.theme-preset').length") === 4, "four preset themes are shown");
  ok(await c.evaluate("document.querySelectorAll('[data-theme-color]').length") === 9, "nine colours can be customized");
  ok(await c.evaluate("document.querySelectorAll('.theme-contrast-item').length") === 5, "five contrast checks are shown");
  await shot("web-03-theme-sheet-top");

  await click('.theme-preset[data-preset="cream"]');
  await waitFor("document.documentElement.dataset.theme === 'cream'");
  ok(await token("--bg") === "#efe5cf", "choosing 奶油纸页 previews immediately");
  const contrastText = await c.evaluate("document.querySelector('.theme-contrast').innerText");
  console.log("  contrast now:", JSON.stringify(contrastText));
  ok(contrastText.trim().length > 0, "contrast warning updates for chosen theme");
  ok((await c.evaluate("document.querySelectorAll('.theme-contrast-item').length")) === 5, "five contrast items remain after preset switch");
  await c.evaluate("document.querySelector('.theme-sheet-body').scrollTop = 9999");
  await sleep(250);
  await shot("web-04-theme-sheet-preview-cream");
  const previewColors = await c.evaluate("(() => { const g=s=>getComputedStyle(document.querySelector(s)); return { preview:g('.theme-preview').backgroundColor, paper:g('.theme-preview-receipt').backgroundColor, btn:g('.theme-preview-button').backgroundColor }; })()");
  console.log("  preview colours", JSON.stringify(previewColors));
  ok(previewColors.preview === "rgb(239, 229, 207)" && previewColors.paper === "rgb(255, 248, 227)", "preview reflects new background and receipt paper colours");

  await c.evaluate(`(() => { const e=document.querySelector('[data-theme-color="accent"]'); e.value='#2255aa'; e.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  await waitFor("document.documentElement.dataset.theme === 'custom'");
  ok(await token("--accent") === "#2255aa", "custom colour input updates CSS immediately");
  ok((await c.evaluate("document.querySelector('#theme-draft-name').innerText")) === "自定义配色", "custom palette is named in the editor");
  ok((await c.evaluate("document.querySelector('[data-action=theme-preset][data-preset=cream]').classList.contains('on')")) === false, "custom edit leaves preset selection");
  await shot("web-05-theme-sheet-custom-edit");

  // Closing without saving should roll back both DOM and storage.
  await click('.theme-sheet .sheet-foot [data-action="close-sheet"]');
  await waitFor("!document.querySelector('.theme-sheet')");
  ok(await c.evaluate("document.documentElement.dataset.theme") === "lcd", "cancel rolls back unsaved preview");
  ok(await token("--accent") === "#c7f36b", "cancel restores saved colour token");
  ok(await c.evaluate("KadaWebStore.themeCache().preset") === "lcd", "cancel leaves saved theme in localStorage");

  await click('[data-action="open-theme"]');
  await waitFor("document.querySelector('.theme-sheet')");
  await click('.theme-preset[data-preset="berry"]');
  await c.evaluate(`(() => { const e=document.querySelector('[data-theme-color="bg"]'); e.value='#112233'; e.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  await waitFor("document.documentElement.dataset.theme === 'custom'");
  await click('[data-action="theme-save"]');
  await waitFor("!document.querySelector('.theme-sheet')");
  ok(await c.evaluate("document.documentElement.dataset.theme") === "custom", "saved custom theme becomes active");
  ok(await token("--bg") === "#112233", "saved custom background survives close");
  const saved = await c.evaluate("(() => { const s=KadaWebStore.raw().ledger_meta.find(x=>x.id==='settings'); return s.theme; })()");
  ok(saved && saved.preset === "custom" && saved.colors.bg === "#112233" && saved.colors.accent === "#ad3568", "theme persisted in ledger_meta settings");
  ok((await c.evaluate("document.body.innerText")).replace(/\s+/g, " ").includes("自定义配色"), "settings theme card shows saved custom name");
  await shot("web-06-settings-custom-lcd-berry");
  await click('[data-action="nav"][data-view="home"]');
  await waitFor("document.querySelector('.nav-btn.active[data-view=home]')");
  await shot("web-07-home-custom-theme");
  console.log("LOGS", JSON.stringify(c.logs));
  ok(c.logs.length === 0, "no console errors or exceptions");
  console.log("THEME SMOKE PASSED");
} catch (e) {
  console.error("FAILED", e.message);
  console.log("LOGS", JSON.stringify(c.logs));
  try { await shot("web-theme-failure"); } catch (_) {}
  process.exitCode = 1;
} finally {
  await c.close();
}
