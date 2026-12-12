# M4-PLAN.md · 服务器化预备（Milestone 4）

> **状态**：**预备阶段**（把「搬家要用的东西」先备好，不是现在就搬）
> **日期**：2026-12-13
> **前置**：M3 已完成 —— 内容进了 D1、有 `/admin` 后台、有导出/导入
> **一句话**：现在的网站**跑在 Cloudflare 上**，但**内容不锁在 Cloudflare 里**。
> 哪天要换服务器，按本文第 4 章七步走，**页面代码一行不用改**。

---

## 1. 为什么叫「预备」而不是「服务器化」

主人现在的实际情况：

- 站点免费、跑得稳、访问量小；
- 没有服务器运维经验，也不该为了"看起来专业"去租一台需要每天看着的机器；
- 但**不能把身家性命押在一个平台上** —— 万一哪天要搬，不能是"重写一遍"。

所以 M4 的目标不是"搬家"，而是三件事：

1. **盘清楚**：现在到底有哪些地方依赖 Cloudflare（第 2 章，逐条列）；
2. **留好口子**：真搬的时候，改动集中在一层里，不是散在全站（第 3 章）；
3. **验得了**：搬过去之后怎么确认没搬坏（第 5 章）。

---

## 2. 现在被 Cloudflare 绑住的地方（如实清单）

| # | 依赖 | 具体表现 | 搬走要做什么 | 工作量 |
|---|---|---|---|---|
| 1 | **Pages Functions 的文件路由** | `functions/api/photos.ts` 自动变成 `/api/photos`，这是 Cloudflare 的约定 | 换成显式路由表（已建 `functions/_lib/routes.ts`，见第 3 章） | 半天 |
| 2 | **D1 数据库** | `env.DB.prepare(...)`，SQL 是标准 SQL（已刻意约束） | 换 `pg` 驱动 + 改连接层；SQL 基本照抄（见 2.1） | 1–2 天 |
| 3 | **环境变量/密钥** | `SESSION_SECRET` 存在 Pages 项目设置里 | VPS 写 `.env`，Vercel 写 Environment Variables | 10 分钟 |
| 4 | **静态托管 + 构建** | Pages 跑 `npm run build` 发 `dist/` | 任何静态托管都能接（Nginx / Vercel / 对象存储） | 半天 |
| 5 | **图片存储** | 图片就在仓库 `images/`，跟着构建产物发布 | 换成对象存储（R2/S3/OSS）时，改 `assetUrl()`（见 2.2） | 1 天 |
| 6 | **健康检查里的 `sqlite_master`** | `/api/health` 查表数量用了 SQLite 的系统表 | 换 Postgres 时改成 `information_schema`（一处） | 10 分钟 |

> 除了这 6 条，**没有别的**。评分算法、剖面、预报缓存、页面渲染全部是纯前端，天生不依赖平台。

### 2.1 SQL 为什么基本能照抄

M3 建表时就定了三条纪律（`db/schema.sql` 顶部写着）：

1. 只用标准 SQL：主键是字符串、时间存 ISO 8601 文本、不用自增、不用 SQLite 函数；
2. 写库统一用标准 upsert：`INSERT ... ON CONFLICT(id) DO UPDATE SET ...`（**不是** SQLite 专有的 `INSERT OR REPLACE`）；
3. 关联用外键 + 应用层校验，不依赖数据库特有行为。

换 PostgreSQL 时需要动的只有类型：

| 现在（SQLite/D1） | 换成 PostgreSQL |
|---|---|
| `TEXT` | `TEXT`（不变） |
| `INTEGER`（0/1 当布尔） | `BOOLEAN` 或继续 `SMALLINT`（建议保留 0/1，改动最小） |
| `REAL` | `DOUBLE PRECISION` |
| `TEXT PRIMARY KEY` | `TEXT PRIMARY KEY`（不变） |

### 2.2 图片路径现在的状况（唯一的真缺口）

页面里取图有两种写法，都指向仓库根目录的 `images/`：

- 模板里写死：`src="images/xxx.jpg"`；
- 拼出来：`'images/' + photo.f`。

**好处**：简单、免费、CDN 由 Pages 自带。
**坏处**：换图床时要在几十处改字符串。

