import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launch, sleep } from "./cdp.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const c = await launch({ port: 9223, width: 412, height: 915 });
let steps = 0;
function ok(cond, msg) { if (!cond) throw new Error("ASSERT FAILED: " + msg); console.log("  PASS " + msg); }
async function waitFor(expr, timeout = 6000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await c.evaluate("!!(" + expr + ")")) return true;
    await sleep(80);
  }
  throw new Error("Timed out waiting for: " + expr + "\nBODY:\n" + await c.evaluate("document.body.innerText.slice(0,2500)"));
}
async function click(sel) {
  const hit = await c.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true; })()`);
  if (!hit) throw new Error("Missing click target: " + sel);
  await sleep(120);
}
async function clickByText(selector, text) {
  const hit = await c.evaluate(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find(x => x.textContent.includes(${JSON.stringify(text)})); if (!e) return false; e.click(); return true; })()`);
  if (!hit) throw new Error("Missing text target: " + selector + " / " + text);
  await sleep(120);
}
async function setValue(sel, val) {
  const hit = await c.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.value = ${JSON.stringify(val)}; e.dispatchEvent(new Event('input', {bubbles:true})); e.dispatchEvent(new Event('change', {bubbles:true})); return true; })()`);
  if (!hit) throw new Error("Missing input: " + sel);
  await sleep(30);
}
async function text() { return await c.evaluate("document.body.innerText"); }
async function shot(name) { const p = await c.screenshot(name); console.log("  screenshot " + p); return p; }
async function dump() { return await c.evaluate("KadaWebStore.raw()"); }
async function txCount() { const d = await dump(); return Object.keys(d).filter(k => k.startsWith("ledger_tx_")).reduce((n,k) => n + d[k].length, 0); }
async function addTx({ type = "expense", amount, note = "", cat, date }) {
  await click('[data-action="open-tx"]');
  await waitFor("document.querySelector('#tx-form')");
  if (type === "income") await click('[data-action="tx-type"][data-type="income"]');
  if (cat) await clickByText('[data-action="pick-cat"]', cat);
  await setValue("#tx-amount", amount);
  await setValue("#tx-note", note);
  if (date) await setValue("#tx-date", date);
  const hit = await c.evaluate(`(() => { const f = document.querySelector('#tx-form'); if (!f) return false; f.requestSubmit(); return true; })()`);
  if (!hit) throw new Error("No tx form to submit");
  await waitFor("document.querySelector('#printer-layer')", 8000);
}
async function finishPrinterWithButton() {
  await waitFor(`document.querySelector('#printer-layer') && document.querySelector('#printer-layer').dataset.phase === 'ready'`, 7000);
  await click('[data-action="tear-receipt"]');
  await waitFor("!document.querySelector('#printer-layer')", 3000);
  await sleep(150);
}
async function skipPrinter() {
  await click('[data-action="skip-printer"]');
  await waitFor("!document.querySelector('#printer-layer')", 3000);
  await sleep(120);
}

function clean(s) { return String(s || "").replace(/\s+/g, " ").trim(); }
async function waitUntil(fn, label, timeout = 6000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await fn()) return;
    await sleep(80);
  }
  throw new Error("Timed out waiting until: " + label);
}
async function ticketTexts() {
  const rows = await c.evaluate("[...document.querySelectorAll('.ticket')].map(e => e.innerText)");
  return rows.map(clean);
}
async function compactText() { return (await text()).replace(/\s+/g, ""); }
async function readReport() {
  return await c.evaluate(`(() => {
    const q = s => document.querySelector(s);
    return {
      amount: q('.report-amount') ? q('.report-amount').getAttribute('aria-label') : '',
      delta: q('.report-delta') ? q('.report-delta').innerText : '',
      stats: q('.report-stats') ? q('.report-stats').innerText : '',
      period: q('.period-title') ? q('.period-title').innerText : '',
      body: document.body.innerText
    };
  })()`);
}
async function selectMode(mode) {
  await click(`[data-action="summary-mode"][data-mode="${mode}"]`);
  await waitFor(`document.querySelector('[data-action="summary-mode"][data-mode="${mode}"]').classList.contains('on')`);
  await sleep(180);
  return await readReport();
}
const DOWNLOADS = path.join(HERE, "downloads");
function listDownloads() {
  if (!fs.existsSync(DOWNLOADS)) return [];
  return fs.readdirSync(DOWNLOADS).filter(f => !f.endsWith(".crdownload"));
}
async function waitNewFile(before, pattern, timeout = 15000) {
  let found = null;
  await waitUntil(() => {
    const next = listDownloads().filter(f => !before.includes(f) && pattern.test(f));
    if (next.length) { found = next[0]; return true; }
    return false;
  }, "download " + pattern, timeout);
  return path.join(DOWNLOADS, found);
}

try {
  fs.rmSync(DOWNLOADS, { recursive: true, force: true });
  fs.mkdirSync(DOWNLOADS, { recursive: true });
  await c.navigate("http://127.0.0.1:4173/?nosw=1");
  await waitFor("window.AiPhone && document.querySelector('.nav-btn')", 7000);
  await sleep(450);
  try {
    await c.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: DOWNLOADS, eventsEnabled: true });
  } catch (err) {
    await c.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: DOWNLOADS });
  }
  ok((await text()).includes("账本还是空的"), "初始是空账本");
  ok(await c.evaluate("window.AiPhone && window.AiPhone.platform === 'web' && !window.AiPhone.tools"), "网页版使用独立浏览器存储后端");

  console.log("STEP first tx: button tear -> home");
  await addTx({ amount: "35.5", note: "午饭 牛肉面" });
  await finishPrinterWithButton();
  ok((await txCount()) === 1, "按钮撕票后 1 笔入账");
  ok(clean(await text()).includes("35.50") && clean(await text()).includes("午饭 牛肉面"), "首页显示第一笔");

  console.log("STEP second tx: drag receipt upward -> torn");
  await addTx({ amount: "12", note: "地铁", cat: "交通" });
  await waitFor("document.querySelector('#printer-layer').dataset.phase === 'ready'", 7000);
  await sleep(150);
  const dragStart = await c.evaluate(`(() => {
    const r = document.querySelector('#paper-motion').getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height * 0.62) };
  })()`);
  const elementAtPoint = await c.evaluate(`(() => {
    const el = document.elementFromPoint(${dragStart.x}, ${dragStart.y});
    return el ? (el.id || el.className || el.tagName) : 'none';
  })()`);
  console.log("  drag point", JSON.stringify(dragStart), "->", elementAtPoint);
  await c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: dragStart.x, y: dragStart.y });
  await c.send("Input.dispatchMouseEvent", { type: "mousePressed", x: dragStart.x, y: dragStart.y, button: "left", buttons: 1, clickCount: 1 });
  for (let i = 1; i <= 8; i++) {
    await c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: dragStart.x, y: dragStart.y - Math.round(112 * i / 8), button: "left", buttons: 1 });
    await sleep(18);
  }
  await c.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: dragStart.x, y: dragStart.y - 112, button: "left", buttons: 0, clickCount: 1 });
  await waitFor("!document.querySelector('#printer-layer')", 3500);
  await sleep(200);
  ok((await txCount()) === 2, "上拉撕票成功，入账 2 笔");

  console.log("STEP add remaining transactions across periods");
  for (const tx of [
    { type: "income", amount: "5000", note: "十二月工资", cat: "工资", date: "2026-12-15" },
    { amount: "60", note: "咖啡", cat: "餐饮", date: "2026-12-10" },
    { amount: "128", note: "冬衣", cat: "购物", date: "2026-11-15" },
    { type: "income", amount: "450", note: "稿费", cat: "兼职", date: "2026-11-20" },
    { amount: "20", note: "电影", cat: "娱乐", date: "2026-10-03" }
  ]) {
    await addTx(tx);
    await skipPrinter();
  }
  ok((await txCount()) === 7, "跨月/跨季共 7 笔已入账");
  let body = await compactText();
  ok(body.includes("¥107.50") && body.includes("+¥5,000.00") && body.includes("+¥4,892.50"), "首页本月汇总正确");
  await shot("10-home-populated");

  console.log("STEP monthly budgets");
  await click('[data-action="open-budget"]');
  await waitFor("document.querySelector('#budget-form')");
  await setValue("#budget-total", "1000");
  await setValue("#budget-cat-exp-food", "400");
  await setValue("#budget-cat-exp-transit", "100");
  await c.evaluate("document.querySelector('#budget-form').requestSubmit()");
  await waitFor("!document.querySelector('#budget-form')");
  await sleep(250);
  let data = await dump();
  ok((data.ledger_budgets_2026 || []).length === 3, "总预算 + 两项分类预算已保存");
  console.log("  budgets:", JSON.stringify(data.ledger_budgets_2026));
  body = await compactText();
  ok(body.includes("1,000"), "首页显示月度预算");

  console.log("STEP summary week/month/quarter");
  await click('[data-action="nav"][data-view="summary"]');
  await waitFor("document.querySelector('.report-amount')");
  let r = await selectMode("month");
  let full = clean(r.body);
  ok(r.amount === "月总结支出 ¥107.50", "月总结支出 ¥107.50（实际：" + r.amount + "）");
  ok(clean(r.stats).includes("收入 +¥5,000.00") && clean(r.stats).includes("结余 +¥4,892.50"), "月总结收入和结余正确");
  ok(full.includes("餐饮") && full.includes("95.50") && full.includes("88.8%") && full.includes("交通") && full.includes("11.2%"), "月分类占比与金额正确");
  ok(full.includes("已用 ¥107.50 / ¥1,000.00") && full.includes("已用 ¥95.50 / ¥400.00") && full.includes("已用 ¥12.00 / ¥100.00"), "月总结预算对照正确");
  await shot("11-summary-month");

  r = await selectMode("week");
  full = clean(r.body);
  ok(r.amount === "周总结支出 ¥47.50", "周总结支出 ¥47.50（实际：" + r.amount + "）");
  ok(clean(r.stats).includes("收入 +¥5,000.00") && clean(r.stats).includes("结余 +¥4,952.50"), "周总结收入与结余正确");
  ok(full.includes("比上期少") && full.includes("12.50") && full.includes("每日支出"), "周总结包含上期对比与每日趋势");
  ok(full.includes("周总结按当月的月度预算"), "周总结说明预算口径");

  r = await selectMode("quarter");
  full = clean(r.body);
  ok(r.amount === "季度总结支出 ¥255.50", "季度总结支出 ¥255.50（实际：" + r.amount + "）");
  ok(clean(r.stats).includes("收入 +¥5,450.00") && clean(r.stats).includes("结余 +¥5,194.50"), "季度总结收入与结余正确");
  ok(full.includes("购物") && full.includes("128.00") && full.includes("50.1%") && full.includes("餐饮") && full.includes("37.4%") && full.includes("娱乐") && full.includes("交通"), "季度分类归纳正确");
  ok(full.includes("每月走势") && full.includes("已用 ¥255.50 / ¥1,000.00"), "季度走势与预算口径显示");
  await shot("12-summary-quarter");

  console.log("STEP month shift to previous period and exported PNG");
  r = await selectMode("month");
  await click('[data-action="summary-shift"][data-dir="-1"]');
  await waitUntil(async () => (await readReport()).amount === "月总结支出 ¥128.00", "shift to Nov summary");
  r = await readReport();
  ok(clean(r.stats).includes("收入 +¥450.00") && clean(r.stats).includes("结余 +¥322.00"), "上一期月总结可切换：11月 128 / 450 / 322");
  await click('[data-action="summary-shift"][data-dir="1"]');
  await waitUntil(async () => (await readReport()).amount === "月总结支出 ¥107.50", "shift back to Dec summary");
  const beforeExport = listDownloads();
  await click('[data-action="export-summary"]');
  let pngPath;
  try {
    pngPath = await waitNewFile(beforeExport, /\.png$/i, 15000);
  } catch (err) {
    console.log("  export toast/body:", clean(await text()).slice(-500));
    console.log("  downloads:", listDownloads().join(", ") || "(none)");
    throw err;
  }
  const pngBuf = fs.readFileSync(pngPath);
  ok(pngBuf.length > 10000 && pngBuf.slice(1, 4).toString() === "PNG", "总结小票 PNG 已导出（" + pngBuf.length + " 字节）");
  const pngW = pngBuf.readUInt32BE(16), pngH = pngBuf.readUInt32BE(20);
  ok(pngW >= 600 && pngH >= 800, "总结小票 PNG 尺寸 " + pngW + "×" + pngH);
  fs.copyFileSync(pngPath, path.join(HERE, "shots", "13-summary-export.png"));

  console.log("STEP tickets filters, month navigation and edit");
  await click('[data-action="nav"][data-view="tickets"]');
  await waitFor("document.querySelector('.ticket')");
  ok((await ticketTexts()).length === 1 && (await ticketTexts())[0].includes("电影"), "小票夹先翻到最近新增小票所在的 10 月");
  await click('[data-action="ticket-month"][data-dir="1"]');
  await waitFor("document.body.innerText.includes('2026年11月')", 4000);
  await click('[data-action="ticket-month"][data-dir="1"]');
  await waitFor("document.body.innerText.includes('2026年12月')", 4000);
  await waitFor("[...document.querySelectorAll('.ticket')].some(e => e.innerText.includes('牛肉面'))", 4000);
  ok((await ticketTexts()).length === 4, "12 月小票夹显示 4 张");
  await click('[data-action="ticket-type"][data-type="income"]');
  let tickets = await ticketTexts();
  ok(tickets.length === 1 && tickets[0].includes("十二月工资"), "按收入筛选只剩工资");
  await click('[data-action="ticket-type"][data-type="expense"]');
  tickets = await ticketTexts();
  ok(tickets.length === 3 && tickets.every(t => !t.includes("十二月工资")), "按支出筛选得到 3 张");
  await setValue("#ticket-cat", "exp-food");
  tickets = await ticketTexts();
  ok(tickets.length === 2 && tickets.every(t => t.includes("餐饮")), "按餐饮分类筛选得到 2 张");
  await click('[data-action="ticket-type"][data-type="all"]');
  tickets = await ticketTexts();
  ok(tickets.length === 4, "类型与分类联动重置后显示本月全部 4 张");
  await click('[data-action="ticket-month"][data-dir="-1"]');
  await waitFor("[...document.querySelectorAll('.ticket')].some(e => e.innerText.includes('稿费'))", 4000);
  tickets = await ticketTexts();
  ok(tickets.length === 2 && tickets.some(t => t.includes("冬衣")) && tickets.some(t => t.includes("稿费")), "翻到 11 月显示 2 张小票");
  await shot("14-tickets-november");
  await click('[data-action="ticket-month"][data-dir="1"]');
  await waitFor("[...document.querySelectorAll('.ticket')].some(e => e.innerText.includes('地铁'))", 4000);
  await clickByText('.ticket', '地铁');
  await waitFor("document.querySelector('#tx-form')");
  ok((await c.evaluate("document.querySelector('#tx-amount').value")) === "12", "点击小票打开编辑并回填金额");
  await setValue("#tx-note", "地铁 改签");
  await c.evaluate("document.querySelector('#tx-form').requestSubmit()");
  await waitFor("!document.querySelector('#tx-form')", 5000);
  await sleep(180);
  data = await dump();
  let allTxs = Object.keys(data).filter(k => k.startsWith("ledger_tx_")).flatMap(k => data[k]);
  const edited = allTxs.find(t => t.note === "地铁 改签");
  ok(!!edited && edited.amountCents === 1200 && allTxs.length === 7, "编辑小票只更新备注，金额和总笔数不变");
  ok(clean(await text()).includes("地铁 改签"), "小票夹显示更新后的备注");

  console.log("STEP category create / rename / delete / deactivate / re-enable");
  await click('[data-action="nav"][data-view="settings"]');
  await waitFor("document.body.innerText.includes('管理分类')");
  await shot("15-settings");
  await click('[data-action="cat-manager"]');
  await waitFor("document.querySelector('.manage-row')");
  await click('[data-action="new-category"]');
  await waitFor("document.querySelector('#cat-form')");
  await setValue("#cat-name", "宠物");
  await click('[data-action="pick-icon"][data-icon="gift"]');
  await c.evaluate("document.querySelector('#cat-form').requestSubmit()");
  await waitFor("!document.querySelector('#cat-form') && [...document.querySelectorAll('.manage-row')].some(e => e.textContent.includes('宠物'))", 5000);
  data = await dump();
  let cat = data.ledger_cats.find(x => x.name === "宠物");
  ok(!!cat && cat.icon === "gift" && cat.type === "expense" && cat.active !== false, "新建自定义分类 宠物（gift）");
  await clickByText('.manage-row', '宠物');
  await waitFor("document.querySelector('#cat-form')");
  await setValue("#cat-name", "毛孩子");
  await c.evaluate("document.querySelector('#cat-form').requestSubmit()");
  await waitFor("!document.querySelector('#cat-form') && [...document.querySelectorAll('.manage-row')].some(e => e.textContent.includes('毛孩子'))", 5000);
  ok((await dump()).ledger_cats.some(x => x.name === "毛孩子"), "分类改名 宠物 → 毛孩子");
  await clickByText('.manage-row', '毛孩子');
  await waitFor("document.querySelector('#cat-form')");
  await click('[data-action="request-delete-cat"]');
  await waitFor("document.querySelector('[data-action=\"confirm-ok\"]')");
  await click('[data-action="confirm-ok"]');
  await waitFor("!document.querySelector('#cat-form') && document.querySelector('.manage-row')", 5000);
  ok(!(await dump()).ledger_cats.some(x => x.name === "毛孩子") && (await c.evaluate("[...document.querySelectorAll('.manage-row')].every(e => !e.textContent.includes('毛孩子'))")), "未使用的分类可删除");
  await clickByText('.manage-row', '餐饮');
  await waitFor("document.querySelector('#cat-form')");
  await click('[data-action="request-delete-cat"]');
  await waitFor("document.querySelector('[data-action=\"confirm-ok\"]')");
  ok(clean(await text()).includes("停用这个分类"), "已使用分类的确认文案是停用而非删除");
  await click('[data-action="confirm-ok"]');
  await waitUntil(async () => {
    const d = await dump();
    return d.ledger_cats.some(x => x.id === "exp-food" && x.active === false);
  }, "food deactivated", 5000);
  await waitFor("document.querySelector('.manage-row')");
  await clickByText('.manage-row', '餐饮');
  await waitFor("document.querySelector('#cat-form')");
  ok(await c.evaluate("!!document.querySelector('[data-action=\"toggle-category\"]')"), "已停用分类有重新启用按钮");
  await click('[data-action="toggle-category"]');
  await waitUntil(async () => (await dump()).ledger_cats.some(x => x.id === "exp-food" && x.active !== false), "food re-enabled", 5000);
  await sleep(150);
  await click('[data-action="back-to-manage"]');
  await waitFor("document.querySelector('.manage-row')");
  await click('[data-action="close-sheet"]');
  await waitFor("!document.querySelector('.manage-row') && document.body.innerText.includes('管理分类')");
  ok((await txCount()) === 7, "分类增改停启后交易仍为 7 笔");

  console.log("STEP theme switch, themed export, sound toggle, backup export, clear, restore");
  await click('[data-action="open-theme"]');
  await waitFor("document.querySelector('.theme-sheet')");
  await click('.theme-preset[data-preset="cream"]');
  await waitFor("document.documentElement.dataset.theme === 'cream'");
  await click('[data-action="theme-save"]');
  await waitFor("!document.querySelector('.theme-sheet') && document.documentElement.dataset.theme === 'cream'");
  ok(await c.evaluate("document.querySelector('.theme-setting-card').innerText.includes('奶油纸页')"), "奶油纸页 theme is saved and named in settings");
  await shot("web-15-settings-cream");
  await click('[data-action="nav"][data-view="summary"]');
  await waitFor("document.querySelector('.report-amount')");
  ok(await c.evaluate("getComputedStyle(document.querySelector('.btn-primary')).backgroundColor") === "rgb(169, 74, 32)", "primary buttons use selected accent colour");
  await shot("web-15b-summary-cream");
  // Both exports use the same date-based filename. Chrome overwrites it in
  // the test download directory, so clear the earlier copy before exporting.
  for (const file of listDownloads()) fs.rmSync(path.join(DOWNLOADS, file), { force: true });
  const beforeThemedExport = listDownloads();
  await click('[data-action="export-summary"]');
  const themedPng = await waitNewFile(beforeThemedExport, /\.png$/i, 15000);
  const themedBuf = fs.readFileSync(themedPng);
  ok(themedBuf.length > 10000 && themedBuf.slice(1, 4).toString() === "PNG", "themed summary PNG exported (" + themedBuf.length + " bytes)");
  fs.copyFileSync(themedPng, path.join(HERE, "shots", "web-13-summary-export-cream.png"));
  await click('[data-action="nav"][data-view="settings"]');
  await waitFor("document.querySelector('[data-action=\"toggle-sound\"]')");
  ok(await c.evaluate("getComputedStyle(document.querySelector('.theme-setting-card')).backgroundColor") === "rgb(255, 250, 240)", "settings cards use selected panel colour");
  const soundBefore = await c.evaluate("document.querySelector('[data-action=\"toggle-sound\"]').getAttribute('aria-checked')");
  await click('[data-action="toggle-sound"]');
  await waitUntil(async () => (await c.evaluate("document.querySelector('[data-action=\"toggle-sound\"]').getAttribute('aria-checked')")) !== soundBefore, "sound switched");
  await click('[data-action="toggle-sound"]');
  await waitUntil(async () => (await c.evaluate("document.querySelector('[data-action=\"toggle-sound\"]').getAttribute('aria-checked')")) === soundBefore, "sound restored");
  const beforeBackup = listDownloads();
  await click('[data-action="backup-export"]');
  const jsonPath = await waitNewFile(beforeBackup, /\.json$/i, 15000);
  const backupText = fs.readFileSync(jsonPath, "utf8");
  const backup = JSON.parse(backupText);
  ok(backup.app === "kada-ledger" && backup.format === "kada-ledger-backup" && backup.version === 1, "备份 JSON 标识正确");
  ok(backup.transactions.length === 7 && backup.budgets.length === 3 && backup.categories.length === 17, "备份包含 7 笔小票 / 3 项预算 / 17 个分类");
  ok(backup.transactions.some(t => t.note === "地铁 改签"), "备份保留编辑后的备注");
  ok(backup.meta && backup.meta.theme && backup.meta.theme.preset === "cream" && backup.meta.theme.colors.accent === "#a94a20", "备份包含保存的配色主题");

  await click('[data-action="request-clear"]');
  await waitFor("document.querySelector('[data-action=\"confirm-ok\"]')");
  ok(clean(await text()).includes("清空账本"), "清空前有确认弹层");
  await click('[data-action="confirm-ok"]');
  await waitUntil(async () => (await txCount()) === 0, "ledger cleared", 8000);
  await waitFor("document.body.innerText.includes('账本还是空的')");
  data = await dump();
  ok((data.ledger_budgets_2026 || []).length === 0, "清空后预算也清空");
  ok(data.ledger_cats.length === 17 && data.ledger_cats.some(x => x.id === "exp-food" && x.active !== false), "清空后恢复 17 个默认分类");
  ok(await c.evaluate("document.documentElement.dataset.theme === 'cream' && KadaWebStore.themeCache().preset === 'cream'"), "清空账本后保留当前配色");

  await click('[data-action="nav"][data-view="settings"]');
  await waitFor("document.querySelector('#backup-file')");
  // Deliberately change theme before restore so restoring it is observable.
  await click('[data-action="open-theme"]');
  await waitFor("document.querySelector('.theme-sheet')");
  await click('.theme-preset[data-preset="night"]');
  await click('[data-action="theme-save"]');
  await waitFor("!document.querySelector('.theme-sheet') && document.documentElement.dataset.theme === 'night'");
  ok(await c.evaluate("KadaWebStore.themeCache().preset === 'night'"), "before restore the active theme is 蓝夜墨水");
  await c.evaluate("window.__kadaTestBackupText = " + JSON.stringify(backupText));
  await c.evaluate(`(() => {
    const input = document.getElementById('backup-file');
    const dt = new DataTransfer();
    dt.items.add(new File([window.__kadaTestBackupText], 'kada-backup.json', { type: 'application/json' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await waitFor("document.querySelector('[data-action=\"confirm-ok\"]')", 6000);
  ok(clean(await text()).includes("恢复备份") && clean(await text()).includes("7"), "恢复前显示备份预览和确认");
  await click('[data-action="confirm-ok"]');
  await waitUntil(async () => (await txCount()) === 7, "backup restored", 12000);
  await waitUntil(async () => {
    const b = await compactText();
    return b.includes("¥107.50") && !b.includes("账本还是空的");
  }, "restored home totals", 5000);
  data = await dump();
  ok((data.ledger_budgets_2026 || []).length === 3, "恢复后 3 项预算回来");
  ok(data.ledger_cats.some(x => x.id === "exp-food" && x.active !== false) && data.ledger_cats.length === 17 && !data.ledger_cats.some(x => x.name === "毛孩子"), "恢复后分类与清空前一致");
  ok(Object.keys(data).filter(k => k.startsWith("ledger_tx_")).flatMap(k => data[k]).some(t => t.note === "地铁 改签"), "恢复后备注保留");
  ok(await c.evaluate("document.documentElement.dataset.theme === 'cream' && KadaWebStore.themeCache().preset === 'cream'"), "恢复备份后配色也恢复为备份里的奶油纸页");
  ok(await c.evaluate("getComputedStyle(document.querySelector('.btn-primary')).backgroundColor") === "rgb(169, 74, 32)", "restored theme is painted, not just stored");

  console.log("STEP reload persistence");
  await c.send("Page.reload", { ignoreCache: true });
  await sleep(400);
  await waitFor("window.AiPhone && document.querySelector('.nav-btn')", 8000);
  await sleep(500);
  body = await compactText();
  ok((await txCount()) === 7 && body.includes("107.50") && body.includes("地铁改签"), "重新加载后账本从本机存储恢复");
  ok(await c.evaluate("document.documentElement.dataset.theme === 'cream'") && await c.evaluate("KadaWebStore.themeCache().preset === 'cream'"), "重新加载后配色主题也恢复");
  await shot("16-home-final");
  console.log("ALL FULL E2E CHECKS PASSED (" + c.logs.length + " console/log lines)");
  if (c.logs.length) console.log("LOGS", c.logs.join("\n"));
} catch (err) {
  console.error(err.stack || err);
  console.error("--- body ---\n" + await text().catch(() => ""));
  console.error("--- logs ---\n" + c.logs.join("\n"));
  await shot("99-full-failure").catch(() => {});
  process.exitCode = 1;
} finally { await c.close(); }
