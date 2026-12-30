<script setup lang="ts">
import type { Project as I18nProject, ProjectLanguage } from '@/types/domain'
import { ArrowRight, CalendarDays, Copy, Folder, Languages, Loader2, Pencil, Plus, RefreshCcw, Search, Trash2, Wand2, X } from 'lucide-vue-next'
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { createProject, deleteProject, listProjects, updateProject, updateProjectLanguages } from '@/api/projects'
import TranslationPromptEditor from '@/components/TranslationPromptEditor.vue'
import { usePermission } from '@/composables/use-permission'
import { fetchAvailableLanguages } from '@/lib/available-languages'
import { copyText } from '@/lib/clipboard'
import { errorMessage } from '@/lib/errors'
import { saveProjectConfiguration } from '@/lib/project-save'

import PlatformManager from './PlatformManager.vue'

defineOptions({ name: 'Projects' })

const router = useRouter()
const { can } = usePermission()
const promptProject = ref<I18nProject | null>(null)
const promptBusy = ref(false)
function promptSaved(prompt: string) {
  if (promptProject.value)
    promptProject.value.ai_prompt = prompt
  promptProject.value = null
}
const projects = ref<I18nProject[]>([])
const loading = ref(true)
const loadError = ref('')
const availableLanguages = ref<ProjectLanguage[]>([])
const languagesLoading = ref(false)
const languagesError = ref('')
const searchQuery = ref('')
function clearProjectSearch() {
  searchQuery.value = ''
  document.getElementById('project-search')?.focus()
}

// Dialog state
const showDialog = ref(false)
const isEditing = ref(false)
const submitting = ref(false)
const formError = ref('')
const formData = ref({ id: 0, name: '', code: '', description: '' })
const selectedLangCodes = ref<string[]>([])

// Delete dialog
const showDeleteDialog = ref(false)
const deletingProject = ref<I18nProject | null>(null)
const deleting = ref(false)

const languageFilter = ref('')
const sortBy = ref('updated')
const languageSearch = ref('')
const expandedProjects = ref<number[]>([])
const projectLanguages = computed(() => {
  const languages = new Map<string, string>()
  for (const project of projects.value) {
    for (const lang of project.languages || [])
      languages.set(lang.code, lang.name)
  }
  return [...languages].sort((a, b) => a[1].localeCompare(b[1], 'zh-CN'))
})

const filteredLanguages = computed(() => {
  const query = languageSearch.value.trim().toLowerCase()
  return availableLanguages.value.filter(lang => [lang.name, lang.code].some(text => text.toLowerCase().includes(query)))
})

function selectMatchingLanguages(select: boolean) {
  const codes = new Set(filteredLanguages.value.map(lang => lang.code))
  selectedLangCodes.value = select
    ? [...new Set([...selectedLangCodes.value, ...codes])]
    : selectedLangCodes.value.filter(code => !codes.has(code))
}

function resetFilters() {
  languageFilter.value = ''
  clearProjectSearch()
}

function toggleProjectLanguages(id: number) {
  expandedProjects.value = expandedProjects.value.includes(id)
    ? expandedProjects.value.filter(value => value !== id)
    : [...expandedProjects.value, id]
}

async function copyCode(code: string) {
  try {
    await copyText(code)
    toast.success('已复制项目标识符', { description: code })
  }
  catch {
    toast.error('复制失败，请手动选择标识符复制。')
  }
}

const filteredProjects = computed(() => {
  const query = searchQuery.value.trim().toLowerCase()
  const list = projects.value.filter(project =>
    (!languageFilter.value || project.languages?.some(lang => lang.code === languageFilter.value))
    && (!query || [project.name, project.code, project.description].some(value => value?.toLowerCase().includes(query))),
  )
  return list.sort((a, b) => {
    if (sortBy.value === 'name')
      return a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
    if (sortBy.value === 'languages')
      return (b.languages?.length || 0) - (a.languages?.length || 0)
    return (Date.parse(b.updated_at) || 0) - (Date.parse(a.updated_at) || 0)
  })
})

function formatUpdatedAt(value: string) {
  if (!value || Number.isNaN(Date.parse(value)))
    return '暂无更新'

  return new Intl.DateTimeFormat('zh-CN', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(value))
}

