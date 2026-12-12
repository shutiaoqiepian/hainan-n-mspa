# CLEANUP_REPORT.md · 清理记录与删除依据

> **里程碑**：Milestone 2 · 代码治理（安全清理）
> **执行日期**：2026-12-13
> **执行范围**：`CODEBASE_AUDIT.md` 里判为 A 类的条目
> **基线**：`4468f1e1`（清理前） → 清理后 4 个提交
> **原则**：每批独立提交、每批跑构建 + 测试，任何一批回归就 revert 那一批

---

## 0. 结果一览

| 指标 | 清理前 | 清理后 | 变化 |
|---|---|---|---|
| `src/` 总行数 | 29,396 | 28,877 | **−519 行** |
| CSS 行数（`src/styles/`） | 8,258 | 约 7,856 | **−402 行** |
| 源码文件数 | 134 | 132 | −2 个组件 |
| 图片 | 422 文件 / 36 MB | 420 文件 / ≈35.9 MB | −120 KB |
| 依赖 | 6 | 6 | 无变化 |
| 测试通过数 | 233 项 + 8,004 组文案 | 233 项 + 8,004 组文案 | **零回归** |

> 行数以 `git diff --stat 4468f1e1..HEAD` 为准：**22 个文件，+9 / −670 行**。

---

## 1. 逐批记录

### 批次 1 · `861bc56e` 删除零引用组件（A-01 / A-02）

| 文件 | 行数 | 依据 |
|---|---|---|
| `src/components/forecast/TimeBar.vue` | 108 | 全仓 0 引用；文件头自述「目前没有被任何页面引用（2026-11-01 全仓 grep 确认）」，真正的状态条在 `DecisionHero.vue` 的 `.dh-status` |
| `src/components/forecast/SpotRow.vue` | 90 | 全仓 0 引用；`SpotTable.vue:93` 已用 `v-for` 内联渲染同样结构 |

**验证**：`vue-tsc` 0 错误 · `npm run build` 通过 · `test-boundaries` 54 / `test-physics` 23 / `test-formula-version` 36 全过。

### 批次 2 · `82bca596` 删除无引用导出（A-06）

审计报告列了 15 个候选。**执行时逐个读了上下文，发现 5 个是有意的钩子，改判 C 类保留**：

| 保留项 | 为什么留 |
|---|---|
| `AREAS`（`spots.ts:104`） | 注释写明「兼容旧导入」 |
| `NAV_LOGIN`（`site.ts:48`） | 注释写明「以后开通时把这一项挪进 NAV_ITEMS」 |
| `currentSession` / `signOut`（`auth/session.ts`） | 登录预留，M3 要接真实认证 |
| `rawCache`（`api.ts:344`） | 注释写明「给离线工具读原始 hourly，线上页面不调用」 |
| `scoreBandOf`（`interpret.ts`） | 注释写明「供别处检查：分数和文案口径别打架」 |

**实际删除 10 个**：
`HERO_IMAGE` · `interpretOneLine` · `clampScore` · `sstAt` · `pointText` · `isPast` · `perfEnabled` · `nextTheme` · `sunAboveHorizon` · `YRangeKm`

连带清理：`interpret.ts` 里因此不再需要的 `SCORE_MAX` / `clamp` 两个 import。

**验证**：`vue-tsc` 0 错误 · build 通过 · `test-boundaries` / `test-physics` / `test-formula-version` / `test-cache-format` / `test-rain` 全过。

### 批次 3 · `3234ac58` 删除无引用 CSS（A-03）

