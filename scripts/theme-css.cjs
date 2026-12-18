/* Turns the original LCD stylesheet's literal colours into theme tokens.
   Run after editing src/theme.js or src/style.base.css. */
const fs = require("node:fs");
const path = require("node:path");
const KadaTheme = require("../src/theme.js");

const srcDir = path.join(__dirname, "..", "src");
let css = fs.readFileSync(path.join(srcDir, "style.base.css"), "utf8");

const HEX = {
  // backdrop and surfaces
  "#05100b": "bg", "#030b07": "bg-deep", "#112f1e": "bg-top", "#091a11": "bg-mid",
  "#020806": "shadow", "#0c2116": "panel", "#0c2216": "panel", "#0c2217": "panel",
  "#0a1f14": "panel", "#0b2015": "panel",
  "#112d1d": "panel-hi", "#112d1e": "panel-hi", "#0d2518": "panel-hi", "#102a1b": "panel-hi", "#102a1c": "panel-hi",
  "#081a11": "panel-low", "#081910": "panel-low", "#08170f": "panel-low", "#0a1d13": "panel-low",
  "#0b1f15": "panel-low", "#0a1f15": "panel-low",
  "#18311e": "panel-tint", "#1a321e": "panel-tint", "#142c1c": "panel-tint", "#142d1d": "panel-tint", "#173222": "panel-tint", "#263f1d": "panel-tint",
  "#0e271a": "surface-top", "#0c2317": "surface-top", "#0a1e14": "surface-mid", "#091c12": "surface-mid",
  "#07170f": "field", "#07180f": "field", "#07190f": "field", "#071a10": "field",
  // text and lines
  "#dff7d2": "ink", "#cde8ca": "ink", "#b8d6be": "ink", "#d2e8cf": "ink",
  "#92b29a": "muted", "#9fc1a6": "muted", "#a8c5a0": "muted",
  "#648872": "dim", "#5f8a5e": "dim", "#4e7259": "dim", "#385443": "dim",
  "#476952": "faint", "#35553f": "faint", "#486952": "faint", "#557663": "faint",
  "#2b4b37": "line", "#274b36": "line", "#254834": "line", "#23472f": "line", "#244631": "line", "#2e513a": "line", "#344e3a": "line",
  "#1b3727": "line-soft", "#1a3828": "line-soft", "#173523": "line-soft",
  "#33563f": "line-strong", "#385943": "line-strong", "#3c6047": "line-strong", "#365740": "line-strong", "#365b42": "line-strong", "#385b42": "line-strong",
  "#3f6647": "line-strong", "#52725a": "line-strong", "#315a3e": "line-strong", "#33563e": "line-strong",
  // accent, income, warning, danger
  "#c7f36b": "accent", "#e0ff9e": "accent-hi", "#8bb642": "accent-shade", "#86b33e": "accent-shade",
  "#6b9931": "accent-dark", "#476637": "accent-dark", "#4d733b": "accent-dark", "#4c703d": "accent-dark", "#234725": "accent-dark",
  "#4c7023": "accent-deep", "#203e24": "accent-deep", "#06120c": "on-accent", "#0a1c12": "on-accent",
  "#8fe1c3": "mint", "#c4f4e5": "mint-hi", "#4a9d83": "mint-deep",
  "#ffc15a": "warn", "#e5d866": "warn-mid", "#3a2b1a": "warn-bg", "#e6c972": "warn", "#e4c77d": "warn", "#dcb158": "warn",
  "#ffd19e": "warn-pale", "#ff9d86": "danger", "#d99b89": "danger",
  "#2a1712": "danger-bg", "#8c5040": "danger-line", "#ffb4a2": "danger-ink",
  // ticket and receipt
  "#c9f2c8": "paper", "#d5f6d0": "paper-hi", "#07180e": "paper-ink", "#0a2113": "paper-ink",
  "#102d1b": "paper-ink", "#1c4129": "paper-ink", "#102b1b": "paper-ink",
  "#3c664a": "paper-soft", "#476e54": "paper-soft", "#315e41": "paper-soft", "#375e44": "paper-soft",
  "#355f46": "paper-soft", "#40694e": "paper-soft", "#2e573e": "paper-soft", "#3d654d": "paper-soft",
  "#6d9379": "paper-dim", "#115a45": "paper-income", "#0d5b46": "paper-income",
  // printer shell
  "#1a3d28": "printer-glow", "#040e09": "bg-deep", "#020604": "bg-deep",
  "#789579": "device-border", "#061109": "device-edge", "#3c5e4a": "device-hi", "#274433": "device-mid",
  "#183326": "device-low", "#0e2318": "device-deep", "#11261b": "bg", "#6f8e70": "device-border",
  "#9bf38c": "accent", "#bff277": "accent-hi", "#010503": "bg-deep", "#010604": "bg-deep",
  "#000": null
};

