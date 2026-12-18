# 咔哒账本 · 网页版

一本会撕小票的像素风口袋账本。网页版是纯静态 PWA，手机、平板和电脑浏览器都能打开；账目只保存在当前浏览器里，不上传、不需要账号。

## 直接使用

- **长期地址（GitHub Pages）**：<https://qaqwaw-waw.github.io/kada-ledger-web/>。源码公开在 [qaqwaw-waw/kada-ledger-web](https://github.com/qaqwaw-waw/kada-ledger-web)；`main` 分支的 `docs/` 是构建后的发布副本，更新时先运行 `node scripts/build.mjs` 再推送。
- 此前朋友试用地址（BrewPage 静态副本，可能到期）：<https://zebra-zro1ol9c1t.brewpage.app/>。原定截至 2027-01-18 00:05（北京时间）有效，未公开列出；长期使用请以 GitHub Pages 地址为准。
- 本机开发/预览：`node test/serve-dist.mjs` 后打开 <http://127.0.0.1:4173/>。
- 自行部署：把 `dist/` 里的全部文件部署到任意支持 HTTPS 的静态主机；也可以放在任意子路径（所有路径均相对）。不能只上传 `index.html` 一个文件。

首次使用后，支持 HTTPS（或 localhost）的浏览器可把网站“安装”为独立应用；打开过一次后，关键资源会进入离线缓存。若只是聊天软件内嵌的浏览器，请用系统浏览器打开。

## 做什么

- **日常记账**：记支出/收入、自定义分类和图标，小票用按钮或上拉拖拽“撕下”。日常主界面是小票夹和账本，小票机只负责一笔记完后的结束动画。
- **预算**：按月给总支出及单个支出分类设预算，只统计支出；周/季总结按月预算口径对照，超支有提醒。
- **周 / 月 / 季度总结**：支出、收入、结余、分类占比、上期对比、趋势、预算进度、小发现；可导出 PNG 或复制纯文字摘要。
- **小票夹**：按月翻页，按支出/收入或分类筛选；点开可改备注、日期、金额等，也可以删除。
- **外观配色**：设置 → 外观颜色（01 / THEME）。四套预设：夜光液晶、奶油纸页、蓝夜墨水、莓果汽水；也可以逐项点色改九种颜色。
  - 可改：背景、卡片、正文、按钮/选中强调、收入、提醒、危险、小票纸色、小票文字。
  - 选色时即时预览界面、按钮、收入文字、小票和提示；点“保存配色”才写入账本。“取消”或关闭弹层会恢复原主题。
  - 配色会同步到小票机、周/月/季总结、总结导出的 PNG 和备份。对比度标签只是提示：正文小字建议达到 4.5；仍可保存自己觉得好看的低对比主题。
- **本机存储和备份**：设置 → 数据与备份。导出的 JSON 包含小票、预算、分类、音效与当前配色；恢复会先预览统计并需要确认。恢复旧版没有主题的备份时保留当前主题。

## 数据放在哪里

- 交易、分类、预算、设置都放在当前浏览器的 `localStorage` 的 `kada-ledger-web-v1` 项里。账本以年份分表，不会访问 `window.AiPhone` 以外的任何宿主。
- **不联网同步**：换浏览器、换设备或清理网站数据后不会自动出现，请用“导出备份 / 恢复备份”迁移。导出的 PNG 和 JSON 只到你的下载目录。
- 无痕窗口、禁用本地存储或存储已满会显示错误提示；重要账本请常导出备份。
- 可在支持 PWA 的浏览器中从菜单选择“安装咔哒账本 / 安装应用”；断网后可继续记账。

## 开发与验证

目录：

```text
assets/                 字体、图标源文件
src/                    可编辑源码（core.js / app.js / finish_core.js / finish_ui.js / theme.js / theme_ui.js / web-store.js / style.css / web.css / index.html）
scripts/build.mjs       校验并构建到 dist/，生成 manifest.json 与离线缓存 sw.js
scripts/subset-font.py  从保留的完整字体生成网页用的小字体（改固定文案后可重跑；需 fonttools、brotli）
test/serve-dist.mjs     本地静态预览服务，参数：root prefix port（默认 dist / / / 4173）
test/cdp.mjs            Headless Edge + CDP 测试辅助
test/shots/             验证截图
test/downloads/         验证导出的 PNG / JSON
dist/                   可直接部署的成品
docs/                   由构建同步生成的 GitHub Pages 发布副本（内容与 dist/ 相同）
```

```powershell
# 重新构建（源码改动后运行）
node scripts/build.mjs

# 开启预览（后台任务或另开终端）
node test/serve-dist.mjs

# 完整回归
node test/smoke.mjs
node test/theme-smoke.mjs
node test/full-e2e.mjs
node test/responsive-look.mjs
node test/pwa-e2e.mjs
```

`pwa-e2e.mjs` 也可对子路径部署运行，例如：

```powershell
$env:KADA_TEST_URL = "http://127.0.0.1:3001/kada-ledger/"
node test/pwa-e2e.mjs
```

测试运行时会启动 Headless Edge，占用本地调试端口 9223–9227；会重置 `test/edge-profile-*` 里的测试浏览器配置，不会碰用户正常浏览器数据。`full-e2e.mjs` 会用固定测试日期（2026-12-18）生成数据；导出文件同名时 Chrome 测试目录会覆盖，测试会先清掉旧导出再等待新文件。

最近一次验证：

- `smoke.mjs`：网页独立存储、首屏渲染和字体通过。
- `theme-smoke.mjs`：四套预设、九项自定义取色、即时预览、取消回滚、保存到本机、对比度提示通过。
- `full-e2e.mjs`：完整记账流程、两个撕票入口、预算/周月季、分类、主题切换、主题 PNG 导出、备份含主题、清空保留主题、恢复备份主题、连接后重载持久化，共检查通过。
- `responsive-look.mjs`：1280×900 桌面、360×740 与 320×640 小屏无横向溢出；桌面按手机形状的 460px 列居中。
- `pwa-e2e.mjs`：manifest 可解析、Chrome 认为可安装、离线缓存包含关键资源、真正断网重载、离线记一笔并重载恢复、重新联网后仍在，均通过；没有控制台错误。
- `public-smoke.mjs`：用全新浏览器配置打开上面的 GitHub Pages HTTPS 地址，约 1.5 秒加载完整首屏；预设换色与保存、Service Worker 激活、重载后配色与本机数据恢复均通过。`pwa-e2e.mjs` 在本地预览中检查 manifest 可安装、离线重载和离线记账等流程。

主题是根据用户选择的九色在运行时派生的（`src/theme.js` 的 `tokensFor`），请不要手动改生成的颜色令牌；改样式请改 `src/web.css` 或经 token 化的 `src/style.css`。网页分发使用按固定文案裁出的 `assets/fonts/fusion-pixel-ui.woff2`（约 26 KB），所有固定界面字都有像素字形；用户临时输入的罕见字会由系统中文语言字体补齐，不限制输入。完整字体 `fusion-pixel-12.woff2` 保留作制作子集与后续扩充字表。重新构建会同步更新 `dist/` 和用于 GitHub Pages 的 `docs/`；若把站点复制到了其他主机或目录，请用最新 `dist` 覆盖该部署副本。