| 文件 | 删除内容 | 删行 |
|---|---|---|
| `src/styles/pages/forecast.css` | `.fcd-*` 整套旧「预报详情表」、`.fc-stamp`、`.fc-list`、`.fc-sharebar*` | −307 |
| `src/styles/layout/hero.css` | 旧首屏 logo 展示区（`.hero-logo-wrap` / `.hero-logo` / `@keyframes logoIn`） | −58 |
| `src/styles/layout/responsive.css` | `.fcd-*` 窄屏修补 | −37 |
| `src/styles/base/motion.css` | `.hero-logo*` 窄屏覆盖 | −3 |
| `src/styles/layout/buttons.css` | `.btn-on-photo` / `:hover` | −20 |
| `src/styles/base/performance.css` | 分组选择器里去掉 `.btn-on-photo` 一支 | 0（改 1 行） |
| `src/styles/base/liquid-motion.css` | `.dh-bar i` | −3 |
| `src/styles/base/theme-modes.css` | 分组选择器里去掉 `.member-card` 一支 | 0（改 1 行） |
| `src/styles/pages/forecast-v2.css` | `.dh-advice` | −6 |

**未动** `index.css` 的 `@import` 顺序（层叠契约）。

**验证**：build 通过 · `vue-tsc` 0 错误 · 7 组测试全过。

### 批次 4 · `3128f8ab` 图片与过期数字（A-04 / A-05 / B-06 / B-07）

| 项 | 处理 |
|---|---|
| `images/hero-1000.jpg`（119 KB） | 删除（旧首屏大图，首屏已改「反向图带」） |
| `images/logo-mark.svg`（1 KB） | 删除（旧导航图形 logo） |
| `tools/make-hero-sizes.ps1` | 宽度档位去掉 `1000`，以后重生成不再产出死图 |
| `src/data/photo-sizes.ts` | 删除 `'hero-900.jpg'` 陈旧记录（文件早已被脚本删除） |
| `使用说明.md` | ✅ **未改**（原本「现在 19 个」是对的）——见下方勘误 |
| `README.md` | 「作品集有 40 张图」→ **82 张** |
| `AGENTS.md` | 「台账 7 条」→ **25 条** |

**验证**：`vue-tsc` 0 错误 · build 通过 · `dist/` 内无 `hero-1000` / `logo-mark` 引用。

---

## 2. 审计报告与执行结果的差异（诚实记录）

| 项 | 审计说 | 实际执行 | 原因 |
|---|---|---|---|
| A-06 死导出 | 15 个 | 删 10 个、留 5 个 | 读代码后发现 5 个注释标明是兼容层 / 未来钩子，按 `AGENTS.md` 第 7 条「不要删看起来没用到、可能是有意兼容层的代码」改判 C |
| A-03 死 CSS | 42 类 / 约 435 行 | 42 类 / 402 行 | 估算按整块计，实际有 2 处是分组选择器只删一支 |

---

## 3. M2-3b：第二梯队 CSS（已执行）

删除 `SpotRow.vue` 之后，一批「被它占用类名」的样式暴露出来。已单独成批处理：

| 文件 | 删除内容 | 块数 | 行数 |
|---|---|---|---|
| `src/styles/pages/forecast.css` | 旧行内单元格整套：`.fc-score` `.fc-main` `.fc-name` `.fc-face` `.fc-meta` `.fc-prof` `.fc-tag` `.fc-level`、`.fc-detail`、`.fc-share`、`.fc-fb`、`.fct-*`（旧时间卡）、`.b-pillar`、`.fc-conflict-flag` | 40 | −235 |

**方法**：写了一个按字符区间删除的脚本，只删「选择器里每一个类都确认无引用」的规则，其余字节原样保留；`@media` 内层递归处理、空了才整块删；`@keyframes` 一律不动。产物花括号平衡校验通过。

**为什么剩下的没删**：`src/lib/theme.ts` 里有一段「玻璃高光」的选择器清单（`.glass,.card,.member,.fc-row,.fc-timebar,.fcd,.fc-pheno,...`），它把一批旧类名当字符串列着。这些类名在 DOM 里已经不存在，但静态扫描无法区分「清单里写着」和「页面真在用」。要精确清理这段需要浏览器里跑一遍真实 DOM，成本高于收益，**保留**。

**剩余未处理**：约 43 个类，分布在 `responsive.css`(14)、`theme-modes.css`(12)、`forecast.css`(7)、`members.css`(6)、`liquid.css`(4)，全是 1 行的主题/窄屏覆盖，无视觉影响。