async function loadProjects() {
  loading.value = true
  loadError.value = ''
  try {
    const res = await listProjects<I18nProject[]>()
    projects.value = res.data ?? []
    if (!projectLanguages.value.some(([code]) => code === languageFilter.value))
      languageFilter.value = ''
  }
  catch (e: unknown) {
    loadError.value = errorMessage(e) || '暂时无法获取项目列表'
    toast.error('加载项目失败', { description: errorMessage(e) })
  }
  finally {
    loading.value = false
  }
}

async function loadAvailableLanguages() {
  languagesLoading.value = true
  languagesError.value = ''
  try {
    availableLanguages.value = await fetchAvailableLanguages()
  }
  catch (e: unknown) {
    languagesError.value = errorMessage(e) || '无法获取可选语言'
  }
  finally {
    languagesLoading.value = false
  }
}

function toggleLang(code: string) {
  const idx = selectedLangCodes.value.indexOf(code)
  if (idx === -1)
    selectedLangCodes.value.push(code)
  else
    selectedLangCodes.value.splice(idx, 1)
}

function openCreate() {
  if (!can('project.create'))
    return
  isEditing.value = false
  formError.value = ''
  formData.value = { id: 0, name: '', code: '', description: '' }
  selectedLangCodes.value = availableLanguages.value.map(lang => lang.code)
  languageSearch.value = ''
  showDialog.value = true
}

function openEdit(project: I18nProject) {
  if (!can('project.edit'))
    return
  isEditing.value = true
  formError.value = ''
  formData.value = { id: project.id, name: project.name, code: project.code, description: project.description }
  selectedLangCodes.value = (project.languages || []).map(l => l.code)
  languageSearch.value = ''
  showDialog.value = true
}

function confirmDelete(project: I18nProject) {
  if (!can('project.delete'))
    return
  deletingProject.value = project
  showDeleteDialog.value = true
}

async function submitForm() {
  if (submitting.value)
    return
  if (!can(isEditing.value ? 'project.edit' : 'project.create'))
    return
  const name = formData.value.name.trim()
  const code = formData.value.code.trim()
  if (!name || !code) {
    formError.value = '请填写项目名称和标识符。'
    return
  }
  if (!availableLanguages.value.some(lang => selectedLangCodes.value.includes(lang.code))) {
    formError.value = '请至少选择一种项目语言。'
    return
  }
  submitting.value = true
  formError.value = ''
  try {
    formData.value.name = name
    formData.value.code = code
    const languages = availableLanguages.value.filter(language => selectedLangCodes.value.includes(language.code))
    await saveProjectConfiguration(formData.value, languages, {
      create: async form => (await createProject<I18nProject>({ data: form })).data.id,
      update: async (form) => { await updateProject(form.id, { data: form }) },
      languages: async (id, selected) => { await updateProjectLanguages(id, { data: selected }) },
    })
    sessionStorage.removeItem(`project_langs_${formData.value.id}`)
    toast.success(isEditing.value ? '项目已更新' : '项目已创建')
    showDialog.value = false
    await loadProjects()
  }
  catch (e: unknown) {
    isEditing.value = Boolean(formData.value.id)
    formError.value = errorMessage(e, '保存失败，请检查后重试。')
    toast.error('操作失败', { description: errorMessage(e) })
  }
  finally {
    submitting.value = false
  }
}

async function doDelete() {
  if (!can('project.delete'))
    return
  if (!deletingProject.value || deleting.value)
    return
  deleting.value = true
  try {
    await deleteProject(deletingProject.value.id)
    toast.success('项目已删除')
    showDeleteDialog.value = false
    await loadProjects()
  }
  catch (e: unknown) {
    toast.error('删除失败', { description: errorMessage(e) })
  }
  finally {
    deleting.value = false
  }
}

function enterWorkbench(project: I18nProject) {
  router.push(`/workbench?project=${project.id}`)
}

onMounted(() => Promise.all([loadProjects(), loadAvailableLanguages()]))
const platformProject = ref<I18nProject>()
</script>

