<script setup lang="ts">
import type { Permission } from '@/lib/permissions'
import type { PlaceholderDiff } from '@/lib/placeholders'
import type { ProjectLanguage, TermItem } from '@/types/domain'
import { CheckCircle2, ChevronLeft, ChevronRight, Loader2, Save, Wand2 } from 'lucide-vue-next'

const props = defineProps<{
  platformName: string
  shared: string
  open: boolean
  focusLanguage?: string
  languages: ProjectLanguage[]
  sourceLanguageCode?: string
  hasPrev?: boolean
  hasNext?: boolean
  positionLabel?: string
  published: boolean
  dirty: boolean
  canReview: boolean
  canPublish: boolean
  navigating: boolean
  saving: boolean
  reviewing: boolean
  publishing: boolean
  translating: boolean
  error: string
  confirming: boolean
  can: (permission: Permission) => boolean
  placeholderDiff: (term: TermItem, code: string) => PlaceholderDiff
}>()
const emit = defineEmits<{
  focusLanguage: [code: string]
  close: []
  prev: []
  next: []
  keyUpdate: [term: TermItem]
  translationUpdate: [term: TermItem]
  translate: []
  review: []
  save: [advance?: boolean]
  resetDraft: []
  publish: []
}>()
const term = defineModel<TermItem | null>('term', { required: true })
const statusMeta = {
  draft: { label: '草稿', tone: '' },
  pending: { label: '待翻译', tone: 'warning' },
  review: { label: '待发布', tone: 'info' },
  published: { label: '已发布', tone: 'success' },
} as const
const busy = computed(() => props.navigating || props.saving || props.reviewing || props.publishing || props.translating)
const langFilter = ref<'all' | 'missing' | 'issues'>('all')

watch(() => term.value?.id, () => {
  langFilter.value = 'all'
  if (props.open)
    nextTick(() => focusTranslation())
})

function focusTranslation(event?: Event) {
  const code = props.focusLanguage || targetOnlyLanguages.value.find(lang => !term.value?.translations[lang.code]?.trim())?.code || targetOnlyLanguages.value[0]?.code
  if (!code)
    return
  const field = document.getElementById(`term-editor-${code}`)
  if (!(field instanceof HTMLTextAreaElement) || field.disabled)
    return
  event?.preventDefault()
  field.focus({ preventScroll: true })
  field.scrollIntoView({ block: 'center', inline: 'nearest' })
}

watch(busy, (working) => {
  if (!working && props.open && !props.error)
    focusTranslation()
}, { flush: 'post' })

function saveShortcut(event: KeyboardEvent) {
  if (event.isComposing || event.repeat || props.confirming || busy.value || !props.dirty || !props.can('term.edit'))
    return
  event.preventDefault()
  emit('save', event.shiftKey && props.hasNext)
}

function moveShortcut(event: KeyboardEvent, direction: -1 | 1) {
  if (event.isComposing || event.repeat || props.confirming || busy.value || event.ctrlKey || event.metaKey || event.shiftKey)
    return
  if (event.target instanceof HTMLElement && event.target.closest('[role="combobox"], [role="listbox"]'))
    return
  event.preventDefault()
  if (direction === 1 && props.hasNext)
    emit('next')
  if (direction === -1 && props.hasPrev)
    emit('prev')
}

function placeholderError(code: string) {
  if (!term.value)
    return ''
  const diff = props.placeholderDiff(term.value, code)
  return [diff.missing.length ? `缺少 ${diff.missing.join(', ')}` : '', diff.extra.length ? `多出 ${diff.extra.join(', ')}` : ''].filter(Boolean).join('；')
}

const sourceLanguage = computed(() => {
  if (!props.sourceLanguageCode)
    return null
  return props.languages.find(lang => lang.code === props.sourceLanguageCode) ?? null
})

const targetOnlyLanguages = computed(() => {
  if (!props.sourceLanguageCode)
    return props.languages
  return props.languages.filter(lang => lang.code !== props.sourceLanguageCode)
})

