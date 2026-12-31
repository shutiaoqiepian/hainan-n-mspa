<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Row } from '@/lib/forecast/types'
import { FOG_CARD_TITLE, computeFog } from '@/lib/forecast/fog'
import { loadFogOnlineSeries, type FogOnlineSeries } from '@/lib/forecast/fogdata'
import { fogSiteMeta } from '@/lib/forecast/fogsitemeta'
import {
  fmtVisM, loadAirportMetar, summarizeAirport, type AirportBrief
} from '@/lib/forecast/metar'
import { openFogFeedback } from '@/lib/forecast/feedback'
import { state } from '@/lib/forecast/state'

/**
 * 「平流雾 / 海雾 / 低空云海」卡片（唯一给环境符合度的天象卡）。
 *
 * ★ 为什么独立成组件、不进 PHENOMENA 词库 match()
 *   1. 它要异步拉在线 ECMWF + ICON 细层、实时海温和机场 METAR；词库 match() 是同步纯函数。
 *   2. 它给 0–100 环境符合度与多路径结论，塞进 0/1/2 排序会扰乱词库排序（交接文档 §36）。
 *
 * ★ 显示时段（沿用用户 2026-11-05 决策 3a）
 *   只在日出档（state.kind === 'sunrise'）显示，日落档不显示，避免把晨雾机制误读成「今晚有雾」。
 *   不再写死只在 2–10 点那一个小时显示：逐小时序列本身覆盖 00–12 点，主雾窗可能落在任意清晨时段。
 *
 * ★ 请求与防负优化纪律
 *   - 本组件只挂在当前选中机位详情里（TipCards 仅 1 处传入 row），切机位才拉取，不随列表 224 行放大。
 *   - 在线序列加载中先用本地缓存 row.fogLocal 预评，绝不让卡片空白；
 *     但兜底模式下海温为 null，平流海雾路不会点亮，界面必须明说这一点，不能让人误以为「海雾不可能」。
 *   - 用递增请求序号防止快速切换机位时旧请求晚到覆盖新结果。
 */

const props = defineProps<{ row: Row }>()

const visible = computed(() => state.kind === 'sunrise')
const meta = computed(() => fogSiteMeta(props.row.spot.n))
const airport = computed(() => meta.value?.airport ?? null)

const online = ref<FogOnlineSeries | null>(null)
const onlineLoading = ref(false)
const onlineFailed = ref(false)
let onlineSeq = 0

watch(
  () => [props.row.spot.lat, props.row.spot.lon, props.row.date, visible.value] as const,
  ([lat, lon, date, vis]) => {
    const seq = ++onlineSeq
    online.value = null
    onlineFailed.value = false
    if (!vis) {
      onlineLoading.value = false
      return
    }
    onlineLoading.value = true
    loadFogOnlineSeries(lat, lon, date).then((res) => {
      if (seq !== onlineSeq) return
      online.value = res
      onlineFailed.value = res === null
      onlineLoading.value = false
    })
  },
  { immediate: true }
)

const localHours = computed(() => props.row.fogLocal ?? [])
const usingOnline = computed(() => !!online.value && online.value.points.length > 0)

const groundElev = computed(() =>
  meta.value?.elev ?? online.value?.gridElev ?? null
)

const fog = computed(() =>
  computeFog({
    hours: usingOnline.value && online.value ? online.value.points : localHours.value,
    groundElev: groundElev.value,
    lat: props.row.spot.lat,
    lon: props.row.spot.lon,
    // row.ms 是精确目标日出（或日落）时刻的 UTC 毫秒，仅在日出档传入
    sunriseMs: state.kind === 'sunrise' && Number.isFinite(props.row.ms) ? props.row.ms : null,
    seaDirs: meta.value ? meta.value.seaDirs : null,
    sourceLabel: usingOnline.value
      ? (online.value?.degraded
          ? '在线 ICON 单模式逐小时序列（ECMWF 主序列暂未取到，已降级；中云/高云可能缺测）'
          : '在线 ECMWF 与 ICON 双模式逐小时序列 + 格点海温')
      : '本地预报缓存兜底序列（不含实时海温，不含 ICON 细层）'
  })
)

const badge = computed(() => {
  const f = fog.value
  if (f.dataStatus === 'missing') return { text: '数据不足', cls: 'is-missing' }
  const cls = f.verdict === 'strong' ? 'is-high' : f.verdict === 'likely' ? 'is-mid' : 'is-low'
  return { text: f.verdictText, cls }
})

const fraction = computed(() => {
  const f = fog.value
  if (f.pct == null || f.total <= 0) return ''
  return `符合度 ${f.pct}%（${f.hit}/${f.total} 项）`
})