**所以 M4 建议加一个 `assetUrl(key)` 收口**（还没做，见第 6 章待办）：
所有取图都走它，将来图床一换，只改这一个函数。
**这一步会碰所有页面**，属于"看着不变、其实动了很多文件"的改动，必须单独一次提交 + 逐页回归
（`node tools/compare-legacy.mjs`），不能和别的事混在一起做。

---

## 3. 已经为搬家准备好的东西

| 东西 | 在哪 | 为什么能减少搬家痛苦 |
|---|---|---|
| **标准 SQL 的库结构** | `db/schema.sql` | 换 Postgres 基本照抄 |
| **整站内容可一键导出** | `GET /api/admin/export` → `node tools/db/backup-remote.mjs` | 搬家时把 JSON 导进新库即可，**内容不用重录** |
| **导入带回滚** | `POST /api/admin/import`（默认预演；replace 前自动留底） | 新库建好后先预演，再真导，导错能退回 |
| **自建登录，不用 Cloudflare Access** | `functions/api/admin/login.ts` + `_lib/auth.ts` | 换平台时登录逻辑跟着代码走，不需要重新配 Zero Trust |
| **取数只有一个出口** | `src/services/apiClient.ts` | 换后端只改 `VITE_API_BASE_URL` 一行 |
| **前端能读活数据也能读静态快照** | `src/services/liveContent.ts` | 新后端没起来时，页面仍是完整旧内容，可以先切流量再迁数据 |
| **路由表（可移植清单）** | `functions/_lib/routes.ts` | 新平台的适配器照着它注册路由，不用猜 Cloudflare 的文件约定 |
| **健康检查** | `GET /api/health` | 搬家后第一件事就是访问它，看数据库通不通 |

---

## 4. 真要搬的时候：七步

以「VPS + PostgreSQL + Nginx」为例（换别家只是第 2 步不同）：

1. **冻结写入**：后台停用（或约定一小时内不改内容）。
2. **导出内容**：`node tools/db/backup-remote.mjs <邮箱> '<密码>'` → `db/backups/export-*.json`。
3. **建新库**：PostgreSQL 里按 `db/schema.sql` 建表（改 2.1 的类型）。
4. **起服务**：`node server/node-server.mjs`（适配器按 `functions/_lib/routes.ts` 注册路由），
   环境变量 `SESSION_SECRET`、`DATABASE_URL` 写进 `.env`。
5. **导数据**：`POST /api/admin/import?mode=merge&confirm=1` 把第 2 步的 JSON 发过去；
   先不带 `confirm` 跑一次预演，看 `willWrite` 的数字对不对。
6. **切流量**：DNS 指到新服务器；静态文件 `dist/` 交给 Nginx。
   前端把 `VITE_API_BASE_URL` 填成新地址（或让 Nginx 反代 `/api` 到 Node，那就什么都不用改）。
7. **验收**：`/api/health` 返回 `dbBound: true`；打开作品集/成员页/首页各看一眼；
   后台登录后改一个标题，前台刷新确认生效；最后看一眼 `audit_log` 有没有记录。

> **可回退**：第 1–6 步都不动 Cloudflare 上的东西。切流量后 24 小时内发现问题，
> 把 DNS 改回来即可，数据以 Cloudflare 那边的旧库为准（新库这期间的改动会丢，所以要冻结写入）。

---

## 5. 搬完怎么确认没搬坏（验收清单）

- [ ] `/api/health` → `dbBound: true`，表数量对得上
- [ ] `/api/photos?limit=500` → 返回件数与 `db/backups/export-*.json` 里的 `meta.counts.photos` 一致
- [ ] `/api/photographers` → 人数一致
- [ ] 作品集页：分类按钮数量、总张数、点开灯箱能翻页
- [ ] 成员页：小组成员/交流群两组人数、成员卡作品墙
- [ ] 首页：精选 9 张、首屏图带不报错
- [ ] 预报页 / 剖面页：**完全不受影响**（它们不读数据库）
- [ ] 后台：登录 → 改一个标题 → 前台刷新看到 → `audit_log` 有记录

---

## 6. 还差的事（按优先级）

