import { launch, sleep } from "./cdp.mjs";

const BASE = process.env.KADA_TEST_URL || "http://127.0.0.1:4173/";
let passed = 0;
function ok(cond, msg) { if (!cond) throw new Error("ASSERT FAILED: " + msg); passed++; console.log("  PASS " + msg); }
async function waitFor(c, expr, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { if (await c.evaluate("!!(" + expr + ")")) return; } catch (_) {}
    await sleep(100);
  }
  throw new Error("Timed out waiting for " + expr);
}
async function outline(c, label) {
  return await c.evaluate(`(() => {
    const bad = [];
    for (const e of document.querySelectorAll('#app *, #overlay-root *')) {
      const r = e.getBoundingClientRect(), s = getComputedStyle(e);
      if (s.display === 'none' || s.visibility === 'hidden' || r.width === 0 || r.height === 0) continue;
      if (r.right > innerWidth + 1 || r.left < -1) bad.push((e.id ? '#' + e.id : e.className || e.tagName) + ':' + Math.round(r.left) + '→' + Math.round(r.right));
    }
    return { bad: [...new Set(bad)].slice(0, 16), sw: document.documentElement.scrollWidth, iw: innerWidth, ih: innerHeight };
  })()`);
}
async function inspect(width, height, mobile, port) {
  const c = await launch({ port, width, height, mobile });
  try {
    await c.navigate(BASE);
    await waitFor(c, "document.querySelector('.nav-btn') && document.fonts.status === 'loaded'");
    await sleep(200);
    const geometry = await c.evaluate(`(() => {
      const r = document.querySelector('#app').getBoundingClientRect();
      return { left: r.left, right: r.right, width: r.width, height: r.height,
        innerWidth, innerHeight, hover: matchMedia('(hover: hover)').matches };
    })()`);
    ok(geometry.width <= 460 && geometry.height === height, width + "px viewport keeps the phone-shaped app column");
    if (!mobile) ok(Math.abs(geometry.left - (width - geometry.right)) < 2, width + "px desktop centres the app column");
    let check = await outline(c, "home");
    ok(check.sw <= check.iw + 1 && check.bad.length === 0, width + "px home has no horizontal overflow" + (check.bad.length ? " [" + check.bad.join(", ") + "]" : ""));
    const name = mobile ? "web-mobile-" + width : "web-desktop-" + width;
    await c.screenshot(name + "-home");
    await c.evaluate("document.querySelector('[data-action=\"nav\"][data-view=\"settings\"]').click()");
    await waitFor(c, "document.querySelector('[data-action=\"open-theme\"]')");
    await sleep(150);
    check = await outline(c, "settings");
    ok(check.bad.length === 0, width + "px settings has no horizontal overflow" + (check.bad.length ? " [" + check.bad.join(", ") + "]" : ""));
    await c.screenshot(name + "-settings");
    await c.evaluate("document.querySelector('[data-action=\"open-theme\"]').click()");
    await waitFor(c, "document.querySelector('.theme-sheet')");
    await sleep(200);
    check = await outline(c, "theme");
    ok(check.bad.length === 0, width + "px theme sheet has no horizontal overflow" + (check.bad.length ? " [" + check.bad.join(", ") + "]" : ""));
    const sheet = await c.evaluate(`(() => { const r = document.querySelector('.theme-sheet').getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height }; })()`);
    ok(sheet.left >= 0 && sheet.right <= width && sheet.top >= 0 && sheet.bottom <= height + 1, width + "px theme sheet fits in the viewport " + JSON.stringify(sheet));
    await c.screenshot(name + "-theme-sheet");
    await c.evaluate("document.querySelector('.theme-preset[data-preset=\"night\"]').click()");
    await sleep(200);
    await c.screenshot(name + "-theme-preview-night");
    await c.evaluate("document.querySelector('[data-action=\"close-sheet\"]').click()");
    await waitFor(c, "!document.querySelector('.theme-sheet')");
    ok(await c.evaluate("document.documentElement.dataset.theme === 'lcd'"), width + "px cancelling the preview still restores the saved theme");
    ok(c.logs.length === 0, width + "px has no console errors" + (c.logs.length ? ": " + c.logs.join(" | ") : ""));
    console.log("  geometry " + JSON.stringify({ ...geometry, hover: geometry.hover }));
    await c.close();
  } catch (err) {
    try { await c.screenshot("99-responsive-failure-" + width); } catch (_) {}
    await c.close();
    throw err;
  }
}
await inspect(1280, 900, false, 9225);
await inspect(360, 740, true, 9226);
await inspect(320, 640, true, 9227);
console.log("RESPONSIVE LOOK PASSED (" + passed + " checks)");
