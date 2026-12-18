import { launch, sleep } from "./cdp.mjs";

// Run against the dev dist server (4173) or a subpath on the real app server.
const BASE = process.env.KADA_TEST_URL || "http://127.0.0.1:4173/";
const PORT = Number(process.env.KADA_TEST_PORT || 9224);
const c = await launch({ port: PORT, width: 412, height: 915 });
let passed = 0;
function ok(cond, msg) {
  if (!cond) throw new Error("ASSERT FAILED: " + msg);
  passed++;
  console.log("  PASS " + msg);
}
async function waitFor(expr, timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { if (await c.evaluate("!!(" + expr + ")")) return true; } catch (_) {}
    await sleep(120);
  }
  throw new Error("Timed out waiting for: " + expr);
}
let onlineRestored = false;
async function setOnline(value) {
  await c.send("Network.emulateNetworkConditions", {
    offline: !value, latency: 0, downloadThroughput: -1, uploadThroughput: -1
  });
  onlineRestored = value;
}

try {
  await c.send("Network.enable");
  await c.navigate(BASE);
  await waitFor("document.querySelector('.nav-btn') && document.fonts.status === 'loaded'");
  // The first load registers the worker. Wait until it controls the tab.
  await c.evaluate("navigator.serviceWorker.ready.then(() => true)");
  await waitFor("navigator.serviceWorker.controller !== null", 10000);
  const scope = await c.evaluate("navigator.serviceWorker.ready.then(r => r.scope)");
  ok(scope === new URL("./", BASE).href, "service worker scope matches the site URL (" + scope + ")");

  const cache = await c.evaluate(`(async () => {
    const keys = await caches.keys();
    const own = keys.filter(k => k.startsWith("kada-ledger-web-"));
    const cache = await caches.open(own[0]);
    const paths = (await cache.keys()).map(r => new URL(r.url).pathname);
    return { keys, own, paths };
  })()`);
  ok(cache.own.length === 1, "one offline cache is active (" + cache.own[0] + ")");
  const basePath = new URL("./", BASE).pathname;
  for (const asset of ["index.html", "app.js", "app.css", "theme.js", "manifest.json", "assets/fonts/fusion-pixel-ui.woff2", "assets/fonts/press-start-2p.woff2", "assets/icon-192.png", "assets/icon-512.png"]) {
    ok(cache.paths.includes(basePath + asset), "offline cache includes " + asset);
  }

  const manifest = await c.send("Page.getAppManifest");
  ok(!manifest.errors || manifest.errors.length === 0, "web app manifest parses with no errors");
  const manifestText = await c.evaluate("fetch(document.querySelector('link[rel=manifest]').href).then(r => r.text())");
  const parsed = JSON.parse(manifestText);
  ok(parsed.name === "咔哒账本" && parsed.display === "standalone" && parsed.start_url === "./", "manifest names the standalone app and relative start URL");
  ok(parsed.icons.some(i => i.sizes === "192x192") && parsed.icons.some(i => i.sizes === "512x512"), "manifest has 192 and 512 icons");
  let installability = null;
  try { installability = await c.send("Page.getInstallabilityErrors"); } catch (_) {}
  if (installability) ok((installability.installabilityErrors || []).length === 0, "Chrome reports the PWA is installable");
  else console.log("  NOTE Page.getInstallabilityErrors unavailable in this Edge build");

  await setOnline(false);
  ok(await c.evaluate("navigator.onLine === false"), "browser network is actually offline");
  await c.navigate(BASE);
  await waitFor("document.querySelector('.nav-btn') && document.querySelector('.report-amount, .hero, .ledger-hero')");
  ok((await c.evaluate("document.body.innerText")).includes("账本还是空的"), "app shell opens from the offline cache");
  ok(await c.evaluate("document.fonts.status === 'loaded' && document.fonts.check('13px \"Fusion Pixel\"')"), "pixel fonts load offline");
  ok(await c.evaluate("!!navigator.serviceWorker.controller"), "the offline page is controlled by the service worker");

  await c.evaluate(`(() => {
    document.querySelector('[data-action="open-tx"]').click();
    return true;
  })()`);
  await waitFor("document.querySelector('#tx-form')");
  await c.evaluate(`(() => {
    const amount = document.querySelector('#tx-amount');
    amount.value = "18.80";
    amount.dispatchEvent(new Event('input', { bubbles: true }));
    const note = document.querySelector('#tx-note');
    note.value = "离线小票";
    note.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#tx-form').requestSubmit();
    return true;
  })()`);
  await waitFor("document.querySelector('#printer-layer')");
  await c.evaluate("document.querySelector('[data-action=\"skip-printer\"]').click()");
  await waitFor("!document.querySelector('#printer-layer') && document.body.innerText.includes('离线小票')");
  await sleep(200);
  ok(await c.evaluate("JSON.parse(localStorage.getItem('kada-ledger-web-v1')).collections.ledger_tx_2026.some(t => t.note === '离线小票' && t.amountCents === 1880)"), "an offline entry saves to browser storage");

  await c.navigate(BASE);
  await waitFor("document.querySelector('.ledger-total, .hero') && document.body.innerText.includes('离线小票')");
  ok((await c.evaluate("document.body.innerText")).includes("¥18.80"), "an offline reload restores the saved ledger");

  await setOnline(true);
  await c.navigate(BASE);
  await waitFor("document.querySelector('.nav-btn') && document.fonts.status === 'loaded'");
  ok((await c.evaluate("document.body.innerText")).includes("离线小票"), "the entry survives returning online and reloading");

  const realErrors = c.logs.filter(line => !/offline|ERR_INTERNET_DISCONNECTED/i.test(line));
  ok(c.logs.length === 0, "no console errors or exceptions during PWA flow" + (realErrors.length ? " (" + realErrors.join(" | ") + ")" : ""));
  console.log("PWA OFFLINE E2E PASSED (" + passed + " checks)");
} finally {
  if (!onlineRestored) { try { await setOnline(true); } catch (_) {} }
  await c.close();
}