| 优先级 | 事 | 为什么 | 风险 |
|---|---|---|---|
| 高 | `assetUrl(key)` 收口所有图片路径 | 换图床的唯一障碍 | 碰所有页面，必须单独提交 + 逐页比对 |
| ~~高~~ ✅ | ~~Node 适配器~~ **已完成**（`server/`） | 没有它，搬服务器要重写函数入口 | 已完成，见第 9 章 |
| 中 | Postgres 版建表脚本 `db/schema.pg.sql` | 让第 3 步变成"直接跑" | 低（照 2.1 翻译） |
| 中 | 图片迁对象存储（R2/S3） | 仓库现在 36 MB，离上限还远，不急 | 要花钱/绑卡，等主人拍板 |
| 低 | 定时备份（把导出文件定期存一份到别处） | 现在备份是手动的 | 低 |
| 低 | 把 `/api/health` 的 `sqlite_master` 改成可切换 | 只影响健康检查 | 极低 |

---

## 7. 三条搬家路线对比（等真要搬时再选）

| 路线 | 月成本 | 工作量 | 优点 | 缺点 |
|---|---|---|---|---|
| **继续用 Cloudflare**（现状） | 0 元 | 0 | 免费、稳、免运维、全球 CDN | 平台绑定；R2/Zero Trust 要绑卡 |
| **VPS + PostgreSQL**（如 1 核 2G 轻量云） | 约 10–30 元 | 3–5 天 | 完全自主，想装什么装什么 | 要自己运维（证书、备份、监控、防攻击） |
| **Vercel/Netlify + 托管 Postgres**（Neon/Supabase） | 0 元起 | 2–3 天 | 免运维，部署体验和 Pages 类似 | 数据库免费额度小；国内访问速度一般 |

**建议**：现在继续用 Cloudflare。等出现下面任一条再搬：
① 访问量涨到 Pages 免费额度不够；② 需要 R2 之外的存储；③ 需要定时任务/长连接等 Pages 做不了的事；
④ 平台政策变化。

> 搬家的成本主要不在"改代码"，在"运维"。没有明确理由之前，**不要为了搬而搬**。

---

## 8. 明确不做

- 不做微服务拆分（现在的体量不需要）；
- 不引入 ORM（标准 SQL 已经够用，多一层学不到东西还多一处出错）；
- 不把预报算法搬到服务端（它是纯计算，放前端反而省服务器）；
- 不为了"服务器化"去买服务器 —— **先有需求，再有服务器**。

---

## 9. 本次（M4 预备）实际落地了什么

| 文件 | 作用 | 验证 |
|---|---|---|
| `docs/governance/M4-PLAN.md`（本文） | 依赖清单 + 七步搬家 + 验收清单 | — |
| `functions/_lib/routes.ts` | 路由表：所有接口的 方法+路径+处理文件，**这是搬家的对照表** | `node tools/db/test-routes.mjs` 校验「路由表 vs 实际文件」一一对应 |
| `tools/db/test-routes.mjs` | 上面那张表的自动校验（新增接口忘了登记会报错） | 见下 |
| `server/build.mjs` | 按路由表把 `functions/api/**` 打成 `server/dist/api.mjs`（一个 Node 能跑的模块） | 生成 13 条接口 |
| `server/node-server.mjs` | Node 版 `/api` 服务（`node:http`，零依赖） | `npm run server` 起在 8787 |
| `server/test-adapter.mjs` | 适配器自测：200 / 404 / 405 / 401 四条链路 | **6 项全过** |
| `src/lib/assets.ts` | 图片地址唯一出口 `assetUrl()`，配 `VITE_ASSET_ORIGIN` 即换图床 | 13 个文件 19 处路径已收口 |

**验证**：`node tools/db/test-routes.mjs` → 13/13 通过；`npm run server:test` → 6 项全过；
`vue-tsc` 0 错误；`npm run build` 通过。

### 9.1 Node 适配器的边界（说清楚，别误会）

它**证明的是「HTTP 层能搬」**，不是「数据层已经能跑」：

- ✅ 路由、方法校验、鉴权链路（401）、JSON 响应、错误处理 —— 都跑通了；
- ❌ **还没有数据库驱动**：`env.DB` 为空，`/api/health` 会如实报 `dbBound:false`，
  读内容的接口返回 503。接 PostgreSQL（或 SQLite）要加一个驱动，属于**新依赖**，需要单独决定。

换句话说：搬家那天，缺的只剩「装一个数据库驱动 + 写 20 行连接代码」，不是「重写后端」。
