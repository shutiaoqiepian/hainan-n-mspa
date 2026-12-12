# CODEBASE_AUDIT.md · 代码资产审计报告

> **里程碑**：Milestone 1 · 代码治理（审计阶段）
> **审计日期**：2026-12-13
> **审计基线**：`main` @ `4468f1e1`
> **执行**：DSH agent（lead），按主人 2026-12-13 的《代码治理、动态内容管理与服务器化架构预备工程》执行
> **性质**：**只读审计**。本次未修改任何业务代码、未删除任何文件、未提交任何改动。
>
> ⚠️ 审计期间发现另一个来源在 2026-12-13 00:24 提交了 `4468f1e1`（xsec CI 修复，仅改 `tools/xsec/build_cross.py` 与 3 个 workflow，不涉及 `src/`）。
> 本报告所有数字均以该提交的工作树为准。

---

## 0. 一页结论

| 结论 | 内容 |
|---|---|
| **1. 项目没有大块死代码** | 全仓 98 个 `.ts/.vue`、26 个 CSS、82 个 tools 脚本，真正「零引用」的文件只有 **4 个**，可删代码合计约 **700 行（约占 src 的 2.4%）** |
| **2. 静态分析会骗人，已有 4 处实证** | `shadow.ts`、`candidates/continuous.ts`、`baseLitFactor`、`canvasFactor` 在 `src/` 内全是零引用，但都被 `tools/*.mjs` 通过 esbuild+alias 动态引用。**直接删就会弄坏 A/B 校验链路** |
| **3. 真正的技术债是结构，不是行数** | ① 内容写死在 TS 里（82 作品 / 14 成员 / 224 机位 / 70 天象）② CSS 分五层叠加（8,258 行）③ tools 脚本复制粘贴 ④ 组件直接连数据源——后三条正好对应 Milestone 2/3/4 |
| **4. 回归基线全绿** | 类型检查 0 错误、构建成功、12 组测试全过（见第 6 章），可以放心作为改动基准 |
| **5. 没有发现安全风险** | `.env` 只有 `VITE_SITE_ORIGIN` 一个键，无密钥；前端无管理入口；无 `localStorage` 存凭据的代码 |

---

## 1. 审计方法（对应 Brief 2.2 的七道检查）

| # | Brief 要求的检查 | 本次怎么做的 | 结果 |
|---|---|---|---|
| 1 | 全项目引用搜索 | 自建脚本解析全部 `import` / `export from` / 动态 `import()`，双向建图（98 个文件、无解析失败） | 见 §3.1 |
| 2 | 动态引用检查 | 额外扫 `import(` 与字符串拼接路径（如 `'images/thumbs-400-webp/' + name`） | 抓到 1 类误判（图片目录） |
| 3 | 路由注册检查 | 读 `vite.config.ts` 的 `PAGES`/`rollupOptions.input` 与 `src/entries/*` | 9 页全部有入口，无孤立页 |
| 4 | 样式引用检查 | 提取 537 个 CSS 类，与全部模板/脚本字符串比对（含 `is-` 动态类前缀） | 42 类无使用 |
| 5 | 数据依赖检查 | 图片与 `photos.ts`/`photo-sizes.ts` 双向核对；JSON 缓存与 `spots.json` 对齐 | 图片 2 个孤儿、1 条陈旧尺寸记录 |
| 6 | 构建依赖检查 | `vue-tsc --noEmit`（含 `--noUnusedLocals` 专项跑一遍）+ `npm run build` | 0 错误、构建通过 |
| 7 | 功能影响分析 | 每个 A/B 类条目都写了「谁在用它 / 删了会怎样 / 怎么验证」 | 见第 4 章逐条 |

**工具辅助但不依赖**：`--noUnusedLocals` 全量跑出 16 条未使用局部变量；但「未使用导出」这类它查不出（`export` 一律视为已用），所以补了自建脚本。

---

## 2. 项目资产清单

### 2.1 源码与页面

