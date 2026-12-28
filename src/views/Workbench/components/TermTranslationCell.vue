<script setup lang="ts">
import type { PlaceholderDiff } from '@/lib/placeholders'
import type { ProjectLanguage } from '@/types/domain'
import { computed, useId } from 'vue'

const props = defineProps<{
  language: ProjectLanguage
  identifier: string | number
  editing: boolean
  disabled: boolean
  source: boolean
  diff: PlaceholderDiff
}>()
const value = defineModel<string>()
const warningId = useId()
const warning = computed(() => {
  const { missing, extra } = props.diff
  return [
    missing.length && `缺少 ${missing.join(', ')}`,
    extra.length && `多出 ${extra.join(', ')}`,
  ].filter(Boolean).join('，')
})
</script>

<template>
  <div class="min-h-[44px] relative">
    <UiTextarea
      v-if="editing"
      v-model="value"
      :disabled="disabled"
      :aria-label="`${identifier} · ${language.name}`"
      :aria-invalid="Boolean(warning)"
      :aria-describedby="warning ? warningId : undefined"
      class="w-full min-h-[44px] p-1.5 text-sm shadow-none bg-background border-primary/20 focus-visible:ring-1 focus-visible:ring-primary/20 resize-none transition-all leading-relaxed"
      :class="warning ? 'border-destructive focus-visible:ring-destructive/30' : ''"
      :placeholder="`输入 ${language.name}...`"
    />
    <div
      v-else
      class="line-clamp-4 min-h-11 w-full rounded border border-transparent p-1.5 text-sm leading-relaxed break-words whitespace-pre-wrap"
      :class="[
        !value ? 'empty-translation-cell' : source ? 'font-medium text-foreground' : 'text-foreground/85',
        warning ? 'border-destructive/40 bg-destructive/5 text-destructive dark:text-destructive' : '',
      ]"
    >
      {{ value || '尚未填写' }}
    </div>
    <p v-if="warning" :id="warningId" class="mt-1 text-xs leading-tight text-destructive">
      {{ warning }}
    </p>
  </div>
</template>