---

## 3.1 原计划（记录用）

最初预计 58 个类 / 约 300 行。实际执行删了 40 块 / 235 行，差额是因为部分选择器同时包含活类（如 `.fc-row.is-top`）或属于 `@media` 里的混排规则。

**为什么当初没一次做完**：
1. 它们分散在**分组选择器**里（如 `.fc-row, .fc-score { }`），需要逐条拆，误删一个活类就会视觉回归；
2. `.b-*` 是一组"机会徽章"样式，需要确认没有 JS 动态拼类名（静态扫描已确认 `'b-'` 前缀 0 处拼接）；
3. 一次改太多样式不好定位回归。

---

## 4. B 类合并的进展

| 编号 | 内容 | 状态 |
|---|---|---|
| B-01 | `PROFILE_VARS` 三份合一份（`api.ts` / `clouds.ts` / `build-cache.mjs`） | ✅ **已完成**（提交 `1c8b315a`）：新增 `src/data/forecast/profile-vars.json`，实测改后字符串与改前**逐字一致**（44 个变量） |
| B-02 | `diff-scores.mjs` 等级表改为从 `levels.ts` 派生 | ⏳ 待做（需要跑 diff 前后对照） |
| B-03 | `drawQR` 合并 | ⏳ 待做（名片像素敏感，要双版式渲染对照） |
| B-04 | `airmass` 加交叉注释 | ⏳ 待做（纯注释） |
| B-05 | 5 个 `_tmp-*.mjs` 删除 | ❌ **决定不删**：`docs/analysis/thin-cloud-v2-plan.md` 把 `tools/_tmp-exp-scan.mjs` 当作证据来源引用，删了会让引用悬空。它们本来就未入库 |

---

## 5. 过程中的异常（如实记录）

| 情况 | 影响 | 处理 |
|---|---|---|
| 两条并行子代理（CSS 清理、图片/文档）先后被平台 **HTTP 503** 中断 | `docs-assets` 完成约 90%，`css-cleanup` 完成约 70% | 由 lead 逐项核对剩余部分并补齐；`git status` 确认没有半成品残留；所有改动都过了构建与测试 |
| 子代理编辑 `photo-sizes.ts` / `make-hero-sizes.ps1` 时剥掉了 UTF-8 BOM | 可能影响 PowerShell 脚本读中文 | 已确认两文件 BOM 仍在（复检通过） |
| **成员数统计错误（已修正）** | 2026-12-13 01:55：M3 导出脚本读出 `MEMBERS.length = 19`，而我在 M2 用正则数 `{ id:` 得到 14（多行条目漏数），据此把 `使用说明.md` 从 19 改成了 14 —— **这是我引入的错误** | 已还原为 **19**；本次提交 `使用说明.md` 不再包含该改动。教训：成员数这类「数出来的事实」必须用运行时数据（`MEMBERS.length`）而不是正则匹配 |

---

## 6. 回滚方式

每个批次是独立提交，按需单独回退：

```bash
git revert 3128f8ab   # 图片与文档数字
git revert 3234ac58   # CSS
git revert 82bca596   # 死导出
git revert 861bc56e   # 两个组件
```

或者整段回退到清理前：`git reset --hard 4468f1e1`（**会丢弃这 4 个提交，慎用**）。

> 所有删除的文件都能从 `4468f1e1` 取回：
> `git checkout 4468f1e1 -- src/components/forecast/TimeBar.vue` 等。

---

## 7. 结论

- M2 的 A 类目标**全部完成**，无功能回归（233 项单测 + 8,004 组文案自检全绿）。
- 代码量净减 **约 900 行**，删掉 2 个组件、10 个死导出、82 个死 CSS 类、2 张死图。
- 剩余 43 个「疑似死但无法静态判定」的 CSS 类（需浏览器真实 DOM 复核），以及 B-02 / B-03 / B-04 三项合并（都涉及像素或等级口径，需要对照验证）。
- **本地已提交、未推送**（按主人指示：等 M2 全部做完再一起发布）。

**报告结束。**
