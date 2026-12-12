<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Member } from '@/data/members'
import type { Photo } from '@/data/photos'
import { photosOfLive } from '@/services/liveContent'
import { assetUrl } from '@/lib/assets'

/**
 * 一张成员卡（旧版 memberCard）：缩略图走 images/thumbs/，
 * 加载失败先退回原图，再失败就把 img 去掉，与旧版一致。
 */

const props = defineProps<{ member: Member }>()
const emit = defineEmits<{ card: [member: Member] }>()

interface StripItem {
  photo: Photo
  /** thumb = 缩略图；full = 已退回原图；gone = 两次都失败，img 移除 */
  state: 'thumb' | 'full' | 'gone'
}

/** M3-2：作品是活数据 —— 接口回来后这位成员的作品墙会跟着更新 */
const works = computed(() => photosOfLive(props.member.name))

/**
 * 首字母头像：不是占位图，是这个成员的标识（有作品的人也一起有）。
 * 取名字第一个字符：中文取首字，英文取首字母，统一转大写。
 * 之前这里是一个 62px 虚线空框，被上一轮明确否掉（"占掉整张卡最大的视觉重量"），
 * 所以改成圆形首字母——语义是"这是这个人"，不是"这里缺一张图"。
 */
const initial = props.member.name.trim().charAt(0).toUpperCase()
const strip = ref<StripItem[]>(
  works.value.slice(0, 4).map((photo) => ({ photo, state: 'thumb' as const }))
)

/* 数据换了就重建这条缩略图带（图片加载失败的 state 只在本地，不写回数据） */
watch(works, (list) => {
  strip.value = list.slice(0, 4).map((photo) => ({ photo, state: 'thumb' as const }))
})

function onImgError(item: StripItem): void {
  if (item.state === 'thumb') {
    item.state = 'full'
    return
  }
  item.state = 'gone'
}
</script>

<template>
  <article :id="'m-' + member.id" class="member glass reveal">
    <div class="member-head">
      <div class="member-avatar" aria-hidden="true">{{ initial }}</div>
      <div class="name silver">{{ member.name }}</div>
      <div v-if="member.titles.length" class="tags">
        <span v-for="t in member.titles" :key="t">{{ t }}</span>
      </div>
    </div>

    <!-- 没有作品时不再画一个 62px 高的虚线空框：
         那块框会占掉整张卡最大的视觉重量，让人以为卡是空的。
         2026-12-05：空卡那行字原本是写给维护者的操作提示
         （"把作品作者改成这位成员…"）。本站是纯静态站，没有服务器、
         不分访客与管理员，这句话对任何访问者都没有意义也藏不掉，
         所以改成面向访客的"作品整理中"。
         2026-12-06：连"作品整理中"也去掉了 —— 18 张空卡写同一句话，
         会被读成噪音而不是信息（写的人不知道它白占了位置）。
         现在空卡只有「名字 + 头衔 + 两个按钮」，以名字为主体。 -->
    <div v-if="works.length" class="member-works">
      <figure v-for="item in strip" :key="item.photo.f">
        <img
          v-if="item.state !== 'gone'"
          :src="
    assetUrl(item.state === 'thumb' ? 'images/thumbs/' + item.photo.f : 'images/' + item.photo.f)
          "
          loading="lazy"
          :alt="item.photo.t || '作品'"
          @error="onImgError(item)"
        />
      </figure>
    </div>

    <!-- 只有有作品的人才显示这一行；空卡不显示（v-if 而不是三元表达式） -->
    <div v-if="works.length" class="member-meta">
      已收录 {{ works.length }} 张 · 点开看全部
    </div>

    <div class="member-actions">
      <a
        class="member-link"
        :href="works.length ? 'gallery.html?a=' + encodeURIComponent(member.name) : 'gallery.html'"
        >{{ works.length ? '看作品' : '去作品集' }}</a
      >
      <button type="button" class="member-btn" @click="emit('card', member)">名片</button>
    </div>
  </article>
</template>
