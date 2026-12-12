<script setup lang="ts">
/**
 * 成员自助填资料（2026-12-13）
 * ------------------------------------------------------------
 * 替代原来那个「生成一行代码让管理员手工粘」的弹窗：
 * 成员在这里填 → 进审核队列 → 管理员在 /admin 点通过 → 直接进数据库，前台刷新就有。
 *
 * 字段对齐原静态版：名字、分组、头衔（逐条加）、简介。
 * 分组默认「交流群」—— 小组成员是少数，默认值不该把人都塞进核心组。
 */
import { computed, ref, watch } from 'vue'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const name = ref('')
const group = ref<'core' | 'community'>('community')
const titles = ref<string[]>([])
const titleDraft = ref('')
const bio = ref('')
/** 蜜罐：给机器人看的，正常用户看不见 */
const website = ref('')

const submitting = ref(false)
const message = ref('')
const messageKind = ref<'ok' | 'error'>('ok')

const canSubmit = computed(() => name.value.trim().length > 0 && !submitting.value)

watch(
  () => props.open,
  (open) => {
    document.body.style.overflow = open ? 'hidden' : ''
    if (open) message.value = ''
  }
)

function addTitle(): void {
  const value = titleDraft.value.trim()
  if (!value || titles.value.length >= 6) return
  if (titles.value.includes(value)) {
    titleDraft.value = ''
    return
  }
  titles.value = [...titles.value, value]
  titleDraft.value = ''
}

function dropTitle(index: number): void {
  titles.value = titles.value.filter((_, i) => i !== index)
}

async function submit(): Promise<void> {
  if (!canSubmit.value) return
  submitting.value = true
  message.value = ''
  try {
    const res = await fetch('/api/member-submissions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: name.value.trim(),
        group: group.value,
        titles: titles.value,
        bio: bio.value.trim(),
        website: website.value
      })
    })
    const payload = await res.json().catch(() => null)
    if (!res.ok) {
      const err = (payload as { error?: { message?: string } } | null)?.error
      throw new Error(err?.message || '提交失败（HTTP ' + res.status + '）')
    }
    messageKind.value = 'ok'
    message.value = '已提交，等管理员审核通过后就会出现在成员名单里。'
    name.value = ''
    titles.value = []
    bio.value = ''
  } catch (e) {
    messageKind.value = 'error'
    message.value = e instanceof Error ? e.message : '提交失败'
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <div v-if="open" class="msm-mask" @click.self="emit('close')">
    <div class="msm-card" role="dialog" aria-modal="true" aria-label="填写成员资料">
      <div class="msm-head">
        <h2>填写 / 更新我的资料</h2>
        <button class="msm-x" type="button" aria-label="关闭" @click="emit('close')">×</button>
      </div>

      <p class="msm-note">
        填好提交就行，<b>管理员审核通过后</b>才会出现在成员名单里。名字请写群里大家认识的那个。
      </p>

      <label class="msm-field">
        <span>名字</span>
        <input v-model="name" type="text" maxlength="20" placeholder="例如 张三" />
      </label>

      <label class="msm-field">
        <span>分组</span>
        <select v-model="group">
          <option value="community">交流群成员</option>
          <option value="core">小组成员</option>
        </select>
      </label>

      <div class="msm-field">
        <span>头衔（一条一条加，可以留空）</span>
        <div class="msm-title-row">
          <input
            v-model="titleDraft"
            type="text"
            maxlength="40"
            placeholder="例如 海口市摄影家协会会员"
            @keydown.enter.prevent="addTitle"
          />
          <button class="msm-btn" type="button" @click="addTitle">添加</button>
        </div>
        <ul v-if="titles.length" class="msm-chips">
          <li v-for="(t, i) in titles" :key="t">
            {{ t }}
            <button type="button" aria-label="删除" @click="dropTitle(i)">×</button>
          </li>
        </ul>
      </div>

      <label class="msm-field">
        <span>简介（可留空，最多 200 字）</span>
        <textarea v-model="bio" rows="3" maxlength="200" placeholder="一句话介绍自己，例如：常拍海口湾，专攻晚霞。" />
      </label>

      <!-- 蜜罐：正常用户看不到（用 CSS 藏起来），机器人会填 -->
      <input v-model="website" class="msm-hp" type="text" tabindex="-1" autocomplete="off" aria-hidden="true" />

      <p v-if="message" class="msm-msg" :class="messageKind">{{ message }}</p>

      <div class="msm-actions">
        <button class="msm-btn" type="button" @click="emit('close')">关闭</button>
        <button class="msm-btn primary" type="button" :disabled="!canSubmit" @click="submit">
          {{ submitting ? '提交中…' : '提交，等审核' }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.msm-mask {
  position: fixed;
  inset: 0;
  z-index: 120;
  background: rgba(0, 0, 0, 0.66);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}
.msm-card {
  width: min(520px, 100%);
  max-height: 88vh;
  overflow: auto;
  background: #14161a;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 16px;
  padding: 18px 20px 20px;
  color: #eef1f4;
  display: grid;
  gap: 12px;
}
.msm-head { display: flex; align-items: center; justify-content: space-between; }
.msm-head h2 { font-size: 17px; margin: 0; font-weight: 600; }
.msm-x { background: none; border: 0; color: #9aa0a6; font-size: 22px; line-height: 1; cursor: pointer; }
.msm-note { margin: 0; font-size: 13px; color: #9aa0a6; line-height: 1.7; }
.msm-field { display: grid; gap: 6px; font-size: 13px; color: #b7bcc2; }
.msm-field input, .msm-field select, .msm-field textarea {
  background: rgba(0, 0, 0, 0.4);
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 8px;
  color: #eef1f4;
  padding: 8px 10px;
  font-size: 14px;
  font-family: inherit;
  width: 100%;
  box-sizing: border-box;
}
.msm-title-row { display: flex; gap: 8px; }
.msm-chips { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; }
.msm-chips li {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: rgba(255, 255, 255, 0.08);
  border-radius: 999px;
  padding: 4px 10px;
  font-size: 12px;
}
.msm-chips button { background: none; border: 0; color: #9aa0a6; cursor: pointer; font-size: 14px; line-height: 1; }
.msm-hp { position: absolute; left: -9999px; width: 1px; height: 1px; opacity: 0; }
.msm-msg { margin: 0; font-size: 13px; }
.msm-msg.ok { color: #8fe0a8; }
.msm-msg.error { color: #ff8d8d; }
.msm-actions { display: flex; justify-content: flex-end; gap: 10px; }
.msm-btn {
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.14);
  color: #eef1f4;
  border-radius: 8px;
  padding: 8px 16px;
  font-size: 14px;
  cursor: pointer;
}
.msm-btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.14); }
.msm-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.msm-btn.primary { background: rgba(90, 150, 255, 0.28); border-color: rgba(120, 170, 255, 0.5); }
</style>
