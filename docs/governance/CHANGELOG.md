# CHANGELOG.md · 本对话的全部改动（工程治理 M1–M4）

> **范围**：从基线 `4468f1e1`（审计起点）到 `74e47048`，共 **34 个提交**（功能与文档提交；本文档自身的提交不计入）。
> 其后到 2026-12-13 另有 5 个提交：`9ac23a53` `5d70d8d1` `45059ce1` `f3ee784c`（首页 2.0 视觉升级）`64833727`（AGENTS §8）；再往后看 `git log`。
> **时间**：2026-12-13
> **怎么用**：想知道「这一轮到底改了什么、怎么回滚、还有哪些没做」就只看这一份；
> 细节在各自的专项文档里（`CODEBASE_AUDIT.md` / `CLEANUP_REPORT.md` / `ARCHITECTURE.md` /
> `M3-PLAN.md` / `M4-PLAN.md`），本文只做**汇总与索引**。

---

## 0. 一句话总结（给人看的版本）

网站从「**所有内容都写死在代码里，改一个字要改代码 + 重新部署**」变成了：

> **内容在数据库里，你在后台点点鼠标就能改，前台刷新就能看到；成员能自己填资料，你审核一下就行。**

同时：删掉了 670 行死代码、把后端接口做成了「换台服务器也能跑」的形状、内容可一键导出备份。

**没有改**：评分算法 `scoreOf()`、云层判据、剖面几何、预报数据、`data/obs` 历史档案 —— 一行都没动。

---

## 1. 四个里程碑的状态

| 里程碑 | 目标 | 结果 |
|---|---|---|
| **M1 代码治理** | 审计 + 删死代码 | ✅ 34 项 A/B/C 分类；删组件 2 个、死导出 10 个、死 CSS 82 个、图片 2 张（−670 行） |
| **M2 数据架构** | 统一取数入口 | ✅ `src/services/`（5 个 service + apiClient）；`PROFILE_VARS` 三份合一 |
| **M3 动态内容管理** | 数据库 + 后台 | ✅ 四期全上线：建库灌数 → 前台读活数据 → 后台增删改 → 导出导入；另加成员自助提交+审核 |
| **M4 服务器化预备** | 随时能搬 | 🚧 依赖清单、七步搬家、路由表、标准 SQL、图片路径收口、Node 适配器——**已完成**；缺 Postgres 脚本与数据库驱动 |

---

## 2. 线上现状（截至 2026-12-13 04:00）

| 项 | 值 |
|---|---|
| 站点 | https://hainan-n-mspa.pages.dev（Cloudflare Pages，账号 `Tjl15008098715@outlook.com`） |
| 后台 | https://hainan-n-mspa.pages.dev/admin（自建登录，`/api/admin/login`） |
| 管理员 | `shutiaoqiepian@mspa.local`（owner；密码 2026-12-13 已更换，只在交付时口述） |
| 数据库 | Cloudflare D1 `mspa-content`，ID `eb745a25-ba63-4335-b085-52d903ae2000`，绑定名 `DB` |
| 表 | 7 张业务表（photographers / spots / photos / site_content / users / audit_log / member_submissions）+ `schema_migrations` + Cloudflare 自带 `_cf_KV` |
| 数据 | 摄影师 **19** / 机位 **224** / 作品 **82** / 管理员 1 |
| 环境变量 | `SESSION_SECRET`（登录 Cookie 签名；当前值是弱口令，**待换**） |
| 健康检查 | `GET /api/health` → `dbBound:true` |

---

## 3. 提交清单（34 个）

### 3.1 M1 代码资产审计（7 个）

| 提交 | 内容 |
|---|---|
| `574b8330` | 审计报告 `CODEBASE_AUDIT.md`（A/B/C 分类，基线 4468f1e1） |
| `861bc56e` | 删零引用组件 `TimeBar` / `SpotRow`（A-01/A-02） |
| `82bca596` | 删 10 个无引用导出（A-06） |
| `3234ac58` | 删 42 个无引用 CSS 类（A-03） |
| `3128f8ab` | 删 2 张无引用图片 + 更正过期数字（A-04/A-05/B-06/B-07） |
| `81b6308f` | 清理报告 `CLEANUP_REPORT.md` |
| `472361a1` | 第二梯队 40 块失效 CSS 规则（M2-3b，−235 行） |

