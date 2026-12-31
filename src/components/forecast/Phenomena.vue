<script setup lang="ts">
import { computed } from 'vue'
import { PHENOMENA, PHENO_GROUPS } from '@/data/forecast/phenomena'

/** 摄影圈天象词库：把追霞圈的黑话和气象判据对上（纯静态） */

const groups = computed(() =>
  PHENO_GROUPS.map((g) => ({
    name: g,
    items: PHENOMENA.filter((p) => p.group === g)
  })).filter((g) => g.items.length)
)

const total = PHENOMENA.length
</script>

<template>
  <section class="fc-pheno glass">
    <h3 class="fc-pheno-title">摄影圈天象词库<span>{{ total }} 个词条</span></h3>
    <p class="fc-pheno-intro">
      追霞的人不说“透光高积云 40%”，说的是「鱼鳞云」「排骨云」「云被烧穿」「耶稣光」。
      下面这些词条按「评级 → 出现条件 → 主要平台」整理好（少数词条另附一句简短的拍摄提示），
      每个机位的卡片里会列出此刻匹配到的几条，「今天白天 / 今晚」才成立的另起一行只列名字，不必全记。
    </p>

    <!-- 五个评级是什么意思，一次说清；后面每个词条的名字后面贴的就是这五个词 -->
    <p class="fc-pheno-rarity">
      <b>评级</b>按海南一年里能碰到几回算：
      <em class="ph-local is-每天">每天</em>几乎天天都有 ·
      <em class="ph-local is-常见">常见</em>一年几十次 ·
      <em class="ph-local is-少见">少见</em>一年几次 ·
      <em class="ph-local is-罕见">罕见</em>几年一次 ·
      <em class="ph-local is-几乎不可能">几乎不可能</em>听说过，没人拍到过
    </p>
    <p class="fc-pheno-rarity">
      这五个字是<b>海南口径</b>（北纬约 20°），本站有 18°N–53°N 的机位，
      同一个「几乎不可能」在漠河与三亚并不等价：
      冰晶类（钻石尘、46° 晕、日柱）在高纬明显更多，极光与夜光云则相反；
      白天的冰晶光学还随太阳高度改变出现钟点。
    </p>

    <div class="fc-pheno-grid">
      <details v-for="g in groups" :key="g.name" class="fc-pheno-group">
        <summary>{{ g.name }}<small>{{ g.items.length }} 条</small></summary>
        <dl>
          <template v-for="p in g.items" :key="p.key">
            <dt>
              {{ p.name }}
              <span v-if="p.alias" class="ph-alias">{{ p.alias }}</span>
              <em v-if="p.local" class="ph-local" :class="'is-' + p.local">{{ p.local }}</em>
            </dt>
            <dd>
              <span class="ph-line"><b>出现条件</b>{{ p.when }}</span>
              <span v-if="p.shoot" class="ph-line"><b>拍摄提示</b>{{ p.shoot }}</span>
              <span class="ph-line ph-plat"><b>平台</b>{{ p.platform }}</span>
            </dd>
          </template>
        </dl>
      </details>
    </div>

    <p class="fc-pheno-src">
      来源：WMO《国际云图》云属/云种命名；
      追霞圈「小烧/中烧/大烧」分级见
      <a href="http://news.cnhubei.com/content/2025-05/24/content_19201649.html" target="_blank" rel="noopener">荆楚网《小烧？中烧？大烧？追霞者网上分享火烧云情报》</a>；
      晕、幻日、环天顶弧等冰晶光学现象见
      <a href="https://zh.wikipedia.org/wiki/%E6%9A%88" target="_blank" rel="noopener">维基百科「晕」</a>；
      火烧云判据与 AOD 分级见
      <a href="https://www.sunsetbot.top/halo/" target="_blank" rel="noopener">SunsetBot 教程</a>；
      平台口语（天空调色盘、云被烧穿等）来自小红书/抖音追霞话题。
      <b>词条里的条件是为本站数据写的近似判据，不是严格气象定义。</b>
    </p>
  </section>
</template>
