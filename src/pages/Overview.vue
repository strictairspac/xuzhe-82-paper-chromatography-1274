<script setup lang="ts">
import { computed } from 'vue'
import { meta } from '../core/workspace'
import { evaluate } from '../domain/analysis'
import { scenarios } from '../domain/controls'
import { useWorkspace } from '../store'
import PlotPanel from '../components/PlotPanel.vue'

const app = useWorkspace()
const current = computed(() => app.state.runs[0]?.result ?? evaluate(app.state.items, scenarios[0].values))
</script>

<template>
  <main>
    <section class="hero">
      <div class="hero-copy">
        <span class="hero-kicker">{{ meta.direction }}</span>
        <h1>{{ meta.title.split('·').at(-1) }}</h1><p>{{ meta.intro }}</p>
        <div class="actions"><RouterLink class="app-link" to="/workbench">{{ meta.modules[2] }} →</RouterLink><RouterLink to="/records">{{ meta.modules[1] }}</RouterLink></div>
      </div>
      <div class="hero-figure"><PlotPanel :plot="current.plot" /></div>
    </section>
    <RouterLink class="card-desk-entry" to="/workbench#blue-card-desk" data-testid="card-desk-entry">
      <span class="cde-mark" aria-hidden="true">蓝</span>
      <span class="cde-copy">
        <strong>蓝斑练习卡 · 今日最后一轮领卡建议</strong>
        <span>读数 0.41、尺差 ±0.03；甲乙蓝档档心 0.40 / 0.44。工作台给出领卡建议与理由，同机双窗并发只发一张卡，复测后只重算待领建议、已领卡保留当时档号。</span>
      </span>
      <span class="cde-go">去领卡台 →</span>
    </RouterLink>
    <div class="overview-grid">
      <section class="panel"><h2>今日工作</h2><p>{{ meta.scenario }}</p><ol class="inline-list"><li v-for="step in meta.playbook.slice(0, 3)" :key="step">{{ step }}</li></ol></section>
      <section class="panel"><h2>工作区进度</h2><p>{{ app.state.items.length }} 条{{ meta.unit }} · {{ app.state.runs.length }} 份演算 · {{ app.state.handoffs.length }} 份已签发交接凭证</p>
        <RouterLink class="app-link" to="/handoff">查看{{ meta.modules[3] }}</RouterLink>
      </section>
    </div>
  </main>
</template>
