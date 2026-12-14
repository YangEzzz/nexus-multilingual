<script setup lang="ts">
import type { Project } from '@/types/domain'
import { Loader2, RotateCcw, Wand2 } from 'lucide-vue-next'
import { computed, nextTick, onMounted, ref } from 'vue'
import { toast } from 'vue-sonner'
import { saveDefaultPrompt } from '@/api/ai'
import { getProject, updateProject } from '@/api/projects'
import { usePermission } from '@/composables/use-permission'
import { applyDefaultPrompt, defaultPrompt, promptStorageReady, refreshDefaultPrompt } from '@/composables/use-translation-prompt'
import { errorMessage } from '@/lib/errors'
import { DEFAULT_TRANSLATION_PROMPT } from '@/lib/terms'

const props = defineProps<{ projectId?: number, projectName?: string }>()
const emit = defineEmits<{ close: [], saved: [prompt: string], busy: [value: boolean] }>()
const { can } = usePermission()
const global = props.projectId === undefined
const draft = ref('')
const original = ref('')
const loading = ref(true)
const saving = ref(false)
const failure = ref('')
const loaded = ref(false)
const fallback = computed(() => global ? DEFAULT_TRANSLATION_PROMPT : defaultPrompt.value)
const inherited = ref(false)
const writable = computed(() => loaded.value && (global ? can('ai.settings') && promptStorageReady.value : can('project.prompt') && !!props.projectId))
const editorId = global ? 'default-prompt' : 'project-prompt'
const variables = [{ key: '{description}', label: '词条描述' }, { key: '{translations}', label: '已有译文' }]

async function load() {
  loading.value = true
  failure.value = ''
  try {
    await refreshDefaultPrompt()
    const value = global ? defaultPrompt.value : (await getProject<Project>(props.projectId!)).data.ai_prompt || ''
    inherited.value = !global && !value.trim()
    original.value = value
    draft.value = value || fallback.value
    loaded.value = true
  }
  catch (error) {
    failure.value = errorMessage(error, '读取提示词失败')
  }
  finally {
    loading.value = false
  }
}

function restore() {
  inherited.value = !global
  draft.value = fallback.value
}

async function insert(key: string) {
  const field = document.getElementById(editorId) as HTMLTextAreaElement
  const start = field.selectionStart
  draft.value = draft.value.slice(0, start) + key + draft.value.slice(field.selectionEnd)
  inherited.value = false
  await nextTick()
  field.focus()
  field.setSelectionRange(start + key.length, start + key.length)
}

async function save() {
  if (!writable.value || saving.value || !draft.value.trim())
    return
  const value = inherited.value ? '' : draft.value.trim()
  saving.value = true
  emit('busy', true)
  failure.value = ''
  try {
    if (global) {
      await saveDefaultPrompt(value === DEFAULT_TRANSLATION_PROMPT ? '' : value)
      applyDefaultPrompt(value)
    }
    else {
      await updateProject(props.projectId!, { data: { ai_prompt: value } })
    }
    original.value = value
    draft.value = value || fallback.value
    toast.success(global ? '全局默认提示词已保存' : '项目提示词已保存')
    emit('saved', value)
  }
  catch (error) {
    failure.value = errorMessage(error, '保存提示词失败')
  }
  finally {
    saving.value = false
    emit('busy', false)
  }
}
onMounted(load)
</script>

<template>
  <div class="grid min-w-0 gap-4">
    <div>
      <h2 class="flex items-center gap-2 text-base font-semibold">
        <Wand2 class="size-4 text-primary" />{{ global ? '全局默认提示词' : '项目提示词' }}
      </h2>
      <p class="mt-2 break-words text-sm leading-6 text-muted-foreground">
        {{ global ? '适用于所有未自定义提示词的项目。单次批量翻译可临时覆盖。' : `${projectName} · ${inherited ? '跟随全局默认，编辑后将改为项目自定义。' : '自定义内容仅对这个项目生效。'}` }}
      </p>
    </div>
    <Loader2 v-if="loading" class="size-5 animate-spin" />
    <template v-else-if="loaded">
      <div class="flex flex-wrap items-center gap-2">
        <button v-for="item in variables" :key="item.key" type="button" class="rounded-md bg-accent px-2 py-1 text-xs text-accent-foreground" :disabled="saving || !writable" @click="insert(item.key)">
          {{ item.label }} <code>{{ item.key }}</code>
        </button>
      </div>
      <UiTextarea :id="editorId" v-model="draft" aria-label="翻译提示词" class="min-h-56 resize-y p-3 text-sm leading-6" :disabled="saving || !writable" @input="inherited = false" />
      <p class="text-xs leading-5 text-muted-foreground">
        点击变量可插入到光标处。系统自动添加 JSON 输出要求。
      </p>
      <p v-if="global && !promptStorageReady" class="text-sm text-muted-foreground">
        当前使用内置模板。数据库迁移完成后可修改全局默认值。
      </p>
    </template>
    <p v-if="failure" class="text-sm text-destructive" role="alert">
      {{ failure }}
    </p>
    <div class="flex flex-wrap items-center gap-2">
      <UiButton v-if="!loaded && !loading" variant="outline" @click="load">
        重新加载
      </UiButton>
      <UiButton v-if="writable" size="sm" variant="ghost" :disabled="saving" @click="restore">
        <RotateCcw class="size-4" />{{ global ? '恢复内置模板' : '跟随全局默认' }}
      </UiButton>
      <span class="flex-1" />
      <UiButton v-if="!global" variant="outline" :disabled="saving" @click="emit('close')">
        取消
      </UiButton>
      <UiButton v-if="writable" :disabled="saving || !draft.trim() || (inherited ? '' : draft.trim()) === original" @click="save">
        <Loader2 v-if="saving" class="size-4 animate-spin" />{{ global ? '保存全局提示词' : '保存项目提示词' }}
      </UiButton>
    </div>
  </div>
</template>
