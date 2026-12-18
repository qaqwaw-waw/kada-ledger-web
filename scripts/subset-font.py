"""Build the small Chinese webfont used by the public site.

Needs fontTools + brotli (python -m pip install fonttools brotli).
The full font is kept in assets/fonts; text outside this tiny UI subset uses
the platform's normal Chinese fallback, so browser text input stays unlimited.
"""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent.parent
source = ROOT / "assets" / "fonts" / "fusion-pixel-12.woff2"
target = ROOT / "assets" / "fonts" / "fusion-pixel-ui.woff2"

try:
    from fontTools import subset
    from fontTools.ttLib import TTFont
except ImportError:
    sys.path.insert(0, str(ROOT.parent / "ai-virtual-phone-main" / ".tmp-kada" / "pylib"))
    from fontTools import subset
    from fontTools.ttLib import TTFont

characters = {chr(code) for code in range(0x20, 0x7F)}
characters.update("·—…‘’“”《》「」『』【】〔〕、。，；：？！（）％￥¥×÷≤≥→←↑↓•°")

# Cover every fixed label, help sentence and symbol in the app. Keystrokes typed
# by a visitor are not limited: uncommon characters fall through to the system
# Chinese font, just as they do in the full-font build.
for name in [
    "core.js", "app.js", "finish_core.js", "finish_ui.js", "theme_ui.js",
    "web-store.js", "theme.js", "index.html", "style.css", "web.css",
]:
    characters.update((ROOT / "src" / name).read_text("utf-8"))

font = TTFont(str(source))
cmap = font.getBestCmap()
available = sorted(ord(char) for char in characters if ord(char) in cmap)
missing = sorted(char for char in characters if ord(char) not in cmap and not char.isspace())
print(f"Subsetting {len(available)} glyphs; absent from source font: {ascii(''.join(missing))}")

options = subset.Options()
options.flavor = "woff2"
options.with_zopfli = False
options.retain_gids = False
options.name_IDs = ["*"]
options.name_legacy = True
options.name_languages = ["*"]
subsetter = subset.Subsetter(options=options)
subsetter.populate(unicodes=available)
subsetter.subset(font)
font.flavor = "woff2"
font.save(str(target))
print(f"{source.stat().st_size:,} bytes -> {target.stat().st_size:,} bytes")
