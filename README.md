# 18N-MSPA · 北纬18度椰青摄联

![海口世纪大桥火烧云](images/readme-cover.jpg)

海南省北纬18度椰青摄影联盟（18° North – Hainan Mass Student / Senior Photographers Association）的官方网站。

**线上地址**：https://hainan-n-mspa.pages.dev

技术栈：**Vue 3 + TypeScript + Vite**（多页应用）。前台页面是纯静态文件；站点另有 Cloudflare Pages Functions + D1 数据库
（后台 `/admin`、公开只读接口 `/api/*`，2026-12-13 起，详见 `docs/governance/CHANGELOG.md`）。
每个页面都有自己的 HTML 入口：`index.html` / `about.html` / `gallery.html` /
`forecast.html` / `members.html` / `join.html` / `login.html` / `404.html` / `cross.html` / `admin.html`（后台，第 10 个）。

其中 `cross.html` 是 **2026-11-01 新增的大气水平—垂直剖面**：
从 NOAA GFS 0.25° 取真实三维云水/云冰，画「沿镜头方向切开 320 km 的空气断面」，
覆盖全国 224 个机位 / 34 个省级单元。
它是**解释层**，不参与霞光评分的计算。数据由 `.github/workflows/xsec-cache.yml` 定时构建。

## 开发文档

- **文档总索引**：[`docs/README.md`](docs/README.md) —— 先看这里，按主题定位该读哪份
- **当前交接文档**：[`docs/handoff/交接文档.md`](docs/handoff/交接文档.md) —— 目录职责、部署链路与踩坑记录；按 0.1 导航查章节（**改界面看第 43/44/46 章，雾功能看第 47 章**）；第 3/4 章是迁移期历史规则，已标注
- **AI / 开发者入口**：[`AGENTS.md`](AGENTS.md) —— 开工前必做、硬约束、改完必跑
- 阶段记录与专项调研在 [`docs/handoff/`](docs/handoff/) 下（`stages/`、`topics/`、`archive/`）；新交接文档一律放这里

## 本地开发

```bash
npm install
npm run dev        # http://localhost:5173，改代码即时热更新
npm run build      # 产物在 dist/
npm run preview    # 用 dist/ 起一个本地服务器，和线上一致
npm run typecheck  # vue-tsc 全量类型检查
```

> 旧版是「双击 index.html 就能看」；改成 Vite 项目后必须用上面两种方式之一，
> 直接双击 HTML 会因为浏览器对 ES Module / 跨域的限制而白屏。

## 发布流程

```
本地改代码 → push 到 GitHub → Cloudflare Pages 跑 npm run build → 发布 dist/
```

Cloudflare Pages 的构建配置需要是：

| 项 | 值 |
|---|---|
| 构建命令（Build command） | `npm run build` |
| 输出目录（Build output directory） | `dist` |

- 线上发布 `dist/`；`dist/` 与根目录 `*.html`、`assets/` 都不进 Git，后两者是 `prebuild`
  从 `src/shells/` 生成的中间产物。**改 head / SEO / 标题一律改 `src/shells/*.html`**。
  完整背景、回滚记录与踩坑见 [`docs/handoff/交接文档.md`](docs/handoff/交接文档.md) 第 5 章。
- `images/`、`data/`、`robots.txt`、`sitemap.xml`、`_headers` 仍留在仓库根目录，
  由 `tools/plugins/root-static.ts` 在开发时直通、构建时原样拷进 `dist/`
  （这样图片压缩脚本、GitHub Action 写缓存、`.gitignore` 规则都不用改）
- `_headers` 里的 `/images/*`（7 天）、`/assets/*`（1 天）缓存规则继续生效：
  HTML 里的 `images/...` 引用不会被 Vite 改写成带哈希的资源

## 目录结构