| 类别 | 位置 | 数量 | 规模 | 处理原则 |
|---|---|---|---|---|
| 页面组件 | `src/pages/` | 9 | 2,914 行 | **核心业务** |
| 公共组件 | `src/components/` | 31 | 5,042 行 | 正常使用 |
| HTML 外壳 | `src/shells/` | 9 | —（HTML） | **核心**（改 head/SEO 只改这里） |
| 入口 | `src/entries/` | 9 | 49 行 | **核心**（与 9 个 URL 一一对应） |
| 应用骨架 | `src/app/` | 2 | 79 行 | 核心 |
| 组合式函数 | `src/composables/` | 5 | 327 行 | 正常使用 |
| 数据（内容） | `src/data/` | 8 | 1,897 行 | **核心内容数据** |
| 库（业务逻辑） | `src/lib/` | 32 | **8,625 行** | **核心**（评分 / 剖面 / 名片 / 登录预留） |
| 样式 | `src/styles/` | 26 | **8,284 行** | 正常使用（有 435 行死规则） |
| 第三方 | `src/vendor/qrcode.ts` | 1 | 2,301 行 | **不动**（MIT，`@ts-nocheck`） |
| **src 合计** | | **134 文件**（98 代码 + 26 CSS + 9 HTML + 1 其它） | **约 2.95 万行** | |

### 2.2 内容数据（Milestone 3 的改造对象）

| 内容 | 现在存在哪 | 条目数 | 增删方式 |
|---|---|---|---|
| 摄影作品 | `src/data/photos.ts` | **82** | 拖 bat → 脚本改 TS → 重新构建 |
| 摄影师 | `src/data/members.ts` | **14** | 手改 TS |
| 拍摄机位 | `src/data/forecast/spots.json` | **224**（34 省级单元） | 手改 JSON + 重跑 `build-cache.mjs` |
| 天象词库 | `src/data/forecast/phenomena.ts` | **70** | 手改 TS（1,236 行） |
| 站点文案 | `src/data/site.ts` | 64 行 | 手改 TS |
| 预报缓存 | `data/forecast/*.json` | 34 文件 / 7.1 MB | **CI 生成，只读** |
| 剖面缓存 | `data/cross/` | 462 文件 / 10 MB | **CI 生成，只读** |
| 历史快照 | `data/obs/` | 1,473 文件 / 27 MB | **只增不改** |

> **关键事实**：以上 5 类内容全部编译进前端产物。改一个机位名、加一张作品，都要走「改代码 → 构建 → 部署」。这就是 Milestone 3 要解决的根因，不是代码"脏"。

### 2.3 工具与部署

| 类别 | 数量 | 说明 |
|---|---|---|
| `tools/` 根目录脚本 | 56 | 测试 / 数据管线 / 回归 / 图片处理 |
| `tools/xsec/` | 12 | 剖面数据管线（Python 为主） |
| `tools/obs/` | 10 | METAR / 卫星 / 剖面验证采集 |
| `tools/litgeo` `test` `shared` `wechat` | 4 | 各 1 个 |
| GitHub Actions | 3 | `forecast-cache`（8 次/天）、`metar-obs`、`xsec-cache` |
| 图片 | 94 顶层 + 4×82 缩略图 = 422 文件 / 36 MB | |
| 文档 | 48 篇 Markdown | `docs/README.md` 三层索引 |

### 2.4 依赖（`package.json`）

| 依赖 | 类型 | 使用情况 |
|---|---|---|
| `vue` ^3.5.13 | 生产 | ✅ 全站唯一运行时依赖 |
| `vite` ^7.0.0 | 开发 | ✅ 构建 |
| `@vitejs/plugin-vue` ^6.0.0 | 开发 | ✅ |
| `typescript` ~5.9.2 | 开发 | ✅ |
| `vue-tsc` ^3.0.0 | 开发 | ✅ |
| `@types/node` ^26.6.5 | 开发 | ✅（`vite.config.ts` / `tools/*.ts`） |

**结论：0 个未使用依赖、0 个重复依赖、无版本冲突。** 依赖层非常干净，不需要动。

---

## 3. 关键发现

### 3.1 真正零引用的文件（4 个，其中 2 个是"假死"）

