<script setup lang="ts">
import { ws } from '@/composables/useWhitespace'
import { assetUrl } from '@/lib/assets'
/** 关于我们（对应旧版 about.html 的 <main> 内容，纯静态排版） */


</script>

<template>
<section class="page-head">
  <div class="wrap">
    <p class="eyebrow">About</p>
    <h1 class="silver">我们是谁</h1>
    <p>{{ ws(8) }}海南北纬18度椰青摄影联盟，海南本土覆盖中学生至大学生的青年摄影交流创作平台。{{ ws(8) }}我们用影像记录此刻，开启未来。{{ ws(6) }}</p>
  </div>
</section>
<section class="section">
  <div class="wrap">
    <div class="two-col">
      <div class="prose reveal">
        <h3 class="silver" style="margin-top:0">关于取名</h3>
        <p>{{ ws(12) }}首先是<b>北纬18度</b>。海南岛最南端的锦母角在北纬18度09分，18度线从岛南侧不远的海面掠过。{{ ws(12) }}这条纬线从岛屿南缘外侧经过，也掠过这里的每一片海。{{ ws(10) }}</p>
        <p>{{ ws(12) }}其次是<b>18岁</b>。18岁稍后，正值人生的中点。{{ ws(12) }}青春有热爱，才更具色彩。{{ ws(10) }}</p>
        <p>{{ ws(12) }}<b>椰青</b>是海南最日常的东西 —— 不算精致，但解渴、真诚、满地都是。{{ ws(12) }}我们喜欢这个意象。{{ ws(10) }}</p>
        <h3>我们在做什么</h3>
        <p>{{ ws(12) }}一起蹲机位、一起等天气。凌晨三点起床去追一场朝霞，{{ ws(12) }}或者为了台风外围的云，跑到海边吹一整晚的风。{{ ws(10) }}</p>
        <p>{{ ws(12) }}我们拍海岸的日出日落，也拍城市的夜色与灯火；{{ ws(12) }}拍银河和流星，也拍骑楼老街上的年俗与公期的锣鼓。{{ ws(10) }}</p>
        <h3>我们的名字缩写</h3>
        <p>{{ ws(12) }}<b>18N-MSPA</b> —— 18N 指北纬 18 度，MSPA 是联盟缩写，沿用自早期名称「中学生摄影联盟」时期。{{ ws(12) }}组织后来从中学生扩到大学生，缩写没有改。{{ ws(12) }}这个缩写和 logo 一起，构成了社团的视觉标识。{{ ws(10) }}</p>
      </div>
      <div class="reveal" data-delay="120">
        <div class="glass" style="padding:40px 32px;text-align:center">
<img class="about-logo" :src="assetUrl('images/mspa透明底.png')" alt="18N-MSPA logo" style="aspect-ratio:1402/1402" />
          <p class="muted" style="margin:0;font-size:0.875rem;line-height:1.9">{{ ws(14) }}相机与椰树<br />是海南与影像最直接的相遇{{ ws(12) }}</p>
        </div>
        <div class="glass" style="padding:32px;margin-top:18px">
          <p class="eyebrow" style="margin-bottom:14px">定位</p>
          <p style="margin:0;font-size:0.9375rem;line-height:1.9;color:var(--text-2)">{{ ws(14) }}成员以海南为主，覆盖中学生到大学生，同时也有散落在{{ ws(14) }}北京、上海、广州、深圳、香港、西安、重庆、长沙等地的伙伴。{{ ws(14) }}无论在哪，拍的都是同一件事 —— 此刻。{{ ws(12) }}</p>
        </div>
      </div>
    </div>
  </div>
</section>
<section class="section" style="padding-top:0">
  <div class="wrap">
    <div class="section-head reveal">
      <p class="eyebrow">Thanks</p>
      <h2 class="silver">鸣谢</h2>
      <p>一路同行，感谢这些伙伴。</p>
    </div>
    <div class="grid-3">
      <div class="card glass reveal" data-delay="0">
        <h3 style="margin-top:0">高校与联盟</h3>
        <p>海南高校摄影联盟<br />北京风光摄影联盟</p>
      </div>
      <div class="card glass reveal" data-delay="90">
        <h3 style="margin-top:0">社团与部落</h3>
        <p>寰宇追光部落<br />海口四中森蓝摄影社<br />海南侨中摄氏度摄影社</p>
      </div>
      <div class="card glass reveal" data-delay="180">
        <h3 style="margin-top:0">个人伙伴</h3>
        <p>yms<br />ted 倾斜的地平线</p>
      </div>
    </div>
  </div>
</section>
<section class="section" style="padding-top:0">
  <div class="wrap">
    <div class="quote glass reveal">
      <blockquote class="silver">{{ ws(10) }}「当按下快门的那一刻，时间就停在了这里。<br />{{ ws(10) }}影像的意义，在于把尽兴的瞬间变成一个永恒。」{{ ws(8) }}</blockquote>
      <cite>— 18N-MSPA</cite>
    </div>
  </div>
</section>
</template>
