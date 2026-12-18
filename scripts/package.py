"""Package the deployable static site as a small, ready-to-host ZIP."""
from pathlib import Path
import hashlib
import zipfile

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
TARGET = ROOT / "kada-ledger-web.zip"
NOTES = """咔哒账本 · 网页版
=================

这是一个纯静态网站，不需要服务器端程序。请把本压缩包完整解压到一个支持
HTTPS 的静态网站空间（Nginx、对象存储静态托管、Cloudflare Pages、GitHub
Pages 等），保持 index.html、app.js、app.css、theme.js、sw.js、manifest.json
和 assets/ 的相对位置不变。不要只上传 index.html。

别人打开网址后看到的是一本空账本。每个人的账目、预算、分类和配色都只存在
各自浏览器的本机存储，不上传、不互通；换设备或清理浏览器数据前请用设置里的
“导出备份”。支持 PWA 的浏览器可安装到桌面，首次打开并缓存完成后可离线使用。

首次打开需加载约 115 KB 的压缩传输资源（像素字体已裁小）。免费临时隧道
可能较慢或过期；正式分享请使用自己的 HTTPS 静态托管。
"""

with zipfile.ZipFile(TARGET, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
    for path in sorted(DIST.rglob("*")):
        if path.is_file():
            archive.write(path, path.relative_to(DIST).as_posix())
    archive.writestr("README.txt", NOTES)

with zipfile.ZipFile(TARGET) as archive:
    bad = archive.testzip()
    if bad:
        raise SystemExit("Corrupt ZIP member: " + bad)
    names = archive.namelist()
    for required in ["index.html", "app.js", "app.css", "theme.js", "sw.js", "manifest.json", "README.txt"]:
        if required not in names:
            raise SystemExit("Missing from ZIP: " + required)
    if any(name.startswith("/") or ".." in name for name in names):
        raise SystemExit("Unsafe ZIP member name")
    print("\n".join(names))

print(f"{TARGET.name}: {TARGET.stat().st_size:,} bytes")
print("SHA256", hashlib.sha256(TARGET.read_bytes()).hexdigest())