```
.
├── index.html / about.html / gallery.html / forecast.html / members.html / join.html / login.html / 404.html / cross.html / admin.html
│                              # 十个入口：<head> 里保留全部 SEO / og 元信息，<body> 只有 #app 挂载点
├── src/
│   ├── shells/                # ★ HTML 源文件（改 head/SEO 改这里；根目录那份是自动生成的中间产物）
│   ├── entries/               # 每个 HTML 一个入口，调用 createPage(页面组件)
│   ├── app/                   # AppShell（导航+main+页脚+轻提示）与 createPage
│   ├── pages/                 # 十个页面组件（含 CrossSectionPage、AdminPage）
│   ├── components/            # layout / media / members / forecast / xsec …
│   ├── composables/           # useReveal、useToast、useLightbox、useCopyText、useWhitespace
│   ├── data/                  # 站点文案、作品清单、成员名录、机位/模式/等级/天象词库
│   ├── lib/                   # forecast（评分核心）/ xsec（大气剖面）/ card / auth …
│   ├── vendor/                # 第三方库（qrcode.js，Kazuhiko Arase, MIT）
│   └── styles/                # base / components / layout / pages + index.css
├── images/                    # 压缩后的照片（长边 ≤1800px）+ thumbs/ 缩略图（800px）
├── data/forecast/             # 预报静态缓存，34 省级单元一省一文件
├── data/cross/                # 大气剖面缓存（224 机位）
├── data/obs/                  # 历史快照（只增不改）
├── tools/                     # 40+ 脚本（测试/数据管线/回归/剖面/观测）
├── robots.txt / sitemap.xml / _headers
└── LICENSE
```

> 完整目录职责见 [`docs/handoff/交接文档.md`](docs/handoff/交接文档.md) 第 2 章（2026-11-07 实测重写）。

## 功能

