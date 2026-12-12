<script setup lang="ts">
/**
 * 内容管理后台（M3-3 第一版）
 * ------------------------------------------------------------
 * 只做三件事：登录、改作品信息、改摄影师信息。
 * 图片上传还没做（图床要绑卡），所以这里编辑的是「已有图片的文件名」，
 * 不是上传新的图片文件 —— 这一点在页面上也写清楚了，不装作有。
 *
 * 所有权限判断都在服务端（functions/api/admin/*），这里藏按钮只是顺手。
 */
import { computed, onMounted, ref } from 'vue'
import { assetUrl } from '@/lib/assets'

interface AUser {
  id: string
  email: string
  role: string
}

interface AdminPhoto {
  id: string
  file_key: string
  title: string
  category: string
  photographer_id: string | null
  author: string
  featured: number
  sort_order: number
  published: number
  updated_at: string
}

interface AdminPhotographer {
  id: string
  name: string
  member_group: string
  titles: string
  bio: string
  featured: number
}

interface PhotoDraft {
  title: string
  category: string
  photographerId: string
  featured: boolean
  sortOrder: number
}

const user = ref<AUser | null>(null)
const checking = ref(true)

const email = ref('')
const password = ref('')
const loggingIn = ref(false)
const loginError = ref('')

const tab = ref<'photos' | 'photographers' | 'review'>('photos')
const photos = ref<AdminPhoto[]>([])
const photographers = ref<AdminPhotographer[]>([])
interface AdminSubmission {
  id: string
  name: string
  member_group: string
  titles: string
  bio: string
  status: string
  submitted_at: string
}
const submissions = ref<AdminSubmission[]>([])
const loading = ref(false)
const query = ref('')
const status = ref('')
const drafts = ref<Record<string, PhotoDraft>>({})
const savingId = ref('')

const categories = ['城市夜色', '自然风光', '航拍视角', '民俗人文', '星空银河', '航天发射']

/* ---------- 新增作品 / 新增摄影师（M3 验收补口） ---------- */
const newPhotoOpen = ref(false)
const newPhoto = ref({ fileName: '', title: '', category: '', photographerId: '', featured: false })
const newMemberOpen = ref(false)
const newMember = ref({ name: '', group: 'community', titles: '' })

async function createPhoto(): Promise<void> {
  const name = newPhoto.value.fileName.trim().replace(/^images\//, '')
  if (!name) {
    status.value = '请先填图片文件名'
    return
  }
  savingId.value = 'new-photo'
  status.value = ''
  try {
    const res = await api<{ id: string }>('/admin/photos', {
      method: 'POST',
      body: JSON.stringify({
        fileKey: 'images/' + name,
        title: newPhoto.value.title,
        category: newPhoto.value.category,
        photographerId: newPhoto.value.photographerId || null,
        featured: newPhoto.value.featured
      })
    })
    status.value = `已登记新作品《${newPhoto.value.title || name}》（${res.id}）`
    newPhoto.value = { fileName: '', title: '', category: '', photographerId: '', featured: false }
    await loadAll()
  } catch (e) {
    status.value = e instanceof Error ? e.message : '登记失败'
  } finally {
    savingId.value = ''
  }
}

async function createMember(): Promise<void> {
  const name = newMember.value.name.trim()
  if (!name) {
    status.value = '请先填名字'
    return
  }
  savingId.value = 'new-member'
  status.value = ''
  try {
    await api('/admin/photographers', {
      method: 'POST',
      body: JSON.stringify({
        name,
        memberGroup: newMember.value.group,
        titles: newMember.value.titles.split(/[、,，]/).map((s) => s.trim()).filter(Boolean)
      })
    })
    status.value = `已添加摄影师「${name}」`
    newMember.value = { name: '', group: 'community', titles: '' }
    await loadAll()
  } catch (e) {
    status.value = e instanceof Error ? e.message : '添加失败'
  } finally {
    savingId.value = ''
  }
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch('/api' + path, {
    credentials: 'same-origin',
    headers: init.body ? { 'content-type': 'application/json' } : undefined,
    ...init
  })
  const text = await res.text()
  let payload: unknown = null
  try {
    payload = text ? JSON.parse(text) : null
  } catch {
    payload = null
  }
  if (res.status === 401) {
    user.value = null
    throw new Error('登录已过期，请重新登录')
  }
  if (!res.ok) {
    const err = (payload as { error?: { message?: string } } | null)?.error
    throw new Error(err?.message || 'HTTP ' + res.status)
  }
  const data = (payload as { data?: unknown } | null)?.data
  return data as T
}

async function checkSession(): Promise<void> {
  try {
    const data = await api<{ user: AUser }>('/admin/session')
    user.value = data.user
  } catch {
    user.value = null
  } finally {
    checking.value = false
  }
}

async function doLogin(): Promise<void> {
  if (loggingIn.value) return
  loggingIn.value = true
  loginError.value = ''
  try {
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: email.value.trim(), password: password.value })
    })
    const payload = await res.json().catch(() => null)
    if (!res.ok) {
      const err = (payload as { error?: { message?: string } } | null)?.error
      throw new Error(err?.message || '登录失败')
    }
    password.value = ''
    const data = (payload as { data?: { id: string; email: string; role: string } } | null)?.data
    if (data) user.value = { id: data.id, email: data.email, role: data.role }
    await loadAll()
  } catch (e) {
    loginError.value = e instanceof Error ? e.message : '登录失败'
  } finally {
    loggingIn.value = false
  }
}