| 文件 | 行数 | src 内引用 | tools 内引用 | 判定 |
|---|---|---|---|---|
| `src/components/forecast/TimeBar.vue` | 108 | 0 | 0 | **真死** |
| `src/components/forecast/SpotRow.vue` | 90 | 0 | 0 | **真死** |
| `src/lib/forecast/shadow.ts` | 205 | 0 | ✅ `score-shadow.mjs` 经 esbuild 别名引入 | **活** |
| `src/lib/forecast/candidates/continuous.ts` | 208 | 0 | ✅ `compare-candidates.mjs` 引用 | **活** |
| `src/env.d.ts` | 2 | 0 | 0 | 类型声明，正常 |

### 3.2 死导出（15 个，全仓无任何引用）

| 文件 | 行 | 导出名 |
|---|---|---|
| `src/data/forecast/spots.ts` | 104 | `AREAS` |
| `src/data/photos.ts` | 128 | `HERO_IMAGE` |
| `src/data/site.ts` | 48 | `NAV_LOGIN` |
| `src/lib/auth/session.ts` | 49 / 61 | `currentSession` / `signOut` |
| `src/lib/forecast/api.ts` | 344 | `rawCache` |
| `src/lib/forecast/interpret.ts` | 321 / 352 / 356 | `interpretOneLine` / `scoreBandOf` / `clampScore` |
| `src/lib/forecast/sst.ts` | 97 | `sstAt` |
| `src/lib/forecast/time.ts` | 49 / 111 | `pointText` / `isPast` |
| `src/lib/perf.ts` | 34 | `perfEnabled` |
| `src/lib/theme.ts` | 63 | `nextTheme` |
| `src/lib/xsec/sun.ts` | 76 | `sunAboveHorizon` |
| `src/lib/xsec/model.ts` | — | `YRangeKm`（类型） |

> **注意反向证据**：`baseLitFactor`、`canvasFactor`、`scoreOfContinuous`、`scoreOfStep` 同样在 `src/` 内零引用，但被 `tools/` 使用 **7 / 3 / 4 / 4 次**。它们不在上表里，**不许删**。

### 3.3 死 CSS（42 类 / 约 435 行）

| 文件 | 总行数 | 可整块删 | 主要残留 |
|---|---|---|---|
| `src/styles/pages/forecast.css` | 1,317 | **约 366 行 / 60 块** | 整套 `.fcd-*`（旧"预报详情表"）、`.fc-stamp`、`.fc-list` |
| `src/styles/layout/hero.css` | 473 | 约 42 行 / 4 块 | `.hero-logo*`（旧首屏 logo 区） |
| `src/styles/layout/responsive.css` | 212 | 约 20 行 / 8 块 | `.fcd-*` 窄屏修补、`.hero-brand` |
| `src/styles/base/motion.css` | 146 | 约 7 行 | `.hero-brand` / `.hero-logo*` 动画 |
| `src/styles/layout/buttons.css` | 73 | 1 块 | `.btn-on-photo` |
| `src/styles/base/liquid-motion.css` | 315 | 1 块 | `.dh-bar` |
| `src/styles/base/theme-modes.css` | 369 | 1 块 | `.member-card`（真实类名是 `.member`） |
| `src/styles/pages/forecast-v2.css` | 1,581 | 1 块 | `.dh-advice` |

**为什么敢说这些是死的**：
1. 模板里没有任何字符串包含这些类名；
2. 动态拼接的类名只有一种模式 `'is-' + state`（`CloudProfile` / `FogCard` / `Phenomena` / `TipsCards`），**不覆盖上述任何一类**；
3. `git log -S "fcd-head"` 显示它随 `01d72d8d`（预报页升级）引入，新表格上线后旧 DOM 被替换，CSS 未同步删。

**为什么它们一直没被发现**：CSS 没有类型检查，构建不报错，只影响体积和后续维护。

### 3.4 死静态资源（2 个）