<template>
  <PlatformManager v-if="platformProject" :project="platformProject" @close="platformProject = undefined" />
  <div class="workspace-page project-page @container min-h-0">
    <header class="flex flex-wrap items-center justify-between gap-4">
      <div>
        <h1 class="text-2xl font-semibold tracking-tight">
          项目管理
        </h1>
        <p class="mt-2 flex items-center gap-2 text-sm text-muted-foreground" aria-label="项目概览">
          <Folder class="size-4" />{{ loading || loadError ? '—' : projects.length }} 个翻译项目
          <span class="mx-1 h-3 border-l" />
          <Languages class="size-4" />已配置 {{ loading || loadError ? '—' : projectLanguages.length }} 种语言
        </p>
      </div>
      <UiButton v-permission="'project.create'" class="rounded-lg" @click="openCreate">
        <Plus class="size-4" />新建项目
      </UiButton>
    </header>

    <section v-if="!loading && projects.length" class="project-filters" aria-label="项目筛选">
      <div class="relative min-w-0">
        <Search class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <UiInput id="project-search" v-model="searchQuery" aria-label="搜索项目" placeholder="搜索项目名称、标识符或描述" class="h-9 border-0 bg-muted pl-9 pr-9 shadow-none" @keydown.esc="clearProjectSearch" />
        <button v-if="searchQuery" type="button" class="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 hover:bg-background" aria-label="清除项目搜索" @click="clearProjectSearch">
          <X class="size-4" />
        </button>
      </div>
      <select v-model="languageFilter" aria-label="按项目语言筛选">
        <option value="">
          全部语言
        </option>
        <option v-for="[code, name] in projectLanguages" :key="code" :value="code">
          {{ name }} · {{ code }}
        </option>
      </select>
      <select v-model="sortBy" aria-label="项目排序">
        <option value="updated">
          最近更新
        </option>
        <option value="name">
          名称升序
        </option>
        <option value="languages">
          语言数量降序
        </option>
      </select>
      <div class="flex items-center gap-3 text-xs text-muted-foreground" role="status">
        <button v-if="languageFilter || searchQuery" class="text-primary hover:underline" @click="resetFilters">
          重置筛选
        </button>
        显示 {{ filteredProjects.length }} / {{ projects.length }} 个项目
      </div>
    </section>

    <div v-if="loading" class="project-grid" role="status" aria-live="polite" aria-label="正在加载项目">
      <div v-for="index in 8" :key="index" class="overflow-hidden rounded-xl border border-border/70 bg-card p-5 shadow-xs">
        <div class="flex items-start gap-3">
          <UiSkeleton class="size-10 rounded-xl" />
          <div class="min-w-0 flex-1 space-y-2">
            <UiSkeleton class="h-4 w-3/5" />
            <UiSkeleton class="h-3 w-2/5" />
          </div>
        </div>
        <div class="mt-5 space-y-2">
          <UiSkeleton class="h-3 w-full" />
          <UiSkeleton class="h-3 w-4/5" />
        </div>
        <div class="mt-6 flex items-center justify-between">
          <UiSkeleton class="h-3 w-20" />
          <UiSkeleton class="h-8 w-28 rounded-lg" />
        </div>
      </div>
    </div>

    <div v-else-if="loadError" class="flex min-h-72 flex-col items-center justify-center gap-4 rounded-xl border border-destructive/20 bg-destructive/[0.03] p-8 text-center" role="alert">
      <div class="flex size-12 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
        <RefreshCcw class="size-5" />
      </div>
      <div>
        <h2 class="text-base font-semibold text-foreground">
          项目列表加载失败
        </h2>
        <p class="mt-1 text-sm text-muted-foreground">
          {{ loadError }}
        </p>
      </div>
      <UiButton variant="outline" size="sm" @click="loadProjects">
        <RefreshCcw class="mr-2 size-4" />
        重新加载
      </UiButton>
    </div>

    <div v-else-if="projects.length === 0" class="flex min-h-80 flex-col items-center justify-center gap-4 rounded-xl border border-dashed border-border bg-card/70 p-8 text-center">
      <div class="flex size-14 items-center justify-center rounded-xl border border-border bg-primary/10 text-primary">
        <Folder class="size-6" />
      </div>
      <div>
        <h2 class="text-lg font-semibold text-foreground">
          还没有翻译项目
        </h2>
        <p class="mt-1 text-sm text-muted-foreground">
          创建第一个项目，开始组织语言和词条内容。
        </p>
      </div>
      <UiButton v-permission="'project.create'" variant="outline" @click="openCreate">
        <Plus class="mr-2 size-4" />
        创建第一个项目
      </UiButton>
    </div>

    <div v-else-if="filteredProjects.length === 0" class="flex min-h-64 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border bg-card/70 p-8 text-center">
      <Search class="size-8 text-muted-foreground/60" />
      <div>
        <h2 class="text-base font-semibold text-foreground">
          没有匹配的项目
        </h2>
        <p class="mt-1 text-sm text-muted-foreground">
          试试其他关键词或语言。
        </p>
      </div>
      <UiButton variant="ghost" size="sm" @click="resetFilters">
        重置筛选
      </UiButton>
    </div>

    <div v-else class="project-grid">
      <article v-for="project in filteredProjects" :key="project.id" class="project-card">
        <div class="flex items-start gap-3">
          <div class="project-mark" :data-color="project.id % 4" aria-hidden="true">
            {{ Array.from(project.name.trim())[0]?.toUpperCase() }}
          </div>
          <div class="min-w-0 flex-1">
            <h2 class="truncate text-base font-semibold">
              <button class="block max-w-full truncate hover:text-primary" :title="project.name" @click="enterWorkbench(project)">
                {{ project.name }}
              </button>
            </h2>
            <div class="flex items-center gap-1 text-xs text-muted-foreground">
              <code class="truncate select-all" :title="project.code">{{ project.code }}</code>
              <button class="shrink-0 rounded p-1 hover:bg-muted hover:text-primary" :aria-label="`复制标识符 ${project.code}`" title="复制项目标识符" @click="copyCode(project.code)">
                <Copy class="size-3.5" />
              </button>
            </div>
          </div>
          <div class="flex gap-1">
            <UiButton v-permission="'project.edit'" size="icon" variant="ghost" class="size-8 text-muted-foreground" :aria-label="`编辑${project.name}`" title="编辑项目和语言" @click="openEdit(project)">
              <Pencil class="size-4" />
            </UiButton>
            <UiButton v-permission="'project.delete'" size="icon" variant="ghost" class="size-8 text-muted-foreground hover:bg-destructive/10 hover:text-destructive" :aria-label="`删除${project.name}`" title="删除项目" @click="confirmDelete(project)">
              <Trash2 class="size-4" />
            </UiButton>
          </div>
        </div>
        <p class="line-clamp-2 min-h-11 text-sm leading-[22px] text-muted-foreground [overflow-wrap:anywhere]" :title="project.description">
          {{ project.description || '暂无项目描述' }}
        </p>
        <div class="mt-auto flex flex-wrap items-center gap-1.5 text-xs">
          <span class="mr-1 text-muted-foreground">{{ project.languages?.length || 0 }} 种语言</span>
          <span v-for="lang in project.languages?.slice(0, expandedProjects.includes(project.id) ? undefined : 4)" :key="lang.code" class="rounded-md bg-muted px-2 py-1" :title="lang.code">{{ lang.name }}</span>
          <button v-if="project.languages && project.languages.length > 4" class="rounded-md bg-accent px-2 py-1 text-accent-foreground" :aria-expanded="expandedProjects.includes(project.id)" @click="toggleProjectLanguages(project.id)">
            {{ expandedProjects.includes(project.id) ? '收起' : `+${project.languages.length - 4}` }}
          </button>
        </div>
        <footer class="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <span class="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><CalendarDays class="size-3.5" />{{ formatUpdatedAt(project.updated_at) }}</span>
          <UiButton variant="ghost" size="sm" @click="platformProject = project">
            端管理
          </UiButton>
          <UiButton v-permission="'project.prompt'" variant="ghost" size="sm" class="ml-auto gap-1.5" :title="project.ai_prompt ? '已自定义项目提示词' : '跟随全局默认'" @click="promptProject = project">
            <Wand2 class="size-4" />项目提示词
          </UiButton>
          <UiButton variant="ghost" class="group -mr-2 text-primary hover:text-primary" size="sm" @click="enterWorkbench(project)">
            进入工作台 <ArrowRight class="size-4 transition-transform group-hover:translate-x-0.5" />
          </UiButton>
        </footer>
      </article>
    </div>

    <UiDialog :open="Boolean(promptProject)" @update:open="value => { if (!value && !promptBusy) promptProject = null }">
      <UiDialogContent class="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <UiDialogHeader class="sr-only">
          <UiDialogTitle>项目提示词</UiDialogTitle>
          <UiDialogDescription>配置此项目的翻译指令</UiDialogDescription>
        </UiDialogHeader>
        <TranslationPromptEditor v-if="promptProject" :project-id="promptProject.id" :project-name="promptProject.name" @busy="promptBusy = $event" @close="promptProject = null" @saved="promptSaved" />
      </UiDialogContent>
    </UiDialog>

    <UiDialog v-model:open="showDialog">
      <UiDialogContent class="max-h-[94dvh] overflow-y-auto sm:max-w-xl">
        <form v-permission="isEditing ? 'project.edit' : 'project.create'" novalidate @submit.prevent="submitForm">
          <UiDialogHeader>
            <UiDialogTitle>{{ isEditing ? '编辑项目' : '新建翻译项目' }}</UiDialogTitle>
            <UiDialogDescription>
              {{ isEditing ? '更新项目资料和语言范围。' : '先确定项目边界，再开始录入和翻译词条。' }}
            </UiDialogDescription>
          </UiDialogHeader>
          <div class="max-h-[min(62dvh,36rem)] space-y-4 overflow-y-auto py-4 pr-1">
            <div class="grid gap-2">
              <UiLabel for="project-name">
                项目名称 <span class="text-destructive">*</span>
              </UiLabel>
              <UiInput id="project-name" v-model="formData.name" maxlength="255" placeholder="例如：Nexus 后端" :aria-invalid="Boolean(formError)" />
            </div>
            <div class="grid gap-2">
              <UiLabel for="project-code">
                项目标识符 <span class="text-destructive">*</span>
              </UiLabel>
              <UiInput
                id="project-code"
                v-model="formData.code"
                :disabled="isEditing"
                maxlength="100"
                placeholder="例如：nexus-backend"
                class="font-mono"
                :aria-invalid="Boolean(formError)"
              />
              <p class="text-xs text-muted-foreground">
                {{ isEditing ? '项目标识符创建后不可修改。' : '使用稳定、易识别的英文标识符。' }}
              </p>
            </div>
            <div class="grid gap-2">
              <UiLabel for="project-description">
                项目描述
              </UiLabel>
              <UiTextarea id="project-description" v-model="formData.description" maxlength="1000" placeholder="描述项目用途、上下文或命名规范..." rows="3" class="resize-none" />
            </div>
            <div class="grid gap-2">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <UiLabel>项目语言 <span class="text-destructive">*</span> <span class="ml-1 text-xs font-normal text-muted-foreground">已选 {{ selectedLangCodes.length }} 种</span></UiLabel>
                <div class="flex shrink-0 items-center gap-2 text-xs">
                  <button type="button" class="font-medium text-primary underline-offset-4 hover:underline" :disabled="!filteredLanguages.length" @click="selectMatchingLanguages(true)">
                    {{ languageSearch.trim() ? '全选匹配' : '全选' }}
                  </button>
                  <span class="text-muted-foreground/40">|</span>
                  <button type="button" class="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline" :disabled="!filteredLanguages.length" @click="selectMatchingLanguages(false)">
                    {{ languageSearch.trim() ? '清空匹配' : '清空' }}
                  </button>
                </div>
              </div>
              <UiInput v-if="availableLanguages.length > 0" v-model="languageSearch" type="search" aria-label="搜索项目语言" placeholder="搜索语言名称或代码" @keydown.enter.prevent />
              <div v-if="languagesLoading" class="flex min-h-28 items-center justify-center rounded-xl border border-border/70 bg-muted/20" role="status" aria-live="polite">
                <Loader2 class="mr-2 size-5 animate-spin text-primary" />
                <span class="text-sm text-muted-foreground">正在加载可选语言</span>
              </div>
              <div v-else-if="languagesError" class="rounded-xl border border-destructive/20 bg-destructive/5 p-4 text-sm text-destructive" role="alert">
                <p>{{ languagesError }}</p>
                <UiButton type="button" variant="outline" size="sm" class="mt-3" @click="loadAvailableLanguages">
                  重新加载语言
                </UiButton>
              </div>
              <div v-else-if="availableLanguages.length === 0" class="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
                还没有可选语言，请先到“可选语言”页面添加。
              </div>
              <p v-else-if="!filteredLanguages.length" class="text-sm text-muted-foreground">
                未找到匹配的语言
              </p>
              <div v-else class="grid max-h-52 grid-cols-2 gap-2 overflow-y-auto rounded-xl border border-border/70 bg-muted/20 p-2 sm:grid-cols-3" role="group" aria-label="选择项目语言">
                <button
                  v-for="lang in filteredLanguages"
                  :key="lang.code"
                  type="button"
                  class="flex min-w-0 items-center gap-2 rounded-lg border border-transparent px-2.5 py-2 text-left text-sm transition-colors hover:bg-background hover:shadow-xs focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
                  :class="selectedLangCodes.includes(lang.code) ? 'border-primary/20 bg-primary/10 font-medium text-primary' : 'text-foreground'"
                  :aria-pressed="selectedLangCodes.includes(lang.code)"
                  @click="toggleLang(lang.code)"
                >
                  <span class="flex size-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors" :class="selectedLangCodes.includes(lang.code) ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/40 bg-background'">
                    <svg v-if="selectedLangCodes.includes(lang.code)" class="size-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="3" aria-hidden="true">
                      <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                  </span>
                  <span class="min-w-0 truncate">{{ lang.name }}</span>
                  <code class="ml-auto shrink-0 text-xs text-muted-foreground">{{ lang.code }}</code>
                </button>
              </div>
            </div>
            <p v-if="formError" role="alert" class="rounded-xl border border-destructive/20 bg-destructive/5 px-3 py-2.5 text-sm text-destructive">
              {{ formError }}
            </p>
          </div>
          <UiDialogFooter>
            <UiButton type="button" variant="outline" :disabled="submitting" @click="showDialog = false">
              取消
            </UiButton>
            <UiButton type="submit" :disabled="submitting || languagesLoading || availableLanguages.length === 0">
              <Loader2 v-if="submitting" class="mr-2 size-4 animate-spin" />
              {{ submitting ? (isEditing ? '正在保存' : '正在创建') : (isEditing ? '保存项目' : '创建项目') }}
            </UiButton>
          </UiDialogFooter>
        </form>
      </UiDialogContent>
    </UiDialog>

    <UiAlertDialog v-model:open="showDeleteDialog">
      <UiAlertDialogContent>
        <UiAlertDialogHeader>
          <UiAlertDialogTitle>删除这个项目？</UiAlertDialogTitle>
          <UiAlertDialogDescription>
            项目 <strong>「{{ deletingProject?.name }}」</strong> 及其语言、词条、翻译和历史记录将一并永久删除，此操作不可撤销。
          </UiAlertDialogDescription>
        </UiAlertDialogHeader>
        <UiAlertDialogFooter>
          <UiAlertDialogCancel :disabled="deleting">
            取消
          </UiAlertDialogCancel>
          <UiButton
            v-permission="'project.delete'"
            type="button"
            :disabled="deleting"
            class="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            @click="doDelete"
          >
            <Loader2 v-if="deleting" class="mr-2 size-4 animate-spin" />
            {{ deleting ? '正在删除' : '永久删除项目' }}
          </UiButton>
        </UiAlertDialogFooter>
      </UiAlertDialogContent>
    </UiAlertDialog>
  </div>
