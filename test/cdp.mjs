import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const fileUrl = (p) => pathToFileURL(p).href;

export async function launch({ port = 9223, width = 412, height = 915, resetProfile = true, mobile = true } = {}) {
  const profile = path.join(HERE, "edge-profile-" + port);
  if (resetProfile) fs.rmSync(profile, { recursive: true, force: true });
  const child = spawn(EDGE, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    "--disable-extensions", "--hide-scrollbars", "--disable-background-networking",
    "--remote-debugging-port=" + port, "--user-data-dir=" + profile,
    "--allow-file-access-from-files", "--window-size=" + width + "," + height, "about:blank"
  ], { stdio: "ignore" });
  let targets;
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch("http://127.0.0.1:" + port + "/json/list");
      targets = await r.json();
      if (targets.some((t) => t.type === "page")) break;
    } catch (_) {}
    await sleep(150);
  }
  const page = targets && targets.find((t) => t.type === "page");
  if (!page) { child.kill(); throw new Error("Edge devtools target did not start"); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener("open", resolve, { once: true }); ws.addEventListener("error", reject, { once: true }); });
  let nextId = 1;
  const pending = new Map();
  const logs = [];
  const events = [];
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(typeof event.data === "string" ? event.data : Buffer.from(event.data).toString("utf8"));
    if (msg.method) { events.push(msg); if (events.length > 1000) events.shift(); }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id); pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error))); else resolve(msg.result);
    } else if (msg.method === "Runtime.exceptionThrown") {
      logs.push("EXCEPTION " + (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text));
    } else if (msg.method === "Runtime.consoleAPICalled") {
      logs.push("CONSOLE." + msg.params.type + " " + msg.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
    } else if (msg.method === "Log.entryAdded") {
      logs.push("LOG." + msg.params.entry.level + " " + msg.params.entry.text);
    }
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = nextId++; pending.set(id, { resolve, reject }); ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
  });
  await send("Page.enable"); await send("Runtime.enable"); await send("Log.enable");
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile, screenWidth: width, screenHeight: height });
  async function evaluate(expression) {
    const res = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true, timeout: 15000 });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || "Evaluation error");
    return res.result.value;
  }
  async function navigate(url) {
    await send("Page.navigate", { url });
    // The free public tunnel can take noticeably longer than localhost on a cold start.
    for (let i = 0; i < 300; i++) {
      await sleep(100);
      try { if (await evaluate("document.readyState === 'complete' && !!window.AiPhone")) return; } catch (_) {}
    }
    throw new Error("Navigation did not complete: " + url);
  }
  async function screenshot(name) {
    const res = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    const dir = path.join(HERE, "shots"); fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, name + ".png"); fs.writeFileSync(file, Buffer.from(res.data, "base64")); return file;
  }
  async function close() {
    try { await send("Browser.close"); } catch (_) {}
    try { ws.close(); } catch (_) {}
    await sleep(250);
    try { child.kill(); } catch (_) {}
  }
  return { send, evaluate, navigate, screenshot, close, logs, events };
}