| 文件 | 体积 | 情况 |
|---|---|---|
| `images/hero-1000.jpg` | 119 KB | 旧首屏大图；2026-12 首屏改成"反向图带"后再无引用；`photo-sizes.ts` 里也没有它 |
| `images/logo-mark.svg` | 1 KB | 旧导航 logo，现用文字标识 |

**反向发现（数据不一致，不是死代码）**：`src/data/photo-sizes.ts:49` 仍登记 `'hero-900.jpg'`，但该文件已被 `tools/make-hero-sizes.ps1` 删除。不会报错，但属陈旧记录。

### 3.5 重复实现（6 组）

| # | 重复内容 | 位置 | 严重度 | 建议 |
|---|---|---|---|---|
| 1 | `PROFILE_VARS` 变量清单 | `src/lib/forecast/api.ts:492` 与 `tools/build-cache.mjs:54` 各一份 | **高**（加变量忘改一边 → 缓存与实时请求静默退化，文档第 10.2 章记过） | 抽成共享 JSON，两边读同一份 |
| 2 | `airmass()` 大气质量公式 | `src/lib/forecast/scoring.ts:63` 与 `src/lib/xsec/light.ts:102` | 中 | **建议不合并**（`scoring.ts` 是红线文件），只在两处加交叉注释 |
| 3 | `drawQR()` 二维码绘制 | `src/lib/card/canvas.ts` 与 `src/lib/card/forecast-card.ts` | 中 | 抽 `lib/card/qr.ts`，两张名片共用 |
| 4 | 等级表 `[[92,'世纪大烧'],…]` | `tools/diff-scores.mjs:11` 手抄一份 | 中（文档第 39.5 章明确要求"只写 levels.ts 一份"） | 改为从 `levels.ts` 派生 |
| 5 | `parseCsv` / `truthOf` / `nearestMetar` | `check-accuracy.mjs` + 5 个 `_tmp-*.mjs` 各复制一遍 | 低（`_tmp` 未入库） | 一次性脚本直接删，不再维护 |
| 6 | 成员卡类名双轨 | `.member`（真实）与 `.member-card`（残留） | 低 | 随 §3.3 一并删 |

> **说明**：`.eyebrow` `.card` `.btn` 等 130 个类在多个 CSS 文件里重复出现，这是**设计使然**（`theme-modes` / `material` / `performance` 三层刻意覆盖），**不算重复实现，不要合并**。

### 3.6 其它静态检查结果（全部通过）

| 检查 | 结果 |
|---|---|
| 未使用的 `@keyframes` | **0**（15 个动画全部有引用） |
| 无效 import | **0**（类型检查零错误） |
| 死分支 / 常量条件 | 未发现（4 处 `TODO` 命中均为 `tools/todo.mjs` 路径误匹配） |
| 未使用依赖 | **0** |
| 未使用局部变量 | **16 处**（`--noUnusedLocals` 扫出，多数是解构占位与历史参数，见附录 B） |
| 图片缺失（代码引用但磁盘没有） | **0** |

### 3.7 工作区卫生（不入库，但仍影响接手）

| 项 | 情况 | 建议 |
|---|---|---|
| `tools/_tmp-*.mjs` | 5 个历史一次性扫描脚本（`clear-sky` / `scan-lowcloud` / `threshold` / `exp-scan` 等），`gitignore` 已挡，**不在仓库里** | 直接删，或移到 `_归档/` |
| 根目录 `file` | 0 字节，**git 跟踪** | 删除需一次提交，等主人点头（交接文档第 45 章已登记） |
| `%SystemDrive%` | 工作区根会自动长回来的空目录 | 见到就删 |
| `.workbuddy/` | 另一个 AI 的工作目录，未跟踪 | **不要动，不要提交** |

---

## 4. A / B / C 分类清单

### 4.1 A 类：确认可安全删除（7 项）

> 每项都按 Brief 要求列全 7 个字段。**本轮不删，等主人批准后进 Milestone 2。**

#### A-01 `src/components/forecast/TimeBar.vue`

