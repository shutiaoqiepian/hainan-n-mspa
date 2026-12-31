# ARCHITECTURE.md · 当前架构与目标架构

> **里程碑**：Milestone 2 · 数据架构整理
> **日期**：2026-12-13（上午）
> **状态**：数据访问层**已建立并接入第一页**；后端与数据库**尚未建立**（Milestone 3/4）。

> ⚠️ **过时提示（2027-01-01）**：本文写于 2026-12-13 上午，**当天稍后 M3 已上线**——D1 数据库 + Pages Functions（现 18 条路由）
> + `/admin` 后台 + 成员自助提交，`MemberEditModal.vue` 也已删除。**现状看 [`CHANGELOG.md`](CHANGELOG.md) §1–§2 与 [`M3-PLAN.md`](M3-PLAN.md)**。
> 本文仍有效的部分：为什么要有 `src/services/` 这一层、「内容 vs 程序」分界线、四个环境变量与 `VITE_` 安全红线。

---

## 1. 现在是什么（一句话）

**纯静态多页站点**：9 个 HTML 入口，Vue 3 每个页面独立挂载，无服务端、无数据库、无登录。
数据全部是**构建时打进产物**的 TypeScript / JSON 常量，外加每天 8 次由 GitHub Actions
生成的预报缓存文件。

```
浏览器
  ├─ index.html / about.html / gallery.html / forecast.html / members.html
  │  join.html / login.html / cross.html / 404.html      （9 个独立入口）
  │        ↓ 各自挂载一个 Vue 应用
  └─ src/pages/*.vue
           ↓ 现在：直接 import 常量
     src/data/{photos,members,site}.ts
     src/data/forecast/{spots.json,levels.ts,models.ts,phenomena.ts}
           ↓ 预报页另外取缓存
     data/forecast/<省>.json  ←（CI 每天 8 次生成，8 次/天 × 34 省）
```

**痛点**：加一张作品、改一个机位，都要改 TS → 重新构建 → 重新部署。
这是 Milestone 3 要解决的；Milestone 2 先把「取数入口」收拢，否则接后台时要改几十个组件。

---

## 2. 目标架构（最终形态）

```
浏览器（Vue 3，仍是多页）
   │  只通过 src/services/* 取数
   ▼
src/services/apiClient.ts  ← 唯一出口，负责超时/重试/错误/基址切换
   │  HTTP
   ▼
服务端（Node + TypeScript，REST）        ← Milestone 4 才建
   │
   ├── PostgreSQL（结构化的摄影师/作品/机位/用户/权限）
   ├── 对象存储（原图与缩略图：R2 / S3 兼容）
   └── 管理后台 /admin（鉴权 + 审计）      ← Milestone 3
```

**分界线**（这条最重要）：

| 属于「内容」，将来可后台编辑 | 属于「程序」，只能改代码 |
|---|---|
| 摄影作品、摄影师资料、机位、首页精选、站点文案 | 评分算法 `scoreOf()`、云层判据、剖面几何、路由、样式 |

内容可以变成数据库里的一行；算法不行 —— 它是有历史标定、必须版本化的代码。

---

## 3. 这次（M2）实际落地了什么

| 文件 | 作用 | 状态 |
|---|---|---|
| `src/services/apiClient.ts` | 统一取数客户端：基址解析、9 秒超时、按源重试、`ApiError` 统一错误 | ✅ 已建 |
| `src/services/photoService.ts` | 作品 / 分类 / 按作者取作品 / 尺寸 | ✅ 已建 |
| `src/services/photographerService.ts` | 成员列表 / 按 id 取 / 分组名 | ✅ 已建 |
| `src/services/spotService.ts` | 机位 / 省份 / 分区 / 省名 | ✅ 已建 |
| `src/services/forecastService.ts` | 预报缓存路径与读取（不碰评分） | ✅ 已建 |
| `src/types/domain.ts` | 业务模型的统一出口 + `ContentMetadata` 占位 | ✅ 已建 |
| `src/lib/net/static-json.ts` | 旧路径，改为 re-export（兼容旧 import 与文档引用） | ✅ 已降级为壳 |
| `.env` | 新增 `VITE_API_BASE_URL`（留空 = 同源） | ✅ 已加 |
| `src/pages/GalleryPage.vue` | **第一个改用 service 的页面**（作品集） | ✅ 已迁移 |