### 3.2 M2 数据架构（4 个）

| 提交 | 内容 |
|---|---|
| `1c8b315a` | `PROFILE_VARS` 三份合并为 `src/data/forecast/profile-vars.json`（M2-5/B-01） |
| `bfe283e7` | 记录 M2-3b 与合并结果 |
| `58f5c684` | **统一数据访问层 `src/services/`**（apiClient + photo/photographer/spot/forecast service） |
| `2e55cac7` | M3 方案设计 `M3-PLAN.md`（仅设计） |

### 3.3 M3 动态内容管理（18 个）

| 提交 | 内容 |
|---|---|
| `1bdb8e2b` | Cloudflare 实际开通结果（D1 已建；R2/Access 需绑卡）+ 替代方案 |
| `3ea37ee0` | `db/schema.sql` 建表 + `db/seed.json` 导出 + 本地 SQLite 校验全过 |
| `60028661` | 只读接口 `/api/health`、`/api/photos` + 自建登录骨架（PBKDF2 + HMAC Cookie） |
| `3f28738d` | **临时**初始化接口（建表+灌数+建管理员），用完即删 |
| `721a4590` | 修：D1 `exec()` 按行切语句 → 改成逐条 `prepare().run()` |
| `ccc778e6` | 初始化接口回报表清单（排查 tables 计数） |
| `5c106835` | **删除临时初始化接口**（线上 404） |
| `3de9ae7c` | M3-1 上线记录（真实 D1 ID / 绑定 / 实测 / 账号） |
| `d6546fbd` | 后台增删改接口（作品/摄影师）+ 服务端权限守卫 + 审计日志 |
| `2a8a06b4` | `/admin` 页面（登录 / 改作品 / 改摄影师）+ 退出接口 |
| `77fd7325` | 记录后台接口与页面（含设计取舍、PowerShell 中文踩坑） |
| `b0b892c1` | **M3-2 前台读活数据**（`liveContent.ts`：先静态快照、再换接口数据，失败静默回退） |
| `92b4efcb` | M3-2 记录 + 使用说明「在后台改内容」 |
| `9401828a` | **M3-4 导出/导入**（默认预演；覆盖前自动留底）+ `backup-remote.mjs` |
| `d8aa4d91` | 写库改标准 upsert（`ON CONFLICT`），去掉 `IFNULL`/`INSERT OR REPLACE` |
| `6bb9db21` | **M4 预备**：`M4-PLAN.md` + 可移植路由表 `routes.ts` + 校验脚本 |
| `1978476b` | **图片路径收口 `assetUrl()`**（13 文件 19 处）+ 修后台缩略图多拼一层 |
| `e46c4f23` | **Node 适配器**（`server/`）+ 自助改密码接口与界面 |

### 3.4 收尾与补口（5 个）

| 提交 | 内容 |
|---|---|
| `2f8e3703` | 使用说明补「备份」一节 |
| `e9f7e01e` | 后台补「新增作品 / 新增摄影师」；成员页撤掉静态时代的「生成代码」弹窗（删 `MemberEditModal.vue`） |
| `bba403c9` | M3 验收补口记录 |
| `6f0dab45` | **成员自助提交资料 + 后台审核**（迁移 0002 + 公开提交接口 + 审核标签页 + 提交弹窗） |
| `74e47048` | 成员自助填写与审核的使用说明 + M3 记录 0.8 |

> **回滚方式**：任何一条都可以 `git revert <hash>` 单独回滚，互不依赖。
> 数据类改动（建表、灌数）回滚代码不会删数据，删数据要单独做。

---

## 4. 新增的东西（文件级清单）

### 4.1 后端（Cloudflare Pages Functions，18 条接口）