const fogSub = computed(() => {
  const t = fog.value.times
  if (t.found && t.goldenFrom && t.goldenTo) {
    return `参考雾窗 ${t.startHm}–${t.endHm} · 日出重叠段 ${t.goldenFrom}–${t.goldenTo}`
  }
  if (t.found) return `参考雾窗 ${t.startHm}–${t.endHm}`
  if (onlineLoading.value) return '正在拉取在线双模式细层与实时海温，先按本地缓存预评'
  return '辐射雾、平流海雾、山谷云海满足任意一类成因即点亮'
})

/* ---------------- 就近机场 METAR 实况与趋势 ---------------- */

const metarBrief = ref<AirportBrief | null>(null)
const metarLoading = ref(false)
const metarFailed = ref(false)
let metarSeq = 0

watch(
  () => [airport.value?.id, visible.value] as const,
  ([icao, vis]) => {
    const seq = ++metarSeq
    metarBrief.value = null
    metarFailed.value = false
    const ap = airport.value
    if (!vis || !icao || !ap) {
      metarLoading.value = false
      return
    }
    metarLoading.value = true
    loadAirportMetar(icao).then((reps) => {
      if (seq !== metarSeq) return
      if (reps.length) {
        metarBrief.value = summarizeAirport(reps, ap, Date.now())
      } else {
        metarFailed.value = true
      }
      metarLoading.value = false
    })
  },
  { immediate: true }
)

const ageText = computed(() => {
  const m = metarBrief.value?.ageMin
  if (m == null) return ''
  if (m < 60) return `${m} 分钟前`
  const h = Math.floor(m / 60)
  const r = m % 60
  return r ? `${h} 小时 ${r} 分前` : `${h} 小时前`
})

const STATE_ICON: Record<string, string> = { ok: '✓', no: '✗', na: '—', missing: '?' }
const showRaw = ref(false)
</script>