**取证**：`vue-tsc` 0 错误、`npm run build` 通过；GalleryPage 的取数逻辑与原来逐字等价
（都是同一份 `PHOTOS` 常量，只是绕了一层函数），所以作品集表现不变。

### 3.1 为什么先做「壳」而不是直接改所有页面

- 直接改 20 多个组件，一次改太多，出问题无法定位；
- 现在每个 service 都是**薄封装**（把已有常量/函数换个出口），行为零变化，风险最低；
- 等 M3 真正接后台时，只需要把 service 内部从「读常量」改成「打接口」，
  页面一行不动 —— 这正是这一层的价值。

---

## 4. 还没迁移的地方（如实列出）

仍然直接 `import` 数据文件的页面/组件（M3 时逐页替换）：

| 文件 | 直接引用 |
|---|---|
| `src/pages/HomePage.vue` | `PHOTOS` `CATEGORIES` `MEMBERS` |
| `src/pages/MembersPage.vue` | `PHOTOS` `MEMBERS` |
| `src/components/members/MemberCard.vue` | `worksOf` |
| `src/components/members/MemberEditModal.vue` | `MEMBERS` |
| `src/lib/card/canvas.ts` | `worksOf`（名片绘制） |
| `src/lib/forecast/api.ts` | 已用 `fetchStaticJson`（会自动走到新客户端） |

> `MemberEditModal` 是「生成一行代码复制给管理员」的工具，属于过渡方案；
> M3 有后台后它会被替换，不需要迁移。

---

## 5. 环境变量（三个开关）

| 变量 | 作用 | 现在 | 将来 |
|---|---|---|---|
| `VITE_SITE_ORIGIN` | 站点域名，HTML 里的 canonical / og:url / sitemap 用它 | 已填线上域名 | 换域名只改这一行 |
| `VITE_DATA_ORIGIN` | 数据文件独立地址 | 空 | 填 R2 / 独立仓库域名，数据更新不再触发整站构建 |
| `VITE_API_BASE_URL` | 后台服务地址 | 空（同源） | 填 `https://api.xxx`，全站请求自动切换 |
| `VITE_ASSET_ORIGIN` | 图片独立地址（CDN / 对象存储） | 空（图片随站点发布） | 填图床域名，全站图片自动换源（取图统一走 `src/lib/assets.ts` 的 `assetUrl()`） |

### 5.1 安全红线（写进代码注释，也写在这里）

`VITE_` 前缀的变量**会被打进前端产物，任何人都能读到**。

- ✅ 可以放：公开域名、公开开关
- ❌ 绝不能放：数据库密码、API Secret、JWT 私钥、管理员密钥、任何凭据

这些只能放**服务端环境变量**（Cloudflare 的 Secret / VPS 的 `.env`，不入库）。

---

## 6. 下一里程碑要回答的一个问题

**内容最终存在哪里？** 三个候选（M3 开工前需主人拍板）：

| 方案 | 成本 | 优点 | 缺点 |
|---|---|---|---|
| Cloudflare D1 + R2 | 免费额度内 | 与现部署同平台、不用买服务器 | 平台锁定，将来搬服务器要重写数据访问 |
| 独立 VPS + PostgreSQL | 约每月几十元 | 完全自主、可随意迁移 | 要维护服务器、备份、证书 |
| 先不接数据库 | 0 | 零风险 | 内容还得改代码，等于不做 M3 |

> 这层选择只影响**服务端实现**，不影响已经建好的前端数据访问层 —— 三个方案共用同一套 `services/`。

---

**结论**：Milestone 2 的「接口边界 + 数据模型」已经就位，前端不再各页各写取数逻辑；
真正接后台（M3）时，改动集中在一层 service 里。