</template>

<style scoped>
.project-page {
  --input: color-mix(in srgb, var(--muted-foreground) 30%, var(--card));
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  gap: 20px;
}
.project-filters {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 10px;
  align-items: center;
  border: 1px solid var(--border);
  background: var(--card);
  border-radius: 14px;
  padding: 12px;
}
.project-filters > div {
  grid-column: 1 / -1;
}
.project-filters select {
  min-width: 0;
  height: 36px;
  padding-inline: 10px;
  border-radius: 7px;
  font-size: 13px;
  cursor: pointer;
  background: var(--muted);
  color: var(--foreground);
}
.project-grid {
  display: grid;
  gap: 16px;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 370px), 1fr));
}
.project-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 18px;
  padding: 20px 20px 12px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 16px;
  box-shadow: 0 2px 4px #23295604;
  transition:
    box-shadow 160ms,
    border-color 160ms;
}
.project-card:hover,
.project-card:focus-within {
  border-color: color-mix(in srgb, var(--primary) 35%, var(--border));
  box-shadow: 0 6px 20px #2329560c;
}
@media (hover: hover) and (prefers-reduced-motion: no-preference) {
  .project-card:hover {
    transform: translateY(-1px);
  }
}
.project-mark {
  display: grid;
  place-items: center;
  flex: none;
  width: 46px;
  height: 46px;
  border-radius: 14px;
  background: var(--accent);
  color: var(--accent-foreground);
  font: 650 21px/1 var(--font-sans);
}
.project-mark[data-color='2'] {
  background: #e0eeff;
  color: #3566a9;
}
.project-mark[data-color='3'] {
  background: #f4e9ff;
  color: #8254ab;
}
.project-mark[data-color='0'] {
  background: #ffebdd;
  color: #a45424;
}
@container (min-width: 49rem) {
  .project-filters {
    grid-template-columns: minmax(210px, 1fr) 155px 140px auto;
  }
  .project-filters > div {
    grid-column: auto;
  }
  .project-filters > div:last-child {
    padding-inline: 12px;
  }
}
@container (max-width: 26rem) {
  .project-card {
    padding: 14px 12px 8px;
  }
  .project-mark {
    width: 36px;
    height: 36px;
    border-radius: 10px;
  }
}
</style>
