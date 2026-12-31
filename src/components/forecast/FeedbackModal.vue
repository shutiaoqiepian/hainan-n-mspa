<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watch } from 'vue'
import {
  FB_FOG_SCENES, FB_VALUES, closeFeedback, fb, fbSubText,
  selectFogScene, selectValue, submitFeedback
} from '@/lib/forecast/feedback'

/** 反馈弹窗（旧版 #fb-modal）：旧站里它在页脚、静态表单之后，所以 Teleport 到 body 末尾 */
const sub = computed(() => fbSubText())
const title = computed(() => (fb.mode === 'fog' ? '今早现场雾况如何？' : '实际烧到什么程度？'))
const notePlaceholder = computed(() =>
  fb.mode === 'fog'
    ? '补充说明（可选）：雾大概几点散的、上面透不透光、楼尖露没露出来'
    : '补充说明（可选）：实际几点有光、哪个方向、和预报差在哪'
)

function selectManual(e: FocusEvent): void {
  (e.target as HTMLTextAreaElement).select()
}

/* 弹窗打开时锁滚动 */
watch(
  () => fb.open,
  (open) => {
    document.body.style.overflow = open ? 'hidden' : ''
  }
)

function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') closeFeedback()
}

onMounted(() => document.addEventListener('keydown', onKey))
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKey)
  document.body.style.overflow = ''
})
</script>

<template>
  <Teleport to="body">
    <div class="fb-modal" id="fb-modal" :class="{ 'is-open': fb.open }" @click.self="closeFeedback">
      <div class="fb-panel glass" role="dialog" aria-modal="true" aria-labelledby="fb-title">
        <button class="fb-close" id="fb-close" aria-label="关闭" @click="closeFeedback">✕</button>

        <p class="eyebrow">Feedback</p>
        <h3 class="fb-title" id="fb-title">{{ title }}</h3>
        <p class="fb-sub" id="fb-sub">{{ sub }}</p>

        <div v-if="fb.mode === 'fog'" class="fb-options" id="fb-fog-options">
          <button v-for="o in FB_FOG_SCENES" :key="o.v" type="button" :data-v="o.v" :class="{ 'is-on': fb.fogScene === o.v }" @click="selectFogScene(o.v)">{{ o.label }}</button>
        </div>
        <div v-else class="fb-options" id="fb-options">
          <button v-for="o in FB_VALUES" :key="o.v" type="button" :data-v="o.v" :class="{ 'is-on': fb.value === o.v }" @click="selectValue(o.v)">{{ o.label }}</button>
        </div>

        <input v-if="fb.mode === 'fog'" class="fb-input" id="fb-fog-height" maxlength="40" placeholder="拍摄位置离地高度（可选）：如 150 米、33 楼天台、地面机位" v-model="fb.fogHeight" />
        <input class="fb-input" id="fb-note" maxlength="140" :placeholder="notePlaceholder" v-model="fb.note" />
        <input class="fb-input" id="fb-name" maxlength="24" placeholder="你的称呼（可选）" v-model="fb.name" />

        <button class="btn btn-primary fb-submit" id="fb-submit" type="button" :disabled="fb.submitting" @click="submitFeedback">{{ fb.submitting ? '提交中…' : '提交反馈' }}</button>
        <p class="fb-tip">线上表单暂未开通：后台不会收到这条记录。点提交后会尝试把文字复制到剪贴板，需要你粘贴发给管理员才算送达。</p>
        <div v-if="fb.manualText" style="margin-top:10px;text-align:left">
          <p class="fb-tip" style="margin-bottom:6px">
            {{ fb.copied ? '已复制到剪贴板（管理员尚未收到）。也可以直接复制下面这段：' : '自动复制失败，请选中下面这段文字复制，再发给管理员：' }}
          </p>
          <textarea class="fb-input" rows="3" readonly :value="fb.manualText" style="width:100%;resize:vertical" @focus="selectManual"></textarea>
        </div>
      </div>
    </div>
  </Teleport>
</template>