| 字段 | 内容 |
|---|---|
| 主要职责 | 旧版顶部时间条（预报对象 / 数据时间 / 完整度） |
| 引用情况 | 全仓 0 处引用（含模板、脚本、文档示例） |
| 动态引用 | 无（无异步 import、无 `defineAsyncComponent`） |
| 配置/部署使用 | 否 |
| 删除风险 | **极低**。文件头自述：「这个组件目前没有被任何页面引用（2026-11-01 全仓 grep 确认）……真正的状态条在 `DecisionHero.vue` 的 `.dh-status` 里」 |
| 建议处理 | 删除。**但原注释写明"删代码需要人工点头"，故列为待批** |
| 验证方式 | `npm run build` + 打开 `/forecast` 看顶部状态条仍在 |

#### A-02 `src/components/forecast/SpotRow.vue`

| 字段 | 内容 |
|---|---|
| 主要职责 | 旧版"一个机位一行"（对应旧 `render()` 生成的 `.fc-row`） |
| 引用情况 | 全仓 0 处引用 |
| 动态引用 | 无 |
| 配置/部署使用 | 否 |
| 删除风险 | **极低**。`SpotTable.vue:93` 已用 `v-for="(r, i) in visible"` 内联渲染同样结构 |
| 建议处理 | 删除 |
| 验证方式 | `/forecast` 排行表逐行对照截图（桌面 + 360 窄屏） |

#### A-03 CSS 死规则（42 类 / 约 435 行）

| 字段 | 内容 |
|---|---|
| 主要职责 | 已被替换的旧 DOM 的样式（预报详情表 `.fcd-*`、旧首屏 logo、成员卡旧类名等） |
| 引用情况 | 模板/脚本字符串中 0 命中；动态类只有 `is-*` 前缀，不含这些 |
| 动态引用 | 无 |
| 配置/部署使用 | 否（`index.css` 的 `@import` 顺序保持不变，只删文件内规则） |
| 删除风险 | **低–中**：纯样式删除不会报错，但漏删/误删会造成视觉回归，必须逐页截图比对 |
| 建议处理 | 分 4 小批删：`forecast.css` → `responsive.css` → `hero.css`+`motion.css` → 其余 1 块级 |
| 验证方式 | `npm run build`；`tools/compare-legacy.mjs`（7 页逐像素）；`/forecast` 展开"详情"面板前后对比 |

#### A-04 `images/hero-1000.jpg`（119 KB）

| 字段 | 内容 |
|---|---|
| 主要职责 | 旧首屏背景图（1000px 档） |
| 引用情况 | 全仓 0 处引用（`src/shells/index.html` 的 preload 已指向新首屏图） |
| 动态引用 | 无 |
| 配置/部署使用 | 否 |
| 删除风险 | **低**。若首屏要回退到"单张大图"方案则需重生成（`tools/make-hero-sizes.ps1` 可重建） |
| 建议处理 | 删除，并同步把 `make-hero-sizes.ps1` 的宽度列表里去掉 1000 |
| 验证方式 | 首页首屏正常、无 404（Network 面板） |

#### A-05 `images/logo-mark.svg`（1 KB）

| 字段 | 内容 |
|---|---|
| 主要职责 | 旧导航栏图形 logo |
| 引用情况 | 0 处 |
| 动态引用 | 无 |
| 配置/部署使用 | 否 |
| 删除风险 | 极低 |
| 建议处理 | 删除 |
| 验证方式 | 全部 9 页导航栏正常 |

#### A-06 15 个死导出（见 §3.2）

| 字段 | 内容 |
|---|---|
| 主要职责 | 历史遗留的工具函数 / 常量 |
| 引用情况 | 全仓 0 处（已排除 tools 目录） |
| 动态引用 | 无 |
| 配置/部署使用 | 否 |
| 删除风险 | **低**，但 `interpret.ts` 的 3 个与 `api.ts` 的 `rawCache` 属评分链路文件，改前必须重跑 4 组测试 |
| 建议处理 | 分批删：先 `data/*`、`perf/theme`（无关痛痒），再 `lib/forecast/*` |
| 验证方式 | `vue-tsc` + 4 组必跑测试 + `npm run build` |

