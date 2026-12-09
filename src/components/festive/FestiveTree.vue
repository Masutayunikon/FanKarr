<template>
  <svg viewBox="0 0 40 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" class="festive-tree">
    <rect class="trunk" x="17" y="39" width="6" height="6" rx="1" />
    <path class="leaves" d="M20 25 34 41H6Z" />
    <path class="leaves leaves-mid" d="M20 18 31 33H9Z" />
    <path class="leaves leaves-mid2" d="M20 12 28.5 25h-17Z" />
    <path class="leaves leaves-top" d="M20 7l6.5 10h-13Z" />
    <path class="garland-line" d="M10.5 28.5c6 2.5 13 2.5 20-1M8.5 37.5c8 2.5 17 2 24-2" />
    <circle class="ball" cx="14" cy="22" r="1.6" style="--ball: var(--err)" />
    <circle class="ball" cx="24.5" cy="20.5" r="1.4" style="--ball: var(--accent); animation-delay: -.8s" />
    <circle class="ball" cx="17" cy="31.5" r="1.7" style="--ball: var(--gold); animation-delay: -1.6s" />
    <circle class="ball" cx="27" cy="34" r="1.6" style="--ball: var(--err); animation-delay: -.4s" />
    <circle class="ball" cx="11.5" cy="38" r="1.5" style="--ball: var(--ok); animation-delay: -1.2s" />
    <path class="star" d="M20 1l1.5 3.1 3.4.5-2.5 2.4.6 3.4-3-1.6-3 1.6.6-3.4-2.5-2.4 3.4-.5Z" />
  </svg>
</template>

<style scoped>
.festive-tree { pointer-events: none; overflow: visible; }
.trunk        { fill: color-mix(in srgb, var(--gold) 35%, var(--bg-hover)); }
.leaves       { fill: color-mix(in srgb, var(--ok) 50%, var(--bg-sidebar)); }
.leaves-mid   { fill: color-mix(in srgb, var(--ok) 56%, var(--bg-sidebar)); }
.leaves-mid2  { fill: color-mix(in srgb, var(--ok) 61%, var(--bg-sidebar)); }
.leaves-top   { fill: color-mix(in srgb, var(--ok) 66%, var(--bg-sidebar)); }
.garland-line { stroke: color-mix(in srgb, var(--gold) 70%, transparent); stroke-width: .9; stroke-linecap: round; }
.ball         { fill: var(--ball); animation: glow 2.4s ease-in-out infinite; }
.star         { fill: var(--gold); transform-origin: 20px 6px; animation: shine 3.2s ease-in-out infinite; }
@keyframes glow  { 0%, 100% { opacity: 1; } 50% { opacity: .45; } }
@keyframes shine { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: .75; transform: scale(.88); } }
@media (prefers-reduced-motion: reduce) {
  .ball, .star { animation: none; }
}
</style>
