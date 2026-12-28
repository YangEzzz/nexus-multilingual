<script setup lang="ts">
import type { PlaceholderDiff } from '@/lib/placeholders'
import type { ProjectLanguage, TermItem } from '@/types/domain'
import { computed, onScopeDispose, ref } from 'vue'
import { toast } from 'vue-sonner'
import { errorMessage } from '@/lib/errors'
import { applyTranslation } from '@/lib/terms'
import TranslationDiff from './TranslationDiff.vue'

const props = defineProps<{
  terms: TermItem[]
  languages: ProjectLanguage[]
  source?: string
  drawer: boolean
  allowed: boolean
  translate: (term: TermItem, codes: string[]) => Promise<'success' | 'skipped'>
  save: (term: TermItem, draft: TermItem) => Promise<void>
  diff: (term: TermItem, code: string) => PlaceholderDiff
}>()
const emit = defineEmits<{ close: [saved: number] }>()
interface Suggestion {
  code: string
  text: string
  accepted: boolean
}
interface Job {
  term: TermItem
  codes: string[]
  changes: Suggestion[]
  error: string
  saveError: string
  saved: boolean
}
const targets = computed(() => props.languages.filter(lang => lang.code !== props.source))
const chosen = ref(targets.value.map(lang => lang.code))
const overwrite = ref(false)
const plan = computed(() => props.terms.flatMap((term) => {
  if ((!props.drawer && term.status === 'published') || !term.key || (!term.description?.trim() && !Object.values(term.translations).some(text => text.trim())))
    return []
  const codes = chosen.value.filter(code => overwrite.value || !term.translations[code]?.trim())
  return codes.length ? [{ term, codes, changes: [], error: '', saveError: '', saved: false }] : []
}))
const jobs = ref<Job[]>([])
const running = ref(false)
const saving = ref(false)
const stop = ref(false)
const completed = ref(0)
const failures = ref(0)
const total = ref(0)
const saved = ref(0)
const confirmClose = ref(false)
const filter = ref('all')
const limit = ref(20)
const failed = computed(() => jobs.value.filter(job => job.error && !job.saved))
function selectedChanges(job: Job) {
  return job.changes.filter(change => change.accepted && change.text !== job.term.translations[change.code])
}
const pending = computed(() => jobs.value.filter(job => !job.saved && selectedChanges(job).length))
const changed = computed(() => jobs.value.filter(job => !job.saved && job.changes.length))
const visible = computed(() => {
  if (filter.value === 'failed')
    return failed.value
  if (filter.value === 'changed')
    return changed.value
  return jobs.value.filter(job => !job.saved)
})
let active = true
onScopeDispose(() => {
  active = false
})

function issue(job: Job, change: Suggestion) {
  if (!change.text.trim())
    return '译文不能为空'
  const term = job.term
  const diff = props.diff({ ...term, translations: { ...term.translations, [change.code]: change.text } }, change.code)
  return [diff.missing.length ? `缺少 ${diff.missing.join('、')}` : '', diff.extra.length ? `多出 ${diff.extra.join('、')}` : ''].filter(Boolean).join('，')
}

async function run(retry = false) {
  if (running.value || saving.value || !props.allowed || confirmClose.value)
    return
  if (!retry)
    jobs.value = plan.value
  limit.value = 20
  const queue = retry ? failed.value.slice() : jobs.value
  total.value = queue.length
  completed.value = 0
  failures.value = 0
  running.value = true
  stop.value = false
  filter.value = 'all'
  let index = 0
  async function worker() {
    while (index < queue.length) {
      if (!active || !props.allowed || stop.value)
        break
      const job = queue[index++]
      if (!job)
        break
      job.error = ''
      const draft = { ...job.term, translations: { ...job.term.translations } }
      try {
        const result = await props.translate(draft, job.codes)
        if (result !== 'success')
          throw new Error('翻译已中断')
        job.changes = job.codes.flatMap((code) => {
          const text = draft.translations[code]
          return text?.trim() && text !== job.term.translations[code] ? [{ code, text, accepted: true }] : []
        })
      }
      catch (error) {
        failures.value++
        job.error = errorMessage(error)
      }
      finally {
        completed.value++
      }
    }
  }
  await Promise.all([worker(), worker(), worker()])
  for (const job of queue.slice(index))
    job.error = '已停止，尚未翻译'
  running.value = false
}

