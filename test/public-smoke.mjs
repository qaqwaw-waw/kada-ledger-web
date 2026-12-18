import { launch, sleep } from "./cdp.mjs";

const base = process.env.KADA_TEST_URL;
if (!base) throw new Error("KADA_TEST_URL is required");
const c = await launch({ port: 9236, width: 412, height: 915 });
const ok = (condition, message) => {
  if (!condition) throw new Error("PUBLIC SMOKE FAILED: " + message);
  console.log("  PASS " + message);
};
try {
  const started = Date.now();
  await c.navigate(base);
  console.log(`Public page reached the app in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  ok((await c.evaluate("document.title")).includes("咔哒账本"), "public page title is the ledger");
  ok(await c.evaluate("!!window.KadaTheme && !!window.AiPhone && window.AiPhone.platform === 'web'"), "browser storage bridge and theme engine are live on HTTPS");
  ok((await c.evaluate("document.querySelectorAll('.nav-btn').length")) === 4, "the full home screen has rendered from public assets");
  ok((await c.evaluate("document.documentElement.dataset.theme")) === "lcd", "fresh visitor starts with the default theme");
  await c.screenshot("public-smoke-home");

  await c.evaluate(`document.querySelector('.nav-btn[data-view="settings"]').click()`);
  await sleep(150);
  await c.evaluate(`document.querySelector('[data-action="open-theme"]').click()`);
  await sleep(150);
  ok((await c.evaluate("document.querySelectorAll('.theme-preset').length")) === 4, "theme editor opens with all four presets");
  await c.evaluate(`document.querySelector('.theme-preset[data-preset="cream"]').click()`);
  ok((await c.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()")) === "#efe5cf", "picking a preset recolours the page immediately");
  await c.evaluate(`document.querySelector('[data-action="theme-save"]').click()`);
  await sleep(700);
  ok((await c.evaluate("JSON.parse(localStorage.getItem('kada-ledger-web-v1')).meta.theme.preset")) === "cream", "the saved theme lands in this browser's ledger storage");

  let sw = null;
  for (let i = 0; i < 120; i++) {
    sw = await c.evaluate(`navigator.serviceWorker.getRegistration().then((registration) => registration ? { scope: registration.scope, active: registration.active && registration.active.state, installing: registration.installing && registration.installing.state, waiting: registration.waiting && registration.waiting.state } : null)`);
    if (sw && sw.active === "activated") break;
    await sleep(500);
  }
  console.log("Service worker:", JSON.stringify(sw));
  ok(sw && sw.active === "activated", "service worker finishes installing over HTTPS");

  await c.navigate(base);
  await sleep(300);
  ok((await c.evaluate("document.documentElement.dataset.theme")) === "cream", "reloading the public site restores the saved theme");
  ok(await c.evaluate("!!navigator.serviceWorker.controller"), "reloaded public page is controlled by the offline cache");
  const caches = await c.evaluate(`caches.keys()`);
  console.log("Offline caches:", JSON.stringify(caches));
  ok(caches.some((key) => key.startsWith("kada-ledger-web-")), "public origin owns an offline ledger cache");
  await c.screenshot("public-smoke-cream");
  console.log("PUBLIC HTTPS SMOKE PASSED", JSON.stringify(c.logs));
  if (c.logs.length) throw new Error("Console errors occurred");
} finally {
  await c.close();
}
