<template>
  <div class="garland" aria-hidden="true">
    <svg class="garland-wire" :viewBox="`0 0 ${count * 10} 10`" preserveAspectRatio="none">
      <path :d="wire" vector-effect="non-scaling-stroke" />
    </svg>
    <span
        v-for="i in count"
        :key="i"
        class="bulb"
        :style="{
          left: `${((i - 0.5) / count) * 100}%`,
          '--bulb': colors[(i - 1) % colors.length],
          animationDelay: `${((i * 7) % 11) * -0.23}s`,
        }"
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(defineProps<{ count?: number }>(), { count: 8 })

// Couleurs du thème : rouge, or, vert, accent
const colors = ['var(--err)', 'var(--gold)', 'var(--ok)', 'var(--accent)']

// Un feston par ampoule, l'ampoule pend au point bas
const wire = computed(() => {
  let d = 'M0 1'
  for (let i = 0; i < props.count; i++) d += ` Q${i * 10 + 5} 9 ${i * 10 + 10} 1`
  return d
})
</script>

<style scoped>
.garland {
  position: absolute;
  inset-inline: 0;
  top: 0;
  height: 18px;
  pointer-events: none;
}
.garland-wire {
  position: absolute;
  inset: 0 0 auto;
  width: 100%;
  height: 12px;
  overflow: visible;
}
.garland-wire path {
  fill: none;
  stroke: var(--border);
  stroke-width: 1.25;
}
.bulb {
  position: absolute;
  top: 5px;
  width: 6px;
  height: 9px;
  margin-left: -3px;
  border-radius: 50% 50% 50% 50% / 40% 40% 60% 60%;
  border-top: 2px solid var(--text-muted);
  background: var(--bulb);
  box-shadow: 0 0 6px 1px color-mix(in srgb, var(--bulb) 55%, transparent);
  animation: twinkle 2.6s ease-in-out infinite;
}
@keyframes twinkle {
  0%, 100% { opacity: 1; }
  50%      { opacity: .4; box-shadow: none; }
}
@media (prefers-reduced-motion: reduce) {
  .bulb { animation: none; }
}
</style>
