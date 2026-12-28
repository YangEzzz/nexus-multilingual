<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ original: string, suggestion: string }>()
const part = computed(() => difference(props.original, props.suggestion))

function difference(original: string, suggestion: string) {
  const before = Array.from(original)
  const after = Array.from(suggestion)
  const length = Math.min(before.length, after.length)
  let start = 0
  let end = 0
  while (start < length && before[start] === after[start])
    start++
  while (end < length - start && before[before.length - 1 - end] === after[after.length - 1 - end])
    end++
  // Keep a changed Latin word readable even when only its middle differs.
  const insideWord = (text: string[], offset: number) =>
    /[\p{Script=Latin}\p{Number}]/u.test(text[offset - 1] ?? '')
    && /[\p{Script=Latin}\p{Number}]/u.test(text[offset] ?? '')
  while (start > 0 && (insideWord(before, start) || insideWord(after, start)))
    start--
  while (end > 0 && (insideWord(before, before.length - end) || insideWord(after, after.length - end)))
    end--
  return {
    removed: before.slice(start, before.length - end).join(''),
    added: after.slice(start, after.length - end).join(''),
  }
}
</script>

<template>
  <div v-if="original !== suggestion" class="flex flex-wrap items-baseline gap-2 text-xs" aria-label="译文变更">
    <del v-if="part.removed" class="whitespace-pre-wrap break-all rounded bg-destructive/10 px-1.5 py-1 text-destructive">{{ part.removed }}</del>
    <ins v-if="part.added" class="whitespace-pre-wrap break-all rounded bg-accent px-1.5 py-1 text-accent-foreground no-underline">{{ part.added }}</ins>
  </div>
</template>
