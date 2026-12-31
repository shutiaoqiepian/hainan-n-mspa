/**
 * 接口路由表（可移植清单，M4 服务器化预备）
 * ============================================================
 * 为什么要有这张表：Cloudflare Pages 靠「文件名就是路径」自动路由，
 * 这是平台约定，别的地方没有。将来搬到 Node / 别的平台时，
 * 适配器就照这张表把 URL 映射到处理函数 —— 不用去猜文件放哪。
 *
 * 纪律：**新增接口必须在这里登记**，否则 `node tools/db/test-routes.mjs` 会报错。
 * 这不是装饰：漏登记的接口在搬家当天会 404，而且很难查。
 */

export interface ApiRoute {
  /** 路径，动态段用 :id 表示 */
  path: string
  /** 支持的方法 */
  methods: Array<'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'>
  /** 处理文件（相对仓库根目录） */
  module: string
  /** 是否需要登录 */
  auth: 'none' | 'admin' | 'owner'
  /** 一句话说明 */
  note: string
}

export const API_ROUTES: ApiRoute[] = [
  { path: '/api/health', methods: ['GET'], module: 'functions/api/health.ts', auth: 'none', note: '体检：Functions 是否在跑、D1 是否绑定' },
  { path: '/api/metar', methods: ['GET'], module: 'functions/api/metar.ts', auth: 'none', note: '机场 METAR 报文只读代理（绕开上游 CORS，供雾卡参考）' },
  { path: '/api/photos', methods: ['GET'], module: 'functions/api/photos.ts', auth: 'none', note: '公开作品列表（只给已上架）' },
  { path: '/api/photographers', methods: ['GET'], module: 'functions/api/photographers.ts', auth: 'none', note: '公开摄影师名录' },
  { path: '/api/member-submissions', methods: ['POST'], module: 'functions/api/member-submissions.ts', auth: 'none', note: '成员自助提交资料（进审核队列，蜜罐+限速）' },
  { path: '/api/admin/login', methods: ['POST'], module: 'functions/api/admin/login.ts', auth: 'none', note: '登录，发签名 Cookie' },
  { path: '/api/admin/logout', methods: ['POST'], module: 'functions/api/admin/logout.ts', auth: 'none', note: '退出，清 Cookie' },
  { path: '/api/admin/session', methods: ['GET'], module: 'functions/api/admin/session.ts', auth: 'admin', note: '当前登录的是谁' },
  { path: '/api/admin/photos', methods: ['GET', 'POST'], module: 'functions/api/admin/photos.ts', auth: 'admin', note: '作品列表（含下架）/ 新增' },
  { path: '/api/admin/photos/:id', methods: ['PATCH', 'PUT', 'DELETE'], module: 'functions/api/admin/photos/[id].ts', auth: 'admin', note: '改一件作品 / 下架（purge 需 owner）' },
  { path: '/api/admin/photographers', methods: ['GET', 'POST'], module: 'functions/api/admin/photographers.ts', auth: 'admin', note: '摄影师列表 / 新增' },
  { path: '/api/admin/photographers/:id', methods: ['PATCH', 'PUT', 'DELETE'], module: 'functions/api/admin/photographers/[id].ts', auth: 'admin', note: '改一位摄影师 / 删除（需 owner）' },
  { path: '/api/admin/export', methods: ['GET'], module: 'functions/api/admin/export.ts', auth: 'admin', note: '导出全部内容（不含密码）' },
  { path: '/api/admin/import', methods: ['POST'], module: 'functions/api/admin/import.ts', auth: 'admin', note: '导入（默认预演；replace 需 owner + confirm）' },
  { path: '/api/admin/password', methods: ['POST'], module: 'functions/api/admin/password.ts', auth: 'admin', note: '改自己的密码（要验当前密码）' },
  { path: '/api/admin/submissions', methods: ['GET'], module: 'functions/api/admin/submissions.ts', auth: 'admin', note: '成员提交的审核队列' },
  { path: '/api/admin/submissions/:id', methods: ['POST'], module: 'functions/api/admin/submissions/[id].ts', auth: 'admin', note: '通过 / 驳回一条成员提交' },
  { path: '/api/admin/migrate', methods: ['GET', 'POST'], module: 'functions/api/admin/migrate.ts', auth: 'owner', note: '执行内置数据库迁移（SQL 写死在代码里）' }
]
