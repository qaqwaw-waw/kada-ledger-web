import { launch, sleep } from "./cdp.mjs";

const c = await launch({ port: 9223, width: 412, height: 915 });
try {
  await c.navigate("http://127.0.0.1:4173/?nosw=1");
  for (let i = 0; i < 100; i++) {
    if (await c.evaluate("!!document.querySelector('.nav-btn')")) break;
    await sleep(100);
  }
  console.log("TITLE", await c.evaluate("document.title"));
  console.log("BODY", (await c.evaluate("document.body.innerText")).slice(0, 1200));
  console.log("STATE", JSON.stringify(await c.evaluate("(() => { const r = KadaWebStore.raw(); return { keys:Object.keys(r), theme:KadaWebStore.themeCache(), hasNav:!!document.querySelector('.nav-btn'), fonts:[...document.fonts].map(f=>f.family+':'+f.status) }; })()")));
  console.log("SCREENSHOT", await c.screenshot("web-01-home"));
  console.log("LOGS", JSON.stringify(c.logs));
} catch (e) {
  console.error("FAILED", e.message);
  console.log("BODY_NOW", (await c.evaluate("document.body.innerText")).slice(0, 2000));
  console.log("LOGS", JSON.stringify(c.logs));
  process.exitCode = 1;
} finally {
  await c.close();
}