#### A-07 `tools/_tmp-*.mjs` 5 个（未入库）

| 字段 | 内容 |
|---|---|
| 主要职责 | 一次性参数扫描实验 |
| 引用情况 | 仅互相引用 |
| 动态引用 | 无 |
| 配置/部署使用 | 否 |
| 删除风险 | **无**（`gitignore` 已挡，删了不影响仓库与线上） |
| 建议处理 | 删除 |
| 验证方式 | 无需 |

**A 类合计**：约 **-700 行代码**（-2.4%）、**-120 KB 图片**、**-435 行 CSS**。

### 4.2 B 类：可以合并或重构（8 项，不含已并入 A-03 的 CSS）

| # | 项 | 现在的问题 | 建议 | 风险 | 归属里程碑 |
|---|---|---|---|---|---|
| B-01 | `PROFILE_VARS` 双份 | 加变量漏改一边 → 静默退化 | 抽 `src/data/forecast/profile-vars.json`，`api.ts` 与 `build-cache.mjs` 同读 | 中（涉及缓存格式） | M2 |
| B-02 | `diff-scores.mjs` 等级表 | 手抄第 7 份等级表 | 从 `levels.ts` import | 低 | M2 |
| B-03 | `drawQR` 双份 | 两张名片各画一套 | 抽 `lib/card/qr.ts` | 中（名片像素敏感） | M2 |
| B-04 | `airmass` 双份 | 同名不同常数来源 | **不合并**，只加"另一处在哪"的注释 | 低 | M2 |
| B-05 | `_tmp` 脚本重复的 CSV/真值函数 | 5 份复制 | 随 A-07 一起删 | 无 | M2 |
| B-06 | `hero-900.jpg` 陈旧尺寸条目 | 文件不存在但仍有记录 | 删该条目 | 低 | M2 |
| B-07 | 文档里的过期数字 | `使用说明.md` 写"19 个成员"（实际 14）、`AGENTS.md` 写"台账 7 条"（实际 25） | 就地更正（操作手册类文档） | 无 | M1 收尾 |
| B-08 | 成员卡类名双轨 | `.member` vs `.member-card` | 随 A-03 删残留 | 低 | M2 |

### 4.3 C 类：暂时不能确定，保留（11 项）

| # | 项 | 为什么保留 |
|---|---|---|
| C-01 | `src/lib/forecast/shadow.ts` | `src` 内零引用，但 `tools/score-shadow.mjs` 通过 esbuild 别名引用；属"只评估不展示"的实验链 |
| C-02 | `src/lib/forecast/candidates/continuous.ts` | 同上，且台账 `pchip-continuous` 明确"等 A 级样本" |
| C-03 | `baseLitFactor` / `canvasFactor` | 页面未接，但 `tools/test-baselit.mjs`、`ab-midcloud.mjs` 在用；P2-3 审计项在等数据 |
| C-04 | `src/lib/auth/*` | 登录预留，`login.html` 在用，未来 M3 要接真实认证 |
| C-05 | `data/obs/`（1,473 文件 / 27 MB） | **只增不改**的历史档案，删了不可复算 |
| C-06 | `src/vendor/qrcode.ts`（2,301 行） | 第三方 MIT，`@ts-nocheck`，重写没有收益 |
| C-07 | `docs/` 48 篇 | 文档资产，过时的按规矩移 `archive/`，不删 |
| C-08 | 根目录 `file`（0 字节，git 跟踪） | 删除要走一次提交，第 45 章已登记"等主人点头" |
| C-09 | `%SystemDrive%` | 会自动长回来，不是项目数据 |
| C-10 | 4 处「挂起决定」注释（`api.ts` / `clouds.ts` / `midcloud.ts`） | 故意的补丁位，等 A 级数据 |
| C-11 | `src/env.d.ts` | 类型声明文件，零引用是正常的 |

---

## 5. 明确排除：本次与后续清理都不碰