async function doLogout(): Promise<void> {
  try {
    await fetch('/api/admin/logout', { method: 'POST', credentials: 'same-origin' })
  } catch {
    /* 退出失败也让本地回到登录界面 */
  }
  user.value = null
  photos.value = []
  photographers.value = []
}

function toDraft(photo: AdminPhoto): PhotoDraft {
  return {
    title: photo.title,
    category: photo.category,
    photographerId: photo.photographer_id || '',
    featured: photo.featured === 1,
    sortOrder: photo.sort_order
  }
}

async function loadAll(): Promise<void> {
  if (!user.value) return
  loading.value = true
  status.value = ''
  try {
    const [photoRes, memberRes, subRes] = await Promise.all([
      api<{ items: AdminPhoto[] }>('/admin/photos'),
      api<{ items: AdminPhotographer[] }>('/admin/photographers'),
      api<{ items: AdminSubmission[] }>('/admin/submissions?status=pending')
    ])
    photos.value = photoRes.items
    photographers.value = memberRes.items
    submissions.value = subRes.items
    const next: Record<string, PhotoDraft> = {}
    for (const photo of photoRes.items) next[photo.id] = toDraft(photo)
    drafts.value = next
  } catch (e) {
    status.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
}

const visiblePhotos = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return photos.value
  return photos.value.filter((p) =>
    (p.title + ' ' + p.file_key + ' ' + p.author + ' ' + p.category).toLowerCase().includes(q)
  )
})

function isDirty(photo: AdminPhoto): boolean {
  const d = drafts.value[photo.id]
  if (!d) return false
  const base = toDraft(photo)
  return (
    d.title !== base.title ||
    d.category !== base.category ||
    d.photographerId !== base.photographerId ||
    d.featured !== base.featured ||
    d.sortOrder !== base.sortOrder
  )
}

async function savePhoto(photo: AdminPhoto): Promise<void> {
  const draft = drafts.value[photo.id]
  if (!draft) return
  savingId.value = photo.id
  status.value = ''
  try {
    await api('/admin/photos/' + encodeURIComponent(photo.id), {
      method: 'PATCH',
      body: JSON.stringify({
        title: draft.title,
        category: draft.category,
        photographerId: draft.photographerId || null,
        featured: draft.featured,
        sortOrder: Number(draft.sortOrder) || 0
      })
    })
    status.value = `已保存《${draft.title || photo.file_key}》`
    await loadAll()
  } catch (e) {
    status.value = e instanceof Error ? e.message : '保存失败'
  } finally {
    savingId.value = ''
  }
}

async function togglePublished(photo: AdminPhoto): Promise<void> {
  savingId.value = photo.id
  status.value = ''
  try {
    if (photo.published === 1) {
      await api('/admin/photos/' + encodeURIComponent(photo.id), { method: 'DELETE' })
      status.value = `已下架《${photo.title || photo.file_key}》（数据还在，可随时上架）`
    } else {
      await api('/admin/photos/' + encodeURIComponent(photo.id), {
        method: 'PATCH',
        body: JSON.stringify({ published: true })
      })
      status.value = `已重新上架《${photo.title || photo.file_key}》`
    }
    await loadAll()
  } catch (e) {
    status.value = e instanceof Error ? e.message : '操作失败'
  } finally {
    savingId.value = ''
  }
}