const RGBA = {
  "rgba(199, 243, 107, .15)": "rgba(var(--accent-rgb), .15)",
  "rgba(199, 243, 107, .14)": "rgba(var(--accent-rgb), .14)",
  "rgba(199, 243, 107, .3)": "rgba(var(--accent-rgb), .3)",
  "rgba(199, 243, 107, .05)": "rgba(var(--accent-rgb), .05)",
  "rgba(199, 243, 107, .11)": "rgba(var(--accent-rgb), .11)",
  "rgba(155, 243, 140, .7)": "rgba(var(--accent-rgb), .7)",
  "rgba(155, 225, 160, .13)": "rgba(var(--mint-rgb), .13)",
  "rgba(8, 26, 17, .7)": "rgba(var(--panel-rgb), .7)",
  "rgba(7, 24, 14, .035)": "rgba(var(--paper-ink-rgb), .035)",
  "rgba(5, 25, 15, .035)": "rgba(var(--paper-ink-rgb), .035)",
  "rgba(7, 24, 14, .38)": "rgba(var(--paper-ink-rgb), .38)",
  "rgba(7, 24, 14, .35)": "rgba(var(--paper-ink-rgb), .35)",
  "rgba(1, 6, 4, .78)": "var(--scrim)"
};

// Two colours shared a literal; resolve their semantic meaning before a global pass.
const plaque = "border: 2px solid #52725a; background: #0a1c12; color: #a8c5a0;";
if (!css.includes(plaque)) throw new Error("Printer plaque block changed; update the transform");
css = css.replace(plaque, "border: 2px solid var(--line-strong); background: var(--panel-low); color: var(--muted);");

const rootMatch = css.match(/:root\s*\{[\s\S]*?\n\}/);
if (!rootMatch) throw new Error("Missing :root block");
css = css.replace(rootMatch[0], "/*__ROOT_TOKENS__*/");
css = css.replace(/color-scheme:\s*dark;/g, "color-scheme: var(--color-scheme);");

for (const [from, to] of Object.entries(RGBA)) css = css.split(from).join(to);

let replaced = 0;
const unmapped = new Set();
css = css.replace(/#[0-9a-fA-F]{3,8}\b/g, function (hit) {
  const key = hit.toLowerCase();
  if (!(key in HEX)) { unmapped.add(hit); return hit; }
  if (HEX[key] === null) return hit;
  replaced++;
  return "var(--" + HEX[key] + ")";
});
if (unmapped.size) throw new Error("Unmapped colour literals: " + Array.from(unmapped).join(", "));

// Receipt-specific variables get their own names, not the screen's text tokens.
const rootTokens = [
  "  --safe-top: env(safe-area-inset-top, 0px);",
  "  --safe-bottom: calc(env(safe-area-inset-bottom, 0px) + 12px);",
  "  --safe-left: env(safe-area-inset-left, 0px);",
  "  --safe-right: env(safe-area-inset-right, 0px);",
  "  --font-ui: \"Fusion Pixel\", \"Microsoft YaHei\", \"PingFang SC\", sans-serif;",
  "  --font-num: \"Press Start 2P\", \"Fusion Pixel\", monospace;",
  KadaTheme.cssText(KadaTheme.defaultTheme(), "  "),
  "  --font-pixel-ui: var(--font-ui);",
  "  --safe-x: 0px;"
].join("\n");
css = css.replace("/*__ROOT_TOKENS__*/", ":root {\n" + rootTokens + "\n}");

const leftovers = Array.from(new Set(css.match(/:[^;{}]*?#[0-9a-fA-F]{3,8}\b[^;{}]*/g) || []));
if (leftovers.some(x => !/^\s*--[^:]+:\s*#000(000)?\s*$/.test(x) && !/mask|raster|transparent/.test(x))) {
  console.warn("Check remaining literal colours (mask gradients expected):", leftovers.slice(0, 20));
}
fs.writeFileSync(path.join(srcDir, "style.css"), css);
fs.writeFileSync(path.join(__dirname, "..", "test", "css-token-audit.json"), JSON.stringify({ replaced, leftoverSnippets: leftovers.length }, null, 2));
console.log("Tokenized stylesheet:", replaced, "literals replaced,", (css.length / 1024).toFixed(1) + " KiB");
