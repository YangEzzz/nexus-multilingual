<script setup lang="ts">
import { CheckCircle2, ClipboardCheck, Languages, Layers } from 'lucide-vue-next'
import { computed } from 'vue'

interface Summary {
  total: number
  ready_review_count: number
  status_counts: { pending: number, published: number }
}
const props = defineProps<{ summary: Summary, selected: string, disabled: boolean }>()
const emit = defineEmits<{ select: [status: 'all' | 'pending' | 'ready_review' | 'published'] }>()
const rate = computed(() => props.summary.total ? Math.round(props.summary.status_counts.published / props.summary.total * 100) : 0)
const cards = computed(() => [
  { id: 'all', label: '词条总量', icon: Layers, tone: undefined, value: props.summary.total },
  { id: 'pending', label: '待翻译', icon: Languages, value: props.summary.status_counts.pending, tone: 'warning' },
  { id: 'ready_review', label: '待校对', icon: ClipboardCheck, value: props.summary.ready_review_count, tone: 'info' },
  { id: 'published', label: '已发布', icon: CheckCircle2, value: `${rate.value}%`, tone: 'success' },
] as const)
</script>

<template>
  <div role="group" aria-label="项目词条统计与状态快捷筛选" class="term-stats workspace-panel grid grid-cols-2 gap-2 rounded-xl p-2 @min-[46rem]:grid-cols-4">
    <button
      v-for="card in cards" :key="card.id" type="button" :data-tone="card.tone"
      class="relative grid min-w-0 grid-cols-1 items-center gap-x-3 gap-y-1.5 rounded-lg p-2.5 text-left transition-colors focus-visible:outline-offset-1 disabled:cursor-not-allowed disabled:opacity-60 @min-[34rem]:grid-cols-[auto_1fr] @min-[34rem]:px-4 @min-[34rem]:py-3"
      :aria-pressed="selected === card.id" :disabled="disabled" @click="emit('select', card.id)"
    >
      <component :is="card.icon" class="stat-icon row-span-2 hidden size-10 rounded-xl p-2.5 @min-[34rem]:block" />
      <span class="text-[13px] text-muted-foreground">{{ card.label }}</span>
      <span class="flex items-center gap-2 text-lg leading-none font-semibold tracking-tight tabular-nums @min-[34rem]:text-[23px]">
        {{ card.value }}
        <span v-if="card.id === 'published'" aria-hidden="true" class="hidden h-1.5 w-12 overflow-hidden rounded-full bg-muted @min-[38rem]:block">
          <span class="detail-progress block h-full rounded-full" :style="{ width: card.value }" />
        </span>
      </span>
    </button>
  </div>
</template>

<style scoped>
.stat-icon {
  color: var(--content-tone, var(--primary));
  background: color-mix(in srgb, currentColor 11%, var(--card));
}
button[aria-pressed='false']:hover:not(:disabled) {
  background: color-mix(in srgb, var(--muted) 65%, var(--card));
}
button[aria-pressed='true'] {
  color: var(--primary);
  background: color-mix(in srgb, var(--primary) 6%, var(--card));
}
button[aria-pressed='true']::after {
  content: '';
  position: absolute;
  right: 14px;
  top: 14px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--primary);
}
</style>