const memberDrafts = ref<Record<string, { name: string; group: string; titles: string; bio: string }>>({})

/* ---------- 审核成员提交 ---------- */
async function review(id: string, action: 'approve' | 'reject'): Promise<void> {
  let note = ''
  if (action === 'reject') {
    const input = window.prompt('驳回原因（会记在记录里，可留空）：', '')
    if (input === null) return
    note = input
  }
  savingId.value = id
  status.value = ''
  try {
    const res = await api<{ status: string; photographerId?: string; updated?: boolean }>(
      '/admin/submissions/' + encodeURIComponent(id),
      { method: 'POST', body: JSON.stringify({ action, note }) }
    )
    status.value =
      action === 'approve'
        ? `已通过：${res.updated ? '更新了已有成员资料' : '新建了一位成员'}（${res.photographerId}）`
        : '已驳回'
    await loadAll()
  } catch (e) {
    status.value = e instanceof Error ? e.message : '操作失败'
  } finally {
    savingId.value = ''
  }
}
/* ---------- 改密码 ---------- */
const pwOpen = ref(false)
const pwCurrent = ref('')
const pwNew = ref('')
const pwAgain = ref('')
const pwBusy = ref(false)
const pwMsg = ref('')

async function changePassword(): Promise<void> {
  pwMsg.value = ''
  if (pwNew.value.length < 10) {
    pwMsg.value = '新密码至少 10 位'
    return
  }
  if (pwNew.value !== pwAgain.value) {
    pwMsg.value = '两次输入的新密码不一样'
    return
  }
  pwBusy.value = true
  try {
    await api('/admin/password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword: pwCurrent.value, newPassword: pwNew.value })
    })
    pwMsg.value = '密码已改好，下次用新密码登录'
    pwCurrent.value = ''
    pwNew.value = ''
    pwAgain.value = ''
  } catch (e) {
    pwMsg.value = e instanceof Error ? e.message : '改密码失败'
  } finally {
    pwBusy.value = false
  }
}

function memberDraft(id: string) {
  if (!memberDrafts.value[id]) {
    const m = photographers.value.find((x) => x.id === id)
    memberDrafts.value[id] = {
      name: m?.name || '',
      group: m?.member_group || 'community',
      titles: parseTitles(m?.titles),
      bio: m?.bio || ''
    }
  }
  return memberDrafts.value[id]
}

function parseTitles(raw: string | undefined): string {
  if (!raw) return ''
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.join('、') : ''
  } catch {
    return ''
  }
}

async function saveMember(id: string): Promise<void> {
  const d = memberDraft(id)
  savingId.value = id
  status.value = ''
  try {
    await api('/admin/photographers/' + encodeURIComponent(id), {
      method: 'PATCH',
      body: JSON.stringify({
        name: d.name,
        memberGroup: d.group,
        titles: d.titles.split(/[、,，]/).map((s) => s.trim()).filter(Boolean),
        bio: d.bio
      })
    })
    status.value = `已保存摄影师「${d.name}」`
    delete memberDrafts.value[id]
    await loadAll()
  } catch (e) {
    status.value = e instanceof Error ? e.message : '保存失败'
  } finally {
    savingId.value = ''
  }
}

onMounted(async () => {
  document.title = '内容管理 · 北纬18度椰青摄联'
  await checkSession()
  if (user.value) await loadAll()
})
</script>