function close() {
  if (running.value || saving.value)
    return
  if (changed.value.length) {
    confirmClose.value = true
    return
  }
  emit('close', saved.value)
}

async function accept() {
  if (running.value || saving.value || !props.allowed || confirmClose.value)
    return
  saving.value = true
  filter.value = 'all'
  for (const job of pending.value.slice()) {
    if (!active || !props.allowed)
      break
    const accepted = selectedChanges(job)
    const draft = { ...job.term, translations: { ...job.term.translations } }
    const values = Object.fromEntries(accepted.map(change => [change.code, change.text]))
    applyTranslation(draft, values, Object.keys(values))
    job.saveError = ''
    try {
      await props.save(job.term, draft)
      job.saved = true
      saved.value++
    }
    catch (error) {
      job.saveError = errorMessage(error)
    }
  }
  saving.value = false
  if (pending.value.length) {
    toast.error('部分译文保存失败，请检查后重试')
  }
  else if (!failed.value.length) {
    emit('close', saved.value)
  }
}
</script>

<template>
  <UiDialog open @update:open="value => { if (!value) close() }">
    <UiDialogContent class="flex w-[calc(100%-2rem)] max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl" :show-close-button="!running && !saving" @interact-outside.prevent>
      <UiDialogHeader class="border-b px-5 py-4 pr-12 text-left">
        <UiDialogTitle>{{ jobs.length ? '复核 AI 译文' : 'AI 翻译' }}</UiDialogTitle>
        <UiDialogDescription>
          {{ jobs.length ? '逐个语种编辑建议或取消勾选以保留原译文。' : `已选 ${terms.length} 条词条，默认仅补齐缺失的目标语言。` }}
        </UiDialogDescription>
      </UiDialogHeader>
      <div v-if="!jobs.length" class="space-y-4 overflow-auto p-5">
        <fieldset>
          <legend class="mb-2 text-sm font-medium">
            目标语言
          </legend>
          <div class="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <label v-for="lang in targets" :key="lang.code" class="flex cursor-pointer items-center gap-2 rounded-md border p-2 text-sm hover:bg-muted has-checked:border-primary/40 has-checked:bg-accent">
              <input v-model="chosen" type="checkbox" class="size-4 accent-primary" :value="lang.code">
              <span class="truncate">{{ lang.name }} · {{ lang.code }}</span>
            </label>
          </div>
        </fieldset>
        <label class="flex cursor-pointer items-center gap-2 text-sm">
          <input v-model="overwrite" type="checkbox" class="size-4 accent-primary">为已有译文生成替换建议
        </label>
        <p class="text-sm text-muted-foreground" role="status">
          <template v-if="!chosen.length">
            请选择目标语言。
          </template>
          <template v-else-if="!plan.length">
            没有可翻译的缺失项。可勾选替换建议，或检查词条状态和参考内容。
          </template>
          <template v-else>
            将翻译 {{ plan.length }} 条，跳过 {{ terms.length - plan.length }} 条。复核后再{{ drawer ? '应用到草稿' : '保存' }}。
          </template>
        </p>
      </div>
      <div v-else-if="running" class="space-y-3 p-5" role="status">
        <div class="flex justify-between text-sm">
          <span>{{ stop ? '等待进行中的请求完成' : '正在翻译' }}</span>{{ completed }} / {{ total }}
        </div>
        <p class="text-xs text-muted-foreground">
          成功 {{ completed - failures }} 条 · 失败 {{ failures }} 条 · 剩余 {{ total - completed }} 条
        </p>
        <progress :value="completed" :max="total" class="h-2 w-full accent-primary" />
      </div>
      <template v-else>
        <div class="flex flex-wrap items-center gap-2 px-4 pt-3">
          <UiButton v-for="tab in [{ id: 'all', label: '全部' }, { id: 'changed', label: `有变更 ${changed.length}` }, { id: 'failed', label: `失败或停止 ${failed.length}` }]" :key="tab.id" size="sm" :variant="filter === tab.id ? 'secondary' : 'ghost'" :aria-pressed="filter === tab.id" @click="filter = tab.id; limit = 20">
            {{ tab.label }}
          </UiButton>
          <UiButton v-if="failed.length" size="sm" variant="outline" :disabled="saving || !allowed || confirmClose" @click="run(true)">
            重试失败项
          </UiButton>
        </div>
        <div class="min-h-0 space-y-4 overflow-auto p-4">
          <p v-if="!visible.length" class="py-4 text-center text-sm text-muted-foreground">
            当前没有待处理的结果
          </p>
          <article v-for="job in visible.slice(0, limit)" :key="job.term.id" class="space-y-3 rounded-lg border p-3 text-sm">
            <div>
              <h3 class="break-all font-mono font-semibold">
                {{ job.term.key }}
              </h3>
              <p class="mt-1 break-words text-muted-foreground">
                {{ (source && job.term.translations[source]) || job.term.description }}
              </p>
            </div>
            <p v-if="!job.error && !job.changes.length" class="text-muted-foreground">
              建议与原译文一致
            </p>
            <p v-if="job.error || job.saveError" class="text-destructive" role="alert">
              {{ job.error || job.saveError }}
            </p>
            <div v-for="change in job.changes" :key="change.code" class="space-y-2 border-t pt-3">
              <label class="flex cursor-pointer items-center gap-2 font-medium">
                <input v-model="change.accepted" type="checkbox" class="size-4 accent-primary" :disabled="saving">
                {{ languages.find(lang => lang.code === change.code)?.name }} · {{ change.accepted ? '采纳建议' : '保留原译文' }}
              </label>
              <div class="grid gap-2 sm:grid-cols-2">
                <div class="rounded-md bg-muted p-2">
                  <p class="mb-1 text-xs text-muted-foreground">
                    原译文
                  </p>
                  <p class="whitespace-pre-wrap break-words">
                    {{ job.term.translations[change.code] || '未填写' }}
                  </p>
                </div>
                <label class="space-y-1 text-xs text-primary">建议译文
                  <UiTextarea v-model="change.text" class="min-h-16 border-primary/40 text-sm text-foreground" :aria-label="`${job.term.key} ${change.code} 建议译文`" :disabled="saving || !change.accepted" />
                </label>
              </div>
              <TranslationDiff v-if="change.accepted && job.term.translations[change.code]" :original="job.term.translations[change.code] || ''" :suggestion="change.text" />
              <p v-if="change.accepted && issue(job, change)" class="text-destructive">
                {{ issue(job, change) }}
              </p>
            </div>
          </article>
          <UiButton v-if="visible.length > limit" variant="outline" @click="limit += 20">
            显示更多
          </UiButton>
        </div>
      </template>
      <UiDialogFooter class="flex-wrap items-stretch gap-2 border-t p-4 sm:items-center">
        <UiButton v-if="running" variant="outline" :disabled="stop" @click="stop = true">
          停止翻译
        </UiButton>
        <template v-else-if="confirmClose">
          <UiButton variant="outline" @click="confirmClose = false">
            继续复核
          </UiButton>
          <UiButton variant="destructive" @click="emit('close', saved)">
            舍弃未保存的建议
          </UiButton>
        </template>
        <template v-else>
          <span v-if="saved" role="status" class="mr-auto text-xs text-muted-foreground">已保存 {{ saved }} 条</span>
          <UiButton variant="outline" :disabled="saving" @click="close">
            {{ jobs.length ? '关闭' : '取消' }}
          </UiButton>
          <UiButton v-if="!jobs.length" :disabled="!allowed || !plan.length" @click="run()">
            开始翻译
          </UiButton>
          <UiButton v-else :disabled="saving || !allowed || !pending.length || pending.some(job => job.changes.some(change => change.accepted && !change.text.trim()))" @click="accept">
            {{ saving ? '正在应用…' : drawer ? '应用到草稿' : `采纳并保存 ${pending.length} 条` }}
          </UiButton>
        </template>
      </UiDialogFooter>
    </UiDialogContent>
  </UiDialog>
</template>