<template>
  <details v-if="visible" class="fc-tipcard fc-fog">
    <summary>
      <div class="name">
        <b>{{ FOG_CARD_TITLE }}</b>
        <em class="fc-fog-badge" :class="badge.cls">{{ badge.text }}</em>
      </div>
      <small>{{ fogSub }}</small>
      <small v-if="fraction" class="fc-fog-subline">{{ fraction }}</small>
      <i class="caret" aria-hidden="true">+</i>
    </summary>

    <div class="tb">
      <p class="fc-fog-note">
        <b>这个百分比是「环境符合度」，不是起雾概率。</b>
        它是可判定的环境依据里满足条目的比例；三条成因路径满足任意一条，结论就会点亮，海温不再一票否决。
        在 29 个机场的清晨窗口历史回测里，无雾对照小时中约 6% 也会出现「潜势中等 / 较高」信号（机场口径）；
        山谷云海支路面向山地机位，尚未做独立山地实测回测，请结合时间窗与下方机场实况一起看。
      </p>

      <p v-if="onlineLoading" class="fc-fog-loading">
        正在拉取在线 ECMWF + ICON 细层序列与海温，当前先按本地缓存序列预评…
      </p>
      <p v-else-if="onlineFailed || (!usingOnline && localHours.length)" class="fc-fog-warn">
        <template v-if="onlineFailed">在线双模式序列未取到，</template>
        <template v-else>目标日不在在线序列覆盖内，</template>
        当前按本地缓存兜底序列计算：<b>兜底序列不含实时海温，因此「平流海雾」路径在兜底模式下不会点亮</b>（不代表海雾不可能），风向与 ICON 细层也可能缺失。
      </p>

      <!-- 1. 三条成因路径 -->
      <section class="fc-fog-sec">
        <h4>成因路径（满足一类即可）</h4>
        <ul class="fc-fog-paths">
          <li v-for="p in fog.paths" :key="p.key" :class="{ 'is-on': p.active }">
            <div class="ph-top">
              <b>{{ p.name }}</b>
              <em :class="p.active ? 'is-yes' : 'is-off'">{{ p.active ? '条件点亮' : '未点亮' }}</em>
            </div>
            <p>{{ p.detail }}</p>
          </li>
        </ul>
        <p v-if="fog.scenes.length" class="fc-fog-scenes">
          可能形态：<span v-for="s in fog.scenes" :key="s">{{ s }}</span>
        </p>
      </section>

      <!-- 2. 时间窗 -->
      <section class="fc-fog-sec">
        <h4>出现时间参考（北京时）</h4>
        <p class="fc-fog-mainline">{{ fog.times.summary }}</p>
        <p v-if="fog.times.goldenFrom && fog.times.goldenTo" class="fc-fog-golden">
          日出光线重叠参考段：{{ fog.times.goldenFrom }}–{{ fog.times.goldenTo }}
        </p>
        <p v-if="fog.times.goldenNote" class="fc-fog-muted">{{ fog.times.goldenNote }}</p>
        <p v-if="fog.times.extraNote" class="fc-fog-muted">{{ fog.times.extraNote }}</p>
      </section>

      <!-- 3. 高度区间 -->
      <section class="fc-fog-sec">
        <h4>雾层高度与机位关系</h4>
        <p class="fc-fog-mainline">{{ fog.height.rangeText }}</p>
        <p>{{ fog.height.relativeText }}</p>
        <p class="fc-fog-muted">{{ fog.height.tipText }}</p>
        <p class="fc-fog-muted">提示：高度由气压层湿度推算，给的是区间不是精确楼顶线；无人机飞行请避开机场净空区与当地限飞区。</p>
      </section>

      <!-- 4. 就近机场实况与气象部门趋势 -->
      <section class="fc-fog-sec fc-fog-metar">
        <h4>就近机场实况与趋势对照</h4>
        <template v-if="airport">
          <p class="fc-fog-muted">
            {{ airport.name }}（{{ airport.id }}）· 距机位直线约 {{ airport.distKm }} km —— <b>这是机场观测，不等于机位现场</b>；只作参考，不参与霞光主分。
          </p>
          <p v-if="metarLoading" class="fc-fog-loading">正在取该机场最新 METAR 报文…</p>
          <template v-else-if="metarBrief && metarBrief.latest">
            <p class="fc-fog-mainline">{{ metarBrief.headline }}<span v-if="ageText" class="fc-fog-muted">（约 {{ ageText }}发布）</span></p>
            <ul class="fc-fog-metar-grid">
              <li><b>风</b>{{ metarBrief.latest.windText }}</li>
              <li><b>气温 / 露点</b>{{ metarBrief.latest.tempText }}</li>
              <li v-if="metarBrief.latest.vvText"><b>垂直能见度</b>{{ metarBrief.latest.vvText }}</li>
              <li v-if="metarBrief.latest.rvrText"><b>跑道视程</b>{{ metarBrief.latest.rvrText }}</li>
              <li v-if="metarBrief.minVis3h != null"><b>近 3 小时最低能见度</b>{{ fmtVisM(metarBrief.minVis3h) }}</li>
            </ul>
            <div v-if="metarBrief.trends.length" class="fc-fog-trends">
              <b>机场气象台短时趋势（北京时间，只列还没过期的）：</b>
              <ul>
                <li v-for="(t, i) in metarBrief.trends" :key="i">{{ t.text }}<small>（{{ t.issuedHm }} 发布）</small></li>
              </ul>
            </div>
            <button type="button" class="fc-fog-rawbtn" @click="showRaw = !showRaw">
              {{ showRaw ? '收起原始报文' : '查看原始 METAR 报文' }}
            </button>
            <code v-if="showRaw" class="fc-fog-rawcode">{{ metarBrief.latest.raw }}</code>
          </template>
          <p v-else-if="metarFailed" class="fc-fog-muted">
            暂未取到该机场近 12 小时的 METAR 报文（可能网络超时或上游暂未收录），不影响上面的模式潜势参考。
          </p>
        </template>
        <p v-else class="fc-fog-muted">该机位 150 公里内无收录的气象机场，未显示 METAR 对照。</p>
      </section>

      <!-- 5. 逐条环境依据 -->
      <section class="fc-fog-sec">
        <h4>代表时次的环境依据</h4>
        <ul class="fc-fog-basis">
          <li v-for="(b, i) in fog.basis" :key="i" :class="'is-' + b.state">
            <i class="ic" aria-hidden="true">{{ STATE_ICON[b.state] }}</i>
            <div class="bd">
              <span class="lb">{{ b.label }}</span>
              <span class="vl">{{ b.value }}</span>
              <span class="nd">参考条件 {{ b.need }}</span>
              <span class="wy">{{ b.why }}</span>
            </div>
          </li>
        </ul>
      </section>

      <div class="fc-fog-guide">
        <b>怎么看这组结果（含透光与雨后提醒）</b>
        <ul>
          <li v-for="(g, i) in fog.guide" :key="i">{{ g }}</li>
        </ul>
      </div>

      <p class="fc-fog-caveat">{{ fog.sourceNote }}</p>

      <div class="fc-fog-fb">
        <button type="button" class="fc-fog-fbbtn" @click="openFogFeedback(props.row)">现场雾况与雾高回填</button>
        <span class="fc-fog-muted">拍到了或没雾都可以留一句：看到的画面类型 + 拍摄位置离地高度，供后续校准高度区间。</span>
      </div>
    </div>
  </details>
</template>