<template>
  <section class="page-head">
    <div class="wrap">
      <p class="eyebrow">Admin · 内容管理</p>
      <h1 class="silver">后台</h1>
      <p class="adm-note">
        改完点「保存」，前台刷新就能看到。删作品默认是「下架」，数据不会丢。
      </p>
    </div>
  </section>

  <section class="section adm-section">
    <div class="wrap">
      <p v-if="checking" class="adm-note">正在确认登录状态…</p>

      <!-- 未登录 -->
      <form v-else-if="!user" class="adm-card adm-login" @submit.prevent="doLogin">
        <h2>登录</h2>
        <label class="adm-field">
          <span>邮箱</span>
          <input v-model="email" type="text" autocomplete="username" placeholder="你的管理员邮箱" />
        </label>
        <label class="adm-field">
          <span>密码</span>
          <input v-model="password" type="password" autocomplete="current-password" placeholder="••••••••" />
        </label>
        <p v-if="loginError" class="adm-error">{{ loginError }}</p>
        <button class="adm-btn primary" type="submit" :disabled="loggingIn">
          {{ loggingIn ? '登录中…' : '登录' }}
        </button>
      </form>

      <!-- 已登录 -->
      <div v-else class="adm-main">
        <div class="adm-bar">
          <div class="adm-tabs">
            <button class="adm-tab" :class="{ on: tab === 'photos' }" @click="tab = 'photos'">作品 {{ photos.length }}</button>
            <button class="adm-tab" :class="{ on: tab === 'photographers' }" @click="tab = 'photographers'">
              摄影师 {{ photographers.length }}
            </button>
            <button class="adm-tab" :class="{ on: tab === 'review' }" @click="tab = 'review'">
              待审核 {{ submissions.length }}
            </button>
          </div>
          <div class="adm-user">
            <span>{{ user.email }} · {{ user.role }}</span>
            <button class="adm-btn small" @click="doLogout">退出</button>
          </div>
        </div>

        <p v-if="status" class="adm-status">{{ status }}</p>
        <p v-if="loading" class="adm-note">加载中…</p>

        <template v-if="tab === 'photos' && !loading">
          <div class="adm-card adm-new">
            <button class="adm-btn" @click="newPhotoOpen = !newPhotoOpen">
              {{ newPhotoOpen ? '收起' : '＋ 新增作品' }}
            </button>
            <template v-if="newPhotoOpen">
              <div class="adm-fields">
                <label class="adm-field">
                  <span>图片文件名（先用老办法放进 images/）</span>
                  <input v-model="newPhoto.fileName" type="text" placeholder="例如 DSC_1234.jpg" />
                </label>
                <label class="adm-field">
                  <span>标题</span>
                  <input v-model="newPhoto.title" type="text" placeholder="例如 海口湾日落" />
                </label>
                <label class="adm-field">
                  <span>分类</span>
                  <select v-model="newPhoto.category">
                    <option value="">未分类</option>
                    <option v-for="c in categories" :key="c" :value="c">{{ c }}</option>
                  </select>
                </label>
                <label class="adm-field">
                  <span>作者</span>
                  <select v-model="newPhoto.photographerId">
                    <option value="">（不署名）</option>
                    <option v-for="m in photographers" :key="m.id" :value="m.id">{{ m.name }}</option>
                  </select>
                </label>
              </div>
              <div class="adm-actions">
                <label class="adm-check"><input v-model="newPhoto.featured" type="checkbox" /> 首页精选</label>
                <button class="adm-btn primary" :disabled="savingId === 'new-photo'" @click="createPhoto">
                  {{ savingId === 'new-photo' ? '登记中…' : '登记这件作品' }}
                </button>
              </div>
            </template>
          </div>

          <div class="adm-filter">
            <input v-model="query" type="search" placeholder="搜索标题 / 文件名 / 作者 / 分类" />
            <span class="adm-note">共 {{ visiblePhotos.length }} 件</span>
          </div>

          <div v-for="photo in visiblePhotos" :key="photo.id" class="adm-card adm-photo" :class="{ off: photo.published === 0 }">
            <div class="adm-thumb">
              <img :src="assetUrl(photo.file_key)" :alt="photo.title || photo.file_key" loading="lazy" />
            </div>
            <div class="adm-fields">
              <label class="adm-field">
                <span>标题</span>
                <input v-model="drafts[photo.id].title" type="text" placeholder="留空则不显示标题" />
              </label>
              <label class="adm-field">
                <span>分类</span>
                <select v-model="drafts[photo.id].category">
                  <option value="">未分类</option>
                  <option v-for="c in categories" :key="c" :value="c">{{ c }}</option>
                </select>
              </label>
              <label class="adm-field">
                <span>作者</span>
                <select v-model="drafts[photo.id].photographerId">
                  <option value="">（不署名）</option>
                  <option v-for="m in photographers" :key="m.id" :value="m.id">{{ m.name }}</option>
                </select>
              </label>
              <label class="adm-field sort">
                <span>排序</span>
                <input v-model.number="drafts[photo.id].sortOrder" type="number" />
              </label>
            </div>
            <div class="adm-actions">
              <label class="adm-check">
                <input v-model="drafts[photo.id].featured" type="checkbox" /> 首页精选
              </label>
              <span class="adm-file">{{ photo.file_key }}</span>
              <div class="adm-btns">
                <button class="adm-btn primary" :disabled="!isDirty(photo) || savingId === photo.id" @click="savePhoto(photo)">
                  {{ savingId === photo.id ? '保存中…' : '保存' }}
                </button>
                <button class="adm-btn" :disabled="savingId === photo.id" @click="togglePublished(photo)">
                  {{ photo.published === 1 ? '下架' : '上架' }}
                </button>
              </div>
            </div>
          </div>
        </template>

        <template v-if="tab === 'photographers' && !loading">
          <div class="adm-card adm-new">
            <button class="adm-btn" @click="newMemberOpen = !newMemberOpen">
              {{ newMemberOpen ? '收起' : '＋ 新增摄影师' }}
            </button>
            <template v-if="newMemberOpen">
              <div class="adm-fields">
                <label class="adm-field">
                  <span>名字</span>
                  <input v-model="newMember.name" type="text" placeholder="例如 张三" />
                </label>
                <label class="adm-field">
                  <span>分组</span>
                  <select v-model="newMember.group">
                    <option value="core">小组成员</option>
                    <option value="community">交流群</option>
                  </select>
                </label>
                <label class="adm-field wide">
                  <span>头衔（用顿号分隔，可留空）</span>
                  <input v-model="newMember.titles" type="text" placeholder="例如 海口市摄影家协会会员" />
                </label>
              </div>
              <div class="adm-actions">
                <span class="adm-file">id 会自动生成（m-0001 起）</span>
                <button class="adm-btn primary" :disabled="savingId === 'new-member'" @click="createMember">
                  {{ savingId === 'new-member' ? '添加中…' : '添加摄影师' }}
                </button>
              </div>
            </template>
          </div>

          <div v-for="m in photographers" :key="m.id" class="adm-card adm-member">
            <div class="adm-fields">
              <label class="adm-field">
                <span>名字</span>
                <input v-model="memberDraft(m.id).name" type="text" />
              </label>
              <label class="adm-field">
                <span>分组</span>
                <select v-model="memberDraft(m.id).group">
                  <option value="core">小组成员</option>
                  <option value="community">交流群</option>
                </select>
              </label>
              <label class="adm-field wide">
                <span>头衔（用顿号分隔）</span>
                <input v-model="memberDraft(m.id).titles" type="text" placeholder="例如 首领、海口市摄影家协会成员" />
              </label>
              <label class="adm-field wide">
                <span>简介</span>
                <input v-model="memberDraft(m.id).bio" type="text" />
              </label>
            </div>
            <div class="adm-actions">
              <span class="adm-file">{{ m.id }}</span>
              <div class="adm-btns">
                <button class="adm-btn primary" :disabled="savingId === m.id" @click="saveMember(m.id)">
                  {{ savingId === m.id ? '保存中…' : '保存' }}
                </button>
              </div>
            </div>
          </div>
        </template>

        <template v-if="tab === 'review' && !loading">
          <p v-if="!submissions.length" class="adm-note">暂时没有待审核的提交。</p>
          <div v-for="s in submissions" :key="s.id" class="adm-card">
            <div class="adm-fields">
              <div class="adm-field">
                <span>名字</span>
                <b>{{ s.name }}</b>
              </div>
              <div class="adm-field">
                <span>分组</span>
                <b>{{ s.member_group === 'core' ? '小组成员' : '交流群成员' }}</b>
              </div>
              <div class="adm-field wide">
                <span>头衔</span>
                <b>{{ parseTitles(s.titles) || '（无）' }}</b>
              </div>
              <div class="adm-field wide">
                <span>简介</span>
                <b>{{ s.bio || '（无）' }}</b>
              </div>
            </div>
            <div class="adm-actions">
              <span class="adm-file">{{ s.id }} · {{ s.submitted_at.slice(0, 16).replace('T', ' ') }}</span>
              <div class="adm-btns">
                <button class="adm-btn primary" :disabled="savingId === s.id" @click="review(s.id, 'approve')">通过</button>
                <button class="adm-btn" :disabled="savingId === s.id" @click="review(s.id, 'reject')">驳回</button>
              </div>
            </div>
          </div>
        </template>

        <p class="adm-note adm-foot">
          图片上传还没开放：图床（Cloudflare R2）要绑卡才能开通。现在改的是已有图片的信息；
          换新图需要先把图片文件放进仓库，再在作品里登记文件名。
        </p>

        <div class="adm-card adm-pw">
          <button class="adm-btn" @click="pwOpen = !pwOpen">{{ pwOpen ? '收起改密码' : '改密码' }}</button>
          <template v-if="pwOpen">
            <label class="adm-field">
              <span>当前密码</span>
              <input v-model="pwCurrent" type="password" autocomplete="current-password" />
            </label>
            <label class="adm-field">
              <span>新密码（至少 10 位）</span>
              <input v-model="pwNew" type="password" autocomplete="new-password" />
            </label>
            <label class="adm-field">
              <span>新密码再来一次</span>
              <input v-model="pwAgain" type="password" autocomplete="new-password" />
            </label>
            <p v-if="pwMsg" class="adm-note">{{ pwMsg }}</p>
            <button class="adm-btn primary" :disabled="pwBusy" @click="changePassword">
              {{ pwBusy ? '提交中…' : '确认改密码' }}
            </button>
          </template>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.adm-section { padding-top: 24px; }
