-- 18N-MSPA 内容库 · 建表语句（标准 SQL）
-- ============================================================
-- 设计纪律（对应 docs/governance/M3-PLAN.md 第 2 章）：
--   1. 只用标准 SQL 语法，不用 SQLite 独有函数 → 将来换 PostgreSQL 基本照抄
--   2. 图片只存 file_key（存储里的路径），不把二进制塞进数据库
--   3. 主键用稳定字符串（p-0001 / s-0001），不用自增 → 迁移不打乱引用
--   4. 时间统一存 ISO 8601 字符串（UTC），避免时区歧义
--
-- 跑法（本地校验）：见 tools/db/local-check.py
-- 上云：D1 控制台 → 数据库 → Console 粘贴执行，或用 wrangler d1 execute

PRAGMA foreign_keys = ON;

-- 摄影师（原 src/data/members.ts）
CREATE TABLE IF NOT EXISTS photographers (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  member_group TEXT NOT NULL DEFAULT 'community',  -- core / community
  titles      TEXT NOT NULL DEFAULT '[]',          -- JSON 数组
  bio         TEXT NOT NULL DEFAULT '',
  avatar_key  TEXT,
  featured    INTEGER NOT NULL DEFAULT 0,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  updated_at  TEXT NOT NULL
);

-- 拍摄机位（原 src/data/forecast/spots.json）
CREATE TABLE IF NOT EXISTS spots (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  lat         REAL NOT NULL,
  lon         REAL NOT NULL,
  face        TEXT NOT NULL,
  area        TEXT NOT NULL,
  prov        TEXT NOT NULL,
  obs_code    TEXT,                                 -- 机场观测点代码（非观测点为空）
  description TEXT NOT NULL DEFAULT '',
  image_key   TEXT,
  featured    INTEGER NOT NULL DEFAULT 0,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  updated_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_spots_prov ON spots(prov);
CREATE INDEX IF NOT EXISTS idx_spots_area ON spots(area);

-- 摄影作品（原 src/data/photos.ts + photo-sizes.ts）
CREATE TABLE IF NOT EXISTS photos (
  id              TEXT PRIMARY KEY,
  file_key        TEXT NOT NULL UNIQUE,             -- 例如 images/xxx.jpg
  title           TEXT NOT NULL DEFAULT '',
  category        TEXT NOT NULL DEFAULT '',         -- 空 = 未分类
  photographer_id TEXT,
  spot_id         TEXT,
  width           INTEGER,
  height          INTEGER,
  featured        INTEGER NOT NULL DEFAULT 0,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  published       INTEGER NOT NULL DEFAULT 1,       -- 0 = 下架（不删数据）
  updated_at      TEXT NOT NULL,
  FOREIGN KEY (photographer_id) REFERENCES photographers(id) ON DELETE SET NULL,
  FOREIGN KEY (spot_id)         REFERENCES spots(id)         ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_photos_category ON photos(category);
CREATE INDEX IF NOT EXISTS idx_photos_photographer ON photos(photographer_id);
CREATE INDEX IF NOT EXISTS idx_photos_published ON photos(published);

-- 站点内容（首页精选、模块开关、可编辑文案）
CREATE TABLE IF NOT EXISTS site_content (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,                         -- JSON
  updated_at TEXT NOT NULL
);

-- 管理员账号（自建登录：只存密码哈希，永不存明文）
CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  role          TEXT NOT NULL DEFAULT 'editor',     -- owner / editor
  password_hash TEXT NOT NULL,                      -- PBKDF2-SHA256
  created_at    TEXT NOT NULL,
  last_login_at TEXT
);

-- 管理操作审计（Brief 6.3：谁、什么时候、改了什么）
CREATE TABLE IF NOT EXISTS audit_log (
  id     TEXT PRIMARY KEY,
  actor  TEXT NOT NULL,
  action TEXT NOT NULL,                             -- create / update / delete
  target TEXT NOT NULL,                             -- photos/xxx
  detail TEXT NOT NULL DEFAULT '{}',                -- JSON，含旧值
  at     TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at);
