<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import MemberCard from '@/components/members/MemberCard.vue'
import NameCardModal from '@/components/members/NameCardModal.vue'
import MemberSubmitModal from '@/components/members/MemberSubmitModal.vue'
import type { Member } from '@/data/members'
import { membersRef, photosRef, refreshContent } from '@/services/liveContent'

/** 名片弹窗的当前成员；null 表示关闭（旧版 closeModals） */
const cardMember = ref<Member | null>(null)

/**
 * 是不是管理员（M3-3 起成员资料在 /admin 改，不再走「生成一行代码复制给管理员」的老办法）。
 * 这个检查对普通访客就是一次 401，什么也不显示；登录过的人才看得到入口。
 */
const isAdmin = ref(false)
/** 成员自助填写资料（2026-12-13：替代原来的「生成代码」弹窗，走后台审核） */
const submitOpen = ref(false)

/** 分组：group 为 community 的进交流群网格，其余都进小组成员网格（同旧版） */
const coreMembers = computed(() => membersRef.value.filter((m) => m.group !== 'community'))
const communityMembers = computed(() => membersRef.value.filter((m) => m.group === 'community'))

/** 顶部概览：让「分配作者 → 成员卡长出作品」这件事在页面上可见。
 *  2026-12-05：删掉了「N 位成员有作品」。目前只有 1 位成员有作品，
 *  这句话等于在页头宣布「这站只有一个人在发图」，对新站是减分。 */
const totalWorks = computed(() => photosRef.value.length)
const pendingWorks = computed(() => photosRef.value.filter((p) => !p.a || p.a === '待署名').length)

function lockScroll(on: boolean): void {
  document.body.style.overflow = on ? 'hidden' : ''
}

function openCard(m: Member): void {
  cardMember.value = m
  lockScroll(true)
}

function closeModals(): void {
  cardMember.value = null
  lockScroll(false)
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape') closeModals()
}

onMounted(() => {
  /* M3-2：先显示打包时的快照，再去问接口要最新的成员/作品 */
  void refreshContent()
  /* 顺手问一句「我是管理员吗」：是就显示去后台的入口，不是就算了 */
  fetch('/api/admin/session', { credentials: 'same-origin' })
    .then((r) => {
      isAdmin.value = r.ok
    })
    .catch(() => {
      isAdmin.value = false
    })
  document.addEventListener('keydown', onKeydown)

  /* 从分享链接直接定位到某个人（旧版延迟 500ms 再滚动并高亮） */
  if (location.hash.indexOf('#m-') === 0) {
    const target = document.getElementById(location.hash.slice(1))
    if (target)
      window.setTimeout(() => {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' })
        target.classList.add('is-hl')
      }, 500)
  }
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <section class="page-head page-head--tight">
    <div class="wrap">
      <p class="eyebrow">Members</p>
      <div class="page-head-row">
        <h1 class="silver">成员</h1>
        <div class="member-head-actions">
          <button type="button" class="me-trigger" @click="submitOpen = true">填写 / 更新我的资料</button>
          <a v-if="isAdmin" class="me-trigger" href="/admin">去后台审核</a>
        </div>
      </div>
      <p>小组成员与交流群成员。排名不分先后，每一位都在按下快门。</p>
      <div class="member-stats reveal">
        <span>已收录 <b>{{ totalWorks }}</b> 张作品</span>
        <span v-if="pendingWorks">还有 <b>{{ pendingWorks }}</b> 张待署名</span>
      </div>
    </div>
  </section>

  <section class="section section--tight">
    <div class="wrap">
      <div class="section-head reveal">
        <p class="eyebrow">Core Team</p>
        <h2 class="silver">小组成员</h2>
        <p id="core-note">这些是日常一起蹲机位、一起维护这个站的人。作品按署名自动出现。</p>
      </div>

      <div class="member-grid" id="grid-core" data-group="core">
        <MemberCard
          v-for="m in coreMembers"
          :key="m.id"
          :member="m"
          @card="openCard"
        />
        <p v-if="!coreMembers.length" class="muted member-empty">名单整理中，欢迎在群里认领。</p>
      </div>
    </div>
  </section>

  <section class="section section--tight">
    <div class="wrap">
      <div class="section-head reveal">
        <p class="eyebrow">Community</p>
        <h2 class="silver">交流群成员</h2>
        <p id="community-note">名单持续补充中 · 作品分配作者后也会出现在这里。</p>
      </div>

      <div class="member-grid" id="grid-community" data-group="community">
        <MemberCard
          v-for="m in communityMembers"
          :key="m.id"
          :member="m"
          @card="openCard"
        />
        <p v-if="!communityMembers.length" class="muted member-empty">名单整理中，欢迎在群里认领。</p>
      </div>
    </div>
  </section>

  <section class="section section--tight">
    <div class="wrap">
      <div class="glass reveal" style="padding:26px 28px;text-align:center">
        <p class="eyebrow" style="margin-bottom:12px">Name Card</p>
        <p class="muted" style="margin:0 0 8px;font-size:0.90625rem;line-height:1.9">
          每张成员卡都能生成一张<b>名片图</b>：带你的头衔、作品数，<br />
          以及两个二维码——一个指向你的主页，一个指向公众号。
        </p>
        <p class="muted" style="margin:0;font-size:0.8125rem">
          点任意成员卡上的「名片」按钮即可生成并下载，1080×1350，适合直接发朋友圈。
        </p>
      </div>
    </div>
  </section>

  <!-- 成员自助填写资料（提交后进后台审核队列） -->
  <MemberSubmitModal :open="submitOpen" @close="submitOpen = false" />

  <!-- 名片预览 -->
  <NameCardModal :member="cardMember" @close="closeModals" />
</template>
