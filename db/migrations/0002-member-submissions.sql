-- 迁移 0002：成员自助提交资料 + 管理员审核
-- ============================================================
-- 背景：成员页原来有个「修改成员资料」弹窗，只生成一行代码让管理员手工粘进 members.ts。
-- 现在改成：成员自己在页面上填 → 进审核队列 → 管理员在后台点通过 → 直接进数据库。
--
-- 执行方式：跑一次 `POST /api/admin/migrate`（owner 权限），代码里内置了同样的语句。
-- 这个文件是给人看的版本，两边必须一致（不一致时以 functions/_lib/migrations.ts 为准）。

CREATE TABLE IF NOT EXISTS schema_migrations (
  id         TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS member_submissions (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  member_group    TEXT NOT NULL DEFAULT 'community',   -- core / community
  titles          TEXT NOT NULL DEFAULT '[]',          -- JSON 数组
  bio             TEXT NOT NULL DEFAULT '',
  status          TEXT NOT NULL DEFAULT 'pending',     -- pending / approved / rejected
  note            TEXT NOT NULL DEFAULT '',            -- 管理员备注（驳回原因等）
  photographer_id TEXT,                                -- 通过后落到哪位摄影师（null = 新建）
  ip_hash         TEXT NOT NULL DEFAULT '',            -- 只存哈希，用来限速，不存原始 IP
  submitted_at    TEXT NOT NULL,
  reviewed_at     TEXT,
  reviewed_by     TEXT
);

CREATE INDEX IF NOT EXISTS idx_submissions_status ON member_submissions(status);
CREATE INDEX IF NOT EXISTS idx_submissions_ip ON member_submissions(ip_hash);
