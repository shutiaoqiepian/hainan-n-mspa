/**
 * 数据库迁移清单（代码里内置，只能跑这里写死的语句）
 *
 * 为什么不用「上传一个 SQL 文件让它执行」：那等于给线上开一个任意 SQL 口子。
 * 这里每条迁移都是**写死在代码里**的，`/api/admin/migrate` 只负责按顺序执行没跑过的，
 * 执行过的记在 `schema_migrations` 里，重复调用不会重复执行。
 */

export interface Migration {
  id: string
  note: string
  sql: string
}

export const MIGRATIONS: Migration[] = [
  {
    id: '0002-member-submissions',
    note: '成员自助提交资料 + 审核队列（同时建 schema_migrations 本身）',
    sql: `
CREATE TABLE IF NOT EXISTS schema_migrations (
  id         TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS member_submissions (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  member_group    TEXT NOT NULL DEFAULT 'community',
  titles          TEXT NOT NULL DEFAULT '[]',
  bio             TEXT NOT NULL DEFAULT '',
  status          TEXT NOT NULL DEFAULT 'pending',
  note            TEXT NOT NULL DEFAULT '',
  photographer_id TEXT,
  ip_hash         TEXT NOT NULL DEFAULT '',
  submitted_at    TEXT NOT NULL,
  reviewed_at     TEXT,
  reviewed_by     TEXT
);
CREATE INDEX IF NOT EXISTS idx_submissions_status ON member_submissions(status);
CREATE INDEX IF NOT EXISTS idx_submissions_ip ON member_submissions(ip_hash);
`
  }
]