const missingTargetCount = computed(() => {
  if (!term.value)
    return 0
  return targetOnlyLanguages.value.filter(lang => !term.value!.translations[lang.code]?.trim()).length
})

const issueTargetCount = computed(() => {
  if (!term.value)
    return 0
  return targetOnlyLanguages.value.filter(lang => Boolean(placeholderError(lang.code))).length
})

const filteredTargetLanguages = computed(() => {
  if (!term.value || langFilter.value === 'all')
    return targetOnlyLanguages.value
  if (langFilter.value === 'missing')
    return targetOnlyLanguages.value.filter(lang => !term.value!.translations[lang.code]?.trim())
  return targetOnlyLanguages.value.filter(lang => Boolean(placeholderError(lang.code)))
})

const currentStatusMeta = computed(() => {
  if (!term.value)
    return statusMeta.draft
  return statusMeta[term.value.status] ?? statusMeta.draft
})
</script>

<template>
  <UiSheet :open="open" @update:open="value => { if (!value && !confirming) emit('close') }">
    <UiSheetContent class="term-editor-panel flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-[520px]" @open-auto-focus="focusTranslation" @keydown.ctrl.enter="saveShortcut" @keydown.meta.enter="saveShortcut" @keydown.alt.up="moveShortcut($event, -1)" @keydown.alt.down="moveShortcut($event, 1)">
      <template v-if="term">
        <UiSheetHeader class="border-b bg-muted/30 px-6 py-4">
          <div class="flex flex-wrap items-center justify-between gap-2 pr-8">
            <div class="flex items-center gap-2">
              <UiSheetTitle>词条详情</UiSheetTitle>
              <span
                :data-tone="currentStatusMeta.tone || undefined"
                class="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium"
                :class="currentStatusMeta.tone ? 'detail-badge' : 'border-border bg-muted/70 text-muted-foreground'"
              >
                <span class="status-dot size-1.5 rounded-full" />
                {{ currentStatusMeta.label }}
              </span>
            </div>
            <div v-if="positionLabel" class="flex items-center gap-1">
              <UiButton
                type="button"
                variant="outline"
                size="icon"
                class="size-7"
                aria-label="上一条词条" aria-keyshortcuts="Alt+ArrowUp" title="上一条 · Alt + ↑"
                :disabled="busy || confirming || !hasPrev"
                @click="emit('prev')"
              >
                <ChevronLeft class="size-3.5" />
              </UiButton>
              <span class="min-w-11 text-center text-xs tabular-nums text-muted-foreground">{{ navigating ? '加载中…' : positionLabel }}</span>
              <UiButton
                type="button"
                variant="outline"
                size="icon"
                class="size-7"
                aria-label="下一条词条" aria-keyshortcuts="Alt+ArrowDown" title="下一条 · Alt + ↓"
                :disabled="busy || confirming || !hasNext"
                @click="emit('next')"
              >
                <ChevronRight class="size-3.5" />
              </UiButton>
            </div>
          </div>
          <p v-if="shared" class="text-xs text-muted-foreground">
            修改译文将同步影响 {{ shared }}
          </p>
          <p v-if="term.key" class="truncate font-mono text-sm font-semibold text-primary" :title="term.key">
            {{ term.key }}
          </p>
          <UiSheetDescription>Ctrl / ⌘ + Enter 保存，加 Shift 保存并下一条。Alt + ↑ / ↓ 切换词条。AI 翻译需人工复核。</UiSheetDescription>
        </UiSheetHeader>
        <UiScrollArea :key="term.id" class="min-h-0 flex-1">
          <div class="space-y-6 p-6">
            <div class="grid grid-cols-[1fr_2fr] gap-3">
              <div class="space-y-2">
                <UiLabel for="term-editor-module">
                  {{ platformName ? `${platformName} · 模块` : '模块' }}
                </UiLabel>
                <UiInput id="term-editor-module" v-model="term.module" :disabled="busy || published || !can('term.structure')" />
              </div>
              <div class="space-y-2">
                <UiLabel for="term-editor-key">
                  Key
                </UiLabel>
                <UiInput id="term-editor-key" v-model="term.key" :disabled="busy || published || !can('term.structure')" @update:model-value="emit('keyUpdate', term)" />
              </div>
            </div>
            <div class="space-y-2">
              <UiLabel for="term-editor-description">
                上下文描述
              </UiLabel>
              <UiTextarea id="term-editor-description" v-model="term.description" class="min-h-24 resize-none" :disabled="busy || published || !can('term.description')" />
            </div>
            <div class="space-y-4">
              <div class="flex items-center justify-between gap-2">
                <h3 class="text-sm font-semibold">
                  多语言翻译 · {{ languages.length }} 个语种
                </h3>
                <UiButton v-permission="'term.translate'" variant="outline" size="sm" :disabled="busy" @click="emit('translate')">
                  <Loader2 v-if="translating" class="size-4 animate-spin" /><Wand2 v-else class="size-4" />AI 翻译
                </UiButton>
              </div>

              <div v-if="sourceLanguage" class="space-y-2 rounded-lg border border-primary/20 bg-primary/[0.04] p-3">
                <div class="flex items-center justify-between gap-2">
                  <UiLabel :for="`term-editor-${sourceLanguage.code}`" class="flex items-center gap-2">
                    <span>{{ sourceLanguage.name }}</span>
                    <code class="rounded bg-background px-1.5 py-0.5 font-mono text-xs font-normal text-muted-foreground">{{ sourceLanguage.code }}</code>
                  </UiLabel>
                  <span class="rounded bg-accent px-1.5 py-0.5 text-xs font-medium text-accent-foreground">原文</span>
                </div>
                <UiTextarea
                  :id="`term-editor-${sourceLanguage.code}`" v-model="term.translations[sourceLanguage.code]"
                  class="min-h-16 resize-none bg-background"
                  :disabled="busy || !can('term.translate')"
                  :aria-invalid="Boolean(placeholderError(sourceLanguage.code))"
                  :aria-describedby="placeholderError(sourceLanguage.code) ? `term-editor-error-${sourceLanguage.code}` : undefined"
                  @focus="emit('focusLanguage', sourceLanguage.code)"
                  @update:model-value="emit('translationUpdate', term)"
                />
                <p v-if="placeholderError(sourceLanguage.code)" :id="`term-editor-error-${sourceLanguage.code}`" class="text-xs text-destructive">
                  {{ placeholderError(sourceLanguage.code) }}
                </p>
              </div>

              <div v-if="targetOnlyLanguages.length > 0" class="flex flex-wrap items-center gap-1.5" role="group" aria-label="筛选目标语种">
                <button
                  type="button"
                  class="rounded-md border px-2.5 py-1 text-xs transition-colors"
                  :class="langFilter === 'all' ? 'border-primary/30 bg-accent font-medium text-accent-foreground' : 'border-border bg-card text-muted-foreground hover:text-foreground'"
                  :aria-pressed="langFilter === 'all'"
                  @click="langFilter = 'all'"
                >
                  全部 ({{ targetOnlyLanguages.length }})
                </button>
                <button
                  type="button"
                  class="rounded-md border px-2.5 py-1 text-xs transition-colors"
                  :class="langFilter === 'missing' ? 'border-primary/30 bg-accent font-medium text-accent-foreground' : 'border-border bg-card text-muted-foreground hover:text-foreground'"
                  :aria-pressed="langFilter === 'missing'"
                  @click="langFilter = 'missing'"
                >
                  待补译 ({{ missingTargetCount }})
                </button>
                <button
                  type="button"
                  class="rounded-md border px-2.5 py-1 text-xs transition-colors"
                  :class="langFilter === 'issues' ? 'border-primary/30 bg-accent font-medium text-accent-foreground' : 'border-border bg-card text-muted-foreground hover:text-foreground'"
                  :aria-pressed="langFilter === 'issues'"
                  @click="langFilter = 'issues'"
                >
                  占位符异常 ({{ issueTargetCount }})
                </button>
              </div>

              <div v-if="filteredTargetLanguages.length === 0 && targetOnlyLanguages.length > 0" class="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                <p>当前筛选条件下没有需要处理的目标语种。</p>
                <UiButton type="button" variant="ghost" size="sm" class="mt-2 h-7 text-xs" @click="langFilter = 'all'">
                  显示全部目标语种
                </UiButton>
              </div>

              <div v-for="language in filteredTargetLanguages" :key="language.code" class="space-y-2">
                <UiLabel :for="`term-editor-${language.code}`" class="flex items-center gap-2">
                  <span>{{ language.name }}</span>
                  <code class="rounded bg-muted px-1.5 py-0.5 font-mono text-xs font-normal text-muted-foreground">{{ language.code }}</code>
                </UiLabel>
                <UiTextarea
                  :id="`term-editor-${language.code}`" v-model="term.translations[language.code]"
                  class="min-h-16 resize-none"
                  :disabled="busy || !can('term.translate')"
                  :aria-invalid="Boolean(placeholderError(language.code))"
                  :aria-describedby="placeholderError(language.code) ? `term-editor-error-${language.code}` : undefined"
                  @focus="emit('focusLanguage', language.code)"
                  @update:model-value="emit('translationUpdate', term)"
                />
                <p v-if="placeholderError(language.code)" :id="`term-editor-error-${language.code}`" class="text-xs text-destructive">
                  {{ placeholderError(language.code) }}
                </p>
              </div>
            </div>
            <div class="space-y-2 border-t pt-4 text-xs text-muted-foreground">
              <p>最后更新：{{ term.updated_at || term.updatedAt || '暂无记录' }}</p>
              <p v-for="(entry, index) in term.history" :key="index">
                {{ entry.time }} · {{ entry.user }} · {{ entry.action }}
              </p>
            </div>
          </div>
        </UiScrollArea>
        <p v-if="error" class="px-4 text-sm text-destructive" role="alert">
          {{ error }}
        </p>
        <div v-if="dirty" class="flex items-center justify-between border-t bg-accent/40 px-5 py-1 text-xs text-muted-foreground">
          <span role="status">有未保存的修改</span>
          <UiButton variant="ghost" size="sm" class="h-7 text-xs" :disabled="busy" @click="emit('resetDraft')">
            还原本条修改
          </UiButton>
        </div>
        <UiSheetFooter class="flex-row flex-wrap border-t bg-muted/30 p-4">
          <UiButton variant="outline" :disabled="busy" @click="emit('close')">
            取消
          </UiButton>
          <UiButton v-if="canReview" v-permission="'term.review'" variant="outline" :disabled="busy" @click="emit('review')">
            <CheckCircle2 class="size-4" />{{ dirty ? '保存并校对通过' : '校对通过' }}
          </UiButton>
          <UiButton v-permission="'term.edit'" aria-keyshortcuts="Control+Enter Meta+Enter" :disabled="!dirty || busy" @click="emit('save')">
            <Loader2 v-if="saving" class="size-4 animate-spin" /><Save v-else class="size-4" />保存修改
          </UiButton>
          <UiButton v-if="hasNext && dirty" v-permission="'term.edit'" aria-keyshortcuts="Control+Shift+Enter Meta+Shift+Enter" variant="outline" :disabled="busy" @click="emit('save', true)">
            保存并下一条<ChevronRight class="size-4" />
          </UiButton>
          <UiButton v-if="canPublish" v-permission="'term.publish'" :disabled="busy || dirty" @click="emit('publish')">
            发布词条
          </UiButton>
        </UiSheetFooter>
      </template>
    </UiSheetContent>
  </UiSheet>
</template>