| 项 | 理由 |
|---|---|
| `scoreOf()` / `scoreOfAt()` / `ScoreOpts` | 评分核心，按 `ALGORITHM-COLLAB.md` 红线 1 走版本化流程 |
| `src/data/forecast/levels.ts` 六档阈值 | 改 = 全站档位翻转 |
| `midcloud.ts` / `baselit.ts` 的常数 | 每个都是实测反推，改动必须跑 `ab-midcloud` / `test-baselit` |
| `data/forecast/*.json`、`data/cross/*` | CI 生成物，手改会被下次覆盖 |
| `data/obs/*` | 只增不改 |
| 9 个 URL 与 `?p=` / `?a=` / `?obs=` 查询参数 | 分享链接兼容性 |
| `vite.config.ts` 的 `PAGES` 与 `transformAssetUrls:false` | 多页入口与图片缓存头契约 |
| `src/styles/index.css` 的 `@import` 顺序 | 层叠优先级，改顺序 = 视觉回归 |
| 根目录 `*.html` 与 `assets/` | 构建中间产物，不进 Git |
| Cloudflare Pages 构建配置 | 线上发布链路 |

---

## 6. 回归基线（Milestone 2 的对照基准）

**记录时间**：2026-12-13 01:00 前后 · **基线提交**：`4468f1e1`

| 检查 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `node node_modules/vue-tsc/bin/vue-tsc.js --noEmit` | ✅ **0 错误** |
| 生产构建 | `npm run build` | ✅ 成功（3.2 s，dist 950 个文件 / 51.1 MB） |
| 边界与六档 | `node tools/test-boundaries.mjs` | ✅ 54 项全过 |
| 物理 | `node tools/test-physics.mjs` | ✅ 23 项全过 |
| 公式版本契约 | `node tools/test-formula-version.mjs` | ✅ 36/36 |
| 缓存格式 | `node tools/test-cache-format.mjs` | ✅ 通过 |
| 缓存逐字节 | `node tools/verify-cache-diff.mjs` | ✅ 34 省 / 1,698 行，读写一致 |
| 降水字段 | `node tools/test-rain.mjs` | ✅ 19/19 |
| 影子分数 | `node tools/test-shadow.mjs` | ✅ 14/14 |
| 云底照亮 | `node tools/test-baselit.mjs` | ✅ 40/40 |
| 中云画布 | `node tools/test-midcloud.mjs` | ✅ 47/47 |
| 文案穷举 | `node tools/test/text-lint.mjs` | ✅ 7,680 + 324 组合全过 |

**合计 233 项单测 + 8,004 组文案自检，全绿。**

> 复现提醒：本机 `node_modules` 是精简安装（32 个顶层包），但 `vite` / `vue-tsc` / `esbuild` 齐全，上述命令均可直接跑。`dist/` 已于本次审计时重新生成（第 45 章清理后原本不存在）。

---

## 7. 建议的 Milestone 2 执行顺序

> 原则：**先做零语义风险、能立刻验证的**，再做碰业务的。

| 批次 | 内容 | 涉及 A/B 项 | 预计改动 | 风险 | 验收 |
|---|---|---|---|---|---|
| **M2-1** | 删 2 个孤儿组件 | A-01、A-02 | -198 行 | 极低 | build + `/forecast` 截图 |
| **M2-2** | 删 15 个死导出 | A-06 | 约 -60 行 | 低 | vue-tsc + 4 组测试 |
| **M2-3** | 删死 CSS（分 4 小批） | A-03 | 约 -435 行 | 低–中 | `compare-legacy` 7 页 + 窄屏扫描 |
| **M2-4** | 删 2 张死图 + 陈旧尺寸条目 | A-04、A-05、B-06 | -120 KB | 低 | 首屏 + 导航 404 检查 |
| **M2-5** | 抽 `PROFILE_VARS` 共享源 | B-01 | 小 | 中 | `test-cache-format` + `verify-cache-diff` |
| **M2-6** | `diff-scores` 等级表改派生、`drawQR` 合并、注释补全 | B-02、B-03、B-04 | 小 | 中 | 名片渲染对照 + `diff-scores` 输出不变 |
| **M2-7** | 更正过期文档数字 | B-07 | 小 | 无 | 人工核对 |