| 文件 | 接口 | 权限 |
|---|---|---|
| `functions/api/health.ts` | `GET /api/health` | 公开 |
| `functions/api/photos.ts` | `GET /api/photos` | 公开 |
| `functions/api/photographers.ts` | `GET /api/photographers` | 公开 |
| `functions/api/member-submissions.ts` | `POST /api/member-submissions` | 公开（蜜罐+限速） |
| `functions/api/admin/login.ts` | `POST /api/admin/login` | 公开（限速） |
| `functions/api/admin/logout.ts` | `POST /api/admin/logout` | 公开 |
| `functions/api/admin/session.ts` | `GET /api/admin/session` | 登录 |
| `functions/api/admin/password.ts` | `POST /api/admin/password` | 登录 |
| `functions/api/admin/photos.ts` | `GET/POST /api/admin/photos` | 登录 |
| `functions/api/admin/photos/[id].ts` | `PATCH/PUT/DELETE` | 登录（真删需 owner） |
| `functions/api/admin/photographers.ts` | `GET/POST` | 登录 |
| `functions/api/admin/photographers/[id].ts` | `PATCH/PUT/DELETE` | 登录（删除需 owner） |
| `functions/api/admin/submissions.ts` | `GET /api/admin/submissions` | 登录 |
| `functions/api/admin/submissions/[id].ts` | `POST`（通过/驳回） | 登录 |
| `functions/api/admin/export.ts` | `GET /api/admin/export` | 登录（不含密码） |
| `functions/api/admin/import.ts` | `POST /api/admin/import` | 登录（replace 需 owner） |
| `functions/api/admin/migrate.ts` | `GET/POST /api/admin/migrate` | **owner**（SQL 写死在代码里） |

> 完整清单（方法/路径/鉴权/说明）以 `functions/_lib/routes.ts` 为准，
> `node tools/db/test-routes.mjs` 会校验「文件 ↔ 路由表」一一对应。

### 4.2 工具与脚本

| 文件 | 用途 |
|---|---|
| `tools/db/export-content.mjs` | 从 TS/JSON 常量导出 `db/seed.json` |
| `tools/db/local-check.py` | 本地 SQLite 建表灌数 + 完整性检查 |
| `tools/db/make-admin.mjs` | 生成管理员密码哈希（明文不入库） |
| `tools/db/backup-remote.mjs` | 线上内容整份导出到 `db/backups/`（不进仓库） |
| `tools/db/test-routes.mjs` | 路由表与实际文件一致性校验 |
| `server/build.mjs` / `node-server.mjs` / `test-adapter.mjs` | Node 适配器：打包、起服务、自测 |

### 4.3 前端

| 文件 | 说明 |
|---|---|
| `src/services/apiClient.ts` | 统一取数客户端（超时/重试/错误/基址） |
| `src/services/liveContent.ts` | 活数据：静态快照 → 接口数据，失败静默回退 |
| `src/lib/assets.ts` | 图片地址唯一出口 `assetUrl()`（配 `VITE_ASSET_ORIGIN` 即换图床） |
| `src/pages/AdminPage.vue` | 后台：登录 / 作品 / 摄影师 / 待审核 / 改密码 |
| `src/components/members/MemberSubmitModal.vue` | 成员自助填写弹窗 |
| `src/shells/admin.html` + `src/entries/admin.ts` | 第 10 个页面入口 |

### 4.4 删除的东西

| 删掉 | 原因 |
|---|---|
| `TimeBar.vue` / `SpotRow.vue` | 零引用组件 |
| 10 个无引用导出、82 个死 CSS 类 | 审计 A 类 |
| `hero-1000.jpg` / `logo-mark.svg` | 无引用 |
| `src/components/members/MemberEditModal.vue` | 静态时代产物（只生成可粘贴的代码，已有后台后必须撤） |

---

## 5. 数据库

| 表 | 内容 | 数据量 |
|---|---|---|
| `photographers` | 摄影师（名字/分组/头衔/简介/头像/排序） | 19 |
| `spots` | 机位（经纬度/朝向/分区/省/观测点） | 224 |
| `photos` | 作品（文件名/标题/分类/作者/尺寸/上下架） | 82 |
| `site_content` | 站点文案（key-value JSON） | 0（预留） |
| `users` | 管理员（只存 PBKDF2 哈希） | 1 |
| `audit_log` | 操作审计（谁/何时/改了什么/旧值） | 随操作增长 |
| `member_submissions` | 成员自助提交（pending/approved/rejected） | 0（测试数据已清） |
| `schema_migrations` | 迁移执行记录 | 1 |

**建表与迁移**：`db/schema.sql`（初始）+ `db/migrations/0002-member-submissions.sql`；
迁移通过 `POST /api/admin/migrate` 执行（**SQL 写死在 `functions/_lib/migrations.ts`，接口不接受任何 SQL 入参**）。

---

## 6. 怎么复验（接手第一件事）