.adm-note { color: var(--muted, #9aa0a6); font-size: 14px; line-height: 1.7; }
.adm-card {
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 14px;
  padding: 16px;
  margin-bottom: 14px;
}
.adm-login { max-width: 420px; display: grid; gap: 12px; }
.adm-login h2 { font-size: 18px; margin: 0 0 4px; }
.adm-field { display: grid; gap: 6px; font-size: 13px; color: #b7bcc2; }
.adm-field input, .adm-field select {
  background: rgba(0, 0, 0, 0.35);
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 8px;
  color: #eef1f4;
  padding: 8px 10px;
  font-size: 14px;
  width: 100%;
  box-sizing: border-box;
}
.adm-field input:focus, .adm-field select:focus { outline: 1px solid rgba(120, 180, 255, 0.6); }
.adm-error { color: #ff8d8d; font-size: 13px; margin: 0; }
.adm-btn {
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.14);
  color: #eef1f4;
  border-radius: 8px;
  padding: 8px 14px;
  font-size: 14px;
  cursor: pointer;
}
.adm-btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.14); }
.adm-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.adm-btn.primary { background: rgba(90, 150, 255, 0.28); border-color: rgba(120, 170, 255, 0.5); }
.adm-btn.small { padding: 4px 10px; font-size: 12px; }
.adm-main { display: grid; gap: 12px; }
.adm-bar { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between; }
.adm-tabs { display: flex; gap: 8px; }
.adm-tab { background: none; border: 1px solid rgba(255, 255, 255, 0.12); color: #b7bcc2; border-radius: 999px; padding: 6px 14px; font-size: 14px; cursor: pointer; }
.adm-tab.on { background: rgba(255, 255, 255, 0.12); color: #fff; }
.adm-user { display: flex; gap: 10px; align-items: center; font-size: 13px; color: #9aa0a6; }
.adm-status { font-size: 14px; color: #8fe0a8; margin: 0; }
.adm-filter { display: flex; gap: 12px; align-items: center; }
.adm-filter input { flex: 1; background: rgba(0, 0, 0, 0.35); border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 8px; color: #eef1f4; padding: 8px 10px; font-size: 14px; }
.adm-photo { display: grid; grid-template-columns: 132px 1fr; gap: 14px; }
.adm-photo.off { opacity: 0.55; }
.adm-thumb { width: 132px; height: 96px; overflow: hidden; border-radius: 10px; background: rgba(0, 0, 0, 0.4); }
.adm-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.adm-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; }
.adm-field.sort { max-width: 110px; }
.adm-actions { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between; font-size: 13px; }
.adm-check { display: flex; gap: 6px; align-items: center; color: #b7bcc2; font-size: 13px; }
.adm-file { color: #6f767d; font-size: 12px; word-break: break-all; }
.adm-btns { display: flex; gap: 8px; }
.adm-member .adm-fields { grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); }
.adm-field.wide { grid-column: span 2; }
.adm-foot { padding: 12px 0 40px; }
.adm-pw { display: grid; gap: 10px; max-width: 420px; margin-bottom: 40px; }
.adm-new { display: grid; gap: 10px; }
.adm-new .adm-fields { grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); }
@media (max-width: 640px) {
  .adm-photo { grid-template-columns: 1fr; }
  .adm-thumb { width: 100%; height: 180px; }
}
</style>
