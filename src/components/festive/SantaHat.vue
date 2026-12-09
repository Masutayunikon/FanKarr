<template>
  <svg viewBox="0 0 40 32" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" class="santa-hat">
    <path class="hat-body" d="M5 24C8 13 17 4 30 4.5c4 .2 6 3.4 3.6 6C29 15 28.5 19 31 24Z" />
    <path class="hat-shade" d="M24 6.5c-5 3-8.5 9.5-9.5 17.5H31c-2.5-5-2-9.2 2.6-13.5-2 .6-5.6-.6-9.6-4Z" />
    <rect class="hat-trim" x="2.5" y="21" width="31.5" height="7.5" rx="3.75" />
    <circle class="hat-trim" cx="34" cy="8.5" r="4.2" />
  </svg>
</template>

<style scoped>
.santa-hat   { pointer-events: none; overflow: visible; }
.hat-body    { fill: var(--err); }
.hat-shade   { fill: color-mix(in srgb, var(--err) 70%, black); opacity: .45; }
.hat-trim    { fill: var(--text-primary); }
</style>