```bash
# 1. 本地质量门（改任何东西之前之后都跑）
node node_modules/vue-tsc/bin/vue-tsc.js --noEmit
npm run build
node tools/test-boundaries.mjs        # 54 项
node tools/test-physics.mjs           # 23 项
node tools/test-formula-version.mjs   # 36 项
node tools/test/text-lint.mjs         # 7680 组文案
node tools/db/test-routes.mjs         # 路由表 ↔ 文件一一对应（以脚本输出为准）
npm run server:test                   # Node 适配器 6 项

# 2. 线上体检
curl https://hainan-n-mspa.pages.dev/api/health
# 期望：{"dbBound":true,"tables":...}

# 3. 内容备份（养成习惯：大改之前跑一次）
node tools/db/backup-remote.mjs <管理员邮箱> '<密码>'
```

---

## 7. 已知缺口（如实列出，别以为漏了）

| 缺口 | 原因 | 补法 |
|---|---|---|
| **图片上传** | 图床 R2 要绑付款方式才能开通；主人决定先不做 | 绑卡后用 `assetUrl` + 上传接口，改动集中在一处 |
| **`/admin` 页面 HTML 是公开的** | 没有 Cloudflare Access（同样要绑卡） | 页面里只有登录框，**数据与写操作全部服务端鉴权**；要真挡住需 Access 或自定义中间件 |
| **`SESSION_SECRET` 是弱口令** | 当时 Cloudflare 控制台环境变量弹窗点不动 | 控制台可用后换成一串随机值（改完旧 Cookie 全失效，重新登录即可） |
| **Postgres 建表脚本** | M4 预备未做 | 按 `M4-PLAN.md` 2.1 的类型对照翻译 `db/schema.sql` |
| **Node 版没有数据库驱动** | 加驱动 = 新依赖，需主人拍板 | 装 `pg`（或 `better-sqlite3`）后写 20 行连接适配器 |
| **43 个疑似死 CSS 类 + B-02/03/04 合并** | 需浏览器真实 DOM 复核，删错会掉样式 | 见 `CLEANUP_REPORT.md` 第 170 行 |
| **`login.html` 预留页** | 与后台登录是两套 | 等主人决定是否合并 |

---

## 8. 踩坑与教训（下次少走弯路）

| 坑 | 现象 | 结论 |
|---|---|---|
| **PowerShell 写 JSON 会把中文变 `?`** | `Invoke-WebRequest` 发中文 body，数据库里存成 `????`（把「浦江夜色」写坏过，已修正） | **带中文的写请求一律用 Node `fetch`**，不要用 PowerShell |
| **D1 的 `exec()` 按行切语句** | 多行 `CREATE TABLE` 报 `incomplete input` | 自己按分号切，逐条 `prepare().run()` |
| **Cloudflare 控制台的 OAuth/令牌页白屏** | 无法创建 API Token、无法再用页面加环境变量 | 改用「由函数代跑一次性任务」的路子（用完即删） |
| **D1 控制台粘不了 120 KB 脚本** | 建表灌数没法手工做 | 同上：临时接口 + 幂等写入 |
| **子代理两次 HTTP 503** | 并行清理任务中断 | 关键收尾由主代理接手；以后拆任务要留可恢复点 |
| **`file_key` 已含 `images/` 前缀** | 后台缩略图拼成 `/images/images/...` 全裂 | 统一走 `assetUrl(file_key)`，不要再手工拼前缀 |

---

## 9. 相关文档索引

| 文档 | 什么时候看 |
|---|---|
| [`CODEBASE_AUDIT.md`](CODEBASE_AUDIT.md) | 要删任何代码前**必读**（哪些"看着像死代码"其实是活的） |
| [`CLEANUP_REPORT.md`](CLEANUP_REPORT.md) | 想知道删了什么、怎么回滚、还剩什么 |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | 要接后端 / 加接口 / 改数据来源前；含 4 个环境变量与 `VITE_` 安全红线 |
| [`M3-PLAN.md`](M3-PLAN.md) | 后台、接口、数据库、迁移、踩坑的详细记录 |
| [`M4-PLAN.md`](M4-PLAN.md) | 搬家（换服务器/换数据库）的依赖清单、七步流程、验收清单 |
| [`../README.md`](../README.md) | 全部文档的三层索引 |