> **每批独立提交**，提交信息写「改了哪个 A/B 编号 + 验证结果」，符合主人 Brief 2.3 的分支要求。

---

## 8. 需要主人拍板的 5 个问题

| # | 问题 | 我的建议 |
|---|---|---|
| 1 | `TimeBar.vue` 原注释写"删代码需要人工点头"，**现在点头吗？** | 建议点头，它已被 `DecisionHero` 完全取代 |
| 2 | `hero-1000.jpg` / `logo-mark.svg` 是否要留作备用？ | 建议删；`make-hero-sizes.ps1` 可随时重生成 |
| 3 | `diff-scores.mjs` 的等级表改成从 `levels.ts` 派生，同意吗？ | 同意；但 `test-boundaries.mjs` 的期望表**保持硬编码**（否则测不出错） |
| 4 | 5 个 `_tmp-*.mjs` 直接删掉？ | 建议删，它们不在仓库里 |
| 5 | M2 从哪批开始？ | 建议 **M2-1 + M2-2 先合并成一个小 PR**，一天内能看到结果 |

---

## 附录 A · 审计脚本

本次临时脚本（**未入库**，`tools/_tmp-*.mjs` 已被 `.gitignore` 挡住）：

| 脚本 | 做什么 |
|---|---|
| `_tmp-audit-imports.mjs` | 全量 import 图 + 零引用文件 + 死导出 |
| `_tmp-audit-css.mjs` | CSS 类使用率 + 图片双向核对 |
| `_tmp-audit-css2.mjs` | 跨文件重复选择器 + 两套 forecast 样式重叠 |
| `_tmp-audit-css3.mjs` | 逐 CSS 文件死规则比例 |
| `_tmp-audit-css4.mjs` | 可整块删除的 CSS 行数估算 |
| `_tmp-audit-img.mjs` | 图片孤儿 + 同名函数（重复实现线索） |
| `_tmp-audit-kf.mjs` | `@keyframes` 使用率 |
| `_tmp-audit-refs.mjs` | 引用数 ≤1 的文件（近似孤儿） |

> 是否把其中可复用的部分转成正式工具（如 `tools/audit-dead-css.mjs`），等 M2 结束后再定。

## 附录 B · 16 处未使用局部变量（`--noUnusedLocals` 原始输出）

```
src/components/forecast/SpotPanel.vue(3,1)          'CloudProfile' 未使用（import）
src/components/members/MemberEditModal.vue(3,39)    'Member' 未使用（import）
src/components/xsec/CrossSectionChart.vue(17,58)    'liquidShare' 未使用
src/components/xsec/CrossSectionChart.vue(69,7)     'fieldIdx' 未使用
src/components/xsec/CrossSectionChart.vue(89,26)    'si' 未使用
src/components/xsec/CrossSectionChart.vue(251,7)    'BAND_CLOUD' 未使用
src/components/xsec/CrossSectionChart.vue(252,7)    'BAND_THICK' 未使用
src/components/xsec/CrossSectionChart.vue(818,9)    'pal' 未使用
src/components/xsec/CrossSectionChart.vue(819,9)    'iw' 未使用
src/lib/card/canvas.ts(577,3)                       'H' 未使用
src/lib/card/forecast-card.ts(223,73)               'p' 未使用
src/lib/forecast/api.ts(18,39)                      'Detail' 类型未使用
src/lib/forecast/interpret.ts(277,10)               'stripPrefix' 未使用
src/lib/xsec/sun.ts(60,9)                           'len' 未使用
src/pages/ForecastPage.vue(86,7)                    'others' 未使用
src/pages/HomePage.vue(29,7)                        'BAND_TILT' 未使用
```

> 这些**不影响运行**（`tsconfig` 里 `noUnusedLocals: false` 是刻意关的）。建议并入 M2-2 一并清理，但 `CrossSectionChart.vue` 的 7 处集中在一处，需确认是否为"预留参数"。

---

**报告结束。**
本报告只描述审计所见，不代表已执行清理；所有删除动作都留到 Milestone 2 并逐批验收。
