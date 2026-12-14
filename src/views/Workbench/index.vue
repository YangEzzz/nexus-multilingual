<script setup lang="ts">
import type { BatchCreateResult, Project, ProjectLanguage, TermDTO, TermItem, Translation } from '@/types/domain'
import { useEventListener, useStorage } from '@vueuse/core'
import { Activity, ArrowLeftRight, ArrowRight, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, ClipboardCheck, Columns3, Copy, Download, Edit3, FolderKanban, Globe, Languages, Layers, LayoutList, ListPlus, Loader2, Pin, Plus, RotateCcw, Rows3, Save, Search, Table2, Trash2, Upload, Wand2, Wrench, X } from 'lucide-vue-next'
import { computed, nextTick, onMounted, onScopeDispose, ref, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import { toast } from 'vue-sonner'

import { getLocaleRelease, getPublicLocaleUrl, publishLocaleRelease as requestPublishLocaleRelease } from '@/api/locales'

import { getProject, listProjectLanguages, listProjects } from '@/api/projects'

import { batchCreateTerms, batchUpdateTerms, copyTermExport, createTerm, downloadTermsExcel, downloadTermsJson, executeTermBulk, listTerms, previewTermBulk, deleteTerm as requestDeleteTerm, publishTerm as requestPublishTerm, updateTerm } from '@/api/terms'
import TranslationPromptEditor from '@/components/TranslationPromptEditor.vue'
import { useDiscardConfirmation } from '@/composables/use-discard-confirmation'
import { usePermission } from '@/composables/use-permission'
import { useRequestScope } from '@/composables/use-request-scope'
import { useTermImport } from '@/composables/use-term-import'
import { useTermTranslation } from '@/composables/use-term-translation'
import { defaultPrompt, refreshDefaultPrompt } from '@/composables/use-translation-prompt'
import { DEFAULT_PAGE_SIZE, PAGE_SIZES } from '@/constants/pagination'
import { requestAITranslation } from '@/lib/ai'
import { fetchAvailableLanguages } from '@/lib/available-languages'
import { copyText } from '@/lib/clipboard'
import { errorMessage } from '@/lib/errors'
import { diffPlaceholders, extractPlaceholders } from '@/lib/placeholders'
import { resolveSourceLanguage } from '@/lib/source-language'
import { captureTermDraft, restoreTermDraft } from '@/lib/term-draft'
import { batchTermUpdatePayload, mapApiTerm, termUpdatePayload } from '@/lib/terms'
import TermEditorSheet from './components/TermEditorSheet.vue'
import TermExportDialog from './components/TermExportDialog.vue'

defineOptions({ name: 'Workbench' })

interface BatchCreateRow {
  clientId: string
  key: string
  module: string
  description: string
  sourceText: string
}

interface TermStatusCounts {
  draft: number
  pending: number
  review: number
  published: number
}

interface TermListResponse {
  items: TermDTO[]
  total: number
  page: number
  page_size: number
  total_pages: number
  status_counts: TermStatusCounts
  modules: string[]
  project_summary: {
    total: number
    status_counts: TermStatusCounts
    ready_review_count: number
  }
}

type BulkOperation = 'approve_review' | 'publish' | 'delete'

interface TermBulkScope {
  mode: 'explicit' | 'filtered'
  ids?: number[]
  filter?: Record<string, string | boolean | undefined>
  excluded_ids?: number[]
}

interface TermBulkResult {
  operation: BulkOperation
  matched: number
  executable: number
  succeeded: number
  skipped: number
  status_counts: TermStatusCounts
  skip_reasons: Record<string, number>
}

type Language = ProjectLanguage

interface LocaleRelease {
  id: number
  version: number
  created_at: string
  files: Array<{ language_code: string }>
}

// Only languages configured for this project; drives table columns
const TERM_IDENTIFIER_COLUMN_WIDTH = 180
const targetLanguages = ref<Language[]>([])
const availableLanguages = ref<Language[]>([])

const sourceLanguageCode = computed(() => resolveSourceLanguage(targetLanguages.value)?.code)
const hiddenLangCodes = ref<string[]>([])
const onlyMissingLangs = ref(false)
const pinSourceColumn = ref(false)

function hiddenLangsStorageKey(id = projectId.value) {
  return id ? `nexus_workbench_hidden_langs_${id}` : ''
}

function loadColumnPreferences() {
  const key = hiddenLangsStorageKey()
  if (!key) {
    hiddenLangCodes.value = []
    return
  }
  try {
    const raw = localStorage.getItem(key)
    const parsed = raw ? JSON.parse(raw) : []
    hiddenLangCodes.value = Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  }
  catch {
    hiddenLangCodes.value = []
  }
}

function saveColumnPreferences() {
  const key = hiddenLangsStorageKey()
  if (!key)
    return
  try {
    localStorage.setItem(key, JSON.stringify(hiddenLangCodes.value))
  }
  catch {}
}

function loadPinSourcePreference() {
  try {
    pinSourceColumn.value = localStorage.getItem('nexus_workbench_pin_source') === 'true'
  }
  catch {
    pinSourceColumn.value = false
  }
}

watch(pinSourceColumn, (value) => {
  try {
    localStorage.setItem('nexus_workbench_pin_source', String(value))
  }
  catch {}
})

const orderedLanguages = computed(() => {
  const sourceCode = sourceLanguageCode.value
  if (!sourceCode)
    return targetLanguages.value
  const source = targetLanguages.value.find(lang => lang.code === sourceCode)
  if (!source)
    return targetLanguages.value
  return [source, ...targetLanguages.value.filter(lang => lang.code !== sourceCode)]
})

const missingLangCodesOnPage = computed(() => {
  const missing = new Set<string>()
  for (const lang of orderedLanguages.value) {
    if (lang.code === sourceLanguageCode.value)
      continue
    if (terms.value.some(term => !term.translations[lang.code]?.trim()))
      missing.add(lang.code)
  }
  return missing
})

const visibleLanguages = computed(() => {
  const hidden = new Set(hiddenLangCodes.value)
  const filtered = orderedLanguages.value.filter((lang) => {
    if (lang.code !== sourceLanguageCode.value && hidden.has(lang.code))
      return false
    if (onlyMissingLangs.value && lang.code !== sourceLanguageCode.value)
      return missingLangCodesOnPage.value.has(lang.code)
    return true
  })
  return filtered.length > 0 ? filtered : orderedLanguages.value.slice(0, 1)
})

const sourceLanguage = computed(() => {
  const code = sourceLanguageCode.value
  return code ? visibleLanguages.value.find(lang => lang.code === code) ?? null : null
})

const nonSourceVisibleLanguages = computed(() => {
  const code = sourceLanguage.value?.code
  return code ? visibleLanguages.value.filter(lang => lang.code !== code) : visibleLanguages.value
})

const isSourcePinned = computed(() => Boolean(pinSourceColumn.value && sourceLanguage.value))
const isColumnFilterActive = computed(() => visibleLanguages.value.length < targetLanguages.value.length || onlyMissingLangs.value)

function isLanguageVisible(code: string) {
  if (code === sourceLanguageCode.value)
    return true
  return !hiddenLangCodes.value.includes(code)
}

function toggleLanguageVisibility(code: string, checked: boolean | 'indeterminate') {
  if (code === sourceLanguageCode.value)
    return
  const shouldShow = checked === true
  const next = new Set(hiddenLangCodes.value)
  if (shouldShow)
    next.delete(code)
  else
    next.add(code)
  hiddenLangCodes.value = Array.from(next)
  saveColumnPreferences()
}

function showAllLanguages() {
  hiddenLangCodes.value = []
  onlyMissingLangs.value = false
  saveColumnPreferences()
}

function showSourceOnlyLanguages() {
  const sourceCode = sourceLanguageCode.value
  if (!sourceCode)
    return
  onlyMissingLangs.value = false
  hiddenLangCodes.value = orderedLanguages.value
    .filter(lang => lang.code !== sourceCode)
    .map(lang => lang.code)
  saveColumnPreferences()
}

function getPlaceholderSource(term: TermItem) {
  const sourceCode = sourceLanguageCode.value
  if (sourceCode && term.translations[sourceCode]?.trim()) {
    return term.translations[sourceCode]
  }

  const firstFilledTranslation = Object.values(term.translations).find(value => value?.trim())
  if (firstFilledTranslation)
    return firstFilledTranslation

  return term.description || ''
}

function getTranslationPlaceholderDiff(term: TermItem, langCode: string) {
  const source = getPlaceholderSource(term)
  const target = term.translations[langCode] || ''

  if (!extractPlaceholders(source).length) {
    return { missing: [], extra: [] }
  }

  return diffPlaceholders(source, target)
}

function hasTranslationPlaceholderMismatch(term: TermItem, langCode: string) {
  const diff = getTranslationPlaceholderDiff(term, langCode)
  return diff.missing.length > 0 || diff.extra.length > 0
}

function getTermPlaceholderIssues(term: TermItem) {
  return targetLanguages.value
    .map(lang => ({
      lang,
      diff: getTranslationPlaceholderDiff(term, lang.code),
    }))
    .filter(item => item.diff.missing.length > 0 || item.diff.extra.length > 0)
}

function formatPlaceholderIssues(term: TermItem) {
  return getTermPlaceholderIssues(term)
    .map(({ lang, diff }) => {
      const parts = []
      if (diff.missing.length)
        parts.push(`缺少 ${diff.missing.join(', ')}`)
      if (diff.extra.length)
        parts.push(`多出 ${diff.extra.join(', ')}`)
      return `${lang.name}: ${parts.join('，')}`
    })
    .join('；')
}

function placeholderInstructionForTerm(term: TermItem) {
  const placeholders = extractPlaceholders(getPlaceholderSource(term))
  if (!placeholders.length)
    return ''

  return `\n\n占位符保护要求：本词条包含代码运行时变量 ${placeholders.join(', ')}。所有目标语言译文必须原样保留这些占位符；不要翻译、删除、重命名、增减、改变大小写或改变花括号。可以根据语序移动位置，但占位符文本必须完全一致。`
}

const route = useRoute()
const router = useRouter()
const { role, can } = usePermission()

const projectId = computed(() => typeof route.query.project === 'string' ? route.query.project : '')
const requestScope = useRequestScope(() => projectId.value)
const translationService = useTermTranslation(requestAITranslation, requestScope.capture)
// 角色仅用于译员的草稿可见性；操作权限统一使用 can / v-permission。
const isTranslator = computed(() => role.value === 'translator')

// Project list for the switcher
const projects = ref<Project[]>([])
const loadingProjects = ref(false)
const showLocaleReleaseDialog = ref(false)
const showLocalePublishConfirm = ref(false)
const localeRelease = ref<LocaleRelease | null>(null)
const localeReleaseLoading = ref(false)
const localeReleaseError = ref('')
const publishingLocaleRelease = ref(false)

async function openLocaleReleaseDialog() {
  showLocaleReleaseDialog.value = true
  localeReleaseLoading.value = true
  localeReleaseError.value = ''
  localeRelease.value = null
  try {
    const response = await getLocaleRelease<LocaleRelease | null>(projectId.value)
    localeRelease.value = response.data
  }
  catch (error: unknown) {
    localeReleaseError.value = errorMessage(error) || '读取线上版本失败'
  }
  finally {
    localeReleaseLoading.value = false
  }
}

function localePublicUrl(languageCode: string) {
  return getPublicLocaleUrl(currentProject.value?.code || '', languageCode)
}

async function copyLocaleUrl(languageCode: string) {
  try {
    await navigator.clipboard.writeText(localePublicUrl(languageCode))
    toast.success('链接已复制')
  }
  catch {
    toast.error('复制失败，请手动复制链接')
  }
}

async function publishLocaleRelease() {
  if (!can('locale.publish'))
    return
  showLocalePublishConfirm.value = false
  publishingLocaleRelease.value = true
  localeReleaseError.value = ''
  try {
    const response = await requestPublishLocaleRelease<LocaleRelease>(projectId.value)
    localeRelease.value = response.data
    toast.success('语言文件已发布', { description: `当前版本 v${response.data.version}` })
  }
  catch (error: unknown) {
    localeReleaseError.value = errorMessage(error) || '发布失败，线上版本未改变'
    toast.error('语言文件发布失败')
  }
  finally {
    publishingLocaleRelease.value = false
  }
}

async function fetchProjects() {
  loadingProjects.value = true
  try {
    const res = await listProjects<Project[]>()
    projects.value = res.data ?? []

    // If no project in URL, try to auto-load the last one or the first one
    if (!projectId.value && projects.value.length > 0) {
      const lastId = localStorage.getItem('last_project_id')
      const targetId = lastId && projects.value.some(p => String(p.id) === lastId)
        ? lastId
        : String(projects.value[0]?.id || '')

      router.replace({ query: { ...route.query, project: targetId } })
    }
  }
  catch (e) {
    console.error('Failed to load projects', e)
  }
  finally {
    loadingProjects.value = false
  }
}

const terms = ref<TermItem[]>([])
// Keep the table covered while the workbench resolves the project and its data.
// This prevents an empty table flash before the first terms request starts.
const loadingTerms = ref(true)
const termsLoadError = ref('')
const totalTerms = ref(0)
const totalPages = ref(1)
const modules = ref<string[]>([])
const filteredStatusCounts = ref<TermStatusCounts>({ draft: 0, pending: 0, review: 0, published: 0 })
const projectSummary = ref({
  total: 0,
  status_counts: { draft: 0, pending: 0, review: 0, published: 0 } as TermStatusCounts,
  ready_review_count: 0,
})
let latestTermsRequest = 0

function getTermFilterParams() {
  return {
    search: searchQuery.value.trim() || undefined,
    chinese_search: chineseSearchQuery.value.trim() || undefined,
    english_search: englishSearchQuery.value.trim() || undefined,
    module: selectedModule.value !== 'all' ? selectedModule.value : undefined,
    status: selectedStatus.value !== 'all' ? selectedStatus.value : undefined,
    exclude_draft: isTranslator.value || undefined,
  }
}

function getTermListParams(page = currentPage.value, size = pageSize.value) {
  return {
    page,
    page_size: size,
    ...getTermFilterParams(),
  }
}

async function loadProjectLanguages() {
  const ticket = requestScope.request()
  if (!ticket.context) {
    ticket.release()
    return
  }
  try {
    const res = await listProjectLanguages<ProjectLanguage[]>(ticket.context, { signal: ticket.signal })
    if (ticket.isCurrent())
      targetLanguages.value = res.data ?? []
  }
  catch (error) {
    if (ticket.isCurrent()) {
      targetLanguages.value = []
      toast.error('获取项目语言失败', { description: errorMessage(error) })
    }
  }
  finally { ticket.release() }
}

async function loadAvailableLanguages() {
  try {
    availableLanguages.value = (await fetchAvailableLanguages()).map(lang => ({ code: lang.code, name: lang.name }))
  }
  catch (error) {
    console.error('Failed to load available languages', error)
    availableLanguages.value = []
  }
}

async function loadTerms() {
  if (!projectId.value)
    return
  if (isGlobalEditing.value)
    return
  const ticket = requestScope.request()
  const requestId = ++latestTermsRequest
  loadingTerms.value = true
  termsLoadError.value = ''
  try {
    const res = await listTerms<TermListResponse>(ticket.context, {

      signal: ticket.signal,
      params: getTermListParams(),
    })
    if (requestId !== latestTermsRequest || !ticket.isCurrent() || isGlobalEditing.value)
      return

    terms.value = (res.data?.items || []).map(mapApiTerm).map(term => stagedChangeOriginals.value.has(term.id) ? terms.value.find(row => row.id === term.id) || selectedTermCache.value.get(term.id) || term : term)
    totalTerms.value = Number(res.data?.total || 0)
    totalPages.value = Math.max(1, Number(res.data?.total_pages || 1))
    modules.value = res.data?.modules || []
    filteredStatusCounts.value = res.data?.status_counts || { draft: 0, pending: 0, review: 0, published: 0 }
    projectSummary.value = res.data?.project_summary || {
      total: 0,
      status_counts: { draft: 0, pending: 0, review: 0, published: 0 },
      ready_review_count: 0,
    }
    if (currentPage.value !== Number(res.data?.page || 1)) {
      currentPage.value = Number(res.data?.page || 1)
    }
    syncSelectedTermCacheFromPage()
  }
  catch (error: unknown) {
    if (requestId === latestTermsRequest && ticket.isCurrent())
      termsLoadError.value = errorMessage(error) || '请重试加载词条。'
  }
  finally {
    ticket.release()
    if (requestId === latestTermsRequest && ticket.isCurrent())
      loadingTerms.value = false
  }
}

async function fetchAllMatchingTerms() {
  const ticket = requestScope.capture()
  const collected: TermItem[] = []
  const baseParams = getTermListParams(1, 200)
  let page = 1
  let pages = 1
  do {
    const res = await listTerms<TermListResponse>(ticket.context, {

      params: { ...baseParams, page },
    })
    if (!ticket.isCurrent())
      throw new Error('项目已切换，请重新选择词条')
    collected.push(...(res.data?.items || []).map(mapApiTerm))
    pages = Math.max(1, Number(res.data?.total_pages || 1))
    page++
  } while (page <= pages)
  return collected
}

const isSavingPrompt = ref(false)
async function loadProjectDetails() {
  const ticket = requestScope.request()
  if (!ticket.context) {
    ticket.release()
    return
  }
  projectPrompt.value = ''
  try {
    const res = await getProject<Project>(ticket.context, { signal: ticket.signal })
    if (ticket.isCurrent())
      projectPrompt.value = res.data.ai_prompt || ''
  }
  catch (error) {
    if (ticket.isCurrent())
      toast.error('获取项目配置失败', { description: errorMessage(error) })
  }
  finally { ticket.release() }
}

async function refreshData() {
  if (!projectId.value) {
    loadingTerms.value = false
    return
  }
  // Start the table feedback before the language/project detail requests.
  loadingTerms.value = true
  const ticket = requestScope.capture()
  await loadAvailableLanguages()
  if (!ticket.isCurrent())
    return
  await Promise.all([
    loadProjectLanguages(),
    loadTerms(),
    loadProjectDetails(),
    refreshDefaultPrompt().catch(() => toast.error('全局提示词加载失败，沿用上次可用的默认模板。')),
  ])
}

// Persistence
watch(projectId, (newId) => {
  requestScope.invalidate()
  latestTermsRequest++
  resetProjectState()
  showLocaleReleaseDialog.value = false
  showLocalePublishConfirm.value = false
  localeRelease.value = null
  if (newId) {
    localStorage.setItem('last_project_id', newId)
    loadColumnPreferences()
    currentPage.value = 1
    clearSelectedTerms()
    refreshData()
  }
}, { flush: 'sync' })

onMounted(async () => {
  loadPinSourcePreference()
  loadColumnPreferences()
  await fetchProjects()
  if (projectId.value) {
    await refreshData()
  }
  else if (projects.value.length === 0) {
    // There is no project to load, so show the normal empty state.
    loadingTerms.value = false
  }
})

const isGlobalEditing = ref(false)
const originalTermsJson = ref('')

function enterEditMode() {
  if (!can('term.edit'))
    return
  if (selectedCount.value === 0) {
    toast.info('操作提示', {
      description: '请先勾选左侧复选框，选中需要编辑的词条后再进入编辑模式。',
      action: {
        label: '知道了',
        onClick: () => {},
      },
    })
    return
  }
  if (selectionMode.value === 'all_filtered') {
    toast.info('跨页全选不支持表格内编辑', {
      description: '批量编辑会直接修改单元格，请先取消跨页全选，再逐页勾选需要编辑的词条。',
    })
    return
  }
  if (editableSelectedTerms.value.length === 0) {
    toast.info('已发布词条不支持表格内编辑', {
      description: '如需修改译文，请打开词条详情。',
    })
    return
  }
  latestTermsRequest++
  loadingTerms.value = false
  originalTermsJson.value = captureTermDraft(terms.value, selectedTermCache.value)
  isGlobalEditing.value = true
}

const isSavingBatch = ref(false)
async function saveEditMode() {
  if (isSavingBatch.value)
    return
  if (!can('term.edit'))
    return
  const selectedTerms = editableSelectedTerms.value

  if (selectedTerms.length === 0) {
    isGlobalEditing.value = false
    return
  }

  isSavingBatch.value = true
  try {
    const payload = selectedTerms.map(batchTermUpdatePayload)

    await batchUpdateTerms(projectId.value, {

      data: { terms: payload },
    })

    toast.success('批量保存成功', { description: `已成功保存 ${payload.length} 个词条的更改。` })
    isGlobalEditing.value = false
    originalTermsJson.value = ''
    loadTerms() // 刷新最新状态
  }
  catch (error: unknown) {
    toast.error('保存失败', { description: errorMessage(error) || '网络或服务器错误' })
  }
  finally {
    isSavingBatch.value = false
  }
}

function discardEditMode() {
  if (!originalTermsJson.value)
    return
  const snapshot = restoreTermDraft(originalTermsJson.value)
  terms.value = snapshot.terms
  selectedTermCache.value = snapshot.selected
  selectedTermIds.value = Array.from(snapshot.selected.keys())
  syncSelectedTermCacheFromPage()
  originalTermsJson.value = ''
  isGlobalEditing.value = false
  toast.info('已放弃更改', { description: '数据已回滚到编辑前的状态。' })
}

const searchQuery = ref('')
const chineseSearchQuery = ref('')
const englishSearchQuery = ref('')
const selectedModule = ref('all')
const selectedStatus = ref('all')
const currentPage = ref(1)
const pageSize = ref<number>(DEFAULT_PAGE_SIZE)

const currentProject = computed(() => projects.value.find(project => String(project.id) === projectId.value))
const publishedTermCount = computed(() => projectSummary.value.status_counts.published || 0)
const pendingTermCount = computed(() => projectSummary.value.status_counts.pending || 0)
const readyTermCount = computed(() => projectSummary.value.ready_review_count || 0)
const publishedRate = computed(() => projectSummary.value.total
  ? Math.round((publishedTermCount.value / projectSummary.value.total) * 100)
  : 0)
const hasActiveFilters = computed(() => Boolean(
  searchQuery.value.trim()
  || chineseSearchQuery.value.trim()
  || englishSearchQuery.value.trim()
  || selectedModule.value !== 'all'
  || selectedStatus.value !== 'all',
))

watch(currentProject, (project) => {
  document.title = project?.name
    ? `词条工作台：${project.name} — Nexus Multilingual`
    : '词条工作台 — Nexus Multilingual'
}, { immediate: true })

function clearAllFilters() {
  searchQuery.value = ''
  chineseSearchQuery.value = ''
  englishSearchQuery.value = ''
  selectedModule.value = 'all'
  selectedStatus.value = 'all'
}

async function clearSearchField(field: 'key' | 'zh' | 'en') {
  const fields = {
    key: { state: searchQuery, id: 'term-search' },
    zh: { state: chineseSearchQuery, id: 'term-search-zh' },
    en: { state: englishSearchQuery, id: 'term-search-en' },
  }
  fields[field].state.value = ''
  await nextTick()
  document.getElementById(fields[field].id)?.focus()
}

const paginatedTerms = computed(() => terms.value)
const pageStart = computed(() => totalTerms.value === 0 ? 0 : (currentPage.value - 1) * pageSize.value + 1)
const pageEnd = computed(() => Math.min(currentPage.value * pageSize.value, totalTerms.value))
const paginationSummaryText = computed(() => {
  const parts = [`共 ${totalTerms.value} 条`]
  if (totalTerms.value > 0)
    parts.push(`当前 ${pageStart.value}-${pageEnd.value} 条`)
  if (selectedCount.value > 0)
    parts.push(`已选 ${selectedCount.value} 条`)
  return parts.join('，')
})
const canQuickFilterStatus = computed(() => !isGlobalEditing.value && stagedChangeOriginals.value.size === 0)

function toggleQuickStatusFilter(target: 'all' | 'pending' | 'ready_review' | 'published') {
  if (!canQuickFilterStatus.value)
    return
  if (target === 'all') {
    selectedStatus.value = 'all'
    return
  }
  selectedStatus.value = selectedStatus.value === target ? 'all' : target
}

let termsReloadTimer: number | undefined
let suppressNextPageReload = false

function scheduleTermsReload(delay = 0, resetPage = false) {
  if (isGlobalEditing.value || stagedChangeOriginals.value.size > 0)
    return
  if (resetPage && currentPage.value !== 1) {
    suppressNextPageReload = true
    currentPage.value = 1
  }
  if (termsReloadTimer !== undefined)
    window.clearTimeout(termsReloadTimer)
  termsReloadTimer = window.setTimeout(() => loadTerms(), delay)
}

watch([searchQuery, chineseSearchQuery, englishSearchQuery], () => {
  clearSelectedTerms()
  scheduleTermsReload(300, true)
})

watch([selectedModule, selectedStatus], () => {
  clearSelectedTerms()
  scheduleTermsReload(0, true)
})

watch(pageSize, () => {
  scheduleTermsReload(0, true)
})

watch(currentPage, () => {
  if (suppressNextPageReload) {
    suppressNextPageReload = false
    return
  }
  scheduleTermsReload()
})

function goToFirstPage() {
  currentPage.value = 1
}

function goToPreviousPage() {
  currentPage.value = Math.max(1, currentPage.value - 1)
}

function goToNextPage() {
  currentPage.value = Math.min(totalPages.value, currentPage.value + 1)
}

function goToLastPage() {
  currentPage.value = totalPages.value
}

const statusOptions = [
  { value: 'draft', label: '草稿', tone: '' },
  { value: 'pending', label: '待翻译', tone: 'warning' },
  { value: 'ready_review', label: '待校对', tone: 'info' },
  { value: 'review', label: '待发布', tone: 'info' },
  { value: 'published', label: '已发布', tone: 'success' },
]

function getStatusTone(status: string) {
  return statusOptions.find(o => o.value === status)?.tone || ''
}

const showAddTermModal = ref(false)
const submittingTerm = ref(false)
const newTermForm = ref({
  module: '',
  key: '',
  description: '',
  translations: targetLanguages.value.reduce((acc, lang) => {
    acc[lang.code] = ''
    return acc
  }, {} as Translation),
})

function addNewTerm() {
  if (!can('term.create'))
    return
  newTermForm.value = {
    module: '',
    key: '',
    description: '',
    translations: targetLanguages.value.reduce((acc, lang) => {
      acc[lang.code] = ''
      return acc
    }, {} as Translation),
  }
  showAddTermModal.value = true
}

async function submitNewTerm() {
  if (submittingTerm.value)
    return
  if (!can('term.create'))
    return
  if (!newTermForm.value.key) {
    toast.error('必须填写词条 Key')
    return
  }
  submittingTerm.value = true
  try {
    await createTerm(projectId.value, {

      data: newTermForm.value,
    })
    toast.success('词条创建成功')
    showAddTermModal.value = false
    loadTerms()
  }
  catch (e: unknown) {
    toast.error('创建失败', { description: errorMessage(e) })
  }
  finally {
    submittingTerm.value = false
  }
}

const translatingTerms = ref(new Set<string>())
// 翻译确认弹窗状态
const tempPrompt = ref('')

function cancelTranslateDialog() {
  pendingBatchTranslate.value = false
  tempPrompt.value = ''
}

async function confirmTranslate() {
  const prompt = tempPrompt.value
  pendingBatchTranslate.value = false
  tempPrompt.value = ''
  await batchTranslate(prompt)
}

async function translateRow(term: TermItem, customPrompt?: string): Promise<'success' | 'failed' | 'skipped'> {
  if (!can('term.translate') || translatingTerms.value.has(term.id) || term.status === 'published')
    return 'skipped'
  if (!term.key || !(Object.values(term.translations).some(text => text.trim()) || term.description?.trim())) {
    toast.error('无法翻译', { description: '请填写 Key 和至少一种参考译文或描述。' })
    return 'skipped'
  }
  const ticket = requestScope.capture()
  const original = JSON.stringify(term)
  const languages = targetLanguages.value.map(lang => lang.code)
  translatingTerms.value.add(term.id)
  try {
    const outcome = await translationService.translate(term, {
      template: customPrompt || effectivePrompt.value,
      languages,
      placeholderRule: placeholderInstructionForTerm(term),
      isActive: () => ticket.isCurrent(),
    })
    if (outcome !== 'success')
      return outcome
    if (!stagedChangeOriginals.value.has(term.id))
      stagedChangeOriginals.value.set(term.id, original)
    const issues = getTermPlaceholderIssues(term)
    if (issues.length)
      toast.warning('AI 翻译完成，但占位符需要复核', { description: issues.map(item => item.lang.name).join('、') })
    return 'success'
  }
  catch (error) {
    if (ticket.isCurrent())
      toast.error('AI 翻译失败', { description: errorMessage(error) })
    return 'failed'
  }
  finally { translatingTerms.value.delete(term.id) }
}

// Track rows that have been modified locally but not yet saved (e.g. by AI)
const stagedChangeOriginals = ref(new Map<string, string>())

const persistingStaged = ref(false)
async function persistStagedRow(term: TermItem) {
  if (persistingStaged.value)
    return
  if (!can('term.translate'))
    return
  persistingStaged.value = true
  try {
    await updateTerm(projectId.value, term.id, {

      data: {
        ...termUpdatePayload(term),
      },
    })
    stagedChangeOriginals.value.delete(term.id)
    toast.success('已应用翻译', { description: '内容也已保存到数据库。' })
  }
  catch (e: unknown) {
    toast.error('保存失败', { description: errorMessage(e) })
  }
  finally { persistingStaged.value = false }
}

function discardStagedRow(term: TermItem) {
  const original = stagedChangeOriginals.value.get(term.id)
  if (original) {
    const data = JSON.parse(original)
    Object.assign(term, data)
    stagedChangeOriginals.value.delete(term.id)
    toast.info('已撤销 AI 翻译结果')
  }
}

const selectedTermIds = ref<string[]>([])
const selectedTermCache = ref(new Map<string, TermItem>())
const selectionMode = ref<'explicit' | 'all_filtered'>('explicit')
const excludedTermIds = ref<string[]>([])
const excludedTermCache = ref(new Map<string, TermItem>())

function syncSelectedTermCacheFromPage() {
  terms.value.forEach((term) => {
    const id = String(term.id)
    if (selectionMode.value === 'explicit' && selectedTermIds.value.includes(id)) {
      selectedTermCache.value.set(id, term)
    }
    if (selectionMode.value === 'all_filtered' && excludedTermIds.value.includes(id)) {
      excludedTermCache.value.set(id, term)
    }
  })
}

function isTermSelected(term: TermItem) {
  if (selectionMode.value === 'all_filtered') {
    return !excludedTermIds.value.includes(String(term.id))
  }
  return selectedTermIds.value.some(id => String(id) === String(term.id))
}

const selectedTermsForBulk = computed(() => {
  return Array.from(selectedTermCache.value.values())
})

const editableSelectedTerms = computed(() => selectedTermsForBulk.value.filter(term => term.status !== 'published'))
const canEnterEditMode = computed(() => selectionMode.value === 'explicit' && editableSelectedTerms.value.length > 0)
const editModeHint = computed(() => {
  if (selectedCount.value === 0)
    return '勾选未发布词条可批量编辑。'
  if (selectionMode.value === 'all_filtered')
    return '表格编辑不支持跨页全选，请取消全选后逐页勾选。'
  if (editableSelectedTerms.value.length === 0)
    return '已发布词条不支持表格编辑；修改译文请打开词条详情。'
  const skipped = selectedCount.value - editableSelectedTerms.value.length
  return skipped > 0 ? `仅编辑 ${editableSelectedTerms.value.length} 条未发布词条，跳过 ${skipped} 条已发布词条。` : ''
})

const selectedCount = computed(() => selectionMode.value === 'all_filtered'
  ? Math.max(0, totalTerms.value - excludedTermIds.value.length)
  : selectedTermIds.value.length)

const selectedStatusCounts = computed<TermStatusCounts>(() => {
  const counts: TermStatusCounts = selectionMode.value === 'all_filtered'
    ? { ...filteredStatusCounts.value }
    : { draft: 0, pending: 0, review: 0, published: 0 }

  if (selectionMode.value === 'all_filtered') {
    excludedTermCache.value.forEach((term) => {
      counts[term.status] = Math.max(0, counts[term.status] - 1)
    })
  }
  else {
    selectedTermCache.value.forEach((term) => {
      counts[term.status]++
    })
  }
  return counts
})

const selectedStatusSummary = computed(() => [
  ['草稿', selectedStatusCounts.value.draft],
  ['待翻译', selectedStatusCounts.value.pending],
  ['待发布', selectedStatusCounts.value.review],
  ['已发布', selectedStatusCounts.value.published],
].filter(([, count]) => Number(count) > 0).map(([label, count]) => `${label} ${count}`).join(' · '))

async function resolveSelectedTerms() {
  if (selectionMode.value === 'explicit') {
    return Array.from(selectedTermCache.value.values())
  }
  const excluded = new Set(excludedTermIds.value)
  return (await fetchAllMatchingTerms()).filter(term => !excluded.has(String(term.id)))
}

const stagedSelectedTerms = computed(() => {
  return selectedTermsForBulk.value.filter(term => stagedChangeOriginals.value.has(term.id))
})

const stagedSelectedIds = computed(() => {
  return stagedSelectedTerms.value.map(term => String(term.id))
})

async function batchPersistStaged() {
  if (persistingStaged.value)
    return
  if (!can('term.translate'))
    return
  if (stagedSelectedTerms.value.length === 0)
    return
  persistingStaged.value = true
  let failCount = 0
  let successCount = 0

  for (const term of stagedSelectedTerms.value) {
    try {
      await updateTerm(projectId.value, term.id, {

        data: {
          ...termUpdatePayload(term),
        },
      })
      stagedChangeOriginals.value.delete(term.id)
      successCount++
    }
    catch (e) {
      failCount++
      console.error(`Failed to persist ${term.id}`, e)
    }
  }
  persistingStaged.value = false
  if (failCount)
    toast.warning('部分翻译未保存', { description: `成功 ${successCount} 条，失败 ${failCount} 条。失败项已保留，可重试。` })
  else toast.success('批量应用成功', { description: `已保存 ${successCount} 个词条的 AI 翻译。` })
}

function batchDiscardStaged() {
  if (stagedSelectedTerms.value.length === 0)
    return
  const count = stagedSelectedTerms.value.length

  stagedSelectedTerms.value.forEach((term) => {
    discardStagedRow(term)
  })
  toast.info('已批量撤销', { description: `已恢复 ${count} 个词条。` })
}

const isBatchTranslating = ref(false)
const showSettingsModal = ref(false)
const pendingBatchTranslate = ref(false) // 批量自定义提示词弹窗状态
const projectPrompt = ref('')
const effectivePrompt = computed(() => projectPrompt.value.trim() || defaultPrompt.value)

const isAllSelected = computed(() => {
  return paginatedTerms.value.length > 0 && paginatedTerms.value.every(term => isTermSelected(term))
})

const isIndeterminate = computed(() => {
  const selectedOnPage = paginatedTerms.value.filter(term => isTermSelected(term)).length
  return selectedOnPage > 0 && selectedOnPage < paginatedTerms.value.length
})

const checkboxAllState = computed(() => {
  if (isAllSelected.value)
    return true
  if (isIndeterminate.value)
    return 'indeterminate'
  return false
})

const isAllFilteredSelected = computed(() => {
  return selectionMode.value === 'all_filtered' && excludedTermIds.value.length === 0
})

const canSelectAllFiltered = computed(() => {
  return paginatedTerms.value.length > 0
    && totalTerms.value > paginatedTerms.value.length
    && isAllSelected.value
    && !isAllFilteredSelected.value
})

function toggleSelectTerm(id: string, checked: boolean | 'indeterminate') {
  const isChecked = checked === true
  const normalizedId = String(id)
  const term = terms.value.find(item => String(item.id) === normalizedId)
  if (selectionMode.value === 'all_filtered') {
    if (isChecked) {
      excludedTermIds.value = excludedTermIds.value.filter(item => item !== normalizedId)
      excludedTermCache.value.delete(normalizedId)
    }
    else if (!excludedTermIds.value.includes(normalizedId)) {
      excludedTermIds.value = [...excludedTermIds.value, normalizedId]
      if (term)
        excludedTermCache.value.set(normalizedId, term)
    }
    return
  }
  if (isChecked) {
    if (!selectedTermIds.value.includes(normalizedId)) {
      selectedTermIds.value = [...selectedTermIds.value, normalizedId]
      if (term)
        selectedTermCache.value.set(normalizedId, term)
    }
  }
  else {
    selectedTermIds.value = selectedTermIds.value.filter(i => i !== normalizedId)
    selectedTermCache.value.delete(normalizedId)
  }
}

function handleSelectAll(checked: boolean | 'indeterminate') {
  const isChecked = checked === true
  const pageIds = paginatedTerms.value.map(t => String(t.id))
  if (selectionMode.value === 'all_filtered') {
    if (isChecked) {
      excludedTermIds.value = excludedTermIds.value.filter(id => !pageIds.includes(id))
      pageIds.forEach(id => excludedTermCache.value.delete(id))
    }
    else {
      excludedTermIds.value = Array.from(new Set([...excludedTermIds.value, ...pageIds]))
      paginatedTerms.value.forEach(term => excludedTermCache.value.set(String(term.id), term))
    }
    return
  }
  if (isChecked) {
    selectedTermIds.value = Array.from(new Set([...selectedTermIds.value, ...pageIds]))
    paginatedTerms.value.forEach(term => selectedTermCache.value.set(String(term.id), term))
  }
  else {
    selectedTermIds.value = selectedTermIds.value.filter(id => !pageIds.includes(id))
    pageIds.forEach(id => selectedTermCache.value.delete(id))
  }
}

function selectAllFilteredTerms() {
  selectionMode.value = 'all_filtered'
  selectedTermIds.value = []
  selectedTermCache.value.clear()
  excludedTermIds.value = []
  excludedTermCache.value.clear()
  toast.success('已选择全部筛选结果', {
    description: `共 ${selectedCount.value} 条词条。`,
  })
}

function clearSelectedTerms() {
  selectionMode.value = 'explicit'
  selectedTermIds.value = []
  selectedTermCache.value.clear()
  excludedTermIds.value = []
  excludedTermCache.value.clear()
}

async function batchTranslate(customPrompt?: string) {
  if (!can('term.translate') || isBatchTranslating.value)
    return
  isBatchTranslating.value = true
  const ticket = requestScope.capture()
  const counts = { success: 0, failed: 0, skipped: 0 }
  try {
    const selected = await resolveSelectedTerms()
    for (let index = 0; index < selected.length && ticket.isCurrent(); index += 3) {
      const results = await Promise.all(selected.slice(index, index + 3).map(term => translateRow(term, customPrompt)))
      results.forEach(result => counts[result]++)
    }
    if (!ticket.isCurrent() || !selected.length)
      return
    const description = `成功 ${counts.success} 条，失败 ${counts.failed} 条，跳过 ${counts.skipped} 条。`
    if (counts.failed || counts.skipped)
      toast.warning('批量翻译完成', { description })
    else toast.success('批量翻译完成', { description })
  }
  catch (error) {
    if (ticket.isCurrent())
      toast.error('批量翻译失败', { description: errorMessage(error) })
  }
  finally { isBatchTranslating.value = false }
}

function openBatchTranslateDialog() {
  if (selectedCount.value === 0)
    return
  // 预填当前生效的提示词（保留变量占位符，因为批量时每个词条居中注入）
  tempPrompt.value = effectivePrompt.value
  pendingBatchTranslate.value = true
}

const publishableSelectedCount = computed(() => selectedStatusCounts.value.review)
const reviewableSelectedCount = computed(() => selectedStatusCounts.value.draft + selectedStatusCounts.value.pending)
const deletableSelectedCount = computed(() => selectedCount.value - selectedStatusCounts.value.published)

const bulkActionMeta: Record<BulkOperation, { title: string, verb: string, description: string, success: string }> = {
  approve_review: {
    title: '确认批量校对通过？',
    verb: '校对通过',
    description: '可执行词条将进入待发布状态。',
    success: '批量校对完成',
  },
  publish: {
    title: '确认批量发布？',
    verb: '发布',
    description: '可执行词条将立即更新线上内容。',
    success: '批量发布完成',
  },
  delete: {
    title: '确认批量删除？',
    verb: '永久删除',
    description: '可执行词条及其翻译将被永久删除，此操作不可恢复。',
    success: '批量删除完成',
  },
}

const bulkSkipReasonLabels: Record<string, string> = {
  status_not_allowed: '状态不符合要求',
  published_protected: '已发布词条受保护',
  missing_key: '缺少 Key',
  missing_translation: '缺少必填语言译文',
  placeholder_mismatch: '占位符不一致',
}

const showBulkConfirmDialog = ref(false)
const pendingBulkOperation = ref<BulkOperation | null>(null)
const pendingBulkScope = ref<TermBulkScope | null>(null)
const bulkPreview = ref<TermBulkResult | null>(null)
const isBulkPreviewing = ref(false)
const isBulkExecuting = ref(false)
const bulkActionError = ref('')
const isAnyBulkActionBusy = computed(() => isBulkPreviewing.value || isBulkExecuting.value)

const activeBulkMeta = computed(() => pendingBulkOperation.value
  ? bulkActionMeta[pendingBulkOperation.value]
  : null)

function getBulkScope(): TermBulkScope {
  if (selectionMode.value === 'all_filtered') {
    return {
      mode: 'filtered',
      filter: getTermFilterParams(),
      excluded_ids: excludedTermIds.value.map(Number),
    }
  }
  return {
    mode: 'explicit',
    ids: selectedTermIds.value.map(Number),
  }
}

function getDataScope(): TermBulkScope {
  if (selectedCount.value > 0)
    return getBulkScope()
  return {
    mode: 'filtered',
    filter: getTermFilterParams(),
    excluded_ids: [],
  }
}

function isBulkActionBusy(operation: BulkOperation) {
  return pendingBulkOperation.value === operation && (isBulkPreviewing.value || isBulkExecuting.value)
}

async function requestBulkAction(operation: BulkOperation) {
  if (!can(operation === 'delete' ? 'term.delete' : operation === 'publish' ? 'term.publish' : 'term.review'))
    return
  if (selectedCount.value === 0 || isBulkPreviewing.value || isBulkExecuting.value)
    return

  const scope = getBulkScope()
  pendingBulkOperation.value = operation
  pendingBulkScope.value = scope
  bulkPreview.value = null
  bulkActionError.value = ''
  isBulkPreviewing.value = true
  try {
    const response = await previewTermBulk<TermBulkResult>(projectId.value, {

      data: { operation, scope },
    })
    bulkPreview.value = response.data
    if (response.data.executable === 0) {
      toast.info(`没有可${bulkActionMeta[operation].verb}的词条`, {
        description: response.data.skipped > 0 ? '选中词条均未通过服务端预检查。' : '当前选择范围为空。',
      })
      return
    }
    showBulkConfirmDialog.value = true
  }
  catch (error: unknown) {
    toast.error('批量操作预检查失败', { description: errorMessage(error) })
  }
  finally {
    isBulkPreviewing.value = false
  }
}

function handleBulkDialogOpen(open: boolean) {
  if (!open && isBulkExecuting.value)
    return
  showBulkConfirmDialog.value = open
  if (!open)
    bulkActionError.value = ''
}

async function confirmBulkAction() {
  if (!pendingBulkOperation.value || !pendingBulkScope.value || isBulkExecuting.value)
    return

  const operation = pendingBulkOperation.value
  if (!can(operation === 'delete' ? 'term.delete' : operation === 'publish' ? 'term.publish' : 'term.review'))
    return
  isBulkExecuting.value = true
  bulkActionError.value = ''
  try {
    const response = await executeTermBulk<TermBulkResult>(projectId.value, {

      data: { operation, scope: pendingBulkScope.value },
    })
    const result = response.data
    showBulkConfirmDialog.value = false
    clearSelectedTerms()
    await loadTerms()
    toast.success(bulkActionMeta[operation].success, {
      description: `成功 ${result.succeeded} 条，跳过 ${result.skipped} 条。`,
    })
  }
  catch (error: unknown) {
    bulkActionError.value = errorMessage(error) || '服务端未能完成操作，请重试。'
  }
  finally {
    isBulkExecuting.value = false
  }
}

function batchApproveReview() {
  requestBulkAction('approve_review')
}

function batchDelete() {
  requestBulkAction('delete')
}

// Removed activeEditKey and startEdit/stopEdit as they are replaced by Global Edit Mode

async function deleteTerm(id: string | number) {
  if (!can('term.delete'))
    return
  try {
    await requestDeleteTerm(projectId.value, id)

    // 后端真正删除成功后，更新视图
    selectedTermIds.value = selectedTermIds.value.filter(value => value !== String(id))
    selectedTermCache.value.delete(String(id))
    stagedChangeOriginals.value.delete(String(id))
    await loadTerms()
    toast.success('删除成功')
  }
  catch (e: unknown) {
    toast.error('删除失败', { description: errorMessage(e) })
    loadTerms()
  }
}

function handleKeyUpdate(term: TermItem) {
  if (term.key && term.key.trim() !== '') {
    if (term.status === 'draft') {
      term.status = 'pending'
    }
  }
  else {
    term.status = 'draft'
  }
}

function handleTranslationUpdate(term: TermItem) {
  if (term.status === 'published') {
    term.status = 'review'
  }
}

const showBatchAddModal = ref(false)
const batchAddText = ref('')
const batchAddStep = ref<'input' | 'preview'>('input')
const batchSourceLangCode = ref('')
const batchDefaultModule = ref('')
const batchCreateRows = ref<BatchCreateRow[]>([])
const batchAddError = ref('')
const isBatchCreatingTerms = ref(false)
const recentlyCreatedTermIds = ref<string[]>([])
const BATCH_CREATE_LIMIT = 500

function resetBatchAdd() {
  batchAddText.value = ''
  batchAddStep.value = 'input'
  batchDefaultModule.value = ''
  batchCreateRows.value = []
  batchAddError.value = ''
  batchSourceLangCode.value = sourceLanguageCode.value || targetLanguages.value[0]?.code || ''
}

function openBatchAddDialog() {
  if (!can('term.create'))
    return
  resetBatchAdd()
  showBatchAddModal.value = true
}

function handleBatchAddOpenChange(open: boolean) {
  if (isBatchCreatingTerms.value)
    return
  showBatchAddModal.value = open
  if (!open)
    resetBatchAdd()
}

function parseBatchCreateLine(line: string, index: number): BatchCreateRow {
  const text = line.trim()
  const tabIndex = text.indexOf('\t')
  const pipeIndex = text.indexOf('|')
  const separatorIndex = tabIndex >= 0 ? tabIndex : pipeIndex

  return {
    clientId: `row-${Date.now()}-${index + 1}`,
    key: separatorIndex >= 0 ? text.slice(0, separatorIndex).trim() : '',
    module: batchDefaultModule.value.trim(),
    description: '',
    sourceText: separatorIndex >= 0 ? text.slice(separatorIndex + 1).trim() : text,
  }
}

function confirmBatchAdd() {
  batchAddError.value = ''
  if (!batchSourceLangCode.value) {
    batchAddError.value = '当前项目没有可用语言，请先配置项目语言。'
    return
  }

  const lines = batchAddText.value.split(/\r?\n/).filter(line => line.trim())
  if (lines.length === 0) {
    batchAddError.value = '请至少输入一条内容。'
    return
  }
  if (lines.length > BATCH_CREATE_LIMIT) {
    batchAddError.value = `单次最多创建 ${BATCH_CREATE_LIMIT} 个词条，当前共 ${lines.length} 条。`
    return
  }

  batchCreateRows.value = lines.map(parseBatchCreateLine)
  batchAddStep.value = 'preview'
}

const batchRowErrors = computed(() => {
  const errors = new Map<string, string>()
  const batchIdentityCounts = new Map<string, number>()
  const existingIdentities = new Set(
    terms.value.map(term => `${term.module.trim()}\u0000${term.key.trim()}`),
  )

  for (const row of batchCreateRows.value) {
    const identity = `${row.module.trim()}\u0000${row.key.trim()}`
    batchIdentityCounts.set(identity, (batchIdentityCounts.get(identity) || 0) + 1)
  }

  for (const row of batchCreateRows.value) {
    const key = row.key.trim()
    const module = row.module.trim()
    const identity = `${module}\u0000${key}`
    if (!key)
      errors.set(row.clientId, '请填写 Key')
    else if (key.length > 255)
      errors.set(row.clientId, 'Key 不能超过 255 个字符')
    else if (module.length > 100)
      errors.set(row.clientId, '模块不能超过 100 个字符')
    else if (!row.sourceText.trim())
      errors.set(row.clientId, '请填写原文')
    else if ((batchIdentityCounts.get(identity) || 0) > 1)
      errors.set(row.clientId, '本批次中存在重复的模块和 Key')
    else if (existingIdentities.has(identity))
      errors.set(row.clientId, '当前项目已存在相同模块和 Key')
  }

  return errors
})

const validBatchCreateCount = computed(() => batchCreateRows.value.length - batchRowErrors.value.size)

function removeBatchCreateRow(clientId: string) {
  batchCreateRows.value = batchCreateRows.value.filter(row => row.clientId !== clientId)
  if (batchCreateRows.value.length === 0)
    batchAddStep.value = 'input'
}

async function submitBatchCreate() {
  if (isBatchCreatingTerms.value)
    return
  if (!can('term.create'))
    return
  if (!projectId.value || batchCreateRows.value.length === 0 || batchRowErrors.value.size > 0)
    return

  isBatchCreatingTerms.value = true
  batchAddError.value = ''
  try {
    const res = await batchCreateTerms<BatchCreateResult>(projectId.value, {

      data: {
        terms: batchCreateRows.value.map(row => ({
          clientId: row.clientId,
          key: row.key.trim(),
          module: row.module.trim(),
          description: row.description.trim(),
          translations: {
            [batchSourceLangCode.value]: row.sourceText.trim(),
          },
        })),
      },
    })

    const createdIds = (res.data?.terms || []).map(item => item.term ? String(item.term.id) : '').filter(Boolean)
    recentlyCreatedTermIds.value = createdIds
    currentPage.value = 1
    await loadTerms()
    showBatchAddModal.value = false
    resetBatchAdd()
    toast.success('批量创建成功', {
      description: `已成功创建 ${res.data?.createdCount ?? createdIds.length} 个词条。`,
    })
    window.setTimeout(() => {
      recentlyCreatedTermIds.value = []
    }, 5000)
  }
  catch (error: unknown) {
    batchAddError.value = errorMessage(error) || '批量创建失败，请检查后重试。'
  }
  finally {
    isBatchCreatingTerms.value = false
  }
}

// Focus logic removed as part of Global Edit Mode cleanup

const showExportModal = ref(false)
const exportVariant = ref<'json' | 'pairs'>('json')
const exportScope = ref<TermBulkScope>({ mode: 'explicit', ids: [] })
const exportScopeLabel = ref('')
const selectedExportLangs = ref<string[]>([])
const isExportingJson = ref(false)
const isExportingExcel = ref(false)
const copyingLanguageCode = ref('')
const isDrawerOpen = ref(false)
const activeDrawerTerm = ref<TermItem | null>(null)
const drawerError = ref('')
const presentDeletingId = ref<string | null>(null)

const translationTableStyle = computed(() => {
  const leadingWidth = 40 + 96 + TERM_IDENTIFIER_COLUMN_WIDTH + 112
  const datesWidth = 2 * 144
  const count = visibleLanguages.value.length
  return {
    '--language-width': `clamp(220px, (100cqi - ${leadingWidth}px) / ${Math.max(count, 1)}, 260px)`,
    '--translation-table-width': `calc(${leadingWidth + datesWidth}px + ${count} * var(--language-width))`,
  }
})

const selectionCollapsed = ref(false)
watch(selectedCount, (count) => {
  if (!count)
    selectionCollapsed.value = false
})

const compareView = useStorage('nexus_workbench_compare_view', true)
const compactRows = useStorage('nexus_workbench_compact_rows', false)

useEventListener(document, 'keydown', (event) => {
  if (event.key !== '/' || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey)
    return
  if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input,textarea,select,[role="textbox"]')))
    return
  if (document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[role="combobox"][aria-expanded="true"]'))
    return
  const search = document.querySelector<HTMLInputElement>('#term-search:not(:disabled)')
  if (search) {
    event.preventDefault()
    search.focus()
    search.select()
  }
})

const drawerLanguage = ref('')

async function copyTermKey(key: string) {
  try {
    await copyText(key)
    toast.success('已复制 Key', { description: key })
  }
  catch {
    toast.error('无法复制，请手动选中 Key 复制。')
  }
}

function openRowDetails(event: MouseEvent, term: TermItem) {
  if (isGlobalEditing.value || stagedChangeOriginals.value.has(term.id) || window.getSelection()?.toString())
    return
  if (!(event.target instanceof Element) || event.target.closest('button,a,input,textarea,select,[role="checkbox"],td:nth-child(-n+2)'))
    return
  openDrawer(term, event.target.closest<HTMLElement>('[data-language]')?.dataset.language)
}

async function resetDrawerDraft() {
  if (!(await confirmDiscard()))
    return
  const original = terms.value.find(row => row.id === activeDrawerTerm.value?.id)
  if (original)
    openDrawer(original, drawerLanguage.value)
}

function openDrawer(term: TermItem, language = '') {
  drawerLanguage.value = language
  drawerError.value = ''
  // 深拷贝，防止修改立刻反应到外部表格，直到真正保存
  activeDrawerTerm.value = JSON.parse(JSON.stringify(term))
  isDrawerOpen.value = true
}

const isDrawerDirty = computed(() => {
  if (!activeDrawerTerm.value)
    return false
  const originalTerm = terms.value.find(t => Number(t.id) === Number(activeDrawerTerm.value!.id))
  return JSON.stringify(originalTerm) !== JSON.stringify(activeDrawerTerm.value)
})

const canPublishInDrawer = computed(() => {
  if (!activeDrawerTerm.value || !can('term.publish'))
    return false
  const originalTerm = terms.value.find(t => Number(t.id) === Number(activeDrawerTerm.value!.id))
  return originalTerm?.status === 'review' && !isDrawerDirty.value
})

const canApproveReviewInDrawer = computed(() => {
  if (!activeDrawerTerm.value || !can('term.review'))
    return false
  return activeDrawerTerm.value.status !== 'review' && activeDrawerTerm.value.status !== 'published'
})

const isDrawerTermPublished = computed(() => {
  if (!activeDrawerTerm.value)
    return false
  const originalTerm = terms.value.find(t => Number(t.id) === Number(activeDrawerTerm.value!.id))
  return originalTerm?.status === 'published'
})

const savingDrawer = ref(false)
const publishingTerm = ref(false)
const approvingReview = ref(false)

const showDrawerSaveConfirmModal = ref(false)
const advanceAfterSave = ref(false)
function triggerDrawerSave(advance = false) {
  advanceAfterSave.value = advance
  if (isDrawerTermPublished.value && isDrawerDirty.value) {
    showDrawerSaveConfirmModal.value = true
  }
  else {
    saveDrawer()
  }
}
function confirmDrawerSave() {
  showDrawerSaveConfirmModal.value = false
  saveDrawer()
}

async function saveDrawer() {
  if (savingDrawer.value)
    return
  if (!can('term.edit'))
    return
  if (!activeDrawerTerm.value)
    return
  const savedTerm = activeDrawerTerm.value
  const nextId = advanceAfterSave.value && canNavigateNextDrawer.value
    ? paginatedTerms.value[activeDrawerIndex.value + 1]?.id
    : undefined
  savingDrawer.value = true
  drawerError.value = ''
  try {
    await updateTerm(projectId.value, activeDrawerTerm.value.id, {

      data: {
        ...termUpdatePayload(activeDrawerTerm.value),
      },
    })
    if (activeDrawerTerm.value !== savedTerm)
      return
    toast.success('更新成功', { description: '词条详情已保存。' })
    if (nextId !== undefined) {
      await loadTerms()
      if (activeDrawerTerm.value !== savedTerm)
        return
      const nextTerm = paginatedTerms.value.find(row => row.id === nextId)
      if (nextTerm && !termsLoadError.value && !loadingTerms.value && !stagedChangeOriginals.value.has(nextId)) {
        openDrawer(nextTerm, drawerLanguage.value)
        return
      }
      toast.info('下一条已不在当前可编辑列表，请重新选择。')
    }
    else {
      loadTerms()
    }
    isDrawerOpen.value = false
    activeDrawerTerm.value = null
  }
  catch (e: unknown) {
    drawerError.value = errorMessage(e, '更新失败')
    toast.error('保存失败', { description: errorMessage(e) })
  }
  finally {
    savingDrawer.value = false
  }
}

function getMissingTranslationLanguages(term: TermItem) {
  return targetLanguages.value.filter(lang => !term.translations[lang.code]?.trim())
}

async function approveDrawerReview() {
  if (approvingReview.value)
    return
  if (!can('term.review'))
    return
  if (!activeDrawerTerm.value)
    return

  if (!activeDrawerTerm.value.key?.trim()) {
    toast.error('无法校对通过', { description: '请先填写词条 Key。' })
    return
  }

  const missingLangs = getMissingTranslationLanguages(activeDrawerTerm.value)
  if (missingLangs.length > 0) {
    toast.error('无法校对通过', {
      description: `请先补全译文：${missingLangs.map(lang => lang.name).join('、')}`,
    })
    return
  }

  const placeholderIssues = getTermPlaceholderIssues(activeDrawerTerm.value)
  if (placeholderIssues.length > 0) {
    toast.error('占位符不一致，无法校对通过', {
      description: formatPlaceholderIssues(activeDrawerTerm.value),
    })
    return
  }

  approvingReview.value = true
  drawerError.value = ''
  try {
    await updateTerm(projectId.value, activeDrawerTerm.value.id, {

      data: {
        ...termUpdatePayload(activeDrawerTerm.value),
        status: 'review',
      },
    })
    toast.success('校对通过', { description: '词条已进入待发布状态。' })
    isDrawerOpen.value = false
    activeDrawerTerm.value = null
    loadTerms()
  }
  catch (e: unknown) {
    drawerError.value = errorMessage(e, '校对失败')
    toast.error('校对失败', { description: errorMessage(e) })
  }
  finally {
    approvingReview.value = false
  }
}

const showDrawerPublishConfirmModal = ref(false)
function triggerDrawerPublish() {
  showDrawerPublishConfirmModal.value = true
}
function confirmDrawerPublish() {
  showDrawerPublishConfirmModal.value = false
  publishTerm()
}

async function publishTerm() {
  if (publishingTerm.value)
    return
  if (!can('term.publish'))
    return
  if (!activeDrawerTerm.value)
    return
  const placeholderIssues = getTermPlaceholderIssues(activeDrawerTerm.value)
  if (placeholderIssues.length > 0) {
    toast.error('占位符不一致，无法发布', {
      description: formatPlaceholderIssues(activeDrawerTerm.value),
    })
    return
  }

  publishingTerm.value = true
  drawerError.value = ''
  try {
    await requestPublishTerm(projectId.value, activeDrawerTerm.value.id)
    toast.success('已发布', { description: '词条状态已更新为已发布。' })
    isDrawerOpen.value = false
    activeDrawerTerm.value = null
    loadTerms()
  }
  catch (e: unknown) {
    drawerError.value = errorMessage(e, '发布失败')
    toast.error('发布失败', { description: errorMessage(e) })
  }
  finally {
    publishingTerm.value = false
  }
}

const translatingDrawer = ref(false)
async function translateDrawerTerm() {
  const term = activeDrawerTerm.value
  if (!can('term.translate') || !term || translatingDrawer.value)
    return
  if (!term.key || !(Object.values(term.translations).some(text => text.trim()) || term.description?.trim())) {
    toast.warning('无法翻译', { description: '请填写 Key 和至少一种参考译文或描述。' })
    return
  }
  const ticket = requestScope.capture()
  const languages = targetLanguages.value.map(lang => lang.code)
  translatingDrawer.value = true
  try {
    const outcome = await translationService.translate(term, {
      template: effectivePrompt.value,
      languages,
      placeholderRule: placeholderInstructionForTerm(term),
      isActive: () => activeDrawerTerm.value === term,
    })
    if (outcome !== 'success')
      return
    const issues = getTermPlaceholderIssues(term)
    if (issues.length)
      toast.warning('AI 翻译完成，但占位符需要复核', { description: issues.map(item => item.lang.name).join('、') })
    toast.success('AI 翻译完成，尚未保存', { description: '请复核后点击保存。' })
  }
  catch (error) {
    if (ticket.isCurrent())
      toast.error('AI 翻译失败', { description: errorMessage(error) })
  }
  finally { translatingDrawer.value = false }
}

function triggerBatchPublish() {
  requestBulkAction('publish')
}

async function closeDrawer() {
  if (showDiscardDialog.value)
    return
  if (savingDrawer.value || approvingReview.value || publishingTerm.value)
    return
  if (isDrawerDirty.value && !(await confirmDiscard()))
    return
  isDrawerOpen.value = false
  activeDrawerTerm.value = null
}

const activeDrawerIndex = computed(() => {
  if (!activeDrawerTerm.value)
    return -1
  return paginatedTerms.value.findIndex(item => String(item.id) === String(activeDrawerTerm.value!.id))
})
const canNavigatePrevDrawer = computed(() => activeDrawerIndex.value > 0)
const canNavigateNextDrawer = computed(() => activeDrawerIndex.value >= 0 && activeDrawerIndex.value < paginatedTerms.value.length - 1)
const drawerPositionLabel = computed(() => {
  if (activeDrawerIndex.value < 0)
    return ''
  return `${activeDrawerIndex.value + 1} / ${paginatedTerms.value.length}`
})

async function navigateDrawer(direction: -1 | 1) {
  if (showDiscardDialog.value || savingDrawer.value || approvingReview.value || publishingTerm.value || translatingDrawer.value)
    return
  const nextIndex = activeDrawerIndex.value + direction
  const target = paginatedTerms.value[nextIndex]
  if (!target)
    return
  if (isDrawerDirty.value && !(await confirmDiscard()))
    return
  openDrawer(target, drawerLanguage.value)
}

const { bindExcelFileInput, bindJsonFileInput, importingExcel, excelImportStage, triggerExcelImport, triggerJsonImport, importingJson, showObjectImportModal, objectImportText, objectImportLangCode, importingObjectJson, openObjectImportModal, submitObjectImport, handleJsonImport, handleExcelImport } = useTermImport({ projectId, targetLanguages, availableLanguages, sourceLanguageCode, terms, can, loadTerms, BATCH_CREATE_LIMIT })

// Side drawer functions already defined above

// Default exclusions: 'tr' (土耳其语), 'bn' (孟加拉语), 'pl' (波兰语), 'it' (意大利语)
const defaultExcludedLangs = ['tr', 'bn', 'pl', 'it']

async function copyLangJson(langCode: string, langName: string) {
  if (!can('term.export'))
    return
  if (copyingLanguageCode.value)
    return
  copyingLanguageCode.value = langCode
  try {
    const response = await copyTermExport<{ content: string, count: number }>(projectId.value, {

      data: {
        scope: exportScope.value,
        language: langCode,
      },
    })
    const jsonStr = response.data.content

    await copyText(jsonStr)

    toast.success('复制成功', {
      description: `已复制【${langName}】的 ${response.data.count} 条词条 JSON。`,
    })
  }
  catch (error: unknown) {
    toast.error('复制失败', {
      description: errorMessage(error) || '写入剪贴板失败，请检查浏览器权限。',
    })
  }
  finally {
    copyingLanguageCode.value = ''
  }
}

function openExportModal(variant: 'json' | 'pairs' = 'json') {
  if (!can('term.export') || (variant === 'pairs' && (selectedCount.value === 0 || hasUnsavedChanges.value)))
    return
  exportVariant.value = variant
  exportScope.value = structuredClone(getDataScope())
  exportScopeLabel.value = selectedCount.value > 0
    ? `已选中 ${selectedCount.value} 条词条`
    : `当前筛选范围共 ${totalTerms.value} 条词条`
  selectedExportLangs.value = targetLanguages.value
    .map(lang => lang.code)
    .filter(code => !defaultExcludedLangs.includes(code))
  showExportModal.value = true
}

function closeExportModal() {
  showExportModal.value = false
}

function getJsonArchiveName() {
  const projectName = String(currentProject.value?.name || 'translations')
    .trim()
    // File names cannot contain control characters.
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_')
    .replace(/[.\s]+$/g, '')
    .slice(0, 80) || 'translations'
  const date = new Date().toISOString().slice(0, 10)
  return `${projectName}_locales_${date}.zip`
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function confirmExport() {
  if (!can('term.export'))
    return
  if (selectedExportLangs.value.length === 0) {
    toast.warning('导出提醒', { description: '请至少选择一种语言导出！' })
    return
  }

  isExportingJson.value = true
  try {
    const result = await downloadTermsJson(projectId.value, {

      data: {
        scope: exportScope.value,
        languages: selectedExportLangs.value,
      },
    })
    downloadBlob(result.blob, getJsonArchiveName())

    toast.success('导出成功', {
      description: `已由服务端生成 ${selectedExportLangs.value.length} 个语言的 JSON 压缩包。`,
    })
    closeExportModal()
  }
  catch (error: unknown) {
    console.error('Export JSON ZIP Error:', error)
    toast.error('导出失败', { description: errorMessage(error, 'ZIP 文件生成失败，请重试。') })
  }
  finally {
    isExportingJson.value = false
  }
}

async function exportToExcel() {
  if (!can('term.export'))
    return
  if (isExportingExcel.value)
    return
  isExportingExcel.value = true
  try {
    const result = await downloadTermsExcel(projectId.value, {

      data: { scope: getDataScope() },
    })
    downloadBlob(result.blob, `translations_export_${new Date().toISOString().slice(0, 10)}.xlsx`)
    toast.success('导出成功', { description: 'Excel 文件已由服务端生成。' })
  }
  catch (error: unknown) {
    toast.error('导出失败', { description: errorMessage(error) || 'Excel 文件生成失败。' })
  }
  finally {
    isExportingExcel.value = false
  }
}

const hasUnsavedChanges = computed(() => isDrawerDirty.value || isGlobalEditing.value || stagedChangeOriginals.value.size > 0)
const { showDiscardDialog, confirmDiscard, resolveDiscard } = useDiscardConfirmation(() => hasUnsavedChanges.value)
const operationInProgress = computed(() => isSavingBatch.value || savingDrawer.value || approvingReview.value || publishingTerm.value
  || isBatchTranslating.value || translatingTerms.value.size > 0 || translatingDrawer.value || submittingTerm.value
  || isBulkExecuting.value || isBulkPreviewing.value || importingExcel.value || importingJson.value || importingObjectJson.value
  || isBatchCreatingTerms.value || isSavingPrompt.value || publishingLocaleRelease.value || isExportingJson.value || isExportingExcel.value || persistingStaged.value)
async function canLeaveWorkbench() {
  if (operationInProgress.value) {
    toast.info('操作正在进行', { description: '请等待当前操作完成后再切换项目或页面。' })
    return false
  }
  return confirmDiscard()
}
onBeforeRouteLeave(canLeaveWorkbench)
onBeforeRouteUpdate(async (to, from) => to.query.project === from.query.project || await canLeaveWorkbench())
onScopeDispose(() => window.clearTimeout(termsReloadTimer))
function resetProjectState() {
  window.clearTimeout(termsReloadTimer)
  termsLoadError.value = ''
  terms.value = []
  targetLanguages.value = []
  projectPrompt.value = ''
  clearSelectedTerms()
  stagedChangeOriginals.value.clear()
  isGlobalEditing.value = false
  originalTermsJson.value = ''
  activeDrawerTerm.value = null
  isDrawerOpen.value = false
  showDrawerSaveConfirmModal.value = false
  showDrawerPublishConfirmModal.value = false
  showSettingsModal.value = false
  pendingBatchTranslate.value = false
  showBulkConfirmDialog.value = false
  pendingBulkOperation.value = null
  pendingBulkScope.value = null
  bulkPreview.value = null
  showAddTermModal.value = false
  showBatchAddModal.value = false
  showObjectImportModal.value = false
  showExportModal.value = false
  totalTerms.value = 0
  totalPages.value = 1
  modules.value = []
}
</script>

<template>
  <div :class="{ 'compare-view': compareView }" class="workspace-page term-workspace @container flex min-w-0 flex-col gap-4">
    <div v-if="selectedCount > 0" class="selection-anchor">
      <div class="selection-bubble" role="region" aria-label="已选词条操作">
        <div class="selection-controls">
          <UiTooltipProvider>
            <UiTooltip>
              <UiTooltipTrigger as-child>
                <UiButton
                  variant="outline"
                  size="icon"
                  class="size-7 rounded-full"
                  aria-label="取消选中"
                  title="取消选中"
                  @click="clearSelectedTerms"
                >
                  <X class="size-3.5" />
                  <span class="sr-only">取消选中的项</span>
                </UiButton>
              </UiTooltipTrigger>
              <UiTooltipContent>
                <p>取消选中</p>
              </UiTooltipContent>
            </UiTooltip>
          </UiTooltipProvider>

          <UiSeparator class="h-5 mx-1" orientation="vertical" />

          <section class="flex shrink-0 items-center gap-x-1 whitespace-nowrap text-sm" role="status">
            <UiBadge
              class="min-w-8 justify-center rounded-lg"
              :aria-label="`${selectedCount} 已选中`"
            >
              {{ selectedCount }}
            </UiBadge>
            项已选中
            <span v-if="selectedStatusSummary && !selectionCollapsed" class="ml-2 hidden text-xs text-muted-foreground @min-[46rem]:inline">{{ selectedStatusSummary }}</span>
          </section>

          <UiButton variant="ghost" size="icon" class="size-7 shrink-0 rounded-full" :aria-expanded="!selectionCollapsed" :aria-label="selectionCollapsed ? '展开批量操作' : '收起批量操作'" @click="selectionCollapsed = !selectionCollapsed">
            <ChevronDown class="size-4" :class="{ 'rotate-180': !selectionCollapsed }" />
          </UiButton>
          <div v-show="!selectionCollapsed" class="selection-actions">
            <UiButton v-permission="'term.export'" variant="outline" size="sm" :disabled="hasUnsavedChanges" @click="openExportModal('pairs')">
              <Copy class="mr-1.5 size-3.5" />
              复制键值对
            </UiButton>
            <!-- Split Batch Translate Button: Developer cannot self-translate -->
            <div v-permission="'term.translate'" class="inline-flex items-center rounded-md shadow-xs">
              <UiButton v-permission="'term.translate'" variant="default" size="sm" :disabled="isBatchTranslating" class="rounded-r-none" @click="batchTranslate()">
                <Loader2 v-if="isBatchTranslating" class="w-3.5 h-3.5 mr-1.5 animate-spin" />
                <Wand2 v-else class="w-3.5 h-3.5 mr-1.5" />
                AI 批量翻译
              </UiButton>
              <UiTooltipProvider>
                <UiTooltip>
                  <UiTooltipTrigger as-child>
                    <UiButton v-permission="'term.translate'" variant="default" size="sm" :disabled="isBatchTranslating" class="rounded-l-none border-l border-primary-foreground/20 px-1.5" aria-label="自定义提示词批量翻译" @click="openBatchTranslateDialog">
                      <ChevronDown class="w-3.5 h-3.5" />
                    </UiButton>
                  </UiTooltipTrigger>
                  <UiTooltipContent>自定义提示词批量翻译</UiTooltipContent>
                </UiTooltip>
              </UiTooltipProvider>
            </div>

            <template v-if="stagedSelectedIds.length > 0">
              <UiButton
                v-permission="'term.translate'"
                variant="outline"
                size="sm"
                class="action-tone-success"
                @click="batchPersistStaged"
              >
                <CheckCircle2 class="w-3.5 h-3.5 mr-1.5" />
                采纳 AI 建议 ({{ stagedSelectedIds.length }})
              </UiButton>
              <UiButton
                variant="outline"
                size="sm"
                class="action-tone-danger"
                @click="batchDiscardStaged"
              >
                <RotateCcw class="w-3.5 h-3.5 mr-1.5" />
                舍弃 AI 建议
              </UiButton>
              <UiSeparator class="h-5 mx-1" orientation="vertical" />
            </template>

            <UiButton
              v-permission="'term.review'"
              variant="outline"
              size="sm"
              :disabled="isAnyBulkActionBusy || reviewableSelectedCount === 0"
              class="border-border text-foreground hover:bg-muted dark:hover:bg-muted disabled:opacity-50 disabled:cursor-not-allowed"
              @click="batchApproveReview"
            >
              <Loader2 v-if="isBulkActionBusy('approve_review')" class="w-3.5 h-3.5 mr-1.5 animate-spin" />
              <CheckCircle2 v-else class="w-3.5 h-3.5 mr-1.5" />
              批量校对通过 {{ reviewableSelectedCount > 0 ? `(${reviewableSelectedCount})` : '' }}
            </UiButton>

            <UiButton
              v-permission="'term.publish'"
              variant="outline"
              size="sm"
              :disabled="isAnyBulkActionBusy || publishableSelectedCount === 0"
              class="action-tone-success disabled:cursor-not-allowed"
              @click="triggerBatchPublish"
            >
              <Loader2 v-if="isBulkActionBusy('publish')" class="w-3.5 h-3.5 mr-1.5 animate-spin" />
              <CheckCircle2 v-else class="w-3.5 h-3.5 mr-1.5" />
              批量发布 {{ publishableSelectedCount > 0 ? `(${publishableSelectedCount})` : '' }}
            </UiButton>

            <UiButton v-permission="'term.delete'" variant="destructive" size="sm" :disabled="isAnyBulkActionBusy || deletableSelectedCount === 0" @click="batchDelete">
              <Loader2 v-if="isBulkActionBusy('delete')" class="w-3.5 h-3.5 mr-1.5 animate-spin" />
              <Trash2 v-else class="w-3.5 h-3.5 mr-1.5" />
              批量删除
            </UiButton>
          </div>
        </div>
        <div v-show="!selectionCollapsed">
          <p v-if="editModeHint" class="px-3 pb-2 text-center text-xs text-muted-foreground" role="status">
            {{ editModeHint }}
          </p>
          <div
            v-if="canSelectAllFiltered"
            class="flex flex-wrap items-center justify-center gap-2 border-t border-primary/15 bg-primary/[0.04] px-3 py-2 text-sm text-muted-foreground"
          >
            <span>已选择当前页 {{ paginatedTerms.length }} 条。</span>
            <UiButton variant="link" size="sm" class="h-auto px-1 py-0 !text-foreground font-medium underline decoration-primary/60 underline-offset-4 hover:!text-foreground hover:decoration-primary dark:!text-foreground dark:hover:!text-foreground" @click="selectAllFilteredTerms">
              选择符合当前筛选条件的全部 {{ totalTerms }} 条
            </UiButton>
          </div>
          <div
            v-else-if="selectionMode === 'all_filtered'"
            class="flex flex-wrap items-center justify-center gap-2 border-t border-primary/15 bg-primary/[0.04] px-3 py-2 text-sm text-muted-foreground"
          >
            <span>
              已选择符合当前筛选条件的全部 {{ selectedCount }} 条
              <template v-if="excludedTermIds.length > 0">（已排除 {{ excludedTermIds.length }} 条）</template>。
            </span>
            <UiButton variant="link" size="sm" class="h-auto px-1 py-0 !text-foreground font-medium underline decoration-primary/60 underline-offset-4 hover:!text-foreground hover:decoration-primary dark:!text-foreground dark:hover:!text-foreground" @click="clearSelectedTerms">
              取消跨页全选
            </UiButton>
          </div>
        </div>
      </div>
    </div>
    <header class="workbench-heading shrink-0">
      <div class="project-bar flex flex-wrap items-center justify-between gap-2">
        <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <!-- Project Switcher -->
          <UiDropdownMenu>
            <UiDropdownMenuTrigger as-child>
              <UiButton variant="ghost" class="h-9 max-w-[min(300px,100%)] justify-start gap-2 px-2" :aria-label="`当前项目 ${currentProject?.name || '加载中...'}`">
                <FolderKanban class="size-4 text-primary" />
                <span class="truncate text-sm font-medium leading-5" :title="currentProject?.name">{{ currentProject?.name || '加载中...' }}</span>
                <ChevronDown class="ml-1 size-3.5 shrink-0 text-muted-foreground" />
              </UiButton>
            </UiDropdownMenuTrigger>
            <UiDropdownMenuContent align="start" class="w-56">
              <UiDropdownMenuLabel class="text-xs text-muted-foreground">
                切换当前工作项目
              </UiDropdownMenuLabel>
              <UiDropdownMenuSeparator />
              <UiDropdownMenuItem
                v-for="p in projects" :key="p.id"
                class="flex items-center justify-between"
                :class="String(p.id) === projectId && 'bg-primary/10 text-primary font-medium'"
                @click="router.push({ query: { ...route.query, project: p.id } })"
              >
                {{ p.name }}
                <CheckCircle2 v-if="String(p.id) === projectId" class="w-3 h-3" />
              </UiDropdownMenuItem>
            </UiDropdownMenuContent>
          </UiDropdownMenu>

          <div class="flex min-w-0 items-center gap-2 border-l pl-4 text-xs">
            <span class="font-medium text-foreground">{{ targetLanguages.find(lang => lang.code === sourceLanguageCode)?.name || '源语言' }}</span>
            <ArrowRight aria-hidden="true" class="size-3.5 shrink-0 text-primary" />
            <span class="shrink-0 text-muted-foreground">{{ Math.max(targetLanguages.length - 1, 0) }} 个目标语种</span>
          </div>
        </div>
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <UiButton v-permission="'project.prompt'" variant="ghost" class="gap-2" :disabled="!projectId" @click="showSettingsModal = true">
            <Wand2 class="size-4 text-primary" />项目提示词
          </UiButton>
          <input
            :ref="bindExcelFileInput"
            type="file"
            accept=".xlsx, .xls, .csv"
            class="hidden"
            @change="handleExcelImport"
          >
          <input
            :ref="bindJsonFileInput"
            type="file"
            accept=".json"
            multiple
            class="hidden"
            @change="handleJsonImport"
          >
          <UiButton
            variant="ghost"
            class="justify-center gap-2"
            :disabled="!projectId"
            @click="openLocaleReleaseDialog"
          >
            <Globe class="size-4 text-primary" />
            线上语言文件
          </UiButton>
          <UiDropdownMenu>
            <UiDropdownMenuTrigger as-child>
              <UiButton
                variant="ghost"
                class="justify-center gap-2"
                :disabled="importingExcel"
                :aria-label="importingExcel ? excelImportStage : '打开工作台工具箱'"
              >
                <Loader2 v-if="importingExcel" class="size-4 animate-spin" />
                <Wrench v-else class="size-4" />
                <span aria-live="polite">{{ importingExcel ? 'Excel 导入中' : '工具箱' }}</span>
                <ChevronDown v-if="!importingExcel" class="size-3.5 opacity-50" />
              </UiButton>
            </UiDropdownMenuTrigger>
            <UiDropdownMenuContent align="end" :collision-padding="10" class="term-toolbox max-w-[calc(100vw-20px)] rounded-xl p-2">
              <UiDropdownMenuLabel class="sr-only">
                工作台工具箱
              </UiDropdownMenuLabel>
              <div v-if="can('term.import')" role="group" aria-label="批量录入">
                <UiDropdownMenuLabel class="px-2 py-1.5 text-xs text-muted-foreground">
                  批量录入
                </UiDropdownMenuLabel>
                <UiDropdownMenuItem v-permission="'term.import'" class="items-start gap-2 rounded-lg px-2 py-2" :disabled="importingJson || isGlobalEditing" @click="triggerJsonImport">
                  <Loader2 v-if="importingJson" class="mt-0.5 size-4 shrink-0 animate-spin" />
                  <Upload v-else class="mt-0.5 size-4 shrink-0 text-primary" />
                  <span class="min-w-0">
                    <span class="block text-sm font-medium">{{ importingJson ? '正在导入 JSON' : '导入多语言 JSON' }}</span>
                    <span class="mt-0.5 block text-xs text-muted-foreground">一次选择多个语言文件并合并词条</span>
                  </span>
                </UiDropdownMenuItem>
                <UiDropdownMenuItem v-permission="'term.import'" class="items-start gap-2 rounded-lg px-2 py-2" :disabled="importingObjectJson || isGlobalEditing" @click="openObjectImportModal">
                  <Loader2 v-if="importingObjectJson" class="mt-0.5 size-4 shrink-0 animate-spin" />
                  <Copy v-else class="mt-0.5 size-4 shrink-0 text-primary" />
                  <span class="min-w-0">
                    <span class="block text-sm font-medium">粘贴对象</span>
                    <span class="mt-0.5 block text-xs text-muted-foreground">粘贴代码对象并导入指定语言</span>
                  </span>
                </UiDropdownMenuItem>
                <UiDropdownMenuItem v-permission="'term.import'" class="items-start gap-2 rounded-lg px-2 py-2" :disabled="isGlobalEditing || importingExcel" @click="triggerExcelImport">
                  <Loader2 v-if="importingExcel" class="mt-0.5 size-4 shrink-0 animate-spin" />
                  <Upload v-else class="mt-0.5 size-4 shrink-0 text-primary" />
                  <span class="min-w-0">
                    <span class="block text-sm font-medium">{{ importingExcel ? '正在导入 Excel' : '导入 Excel' }}</span>
                    <span class="mt-0.5 block text-xs text-muted-foreground">从表格批量创建词条和译文</span>
                  </span>
                </UiDropdownMenuItem>
              </div>
              <div role="group" aria-label="导出与发布">
                <UiDropdownMenuLabel class="px-2 py-1.5 text-xs text-muted-foreground">
                  导出与发布
                </UiDropdownMenuLabel>
                <UiDropdownMenuItem v-permission="'term.export'" class="items-start gap-2 rounded-lg px-2 py-2" @click="openExportModal()">
                  <Download class="mt-0.5 size-4 shrink-0 text-primary" />
                  <span class="min-w-0">
                    <span class="block text-sm font-medium">导出多语言 JSON</span>
                    <span class="mt-0.5 block text-xs text-muted-foreground">按语言生成文件并打包为 ZIP</span>
                  </span>
                </UiDropdownMenuItem>
                <UiDropdownMenuItem v-permission="'term.export'" :disabled="isExportingExcel" class="items-start gap-2 rounded-lg px-2 py-2" @click="exportToExcel">
                  <Loader2 v-if="isExportingExcel" class="mt-0.5 size-4 shrink-0 animate-spin text-muted-foreground" />
                  <Download v-else class="mt-0.5 size-4 shrink-0 text-primary" />
                  <span class="min-w-0">
                    <span class="block text-sm font-medium">导出为 Excel</span>
                    <span class="mt-0.5 block text-xs text-muted-foreground">导出筛选结果或当前选中词条</span>
                  </span>
                </UiDropdownMenuItem>
                <UiDropdownMenuItem class="items-start gap-2 rounded-lg px-2 py-2" @click="openLocaleReleaseDialog">
                  <Globe class="mt-0.5 size-4 shrink-0 text-primary" />
                  <span class="min-w-0">
                    <span class="block text-sm font-medium">线上语言文件</span>
                    <span class="mt-0.5 block text-xs text-muted-foreground">查看公开链接与手动发布的版本</span>
                  </span>
                </UiDropdownMenuItem>
              </div>
              <div v-if="can(['term.create', 'logs.view', 'project.prompt'])" role="group" aria-label="词条与项目">
                <UiDropdownMenuLabel class="px-2 py-1.5 text-xs text-muted-foreground">
                  词条与项目
                </UiDropdownMenuLabel>
                <UiDropdownMenuItem v-permission="'term.create'" class="items-start gap-2 rounded-lg px-2 py-2" :disabled="isGlobalEditing" @click="openBatchAddDialog">
                  <ListPlus class="mt-0.5 size-4 shrink-0 text-primary" />
                  <span class="min-w-0">
                    <span class="block text-sm font-medium">快捷批量创建</span>
                    <span class="mt-0.5 block text-xs text-muted-foreground">粘贴多行原文，预览后统一创建</span>
                  </span>
                </UiDropdownMenuItem>
                <UiDropdownMenuItem
                  v-permission="'logs.view'"
                  class="items-start gap-2 rounded-lg px-2 py-2"
                  @click="router.push({ path: '/project-logs', query: { project: projectId } })"
                >
                  <Activity class="mt-0.5 size-4 shrink-0 text-primary" />
                  <span class="min-w-0">
                    <span class="block text-sm font-medium">操作日志</span>
                    <span class="mt-0.5 block text-xs text-muted-foreground">查看项目内词条的变更记录</span>
                  </span>
                </UiDropdownMenuItem>
                <UiDropdownMenuItem v-permission="'project.prompt'" class="items-start gap-2 rounded-lg px-2 py-2" @click="showSettingsModal = true">
                  <Wand2 class="mt-0.5 size-4 shrink-0 text-primary" />
                  <span class="min-w-0">
                    <span class="block text-sm font-medium">AI 提示词配置</span>
                    <span class="mt-0.5 block text-xs text-muted-foreground">调整当前项目的 AI 翻译规则</span>
                  </span>
                </UiDropdownMenuItem>
              </div>
            </UiDropdownMenuContent>
          </UiDropdownMenu>
        </div>
      </div>
      <div class="flex flex-wrap items-center justify-between gap-3 pt-5">
        <div class="flex flex-wrap items-center gap-4">
          <h1 class="text-2xl font-semibold tracking-tight text-foreground">
            词条工作台
          </h1>
          <div class="view-switch" role="group" aria-label="词条视图">
            <button type="button" :aria-pressed="compareView" @click="compareView = true">
              <LayoutList />对照
            </button>
            <button type="button" :aria-pressed="!compareView" @click="compareView = false">
              <Table2 />表格
            </button>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <UiButton
            v-if="!isGlobalEditing"
            v-permission="'term.edit'"
            variant="outline"
            :disabled="!canEnterEditMode"
            :aria-describedby="editModeHint ? 'table-edit-hint' : undefined"
            @click="enterEditMode"
          >
            <Edit3 class="size-4" />
            表格编辑
          </UiButton>
          <div v-else class="flex items-center gap-1">
            <UiButton
              variant="ghost"
              size="sm"
              class="text-muted-foreground hover:text-destructive"
              @click="discardEditMode"
            >
              <RotateCcw class="w-4 h-4 mr-2" />
              放弃
            </UiButton>
            <UiButton
              v-permission="'term.edit'"
              variant="default"
              size="sm"
              :disabled="isSavingBatch"
              class="shadow-xs"
              @click="saveEditMode"
            >
              <Loader2 v-if="isSavingBatch" class="w-4 h-4 mr-2 animate-spin" />
              <Save v-else class="w-4 h-4 mr-2" />
              保存全部
            </UiButton>
          </div>

          <UiButton
            v-permission="'term.create'"
            variant="default"
            :disabled="isGlobalEditing"
            class="rounded-md"
            @click="addNewTerm"
          >
            <Plus class="size-4" />
            新建词条
          </UiButton>
        </div>
      </div>
    </header>

    <!-- 顶栏过滤器和批量操作栏 -->
    <div role="group" aria-label="项目词条统计与状态快捷筛选" class="term-stats workspace-panel grid grid-cols-2 gap-2 border-b border-border bg-muted/30 p-2 text-xs @min-[46rem]:grid-cols-4">
      <button
        type="button"
        class="flex items-baseline gap-2 rounded-md px-2 py-1 transition-colors hover:bg-background/80 disabled:cursor-not-allowed disabled:opacity-60"
        :class="selectedStatus === 'all' ? 'bg-background font-medium text-foreground shadow-2xs ring-1 ring-border' : 'text-muted-foreground'"
        :aria-pressed="selectedStatus === 'all'"
        :disabled="!canQuickFilterStatus"
        @click="toggleQuickStatusFilter('all')"
      >
        <span><Layers />词条总量</span>
        <span class="text-sm font-semibold tabular-nums text-foreground">{{ projectSummary.total }}</span>
      </button>
      <button
        type="button"
        class="flex items-baseline gap-2 rounded-md px-2 py-1 transition-colors hover:bg-background/80 disabled:cursor-not-allowed disabled:opacity-60"
        :class="selectedStatus === 'pending' ? 'bg-accent text-accent-foreground ring-1 ring-primary/25' : 'text-muted-foreground'"
        :aria-pressed="selectedStatus === 'pending'"
        :disabled="!canQuickFilterStatus"
        @click="toggleQuickStatusFilter('pending')"
      >
        <span><Languages />待补译</span>
        <span class="text-sm font-semibold tabular-nums" :class="selectedStatus === 'pending' ? 'text-accent-foreground' : 'text-foreground'">{{ pendingTermCount }}</span>
      </button>
      <button
        type="button"
        class="flex items-baseline gap-2 rounded-md px-2 py-1 transition-colors hover:bg-background/80 disabled:cursor-not-allowed disabled:opacity-60"
        :class="selectedStatus === 'ready_review' ? 'bg-accent text-accent-foreground ring-1 ring-primary/25' : 'text-muted-foreground'"
        :aria-pressed="selectedStatus === 'ready_review'"
        :disabled="!canQuickFilterStatus"
        @click="toggleQuickStatusFilter('ready_review')"
      >
        <span><ClipboardCheck />可校对</span>
        <span class="text-sm font-semibold tabular-nums" :class="selectedStatus === 'ready_review' ? 'text-accent-foreground' : 'text-foreground'">{{ readyTermCount }}</span>
      </button>
      <button
        type="button"
        data-tone="success"
        class="flex items-center gap-2 rounded-md px-2 py-1 transition-colors hover:bg-background/80 disabled:cursor-not-allowed disabled:opacity-60"
        :class="selectedStatus === 'published' ? 'bg-accent text-accent-foreground ring-1 ring-primary/25' : 'text-muted-foreground'"
        :aria-pressed="selectedStatus === 'published'"
        :disabled="!canQuickFilterStatus"
        @click="toggleQuickStatusFilter('published')"
      >
        <span class="shrink-0"><CheckCircle2 />已发布</span>
        <span class="flex items-center gap-2 text-sm font-semibold tabular-nums" :class="selectedStatus === 'published' ? 'text-accent-foreground' : 'text-foreground'">
          {{ publishedRate }}%
          <span aria-hidden="true" class="hidden h-1.5 w-12 overflow-hidden rounded-full bg-muted @min-[38rem]:block">
            <span class="detail-progress block h-full rounded-full" :style="{ width: `${publishedRate}%` }" />
          </span>
        </span>
      </button>
    </div>
    <section aria-label="词条列表" :class="{ 'is-compact': compactRows }" class="workspace-panel translation-table min-w-0 overflow-hidden">
      <div role="group" aria-label="筛选词条" class="grid grid-cols-2 gap-2 p-3 @min-[46rem]:grid-cols-[minmax(0,2fr)_repeat(4,minmax(0,1fr))]">
        <div class="relative col-span-2 @min-[46rem]:col-span-1">
          <label for="term-search" class="sr-only">搜索 Key 或模块</label>
          <Search class="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <UiInput
            id="term-search" v-model="searchQuery"
            aria-keyshortcuts="/" :disabled="isGlobalEditing || stagedChangeOriginals.size > 0"
            placeholder="搜索 Key 或模块"
            class="h-9 bg-background pl-9 pr-9"
          />
          <kbd v-if="!searchQuery && !isGlobalEditing && !stagedChangeOriginals.size" aria-hidden="true" class="pointer-events-none absolute right-2 top-2 rounded border bg-muted px-1.5 text-xs text-muted-foreground">/</kbd>
          <UiButton v-if="searchQuery" type="button" variant="ghost" size="icon" class="absolute right-1 top-1/2 size-7 -translate-y-1/2 text-muted-foreground" :disabled="isGlobalEditing || stagedChangeOriginals.size > 0" aria-label="清除 Key 或模块搜索" @click="clearSearchField('key')">
            <X class="size-3.5" />
          </UiButton>
        </div>
        <div class="relative">
          <label for="term-search-zh" class="sr-only">搜索中文译文</label>
          <UiInput
            id="term-search-zh"
            v-model="chineseSearchQuery" :disabled="isGlobalEditing || stagedChangeOriginals.size > 0"
            placeholder="中文译文"
            class="h-9 bg-background pr-9"
          />
          <UiButton v-if="chineseSearchQuery" type="button" variant="ghost" size="icon" class="absolute right-1 top-1/2 size-7 -translate-y-1/2 text-muted-foreground" :disabled="isGlobalEditing || stagedChangeOriginals.size > 0" aria-label="清除中文搜索" @click="clearSearchField('zh')">
            <X class="size-3.5" />
          </UiButton>
        </div>
        <div class="relative">
          <label for="term-search-en" class="sr-only">搜索英文译文</label>
          <UiInput
            id="term-search-en"
            v-model="englishSearchQuery" :disabled="isGlobalEditing || stagedChangeOriginals.size > 0"
            placeholder="英文译文"
            class="h-9 bg-background pr-9"
          />
          <UiButton v-if="englishSearchQuery" type="button" variant="ghost" size="icon" class="absolute right-1 top-1/2 size-7 -translate-y-1/2 text-muted-foreground" :disabled="isGlobalEditing || stagedChangeOriginals.size > 0" aria-label="清除英文搜索" @click="clearSearchField('en')">
            <X class="size-3.5" />
          </UiButton>
        </div>

        <UiSelect v-model="selectedModule" :disabled="isGlobalEditing || stagedChangeOriginals.size > 0">
          <UiSelectTrigger aria-label="按模块筛选" class="w-full min-w-0 bg-background">
            <UiSelectValue placeholder="选择模块" />
          </UiSelectTrigger>
          <UiSelectContent>
            <UiSelectItem value="all">
              所有模块
            </UiSelectItem>
            <UiSelectItem v-for="mod in modules" :key="mod" :value="mod === '' ? '__none__' : mod">
              {{ mod === '' ? '(无模块)' : mod }}
            </UiSelectItem>
          </UiSelectContent>
        </UiSelect>

        <UiSelect v-model="selectedStatus" :disabled="isGlobalEditing || stagedChangeOriginals.size > 0">
          <UiSelectTrigger aria-label="按状态筛选" class="w-full min-w-0 bg-background">
            <UiSelectValue placeholder="选择状态" />
          </UiSelectTrigger>
          <UiSelectContent>
            <UiSelectItem value="all">
              所有状态
            </UiSelectItem>
            <UiSelectItem v-for="opt in statusOptions" :key="opt.value" :value="opt.value">
              {{ opt.label }}
            </UiSelectItem>
          </UiSelectContent>
        </UiSelect>
      </div>

      <div class="border-t border-border/70 bg-muted/25">
        <div class="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-3 py-1.5 text-xs text-muted-foreground">
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span v-if="hasActiveFilters" class="font-medium tabular-nums text-foreground" role="status">筛选结果 {{ totalTerms }} / {{ projectSummary.total }} 条</span>
            <span v-if="!isGlobalEditing && !stagedChangeOriginals.size">点击译文定位语种</span>
            <span>勾选未发布词条可批量编辑。</span>
            <span id="table-edit-hint" class="sr-only">{{ editModeHint }}</span>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <UiButton variant="outline" size="sm" class="h-7 gap-1.5 px-2 text-xs" :aria-pressed="compactRows" aria-label="紧凑行高" @click="compactRows = !compactRows">
              <Rows3 class="size-3.5" />{{ compactRows ? '紧凑' : '标准' }}
            </UiButton>
            <UiButton v-if="hasActiveFilters" variant="ghost" size="sm" class="h-7 px-2 text-xs" :disabled="isGlobalEditing || stagedChangeOriginals.size > 0" @click="clearAllFilters">
              <X class="mr-1 size-3.5" />
              清除全部筛选
            </UiButton>
            <UiButton
              v-if="!compareView && targetLanguages.length > 1 && sourceLanguage"
              type="button"
              variant="outline"
              size="sm"
              class="hidden h-7 gap-1.5 px-2.5 text-xs xl:inline-flex"
              :class="isSourcePinned ? 'border-primary/40 bg-accent text-accent-foreground hover:bg-accent' : 'bg-background'"
              :aria-pressed="isSourcePinned"
              @click="pinSourceColumn = !pinSourceColumn"
            >
              <Pin class="size-3.5" />
              {{ isSourcePinned ? '已固定原文列' : '固定原文列' }}
            </UiButton>
            <UiPopover v-if="targetLanguages.length > 0">
              <UiPopoverTrigger as-child>
                <UiButton
                  type="button"
                  variant="outline"
                  size="sm"
                  class="h-7 gap-1.5 px-2.5 text-xs"
                  :class="isColumnFilterActive ? 'border-primary/40 bg-accent text-accent-foreground hover:bg-accent' : 'bg-background'"
                >
                  <Columns3 class="size-3.5" />
                  显示语种 {{ visibleLanguages.length }}/{{ targetLanguages.length }}
                </UiButton>
              </UiPopoverTrigger>
              <UiPopoverContent align="end" class="w-64 p-3">
                <div class="flex items-center justify-between gap-2 pb-2">
                  <span class="text-xs font-semibold text-foreground">工作台语种列</span>
                  <div class="flex items-center gap-2 text-xs">
                    <button type="button" class="text-primary hover:underline" @click="showAllLanguages">
                      全部
                    </button>
                    <button v-if="sourceLanguageCode" type="button" class="text-muted-foreground hover:text-foreground hover:underline" @click="showSourceOnlyLanguages">
                      仅原文
                    </button>
                  </div>
                </div>
                <label class="mb-2 flex cursor-pointer items-center gap-2 rounded-md border border-border/70 bg-muted/40 px-2.5 py-1.5 text-xs text-foreground">
                  <UiCheckbox :model-value="onlyMissingLangs" @update:model-value="value => onlyMissingLangs = value === true" />
                  <span>仅显示本页有缺失的语种</span>
                </label>
                <p v-if="onlyMissingLangs && missingLangCodesOnPage.size === 0" class="mb-2 text-xs text-muted-foreground">
                  当前页目标语种已全部译出，仅展示源语言。
                </p>
                <div class="max-h-56 space-y-1 overflow-y-auto pr-1">
                  <label
                    v-for="lang in orderedLanguages"
                    :key="lang.code"
                    class="flex items-center gap-2 rounded-md px-2 py-1.5 text-xs transition-colors hover:bg-muted/60"
                    :class="lang.code === sourceLanguageCode ? 'cursor-default opacity-90' : 'cursor-pointer'"
                  >
                    <UiCheckbox
                      :model-value="isLanguageVisible(lang.code)"
                      :disabled="lang.code === sourceLanguageCode"
                      @update:model-value="value => toggleLanguageVisibility(lang.code, value)"
                    />
                    <span class="min-w-0 flex-1 truncate text-foreground">{{ lang.name }}</span>
                    <span v-if="lang.code === sourceLanguageCode" class="rounded bg-accent px-1.5 py-0.5 text-[11px] font-medium text-accent-foreground">原文</span>
                    <code v-else class="font-mono text-[11px] text-muted-foreground">{{ lang.code }}</code>
                  </label>
                </div>
              </UiPopoverContent>
            </UiPopover>
            <span v-if="!compareView && targetLanguages.length > 0 && !hasActiveFilters" class="inline-flex items-center gap-1 @min-[38rem]:hidden">
              <ArrowLeftRight aria-hidden="true" class="size-3.5" />
              横滑查看译文
            </span>
          </div>
        </div>
      </div>

      <div class="relative @container border-t border-border" :class="(loadingTerms || termsLoadError || paginatedTerms.length === 0) ? 'min-h-80' : ''">
        <UiTable
          class="relative w-[var(--translation-table-width)] min-w-full table-fixed"
          tabindex="0"
          role="region"
          :aria-label="compareView ? '多语言词条对照' : '多语言词条表格，可横向滚动'"
          :inert="loadingTerms || Boolean(termsLoadError)"
          :aria-busy="loadingTerms"
          :style="translationTableStyle"
        >
          <colgroup>
            <col style="width: 40px">
            <col style="width: 96px">
            <col :style="{ width: `${TERM_IDENTIFIER_COLUMN_WIDTH}px` }">
            <template v-if="isSourcePinned && sourceLanguage">
              <col style="width: var(--language-width)">
              <col style="width: 112px">
              <col v-for="lang in nonSourceVisibleLanguages" :key="lang.code" style="width: var(--language-width)">
            </template>
            <template v-else>
              <col style="width: 112px">
              <col v-for="lang in visibleLanguages" :key="lang.code" style="width: var(--language-width)">
            </template>
            <col style="width: 144px">
            <col style="width: 144px">
          </colgroup>
          <UiTableCaption class="sr-only">
            当前项目的多语言词条、流程状态与更新时间。长译文最多显示四行，打开词条详情查看全文。
          </UiTableCaption>
          <UiTableHeader class="sticky top-0 z-20 bg-muted">
            <UiTableRow class="hover:bg-transparent">
              <UiTableHead class="w-10 px-0 text-center xl:sticky xl:left-0 xl:z-30 xl:bg-muted">
                <div class="flex justify-center">
                  <UiCheckbox
                    :model-value="checkboxAllState"
                    aria-label="选择当前页全部词条"
                    @update:model-value="handleSelectAll"
                  />
                  <span v-if="compareView" class="ml-3">本页全选 · {{ paginatedTerms.length }} 条</span>
                </div>
              </UiTableHead>
              <UiTableHead class="w-24 text-center xl:sticky xl:left-10 xl:z-30 xl:bg-muted">
                操作
              </UiTableHead>
              <UiTableHead class="border-r border-border/70 xl:sticky xl:left-[136px] xl:z-30 xl:bg-muted" :class="{ 'sticky-col-edge': !isSourcePinned }">
                词条标识与说明
              </UiTableHead>
              <template v-if="isSourcePinned && sourceLanguage">
                <UiTableHead class="min-w-[220px] border-r border-border bg-[color:color-mix(in_srgb,var(--primary)_8%,var(--muted))] py-2 xl:sticky xl:left-[316px] xl:z-30 sticky-col-edge">
                  <div class="flex items-center gap-2">
                    <span class="font-medium text-foreground/90">{{ sourceLanguage.name }}</span>
                    <span class="rounded bg-background px-1.5 py-0.5 font-mono text-xs text-muted-foreground">{{ sourceLanguage.code }}</span>
                    <span class="rounded bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary">原文 · 已固定</span>
                  </div>
                </UiTableHead>
                <UiTableHead class="w-28 text-center">
                  状态
                </UiTableHead>
                <UiTableHead v-for="lang in nonSourceVisibleLanguages" :key="lang.code" class="min-w-[220px] py-2">
                  <div class="flex items-center gap-2">
                    <span class="font-medium text-foreground/80">{{ lang.name }}</span>
                    <span class="rounded bg-background px-1.5 py-0.5 font-mono text-xs text-muted-foreground">{{ lang.code }}</span>
                  </div>
                </UiTableHead>
              </template>
              <template v-else>
                <UiTableHead class="w-28 text-center">
                  状态
                </UiTableHead>
                <UiTableHead v-for="lang in visibleLanguages" :key="lang.code" class="min-w-[220px] py-2" :class="{ 'border-x border-border bg-primary/[0.06]': lang.code === sourceLanguageCode }">
                  <div class="flex items-center gap-2">
                    <span class="font-medium text-foreground/80">{{ lang.name }}</span>
                    <span class="rounded bg-background px-1.5 py-0.5 font-mono text-xs text-muted-foreground">{{ lang.code }}</span>
                    <span v-if="lang.code === sourceLanguageCode" class="rounded bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary">原文</span>
                  </div>
                </UiTableHead>
              </template>
              <UiTableHead class="w-36 text-muted-foreground">
                创建时间
              </UiTableHead>
              <UiTableHead class="w-36 text-muted-foreground">
                更新时间
              </UiTableHead>
            </UiTableRow>
          </UiTableHeader>
          <UiTableBody>
            <UiTableRow
              v-for="term in paginatedTerms"
              :key="term.id"
              class="term-row group border-b border-border/70 transition-colors hover:bg-muted/35"
              :data-selected="isTermSelected(term)"
              :data-staged="stagedChangeOriginals.has(term.id)"
              :data-interactive="!isGlobalEditing && !stagedChangeOriginals.has(term.id)"
              :class="{
                'bg-primary/[0.03] dark:bg-primary/[0.05]': isTermSelected(term),
                'bg-[color-mix(in_srgb,var(--detail-warning)_8%,var(--card))] shadow-[inset_2px_0_0_0_var(--detail-warning)]': stagedChangeOriginals.has(term.id),
                'bg-muted dark:bg-muted': recentlyCreatedTermIds.includes(String(term.id)),
              }"
              @click="openRowDetails($event, term)"
            >
              <!-- 多选列 -->
              <UiTableCell class="w-10 bg-card px-0 text-center align-top transition-colors group-hover:bg-[color:color-mix(in_oklab,var(--muted)_35%,var(--card))] xl:sticky xl:left-0 xl:z-10">
                <div class="flex h-8 items-center justify-center">
                  <UiCheckbox
                    :model-value="isTermSelected(term)"
                    :aria-label="`选择词条 ${term.key || term.id}`"
                    @update:model-value="toggleSelectTerm(term.id, $event)"
                  />
                </div>
              </UiTableCell>

              <!-- 操作列 -->
              <UiTableCell class="w-24 bg-card px-0 text-center align-top transition-colors group-hover:bg-[color:color-mix(in_oklab,var(--muted)_35%,var(--card))] xl:sticky xl:left-10 xl:z-10">
                <UiTooltipProvider>
                  <div class="flex h-8 items-center justify-center">
                    <!-- Staged Actions (Wait for review) -->
                    <template v-if="stagedChangeOriginals.has(term.id)">
                      <UiTooltip>
                        <UiTooltipTrigger as-child>
                          <UiButton
                            type="button"
                            variant="ghost"
                            size="icon"
                            class="size-8 text-primary hover:bg-accent"
                            :aria-label="`接受并保存词条 ${term.key}`"
                            @click="persistStagedRow(term)"
                          >
                            <CheckCircle2 class="w-3.5 h-3.5" />
                          </UiButton>
                        </UiTooltipTrigger>
                        <UiTooltipContent side="top">
                          接受并保存
                        </UiTooltipContent>
                      </UiTooltip>

                      <UiTooltip>
                        <UiTooltipTrigger as-child>
                          <UiButton
                            type="button"
                            variant="ghost"
                            size="icon"
                            class="size-8 text-destructive hover:bg-destructive/10"
                            :aria-label="`撤销词条 ${term.key} 的翻译`"
                            @click="discardStagedRow(term)"
                          >
                            <RotateCcw class="w-3.5 h-3.5" />
                          </UiButton>
                        </UiTooltipTrigger>
                        <UiTooltipContent side="top">
                          撤销翻译
                        </UiTooltipContent>
                      </UiTooltip>
                    </template>

                    <!-- Normal Actions -->
                    <template v-else>
                      <!-- Edit/Detail Button -->
                      <UiTooltip>
                        <UiTooltipTrigger as-child>
                          <UiButton
                            type="button"
                            variant="ghost"
                            size="icon"
                            class="size-8 text-muted-foreground hover:bg-primary/10 hover:text-primary"
                            :aria-label="`打开词条 ${term.key} 的详情`"
                            @click="openDrawer(term)"
                          >
                            <Edit3 class="w-3.5 h-3.5" />
                          </UiButton>
                        </UiTooltipTrigger>
                        <UiTooltipContent side="top">
                          配置详情
                        </UiTooltipContent>
                      </UiTooltip>

                      <!-- Translate Button: Developer cannot self-translate -->
                      <UiTooltip v-if="term.status !== 'published' && can('term.translate')">
                        <UiTooltipTrigger as-child>
                          <UiButton
                            v-permission="'term.translate'"
                            type="button"
                            variant="ghost"
                            size="icon"
                            :disabled="translatingTerms.has(term.id)"
                            class="size-8 text-primary/70 hover:bg-primary/10 hover:text-primary disabled:opacity-30"
                            :aria-label="translatingTerms.has(term.id) ? `正在翻译词条 ${term.key}` : `AI 翻译词条 ${term.key}`"
                            @click="translateRow(term)"
                          >
                            <Loader2 v-if="translatingTerms.has(term.id)" class="w-3.5 h-3.5 animate-spin" />
                            <Wand2 v-else class="w-3.5 h-3.5" />
                          </UiButton>
                        </UiTooltipTrigger>
                        <UiTooltipContent side="top">
                          AI 翻译
                        </UiTooltipContent>
                      </UiTooltip>
                      <UiTooltip v-else>
                        <UiTooltipTrigger as-child>
                          <UiButton type="button" variant="ghost" size="icon" disabled class="size-8 text-muted-foreground/40" aria-label="当前不可使用 AI 翻译">
                            <Wand2 class="w-3.5 h-3.5" />
                          </UiButton>
                        </UiTooltipTrigger>
                        <UiTooltipContent side="top">
                          请通过配置详情进行更新
                        </UiTooltipContent>
                      </UiTooltip>

                      <UiAlertDialog v-if="term.status !== 'published' && can('term.delete')" @update:open="val => presentDeletingId = val ? term.id : null">
                        <UiTooltip :open="presentDeletingId === term.id ? false : undefined">
                          <UiTooltipTrigger v-if="can('term.delete')" as-child>
                            <UiAlertDialogTrigger as-child>
                              <UiButton type="button" variant="ghost" size="icon" class="size-8 text-muted-foreground hover:bg-destructive/10 hover:text-destructive" :aria-label="`删除词条 ${term.key}`">
                                <Trash2 class="w-3.5 h-3.5" />
                              </UiButton>
                            </UiAlertDialogTrigger>
                          </UiTooltipTrigger>
                          <UiTooltipTrigger v-else as-child>
                            <UiButton type="button" variant="ghost" size="icon" disabled class="size-8 text-muted-foreground/30" aria-label="无权删除词条">
                              <Trash2 class="w-3.5 h-3.5" />
                            </UiButton>
                          </UiTooltipTrigger>
                          <UiTooltipContent side="top">
                            {{ can('term.delete') ? '删除词条' : '无权删除' }}
                          </UiTooltipContent>
                        </UiTooltip>

                        <UiAlertDialogContent @close-auto-focus="(e) => e.preventDefault()">
                          <UiAlertDialogHeader>
                            <UiAlertDialogTitle>确认删除该词条吗？</UiAlertDialogTitle>
                            <UiAlertDialogDescription>
                              您正在尝试删除词条 <strong class="text-foreground font-mono">{{ term.key }}</strong>。此操作无法撤销。
                            </UiAlertDialogDescription>
                          </UiAlertDialogHeader>
                          <UiAlertDialogFooter>
                            <UiAlertDialogCancel>取消</UiAlertDialogCancel>
                            <UiAlertDialogAction v-permission="'term.delete'" class="bg-destructive text-destructive-foreground hover:bg-destructive/90" @click="deleteTerm(term.id)">
                              确认删除
                            </UiAlertDialogAction>
                          </UiAlertDialogFooter>
                        </UiAlertDialogContent>
                      </UiAlertDialog>
                      <UiTooltip v-else>
                        <UiTooltipTrigger as-child>
                          <UiButton type="button" variant="ghost" size="icon" disabled class="size-8 text-muted-foreground/30" aria-label="当前不可删除词条">
                            <Trash2 class="w-3.5 h-3.5" />
                          </UiButton>
                        </UiTooltipTrigger>
                        <UiTooltipContent side="top">
                          {{ term.status === 'published' ? '不可删除线上已发布项' : '无权限操作' }}
                        </UiTooltipContent>
                      </UiTooltip>
                    </template>
                  </div>
                </UiTooltipProvider>
              </UiTableCell>

              <!-- 词条基础信息列 (Optimized Layout) -->
              <UiTableCell class="border-r border-border/70 bg-card p-3 align-top transition-colors group-hover:bg-[color:color-mix(in_oklab,var(--muted)_35%,var(--card))] xl:sticky xl:left-[136px] xl:z-10" :class="[{ 'sticky-col-edge': !isSourcePinned }, { 'bg-[color:color-mix(in_oklab,var(--primary)_6%,var(--card))]': (isGlobalEditing && isTermSelected(term) && term.status !== 'published') || stagedChangeOriginals.has(term.id) }]">
                <div class="flex min-w-0 flex-col">
                  <!-- Row 1: Module & Key & Sidebar Toggle -->
                  <div class="flex h-8 min-w-0 items-center gap-1.5">
                    <template v-if="(isGlobalEditing && isTermSelected(term) && term.status !== 'published') || stagedChangeOriginals.has(term.id)">
                      <div class="flex items-center gap-1 flex-1 min-w-0">
                        <UiInput
                          v-model="term.module"
                          :disabled="!can('term.structure')"
                          class="h-6 w-16 text-xs font-mono text-primary bg-background border-primary/20 shrink-0 px-1"
                          placeholder="模块"
                        />
                        <UiInput
                          v-model="term.key"
                          :disabled="!can('term.structure')"
                          class="h-6 flex-1 text-xs font-bold border-b border-t-0 border-l-0 border-r-0 border-primary/30 focus-visible:ring-0 px-1 py-0 shadow-none rounded-none placeholder:text-destructive/70 bg-transparent"
                          placeholder="Key不可为空"
                          @update:model-value="handleKeyUpdate(term)"
                        />
                      </div>
                    </template>
                    <div v-else class="flex min-w-0 flex-1 items-center gap-1">
                      <span class="truncate font-mono text-[13px] font-semibold text-foreground" :title="term.key">
                        {{ term.key || '未命名 Key' }}
                      </span>
                      <button v-if="term.key" type="button" class="copy-term-key" :aria-label="`复制 Key ${term.key}`" title="复制 Key" @click.stop="copyTermKey(term.key)">
                        <Copy class="size-3.5" />
                      </button>
                    </div>
                  </div>

                  <!-- Row 2: Subtle Description -->
                  <div class="min-w-0 h-5">
                    <template v-if="(isGlobalEditing && isTermSelected(term) && term.status !== 'published') || stagedChangeOriginals.has(term.id)">
                      <UiInput
                        v-model="term.description"
                        :disabled="!can('term.description')"
                        class="h-5 text-xs w-full px-1 border-input/60 bg-background"
                        placeholder="添加描述..."
                      />
                    </template>
                    <div v-else class="flex min-w-0 items-center gap-1.5">
                      <span v-if="term.module" class="max-w-[50%] shrink-0 truncate rounded bg-muted px-1.5 py-0.5 font-mono text-xs leading-4 text-muted-foreground" :title="term.module">
                        {{ term.module }}
                      </span>
                      <p v-if="term.description" class="truncate text-xs leading-4 text-muted-foreground" :title="term.description">
                        {{ term.description }}
                      </p>
                    </div>
                  </div>
                </div>
              </UiTableCell>

              <!-- 固定的源语言对照列 -->
              <UiTableCell
                v-if="isSourcePinned && sourceLanguage"
                :data-language="sourceLanguage.code" :data-label="sourceLanguage.name" data-source="true"
                class="sticky-col-edge border-r border-border bg-[color:color-mix(in_srgb,var(--primary)_4%,var(--card))] p-2 align-top whitespace-normal [overflow-wrap:anywhere] transition-colors group-hover:bg-[color:color-mix(in_srgb,var(--primary)_7%,var(--muted))] xl:sticky xl:left-[316px] xl:z-10"
              >
                <div class="min-h-[44px] relative">
                  <template v-if="(isGlobalEditing && isTermSelected(term) && term.status !== 'published') || stagedChangeOriginals.has(term.id)">
                    <UiTextarea
                      v-model="term.translations[sourceLanguage.code]"
                      :disabled="!can('term.translate')"
                      class="w-full min-h-[44px] p-1.5 text-sm shadow-none bg-background border-primary/20 focus-visible:ring-1 focus-visible:ring-primary/20 resize-none transition-all leading-relaxed"
                      :class="hasTranslationPlaceholderMismatch(term, sourceLanguage.code) ? 'border-destructive focus-visible:ring-destructive/30' : ''"
                      :placeholder="`输入 ${sourceLanguage.name}...`"
                      @update:model-value="handleTranslationUpdate(term)"
                    />
                  </template>
                  <template v-else>
                    <div
                      class="line-clamp-4 min-h-11 w-full rounded border border-transparent p-1.5 text-sm leading-relaxed break-words whitespace-pre-wrap"
                      :class="[
                        !term.translations[sourceLanguage.code] ? 'empty-translation-cell' : 'font-medium text-foreground',
                        hasTranslationPlaceholderMismatch(term, sourceLanguage.code) ? 'border-destructive/40 bg-destructive/5 text-destructive dark:text-destructive' : '',
                      ]"
                    >
                      {{ term.translations[sourceLanguage.code] || '尚未填写' }}
                    </div>
                  </template>
                  <p v-if="hasTranslationPlaceholderMismatch(term, sourceLanguage.code)" class="mt-1 text-xs leading-tight text-destructive">
                    <span v-if="getTranslationPlaceholderDiff(term, sourceLanguage.code).missing.length">
                      缺少 {{ getTranslationPlaceholderDiff(term, sourceLanguage.code).missing.join(', ') }}
                    </span>
                    <span v-if="getTranslationPlaceholderDiff(term, sourceLanguage.code).extra.length">
                      {{ getTranslationPlaceholderDiff(term, sourceLanguage.code).missing.length ? '，' : '' }}多出 {{ getTranslationPlaceholderDiff(term, sourceLanguage.code).extra.join(', ') }}
                    </span>
                  </p>
                </div>
              </UiTableCell>

              <!-- 状态列 -->
              <UiTableCell class="term-state align-top p-3 text-center w-28" :class="{ 'bg-primary/[0.02]': (isGlobalEditing && isTermSelected(term) && term.status !== 'published') || stagedChangeOriginals.has(term.id) }">
                <div class="flex h-8 items-center justify-center">
                  <div
                    :data-tone="getStatusTone(term.status) || undefined"
                    class="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium transition-colors"
                    :class="getStatusTone(term.status) ? 'detail-badge' : 'border-border bg-muted/70 text-muted-foreground'"
                  >
                    <span class="status-dot size-1.5 rounded-full" />
                    {{ statusOptions.find(o => o.value === term.status)?.label }}
                  </div>
                </div>
              </UiTableCell>

              <!-- 多语言翻译列 -->
              <UiTableCell
                v-for="lang in (isSourcePinned ? nonSourceVisibleLanguages : visibleLanguages)"
                :key="lang.code"
                :data-language="lang.code" :data-label="lang.name" :data-source="lang.code === sourceLanguageCode"
                class="p-2 align-top whitespace-normal [overflow-wrap:anywhere]"
                :class="{ 'border-x border-border bg-primary/[0.025]': !isSourcePinned && lang.code === sourceLanguageCode }"
              >
                <div class="min-h-[44px] relative">
                  <template v-if="(isGlobalEditing && isTermSelected(term) && term.status !== 'published') || stagedChangeOriginals.has(term.id)">
                    <UiTextarea
                      v-model="term.translations[lang.code]"
                      :disabled="!can('term.translate')"
                      class="w-full min-h-[44px] p-1.5 text-sm shadow-none bg-background border-primary/20 focus-visible:ring-1 focus-visible:ring-primary/20 resize-none transition-all leading-relaxed"
                      :class="hasTranslationPlaceholderMismatch(term, lang.code) ? 'border-destructive focus-visible:ring-destructive/30' : ''"
                      :placeholder="`输入 ${lang.name}...`"
                      @update:model-value="handleTranslationUpdate(term)"
                    />
                  </template>
                  <template v-else>
                    <div
                      class="line-clamp-4 min-h-11 w-full rounded border border-transparent p-1.5 text-sm leading-relaxed break-words whitespace-pre-wrap"
                      :class="[
                        !term.translations[lang.code] ? 'empty-translation-cell' : lang.code === sourceLanguageCode ? 'font-medium text-foreground' : 'text-foreground/85',
                        hasTranslationPlaceholderMismatch(term, lang.code) ? 'border-destructive/40 bg-destructive/5 text-destructive dark:text-destructive' : '',
                      ]"
                    >
                      {{ term.translations[lang.code] || '尚未填写' }}
                    </div>
                  </template>
                  <p v-if="hasTranslationPlaceholderMismatch(term, lang.code)" class="mt-1 text-xs leading-tight text-destructive">
                    <span v-if="getTranslationPlaceholderDiff(term, lang.code).missing.length">
                      缺少 {{ getTranslationPlaceholderDiff(term, lang.code).missing.join(', ') }}
                    </span>
                    <span v-if="getTranslationPlaceholderDiff(term, lang.code).extra.length">
                      {{ getTranslationPlaceholderDiff(term, lang.code).missing.length ? '，' : '' }}多出 {{ getTranslationPlaceholderDiff(term, lang.code).extra.join(', ') }}
                    </span>
                  </p>
                </div>
              </UiTableCell>

              <!-- 创建时间 & 更新时间 -->
              <UiTableCell class="align-top p-3 w-36 text-xs text-muted-foreground whitespace-nowrap">
                <span v-if="compareView">创建于 </span>{{ term.created_at ? new Date(term.created_at).toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—' }}
              </UiTableCell>
              <UiTableCell class="align-top p-3 w-36 text-xs text-muted-foreground whitespace-nowrap">
                <span v-if="compareView">更新于 </span>{{ term.updated_at ? new Date(term.updated_at).toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—' }}
              </UiTableCell>
            </UiTableRow>
          </UiTableBody>
        </UiTable>

        <div v-if="loadingTerms" class="absolute inset-x-0 inset-y-0 z-30 grid place-items-center bg-card/85" role="status">
          <span class="flex items-center gap-2 text-sm font-medium text-muted-foreground">
            <Loader2 class="size-4 animate-spin text-primary motion-reduce:animate-none" />
            正在加载词条数据…
          </span>
        </div>
        <UiEmpty v-else-if="termsLoadError || paginatedTerms.length === 0" class="absolute inset-x-0 top-10 bottom-3 z-20 gap-4 bg-card p-4 md:p-6">
          <UiEmptyHeader>
            <UiEmptyMedia variant="icon">
              <Activity v-if="termsLoadError" class="text-destructive" />
              <Search v-else-if="hasActiveFilters" />
              <ListPlus v-else />
            </UiEmptyMedia>
            <UiEmptyTitle role="status">
              {{ termsLoadError ? '获取词条失败' : !projectId ? '暂无可用项目' : hasActiveFilters ? '没有匹配的词条' : '当前项目还没有词条' }}
            </UiEmptyTitle>
            <UiEmptyDescription>
              <template v-if="termsLoadError">
                {{ termsLoadError }}
              </template>
              <template v-else-if="!projectId">
                请先添加项目或联系管理员获取项目权限。
              </template>
              <template v-else-if="hasActiveFilters">
                调整关键词、模块或状态筛选后再试。
              </template>
              <template v-else>
                创建第一条词条，开始建立多语言内容。
              </template>
            </UiEmptyDescription>
          </UiEmptyHeader>
          <UiButton v-if="termsLoadError" variant="outline" size="sm" @click="loadTerms">
            <RotateCcw class="size-4" />
            重试
          </UiButton>
          <UiButton v-else-if="hasActiveFilters" variant="outline" size="sm" :disabled="isGlobalEditing || stagedChangeOriginals.size > 0" @click="clearAllFilters">
            清除全部筛选
          </UiButton>
          <UiButton v-else-if="projectId" v-permission="'term.create'" variant="outline" size="sm" @click="showAddTermModal = true">
            <Plus class="size-4" />
            新建词条
          </UiButton>
        </UiEmpty>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 px-3 py-2">
        <div class="text-xs tabular-nums text-muted-foreground">
          {{ paginationSummaryText }}
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <div class="flex items-center gap-2">
            <span class="text-xs text-muted-foreground">每页</span>
            <UiSelect :disabled="isGlobalEditing || stagedChangeOriginals.size > 0" :model-value="String(pageSize)" @update:model-value="value => pageSize = Number(value)">
              <UiSelectTrigger aria-label="每页词条数量" size="sm" class="w-16">
                <UiSelectValue :placeholder="String(pageSize)" />
              </UiSelectTrigger>
              <UiSelectContent side="top">
                <UiSelectItem v-for="size in PAGE_SIZES" :key="size" :value="String(size)">
                  {{ size }}
                </UiSelectItem>
              </UiSelectContent>
            </UiSelect>
          </div>

          <div class="min-w-16 text-center text-xs font-medium tabular-nums text-muted-foreground" aria-live="polite">
            第 {{ currentPage }} / {{ totalPages }} 页
          </div>

          <div class="flex items-center gap-1">
            <UiButton variant="outline" size="icon" class="h-8 w-8" aria-label="第一页" :disabled="isGlobalEditing || stagedChangeOriginals.size > 0 || currentPage === 1" @click="goToFirstPage">
              <ChevronsLeft class="h-4 w-4" />
            </UiButton>
            <UiButton variant="outline" size="icon" class="h-8 w-8" aria-label="上一页" :disabled="isGlobalEditing || stagedChangeOriginals.size > 0 || currentPage === 1" @click="goToPreviousPage">
              <ChevronLeft class="h-4 w-4" />
            </UiButton>
            <UiButton variant="outline" size="icon" class="h-8 w-8" aria-label="下一页" :disabled="isGlobalEditing || stagedChangeOriginals.size > 0 || currentPage === totalPages" @click="goToNextPage">
              <ChevronRight class="h-4 w-4" />
            </UiButton>
            <UiButton variant="outline" size="icon" class="h-8 w-8" aria-label="最后一页" :disabled="isGlobalEditing || stagedChangeOriginals.size > 0 || currentPage === totalPages" @click="goToLastPage">
              <ChevronsRight class="h-4 w-4" />
            </UiButton>
          </div>
        </div>
      </div>
    </section>

    <!-- 快捷批量创建模态框 -->
    <UiDialog :open="showBatchAddModal" @update:open="handleBatchAddOpenChange">
      <UiDialogContent class="flex max-h-[90svh] flex-col sm:max-w-5xl">
        <UiDialogHeader>
          <UiDialogTitle>
            {{ batchAddStep === 'input' ? '快捷批量创建词条' : '预览并补全词条' }}
          </UiDialogTitle>
          <UiDialogDescription>
            <template v-if="batchAddStep === 'input'">
              每行输入一条原文，也可以使用“Key | 原文”格式同时填写 Key。
            </template>
            <template v-else>
              创建前请补全必填信息并处理重复项。创建成功后将直接返回正常列表。
            </template>
          </UiDialogDescription>
        </UiDialogHeader>

        <div v-if="batchAddStep === 'input'" class="min-h-0 space-y-4 overflow-y-auto py-4">
          <div class="grid gap-4 sm:grid-cols-2">
            <div class="space-y-2">
              <UiLabel for="batch-source-language">
                原文语言
              </UiLabel>
              <UiSelect v-model="batchSourceLangCode">
                <UiSelectTrigger id="batch-source-language">
                  <UiSelectValue placeholder="选择原文语言" />
                </UiSelectTrigger>
                <UiSelectContent>
                  <UiSelectItem v-for="lang in targetLanguages" :key="lang.code" :value="lang.code">
                    {{ lang.name }}（{{ lang.code }}）
                  </UiSelectItem>
                </UiSelectContent>
              </UiSelect>
            </div>
            <div class="space-y-2">
              <UiLabel for="batch-default-module">
                默认模块（可选）
              </UiLabel>
              <UiInput id="batch-default-module" v-model="batchDefaultModule" maxlength="100" placeholder="例如：common、auth" />
            </div>
          </div>

          <div class="space-y-2">
            <UiLabel for="batch-create-content">
              粘贴清单，一行一条
            </UiLabel>
            <UiTextarea
              id="batch-create-content"
              v-model="batchAddText"
              placeholder="confirm_delete | 确认删除吗？&#10;save_success | 保存成功&#10;网络连接失败"
              class="min-h-[260px] resize-none font-mono text-sm leading-relaxed"
              :aria-invalid="Boolean(batchAddError)"
              aria-describedby="batch-create-help batch-create-error"
            />
            <div id="batch-create-help" class="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
              <span>没有提供 Key 的内容可在下一步补全。</span>
              <span>单次最多 {{ BATCH_CREATE_LIMIT }} 条</span>
            </div>
          </div>
        </div>

        <div v-else class="min-h-0 flex-1 space-y-3 overflow-hidden py-4">
          <div class="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>共 {{ batchCreateRows.length }} 条，{{ validBatchCreateCount }} 条可以创建</span>
            <span v-if="batchRowErrors.size" class="text-destructive">{{ batchRowErrors.size }} 条需要处理</span>
          </div>

          <div class="max-h-[55svh] overflow-auto rounded-lg border">
            <UiTable>
              <UiTableHeader class="sticky top-0 z-10 bg-muted/95 backdrop-blur">
                <UiTableRow>
                  <UiTableHead class="w-12 text-center">
                    #
                  </UiTableHead>
                  <UiTableHead class="min-w-[220px]">
                    Key
                  </UiTableHead>
                  <UiTableHead class="min-w-[150px]">
                    模块
                  </UiTableHead>
                  <UiTableHead class="min-w-[260px]">
                    {{ targetLanguages.find(lang => lang.code === batchSourceLangCode)?.name || '原文' }}
                  </UiTableHead>
                  <UiTableHead class="min-w-[200px]">
                    描述（可选）
                  </UiTableHead>
                  <UiTableHead class="min-w-[200px]">
                    检查结果
                  </UiTableHead>
                  <UiTableHead class="w-16">
                    <span class="sr-only">操作</span>
                  </UiTableHead>
                </UiTableRow>
              </UiTableHeader>
              <UiTableBody>
                <UiTableRow v-for="(row, index) in batchCreateRows" :key="row.clientId">
                  <UiTableCell class="text-center text-xs text-muted-foreground">
                    {{ index + 1 }}
                  </UiTableCell>
                  <UiTableCell>
                    <UiInput
                      v-model="row.key"
                      maxlength="255"
                      class="font-mono"
                      placeholder="必填，例如 confirm_delete"
                      :aria-label="`第 ${index + 1} 条 Key`"
                      :aria-invalid="batchRowErrors.has(row.clientId)"
                    />
                  </UiTableCell>
                  <UiTableCell>
                    <UiInput v-model="row.module" maxlength="100" placeholder="可选" :aria-label="`第 ${index + 1} 条模块`" />
                  </UiTableCell>
                  <UiTableCell>
                    <UiTextarea
                      v-model="row.sourceText"
                      rows="2"
                      class="min-h-16 resize-none"
                      :aria-label="`第 ${index + 1} 条原文`"
                      :aria-invalid="batchRowErrors.has(row.clientId)"
                    />
                  </UiTableCell>
                  <UiTableCell>
                    <UiTextarea
                      v-model="row.description"
                      rows="2"
                      class="min-h-16 resize-none"
                      placeholder="使用场景或上下文"
                      :aria-label="`第 ${index + 1} 条描述`"
                    />
                  </UiTableCell>
                  <UiTableCell>
                    <span v-if="batchRowErrors.get(row.clientId)" class="text-xs text-destructive">
                      {{ batchRowErrors.get(row.clientId) }}
                    </span>
                    <span v-else class="text-xs text-foreground dark:text-foreground">可以创建</span>
                  </UiTableCell>
                  <UiTableCell>
                    <UiButton
                      type="button"
                      variant="ghost"
                      size="icon"
                      class="h-8 w-8 text-muted-foreground hover:text-destructive"
                      :aria-label="`移除第 ${index + 1} 条`"
                      :disabled="isBatchCreatingTerms"
                      @click="removeBatchCreateRow(row.clientId)"
                    >
                      <Trash2 class="h-4 w-4" />
                    </UiButton>
                  </UiTableCell>
                </UiTableRow>
              </UiTableBody>
            </UiTable>
          </div>
        </div>

        <p v-if="batchAddError" id="batch-create-error" role="alert" class="rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {{ batchAddError }}
        </p>

        <UiDialogFooter class="shrink-0">
          <template v-if="batchAddStep === 'input'">
            <UiButton variant="outline" :disabled="isBatchCreatingTerms" @click="handleBatchAddOpenChange(false)">
              取消
            </UiButton>
            <UiButton :disabled="!batchAddText.trim() || !batchSourceLangCode" @click="confirmBatchAdd">
              下一步：预览
            </UiButton>
          </template>
          <template v-else>
            <UiButton variant="outline" :disabled="isBatchCreatingTerms" @click="batchAddStep = 'input'">
              返回修改
            </UiButton>
            <UiButton
              v-permission="'term.create'"
              :disabled="isBatchCreatingTerms || batchCreateRows.length === 0 || batchRowErrors.size > 0"
              @click="submitBatchCreate"
            >
              <Loader2 v-if="isBatchCreatingTerms" class="mr-2 h-4 w-4 animate-spin" />
              {{ isBatchCreatingTerms ? `正在创建 ${batchCreateRows.length} 个词条` : `创建 ${validBatchCreateCount} 个词条` }}
            </UiButton>
          </template>
        </UiDialogFooter>
      </UiDialogContent>
    </UiDialog>

    <TermEditorSheet
      v-model:term="activeDrawerTerm" :open="isDrawerOpen" :languages="targetLanguages" :source-language-code="sourceLanguageCode"
      :focus-language="drawerLanguage" :has-prev="canNavigatePrevDrawer" :has-next="canNavigateNextDrawer" :position-label="drawerPositionLabel"
      :published="isDrawerTermPublished" :dirty="isDrawerDirty" :can-review="canApproveReviewInDrawer" :can-publish="canPublishInDrawer"
      :confirming="showDiscardDialog || showDrawerSaveConfirmModal || showDrawerPublishConfirmModal" :error="drawerError" :saving="savingDrawer" :reviewing="approvingReview" :publishing="publishingTerm" :translating="translatingDrawer"
      :can="can" :placeholder-diff="getTranslationPlaceholderDiff"
      @close="closeDrawer" @prev="navigateDrawer(-1)" @next="navigateDrawer(1)" @key-update="handleKeyUpdate" @translation-update="handleTranslationUpdate"
      @translate="translateDrawerTerm" @review="approveDrawerReview" @save="triggerDrawerSave" @reset-draft="resetDrawerDraft" @publish="triggerDrawerPublish"
    />
    <UiAlertDialog :open="showDiscardDialog" @update:open="open => { if (!open) resolveDiscard(false) }">
      <UiAlertDialogContent class="z-[100]">
        <UiAlertDialogHeader><UiAlertDialogTitle>放弃未保存的修改？</UiAlertDialogTitle><UiAlertDialogDescription>当前草稿或 AI 翻译尚未保存。放弃后无法恢复。</UiAlertDialogDescription></UiAlertDialogHeader>
        <UiAlertDialogFooter>
          <UiAlertDialogCancel @click="resolveDiscard(false)">
            继续编辑
          </UiAlertDialogCancel><UiButton variant="destructive" @click="resolveDiscard(true)">
            放弃修改
          </UiButton>
        </UiAlertDialogFooter>
      </UiAlertDialogContent>
    </UiAlertDialog>
    <!-- 服务端预检查后的统一批量操作确认 -->
    <UiAlertDialog :open="showBulkConfirmDialog" @update:open="handleBulkDialogOpen">
      <UiAlertDialogContent>
        <UiAlertDialogHeader>
          <UiAlertDialogTitle>{{ activeBulkMeta?.title }}</UiAlertDialogTitle>
          <UiAlertDialogDescription>{{ activeBulkMeta?.description }}</UiAlertDialogDescription>
        </UiAlertDialogHeader>

        <div v-if="bulkPreview" class="space-y-3 py-1">
          <div class="grid grid-cols-3 gap-2" aria-label="批量操作预检查结果">
            <div class="rounded-lg border bg-muted/40 px-3 py-2">
              <p class="text-xs text-muted-foreground">
                选中范围
              </p>
              <p class="mt-0.5 font-mono text-lg font-semibold">
                {{ bulkPreview.matched }}
              </p>
            </div>
            <div class="rounded-lg border border-primary/20 bg-primary/[0.04] px-3 py-2">
              <p class="text-xs text-muted-foreground">
                本次执行
              </p>
              <p class="mt-0.5 font-mono text-lg font-semibold text-primary">
                {{ bulkPreview.executable }}
              </p>
            </div>
            <div class="rounded-lg border bg-muted/40 px-3 py-2">
              <p class="text-xs text-muted-foreground">
                自动跳过
              </p>
              <p class="mt-0.5 font-mono text-lg font-semibold">
                {{ bulkPreview.skipped }}
              </p>
            </div>
          </div>

          <div v-if="bulkPreview.skipped > 0" class="rounded-lg border border-amber-500/25 bg-amber-500/[0.06] px-3 py-2.5 text-sm">
            <p class="font-medium text-foreground">
              跳过原因
            </p>
            <ul class="mt-1.5 space-y-1 text-muted-foreground">
              <li v-for="(count, reason) in bulkPreview.skip_reasons" :key="reason" class="flex justify-between gap-4">
                <span>{{ bulkSkipReasonLabels[reason] || reason }}</span>
                <span class="font-mono text-foreground">{{ count }}</span>
              </li>
            </ul>
          </div>

          <div v-if="bulkActionError" role="alert" class="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-sm text-destructive">
            {{ bulkActionError }}
          </div>
        </div>

        <UiAlertDialogFooter>
          <UiAlertDialogCancel :disabled="isBulkExecuting">
            取消
          </UiAlertDialogCancel>
          <UiButton
            :variant="pendingBulkOperation === 'delete' ? 'destructive' : 'default'"
            :disabled="isBulkExecuting || !bulkPreview?.executable"
            @click="confirmBulkAction"
          >
            <Loader2 v-if="isBulkExecuting" class="mr-2 size-4 animate-spin" />
            {{ activeBulkMeta?.verb }} {{ bulkPreview?.executable || 0 }} 条
          </UiButton>
        </UiAlertDialogFooter>
      </UiAlertDialogContent>
    </UiAlertDialog>

    <UiAlertDialog :open="showDrawerSaveConfirmModal" @update:open="val => showDrawerSaveConfirmModal = val">
      <UiAlertDialogContent class="z-[100]">
        <UiAlertDialogHeader>
          <UiAlertDialogTitle>确认覆盖线上发布内容？</UiAlertDialogTitle>
          <UiAlertDialogDescription>该词条已被发布过。修改保存后，其状态将退回为【待发布】，原有的线上版本将被新内容覆盖。确认继续吗？</UiAlertDialogDescription>
        </UiAlertDialogHeader>
        <UiAlertDialogFooter>
          <UiAlertDialogCancel>取消</UiAlertDialogCancel>
          <UiAlertDialogAction class="bg-primary text-primary-foreground hover:bg-primary/90" @click="confirmDrawerSave">
            确认覆盖
          </UiAlertDialogAction>
        </UiAlertDialogFooter>
      </UiAlertDialogContent>
    </UiAlertDialog>

    <UiAlertDialog :open="showDrawerPublishConfirmModal" @update:open="val => showDrawerPublishConfirmModal = val">
      <UiAlertDialogContent class="z-[100]">
        <UiAlertDialogHeader>
          <UiAlertDialogTitle>确认直接发布该词条？</UiAlertDialogTitle>
          <UiAlertDialogDescription>确认为最终译文并发布该词条吗？</UiAlertDialogDescription>
        </UiAlertDialogHeader>
        <UiAlertDialogFooter>
          <UiAlertDialogCancel>取消</UiAlertDialogCancel>
          <UiAlertDialogAction class="bg-primary hover:bg-primary/90 text-primary-foreground" @click="confirmDrawerPublish">
            确认发布
          </UiAlertDialogAction>
        </UiAlertDialogFooter>
      </UiAlertDialogContent>
    </UiAlertDialog>

    <!-- 粘贴对象导入 -->
    <UiDialog :open="showObjectImportModal" @update:open="val => showObjectImportModal = val">
      <UiDialogContent class="sm:max-w-2xl z-[100]">
        <UiDialogHeader>
          <UiDialogTitle>粘贴对象导入</UiDialogTitle>
          <UiDialogDescription>
            粘贴对象后导入为指定语言的词条翻译，支持未加双引号的对象 key。
          </UiDialogDescription>
        </UiDialogHeader>

        <div class="space-y-4 py-2">
          <div class="grid gap-2">
            <UiLabel>导入语言</UiLabel>
            <UiSelect v-model="objectImportLangCode">
              <UiSelectTrigger class="w-full">
                <UiSelectValue placeholder="选择语言" />
              </UiSelectTrigger>
              <UiSelectContent class="z-[200]">
                <UiSelectItem v-for="lang in targetLanguages" :key="lang.code" :value="lang.code">
                  {{ lang.name }} ({{ lang.code }})
                </UiSelectItem>
              </UiSelectContent>
            </UiSelect>
          </div>

          <div class="grid gap-2">
            <UiLabel>对象 JSON</UiLabel>
            <UiTextarea
              v-model="objectImportText"
              class="h-[320px] min-h-[320px] resize-none overflow-y-auto font-mono text-xs leading-relaxed"
              placeholder="{
  &quot;common&quot;: {
    &quot;confirm&quot;: &quot;确认&quot;,
    &quot;cancel&quot;: &quot;取消&quot;
  },
  &quot;auth&quot;: {
    &quot;login&quot;: {
      &quot;title&quot;: &quot;登录&quot;
    }
  }
}"
            />
            <p class="text-xs text-muted-foreground">
              顶层对象会作为模块名；更深层对象会用点号合成 key，例如 auth.login.title。
            </p>
          </div>
        </div>

        <UiDialogFooter>
          <UiButton variant="outline" @click="showObjectImportModal = false">
            取消
          </UiButton>
          <UiButton v-permission="'term.import'" :disabled="importingObjectJson || !objectImportText.trim() || !objectImportLangCode" @click="submitObjectImport">
            <Loader2 v-if="importingObjectJson" class="w-4 h-4 mr-2 animate-spin" />
            确认导入
          </UiButton>
        </UiDialogFooter>
      </UiDialogContent>
    </UiDialog>

    <UiDialog v-model:open="showLocaleReleaseDialog">
      <UiDialogContent class="sm:max-w-xl">
        <UiDialogHeader>
          <UiDialogTitle>线上语言文件</UiDialogTitle>
          <UiDialogDescription>只有点击发布后，公开链接中的 JSON 才会更新。未出现在本次发布中的词条会保留原值。</UiDialogDescription>
        </UiDialogHeader>
        <div v-if="localeReleaseLoading" class="flex min-h-24 items-center gap-2 text-sm text-muted-foreground">
          <Loader2 class="size-4 animate-spin" /> 正在读取线上版本…
        </div>
        <div v-else class="space-y-3">
          <p v-if="localeReleaseError" role="alert" class="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
            {{ localeReleaseError }}
          </p>
          <p v-if="localeRelease" class="text-sm text-muted-foreground">
            当前版本 <strong class="font-mono text-foreground">v{{ localeRelease.version }}</strong> · {{ new Date(localeRelease.created_at).toLocaleString('zh-CN') }}
          </p>
          <p v-else-if="!localeReleaseError" class="text-sm text-muted-foreground">
            尚未发布。首次发布后会生成公开链接。
          </p>
          <div v-if="localeRelease" class="max-h-64 space-y-2 overflow-y-auto">
            <div v-for="file in localeRelease.files" :key="file.language_code" class="flex items-center gap-2 rounded-lg border p-2">
              <span class="w-12 shrink-0 font-mono text-xs">{{ file.language_code }}</span>
              <a class="min-w-0 flex-1 truncate font-mono text-xs text-primary underline-offset-2 hover:underline focus-visible:underline" :href="localePublicUrl(file.language_code)" target="_blank" rel="noopener noreferrer">{{ localePublicUrl(file.language_code) }}</a>
              <UiButton variant="ghost" size="sm" :aria-label="`复制 ${file.language_code} 链接`" @click="copyLocaleUrl(file.language_code)">
                <Copy class="size-4" />
              </UiButton>
            </div>
          </div>
        </div>
        <UiDialogFooter v-permission="'locale.publish'">
          <UiButton :disabled="publishingLocaleRelease || localeReleaseLoading || !projectId || isGlobalEditing" @click="showLocalePublishConfirm = true">
            <Loader2 v-if="publishingLocaleRelease" class="mr-2 size-4 animate-spin" />
            发布语言文件
          </UiButton>
        </UiDialogFooter>
      </UiDialogContent>
    </UiDialog>

    <UiAlertDialog :open="showLocalePublishConfirm" @update:open="val => showLocalePublishConfirm = val">
      <UiAlertDialogContent>
        <UiAlertDialogHeader>
          <UiAlertDialogTitle>发布语言文件？</UiAlertDialogTitle>
          <UiAlertDialogDescription>当前已发布词条将合并进新的 JSON 文件，公开链接会切换到新版本。未发布的修改和缺失词条会保留线上旧值。</UiAlertDialogDescription>
        </UiAlertDialogHeader>
        <UiAlertDialogFooter>
          <UiAlertDialogCancel>取消</UiAlertDialogCancel>
          <UiAlertDialogAction v-permission="'locale.publish'" @click="publishLocaleRelease">
            发布语言文件
          </UiAlertDialogAction>
        </UiAlertDialogFooter>
      </UiAlertDialogContent>
    </UiAlertDialog>

    <TermExportDialog v-model:open="showExportModal" v-model:selected="selectedExportLangs" :project-id="projectId" :scope="exportScope" :scope-label="exportScopeLabel" :variant="exportVariant" :languages="targetLanguages" :busy="isExportingJson" :copying-language="copyingLanguageCode" @export="confirmExport" @copy="copyLangJson" />
    <UiDialog :open="showSettingsModal" @update:open="value => { if (!isSavingPrompt) showSettingsModal = value }">
      <UiDialogContent class="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <UiDialogHeader class="sr-only">
          <UiDialogTitle>项目提示词</UiDialogTitle>
          <UiDialogDescription>配置当前项目的翻译指令</UiDialogDescription>
        </UiDialogHeader>
        <TranslationPromptEditor v-if="showSettingsModal && projectId" :key="projectId" :project-id="Number(projectId)" :project-name="currentProject?.name || '当前项目'" @busy="isSavingPrompt = $event" @close="showSettingsModal = false" @saved="projectPrompt = $event; showSettingsModal = false" />
      </UiDialogContent>
    </UiDialog>

    <!-- AI 批量翻译自定义提示词弹窗 -->
    <UiDialog :open="pendingBatchTranslate" @update:open="val => { if (!val) cancelTranslateDialog() }">
      <UiDialogContent class="sm:max-w-xl">
        <UiDialogHeader>
          <UiDialogTitle class="flex items-center gap-2">
            <Wand2 class="w-4 h-4 text-primary" />
            AI 批量翻译
            <span class="text-sm font-normal text-muted-foreground">— {{ selectedCount }} 个词条</span>
          </UiDialogTitle>
          <UiDialogDescription>
            以下是将应用到所有选中词条的提示词模板，变量将为每条词条自动填入。
          </UiDialogDescription>
        </UiDialogHeader>

        <div class="space-y-2 py-2">
          <UiTextarea
            v-model="tempPrompt"
            :disabled="!can('project.prompt')"
            class="min-h-[180px] font-mono text-sm leading-relaxed p-3 bg-muted/30 disabled:opacity-80"
            placeholder="输入或修改提示词..."
          />
          <p class="text-xs text-muted-foreground">
            仅本次翻译使用，项目和全局设置保持不变。<template v-if="can('project.prompt')">
              如需长期使用，请修改
              <button class="text-primary hover:underline" @click="cancelTranslateDialog(); showSettingsModal = true">
                提示词设置
              </button>中编辑。
            </template>
          </p>
        </div>

        <UiDialogFooter>
          <UiButton variant="outline" @click="cancelTranslateDialog">
            取消
          </UiButton>
          <UiButton :disabled="!tempPrompt.trim()" @click="confirmTranslate">
            <Wand2 class="w-3.5 h-3.5 mr-1.5" />
            开始翻译
          </UiButton>
        </UiDialogFooter>
      </UiDialogContent>
    </UiDialog>

    <!-- 新建词条模态框 -->
    <UiDialog v-model:open="showAddTermModal">
      <UiDialogContent class="sm:max-w-md">
        <UiDialogHeader>
          <UiDialogTitle>新建词条</UiDialogTitle>
          <UiDialogDescription>
            创建一个新的多语言词条。
          </UiDialogDescription>
        </UiDialogHeader>
        <div class="grid gap-4 py-4">
          <div class="grid gap-2">
            <UiLabel>模块 (Module)</UiLabel>
            <UiInput v-model="newTermForm.module" placeholder="例如: common, auth" />
          </div>
          <div class="grid gap-2">
            <UiLabel>键名 (Key) *</UiLabel>
            <UiInput v-model="newTermForm.key" placeholder="例如: confirm, username_placeholder" class="font-mono" />
          </div>
          <div class="grid gap-2">
            <UiLabel>描述说明</UiLabel>
            <UiTextarea v-model="newTermForm.description" placeholder="用途说明或上下文..." rows="3" />
          </div>
        </div>
        <UiDialogFooter>
          <UiButton variant="outline" @click="showAddTermModal = false">
            取消
          </UiButton>
          <UiButton v-permission="'term.create'" :disabled="submittingTerm" @click="submitNewTerm">
            <Loader2 v-if="submittingTerm" class="size-4 mr-2 animate-spin" />
            新建
          </UiButton>
        </UiDialogFooter>
      </UiDialogContent>
    </UiDialog>
  </div>
</template>