- **首页 / 关于 / 成员 / 加入我们** — 社团介绍、成员名录、入群与投稿指南
- **作品集** — 瀑布流作品墙，按分类筛选，点击看大图（灯箱）；图片走缩略图，原图另开
- **霞光预报** — 覆盖全国 **34 个省级单元 / 224 个机位**（含机场观测点，用于同址校验），
  分 **今天·明天 × 日出·日落** 四个时段，切换不重新请求；
  评分是高云 × 低云 × 中云 × AOD × 降水 的乘法结构，再按太阳方位角与模式分歧修正；
  数据来自 [Open-Meteo](https://open-meteo.com/)（免费、无需 Key）

## 改版约定（历史背景 + 仍有效的三条）

2026-10 从手写 HTML 迁到 Vue 时要求「页面观感与旧版完全一致」，当时定了四条规则，并写了
`tools/compare-legacy.mjs` 对旧基线 `01d5019` 逐页比对。**此后站点已多轮改版**
（2026-12-05 视觉体系收敛、12-06 名片、12-13 首页 2.0），不再要求与旧站逐像素一致；
`compare-legacy.mjs` 只是历史工具（仅含 7 个旧页，差异会大量报出），**不是现在的验收门槛**。

仍然有效的三条：

1. **`src/styles/index.css` 的 `@import` 顺序不要随意改** —— `material.css` 必须排在 `liquid`/`theme-modes` 之后、`performance.css` 之前（见交接文档第 43 章）
2. **模板里的图片路径写字面量**（`src="images/x.jpg"`）—— 一旦被当模块引入就会生成带哈希的副本，与 `/images/*` 缓存头、首屏 preload 对不上
3. **`vite.config.ts` 的 `compilerOptions.whitespace: 'preserve'` 保留** —— 旧 HTML 的换行缩进会原样保留，`useWhitespace` 依赖它

现在改 UI 的验收：`vue-tsc` 零错误 + `npm run build` 通过 + 桌面 1440 / 手机 360 实测无横向溢出、文字对比度达标
（细则见 `docs/ALGORITHM-COLLAB.md` 第五节与交接文档第 43、46 章）。

## 预报数据缓存

`data/forecast/<省份>.json` 由 GitHub Actions 定时生成（每天 8 次，时刻跟着 ECMWF/GFS 的发布走，见 `.github/workflows/forecast-cache.yml`），
页面优先读这个静态文件，读不到或超过 14 小时才回退到 Open-Meteo 实时请求。

手动生成：`node tools/build-cache.mjs`

## 成员页

成员数据静态源在 `src/data/members.ts`（`group` 区分 `core` 小组成员与 `community` 交流群成员、`titles` 是头衔、作品通过 `a` 字段关联）；**线上成员与作品内容存在 D1 数据库、由 `/admin` 后台维护**，前台经 `src/services/liveContent.ts` 优先读接口、失败才回退静态快照。日常改成员请用后台，不要手改 TS 再部署。

每个成员可以生成一张 1080×1350 的名片（名字 + 头衔 + 作品 + 个人主页二维码 + 公众号二维码），
由 `src/vendor/qrcode.ts`（Kazuhiko Arase, MIT）在浏览器本地生成，不需要后端。

## 添加作品

首次使用（或新增成员后）双击 `5-生成成员文件夹.bat`：它读 `src/data/members.ts`
生成 `待加图/<成员名>/`，只新建不删除。把照片放进对应成员的文件夹，再把这个文件夹
拖到根目录 `4-加图一键.bat`：复制、压缩、缩略图、WebP、尺寸表、登记一次做完。
**文件夹名就是作者名**；分类先留空，不影响作品墙显示。`待加图/` 里的原图不进仓库。

**标题不用改 `photos.ts`**：在照片文件夹里放一个 `标题.txt`，一行一张 `文件名=标题`
（如 `DSC_1234.jpg=世纪大桥日落`）。没有就用清理后的文件名当标题；改完 `标题.txt`
再双击一次 bat，已登记照片的标题也会一起更新。

`src/data/photos.ts` 仍然可以直接编辑：`c` 想填时只能填 `海岸风光` / `城市夜色` /
`民俗人文` / `星空银河` / `航天发射` / `航拍视角`；`a` 决定作品出现在哪张成员卡上，
改完成员页自动更新。

> 注意：**线上作品与成员内容已迁到 D1 数据库**（`/admin` 后台维护，2026-12-13 起）；
> `photos.ts` / `members.ts` 现在是「静态快照 + 离线兜底」，手改 TS 只影响回退内容，不改线上数据库。
> 日常加图/改人请按 `使用说明.md` 第十一节走后台。

## 添加预报机位

机位表是 `src/data/forecast/spots.json`（页面和 `tools/build-cache.mjs` 共用这一份，
不再有两份副本对账的麻烦）。加一行：

```json
{ "n": "机位名", "lat": 20.026, "lon": 110.285, "face": "西", "area": "海口", "prov": "hn" }
```

- `face`：`东` / `东南` / `南` / `西南` / `西` / `西北` / `北` / `山顶`
- `area`：省内的分区（海南：`海口/东岸/西岸/南部/中部`；广东：`广州/深圳/珠海/惠州/珠三角/粤东/粤西/粤北`）
- `prov`：省份 key（`hn` 海南、`gd` 广东……共 34 个），完整清单见 `src/data/forecast/spots.ts` 的 `PROVINCES`

加完跑一次 `node tools/build-cache.mjs` 重新生成数据；加**新省份**还要在
`src/data/forecast/spots.ts` 的 `PROVINCES` 和 `tools/build-cache.mjs` 的 `PROVINCES` 各加一项
（`area` 从机位表自动去重，不需要维护枚举）。

> 经纬度精确到公里级就够：气象格点本身 6–28 km，再精细也不会改变数值。

## 关于授权 / License

- **代码**（HTML / CSS / TypeScript / Vue 组件）采用 **GNU General Public License v2.0**，见 [LICENSE](LICENSE)。
  可以自由使用、修改、再分发；如果你对外发布修改后的版本，源码也需要以 GPL-2.0 开放。
- **照片**（`images/` 全部内容，含 `thumbs/`）、**社团标识与二维码**（`mspa*.png`、`nmspa.png`、`二维码.jpg`）
  **版权归各摄影师与 18N-MSPA 所有，保留所有权利，不在 GPL 范围内**。
  需要转载或商用请联系公众号「北纬18度椰青摄联」。

---

© 北纬18度椰青摄联 18N-MSPA · 海南省海口市
