<script setup lang="ts">
import type { BatchCreateResult, Platform, PlatformLink, Project, ProjectLanguage, TermDTO, TermItem, Translation } from '@/types/domain'
import { useEventListener, useStorage } from '@vueuse/core'
import { Activity, ArrowLeftRight, ArrowRight, CheckCircle2, ChevronDown, Columns3, Copy, Download, Edit3, FolderKanban, Globe, LayoutList, ListPlus, Loader2, Pin, Plus, RotateCcw, Rows3, Search, Table2, Trash2, Upload, Wand2, Wrench, X } from 'lucide-vue-next'
import { computed, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { listPlatforms, previewExport } from '@/api/platforms'
import { getProject, listProjectLanguages, listProjects } from '@/api/projects'
import { batchCreateTerms, batchUpdateTerms, copyTermExport, createTerm, downloadTermsExcel, downloadTermsJson, executeTermBulk, listTerms, previewTermBulk, deleteTerm as requestDeleteTerm, publishTerm as requestPublishTerm, updateTerm } from '@/api/terms'
import PlatformConfirm from '@/components/PlatformConfirm.vue'

import TranslationPromptEditor from '@/components/TranslationPromptEditor.vue'

import { useDiscardConfirmation } from '@/composables/use-discard-confirmation'
import { usePermission } from '@/composables/use-permission'
import { useRequestScope } from '@/composables/use-request-scope'
import { useTermEditing } from '@/composables/use-term-editing'
import { useTermFilters } from '@/composables/use-term-filters'
import { useTermImport } from '@/composables/use-term-import'
import { useTermSelection } from '@/composables/use-term-selection'
import { useTermTranslation } from '@/composables/use-term-translation'
import { defaultPrompt, refreshDefaultPrompt } from '@/composables/use-translation-prompt'
import { requestAITranslation } from '@/lib/ai'
import { fetchAvailableLanguages } from '@/lib/available-languages'
import { copyText } from '@/lib/clipboard'
import { errorMessage } from '@/lib/errors'
import { diffPlaceholders, extractPlaceholders } from '@/lib/placeholders'
import { resolveSourceLanguage } from '@/lib/source-language'
import { mapApiTerm, termUpdatePayload } from '@/lib/terms'
import LocaleReleaseDialog from './components/LocaleReleaseDialog.vue'
import PlatformActions from './components/PlatformActions.vue'
import PlatformFields from './components/PlatformFields.vue'
import TermEditorSheet from './components/TermEditorSheet.vue'
import TermExportDialog from './components/TermExportDialog.vue'
import TermFilterBar from './components/TermFilterBar.vue'
import TermPagination from './components/TermPagination.vue'
import TermSelectionToolbar from './components/TermSelectionToolbar.vue'
import TermStats from './components/TermStats.vue'
import TermTranslationCell from './components/TermTranslationCell.vue'
import TranslationReview from './components/TranslationReview.vue'

defineOptions({ name: 'Workbench' })

interface BatchCreateRow {
  platforms?: PlatformLink[]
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
  filter?: Record<string, string | boolean | number | undefined>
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

// Only languages configured for this project; drives table columns
const confirmation = ref<InstanceType<typeof PlatformConfirm>>()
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

const platforms = ref<Platform[]>([])
const platformLoadFailed = ref(false)
const multi = computed(() => platforms.value.length > 1)
const platformDialog = ref(false)
const platformTerm = ref<TermItem>()
const resourceId = ref(0)
const pendingResource = ref<() => void>()
const newLinks = ref<PlatformLink[]>([])
const resource = computed(() => platforms.value.find(p => p.id === resourceId.value))
const projectId = computed(() => typeof route.query.project === 'string' ? route.query.project : '')
const requestScope = useRequestScope(() => projectId.value)
const translationService = useTermTranslation(requestAITranslation, requestScope.capture)
// 角色仅用于译员的草稿可见性；操作权限统一使用 can / v-permission。
const isTranslator = computed(() => role.value === 'translator')

// Project list for the switcher
const projects = ref<Project[]>([])
const loadingProjects = ref(false)
const showLocaleReleaseDialog = ref(false)
const publishingLocaleRelease = ref(false)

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
const paginatedTerms = terms
const selection = useTermSelection(terms, totalTerms, filteredStatusCounts)
const {
  selectedTermIds,
  selectedTermCache,
  selectionMode,
  excludedTermIds,
  syncSelectedTermCacheFromPage,
  isTermSelected,

  editableSelectedTerms,
  selectedCount,
  checkboxAllState,
  toggleSelectTerm,
  handleSelectAll,
  clearSelectedTerms,
} = selection
const filters = useTermFilters({
  totalTerms,
  totalPages,
  isTranslator,
  selection,
  locked: () => isGlobalEditing.value,
  busy: () => operationInProgress.value,
  invalidate: () => {
    latestTermsRequest++
    loadingTerms.value = true
  },
  reload: loadTerms,
})

const {
  platform,
  missingKey,
  getTermFilterParams,
  getTermListParams,
  selectedStatus,
  currentPage,
  hasActiveFilters,
  clearAllFilters,
  pageStart,
  canQuickFilterStatus,
  toggleQuickStatusFilter,
  selectionUndo,
  undoSelectionReset,
  statusOptions,
  acceptPage,
  resetProjectFilters,
} = filters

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
  await loadTermPage(currentPage.value)
}

async function loadTermPage(page: number) {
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
      params: getTermListParams(page),
    })
    if (requestId !== latestTermsRequest || !ticket.isCurrent() || isGlobalEditing.value)
      return

    terms.value = (res.data?.items || []).map(mapApiTerm)
    totalTerms.value = Number(res.data?.total || 0)
    totalPages.value = Math.max(1, Number(res.data?.total_pages || 1))
    modules.value = res.data?.modules || []
    filteredStatusCounts.value = res.data?.status_counts || { draft: 0, pending: 0, review: 0, published: 0 }
    projectSummary.value = res.data?.project_summary || {
      total: 0,
      status_counts: { draft: 0, pending: 0, review: 0, published: 0 },
      ready_review_count: 0,
    }
    acceptPage(Number(res.data?.page || 1))
    syncSelectedTermCacheFromPage()
    return true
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
    loadPlatforms(),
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
  if (newId) {
    localStorage.setItem('last_project_id', newId)
    loadColumnPreferences()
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

const tableEditing = useTermEditing(terms)
const { isGlobalEditing, isSavingBatch, changedTerms, changedIds } = tableEditing

function enterEditMode() {
  if (operationInProgress.value || loadingTerms.value || termsLoadError.value)
    return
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
  tableEditing.begin(selectedTermCache.value)
}

async function saveEditMode() {
  if (!can('term.edit'))
    return
  try {
    const saved = await tableEditing.persist(rows => batchUpdateTerms(projectId.value, { data: { terms: rows } }))
    if (saved) {
      toast.success('批量保存成功', { description: `已成功保存 ${saved} 个词条的更改。` })
      loadTerms()
    }
  }
  catch (error: unknown) {
    toast.error('保存失败', { description: errorMessage(error) || '网络或服务器错误' })
  }
}

async function discardEditMode() {
  const selected = await tableEditing.discard(confirmDiscard)
  if (!selected)
    return
  selectedTermCache.value = selected
  syncSelectedTermCacheFromPage()
  toast.info('已放弃更改', { description: '数据已回滚到编辑前的状态。' })
}

const currentProject = computed(() => projects.value.find(project => String(project.id) === projectId.value))
watch(currentProject, (project) => {
  document.title = project?.name
    ? `词条工作台：${project.name} — Nexus Multilingual`
    : '词条工作台 — Nexus Multilingual'
}, { immediate: true })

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
  if (!can('term.create') || !platforms.value.length)
    return
  newLinks.value = initialLinks()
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
  if (submittingTerm.value || !platforms.value.length)
    return
  if (!can('term.create'))
    return
  if (multi.value ? !newLinks.value.length : !newTermForm.value.key) {
    toast.error(multi.value ? '请选择适用端' : '必须填写词条 Key')
    return
  }
  submittingTerm.value = true
  try {
    await createTerm(projectId.value, {

      data: { ...newTermForm.value, platforms: multi.value ? newLinks.value : undefined },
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
  await openTranslation(undefined, prompt)
}

async function resolveSelectedTerms() {
  if (selectionMode.value === 'explicit') {
    return Array.from(selectedTermCache.value.values())
  }
  const excluded = new Set(excludedTermIds.value)
  return (await fetchAllMatchingTerms()).filter(term => !excluded.has(String(term.id)))
}

const isBatchTranslating = ref(false)
const showSettingsModal = ref(false)
const pendingBatchTranslate = ref(false) // 批量自定义提示词弹窗状态
const projectPrompt = ref('')
const effectivePrompt = computed(() => projectPrompt.value.trim() || defaultPrompt.value)

interface ReviewSession {
  rows: TermItem[]
  drawer: boolean
  template: string
  project: string
}
const review = ref<ReviewSession | null>(null)

async function openTranslation(row?: TermItem, customPrompt?: string) {
  if (!can('term.translate') || operationInProgress.value || isGlobalEditing.value || loadingTerms.value)
    return
  const ticket = requestScope.capture()
  isBatchTranslating.value = true
  try {
    const rows = row ? [row] : await resolveSelectedTerms()
    if (ticket.isCurrent() && rows.length)
      review.value = { rows, drawer: row === activeDrawerTerm.value, template: customPrompt || effectivePrompt.value, project: ticket.context }
  }
  catch (error) {
    if (ticket.isCurrent())
      toast.error('读取待翻译词条失败', { description: errorMessage(error) })
  }
  finally {
    isBatchTranslating.value = false
  }
}

function translateSuggestion(draft: TermItem, languages: string[]) {
  const session = review.value
  if (!session || !can('term.translate'))
    throw new Error('翻译权限已变化')
  return translationService.translate(draft, {
    template: session.template,
    languages,
    placeholderRule: placeholderInstructionForTerm(draft),
    isActive: () => review.value === session && can('term.translate'),
  })
}

async function saveSuggestion(term: TermItem, draft: TermItem) {
  const session = review.value
  if (!session || session.project !== projectId.value || !can('term.translate'))
    throw new Error('项目或翻译权限已变化')
  if (session.drawer) {
    if (activeDrawerTerm.value !== term)
      throw new Error('当前词条已切换')
    Object.assign(term, draft)
    return
  }
  await updateTerm(session.project, term.id, { data: termUpdatePayload(draft) })
  if (review.value === session) {
    Object.assign(term, draft)
    const cached = selectedTermCache.value.get(term.id)
    if (cached)
      Object.assign(cached, draft)
  }
}

function finishReview(saved: number) {
  const drawer = review.value?.drawer
  review.value = null
  if (!saved)
    return
  if (drawer) {
    toast.success('已应用到草稿，请确认后保存')
    return
  }
  toast.success(`已保存 ${saved} 条词条的译文`)
  loadTerms()
}

function openBatchTranslateDialog() {
  if (selectedCount.value === 0)
    return
  // 预填当前生效的提示词（保留变量占位符，因为批量时每个词条居中注入）
  tempPrompt.value = effectivePrompt.value
  pendingBatchTranslate.value = true
}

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
    description: '将更新共享词条的发布状态。各端线上语言文件仍需由管理员单独发布。',
    success: '批量发布完成',
  },
  delete: {
    title: '确认批量删除？',
    verb: '永久删除',
    description: '将永久删除整个词条、所有端的关联和共享译文。仅移除某端请使用「批量调整适用端」。',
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
    filter: { platform_id: Number(platform.value) || undefined },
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

async function deleteTerm(id: string | number) {
  if (!can('term.delete'))
    return
  try {
    await requestDeleteTerm(projectId.value, id)

    // 后端真正删除成功后，更新视图
    selection.forgetTerm(String(id))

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
    platforms: multi.value ? initialLinks().map(l => ({ ...l, module: batchDefaultModule.value.trim(), key: separatorIndex >= 0 ? text.slice(0, separatorIndex).trim() : '' })) : undefined,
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
    if (row.platforms) {
      if (!row.platforms.length || !row.sourceText.trim())
        errors.set(row.clientId, '请填写原文并选择端')
      continue
    }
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
          platforms: row.platforms,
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
  const sourceLeft = 40 + 96 + TERM_IDENTIFIER_COLUMN_WIDTH
  const leadingWidth = sourceLeft + 112
  const datesWidth = 2 * 144
  const count = visibleLanguages.value.length
  return {
    '--source-column-left': `${sourceLeft}px`,
    '--language-width': `clamp(220px, (100cqi - ${leadingWidth}px) / ${Math.max(count, 1)}, 260px)`,
    '--translation-table-width': `calc(${leadingWidth + datesWidth}px + ${count} * var(--language-width))`,
  }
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
  if (isGlobalEditing.value || window.getSelection()?.toString())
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
  const advance = advanceAfterSave.value && canNavigateNextDrawer.value
  const index = activeDrawerIndex.value
  const page = currentPage.value
  const nextId = paginatedTerms.value[index + 1]?.id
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
    if (advance) {
      // A saved row can leave a filtered result. Check its previous position before crossing the boundary.
      const refreshed = await loadTermPage(page)
      if (activeDrawerTerm.value !== savedTerm)
        return
      let nextTerm = refreshed && currentPage.value === page
        ? paginatedTerms.value.find(row => row.id === nextId)
        : undefined
      if (refreshed && currentPage.value === page && !nextId) {
        if (paginatedTerms.value[index]?.id !== savedTerm.id)
          nextTerm = paginatedTerms.value[index]
        else if (page < totalPages.value && await loadTermPage(page + 1) && currentPage.value === page + 1)
          nextTerm = paginatedTerms.value[0]
      }
      if (activeDrawerTerm.value !== savedTerm)
        return
      if (nextTerm) {
        openDrawer(nextTerm, drawerLanguage.value)
        return
      }
      toast.info(termsLoadError.value ? '修改已保存，加载下一条失败，请重试加载列表。' : '下一条已不在当前可编辑列表，请重新选择。')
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

  if (!activeDrawerTerm.value.key?.trim() && (platform.value || !activeDrawerTerm.value.platforms?.some(l => l.key))) {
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

async function closeDrawer() {
  if (showDiscardDialog.value)
    return
  if (navigatingDrawer.value || savingDrawer.value || approvingReview.value || publishingTerm.value)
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
const navigatingDrawer = ref(false)

const canNavigatePrevDrawer = computed(() => activeDrawerIndex.value > 0
  || (activeDrawerIndex.value === 0 && currentPage.value > 1))
const canNavigateNextDrawer = computed(() => activeDrawerIndex.value >= 0
  && (activeDrawerIndex.value < paginatedTerms.value.length - 1 || (currentPage.value < totalPages.value)))
const drawerPositionLabel = computed(() => activeDrawerIndex.value < 0
  ? ''
  : `${pageStart.value + activeDrawerIndex.value} / ${totalTerms.value}`)

async function navigateDrawer(direction: -1 | 1) {
  if (showDiscardDialog.value || navigatingDrawer.value || savingDrawer.value || approvingReview.value || publishingTerm.value)
    return
  if (!(direction === 1 ? canNavigateNextDrawer.value : canNavigatePrevDrawer.value))
    return
  if (isDrawerDirty.value && !(await confirmDiscard()))
    return
  let target = paginatedTerms.value[activeDrawerIndex.value + direction]
  if (!target) {
    const page = currentPage.value + direction
    navigatingDrawer.value = true
    try {
      if (!await loadTermPage(page) || currentPage.value !== page || !terms.value.length) {
        drawerError.value = termsLoadError.value || '列表已变化，请重新选择词条。'
        return
      }
      target = terms.value[direction === 1 ? 0 : terms.value.length - 1]
    }
    finally {
      navigatingDrawer.value = false
    }
  }
  if (!target)
    return
  openDrawer(target, drawerLanguage.value)
}

const { bindExcelFileInput, bindJsonFileInput, importingExcel, excelImportStage, triggerExcelImport, triggerJsonImport, importingJson, showObjectImportModal, objectImportText, objectImportLangCode, importingObjectJson, openObjectImportModal, submitObjectImport, handleJsonImport, handleExcelImport } = useTermImport({ ask: text => confirmation.value?.ask(text), resourceId, platforms, projectId, targetLanguages, availableLanguages, sourceLanguageCode, terms, can, loadTerms, BATCH_CREATE_LIMIT })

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

async function openExportModal(variant: 'json' | 'pairs' = 'json', chosen = false) {
  if (!can('term.export') || (variant === 'pairs' && (selectedCount.value === 0 || hasUnsavedChanges.value)))
    return
  if (!chosen && chooseResource(() => openExportModal(variant, true)))
    return
  const ticket = requestScope.capture()
  exportVariant.value = variant
  exportScope.value = structuredClone(getDataScope())
  try {
    const label = await checkExport(exportScope.value)
    if (!ticket.isCurrent())
      return
    exportScopeLabel.value = label
  }
  catch (e) {
    toast.error(errorMessage(e))
    return
  }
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

async function exportToExcel(chosen = false) {
  if (!can('term.export'))
    return
  if (isExportingExcel.value)
    return
  if (!chosen && chooseResource(() => exportToExcel(true)))
    return
  isExportingExcel.value = true
  try {
    const scope = getDataScope()
    toast.info(await checkExport(scope))
    const result = await downloadTermsExcel(projectId.value, {

      data: { scope },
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

const hasUnsavedChanges = computed(() => isDrawerDirty.value || changedTerms.value.length > 0 || Boolean(review.value))
const { showDiscardDialog, confirmDiscard, resolveDiscard } = useDiscardConfirmation(() => hasUnsavedChanges.value)
const operationInProgress = computed(() => navigatingDrawer.value || isSavingBatch.value || savingDrawer.value || approvingReview.value || publishingTerm.value
  || isBatchTranslating.value || Boolean(review.value) || submittingTerm.value
  || isBulkExecuting.value || isBulkPreviewing.value || importingExcel.value || importingJson.value || importingObjectJson.value
  || isBatchCreatingTerms.value || isSavingPrompt.value || publishingLocaleRelease.value || isExportingJson.value || isExportingExcel.value)
async function canLeaveWorkbench() {
  if (operationInProgress.value) {
    toast.info('操作正在进行', { description: '请等待当前操作完成后再切换项目或页面。' })
    return false
  }
  return confirmDiscard()
}
onBeforeRouteLeave(canLeaveWorkbench)
onBeforeRouteUpdate(async (to, from) => to.query.project === from.query.project || await canLeaveWorkbench())
function resetProjectState() {
  platforms.value = []
  platformDialog.value = false
  pendingResource.value = undefined
  resetProjectFilters()
  termsLoadError.value = ''
  terms.value = []
  targetLanguages.value = []
  projectPrompt.value = ''
  review.value = null
  tableEditing.reset()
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
function initialLinks() {
  const p = platforms.value.find(p => p.enabled && (!platform.value || p.id === Number(platform.value)))
  return p ? [{ platform_id: p.id, key: '', module: '' }] : []
}
function chooseResource(next: () => void) {
  if (!platforms.value.length) {
    toast.error('尚未加载端配置，请刷新重试')
    return true
  }
  resourceId.value = Number(platform.value) || (!multi.value ? platforms.value[0]?.id || 0 : 0)
  if (!resourceId.value) {
    pendingResource.value = next
    return true
  }
  return false
}
function runResource() {
  const next = pendingResource.value
  pendingResource.value = undefined
  next?.()
}
function openImport(next: () => void) {
  if (!chooseResource(next))
    next()
}
function openRelease() {
  openImport(() => {
    showLocaleReleaseDialog.value = true
  })
}
async function checkExport(scope: TermBulkScope) {
  scope.filter = { ...scope.filter, platform_id: resourceId.value }
  const { data } = await previewExport(projectId.value, scope)
  return `${resource.value?.name} · 导出 ${data.count} 条，跳过未配置 Key ${data.missing} 条`
}
async function loadPlatforms() {
  platformLoadFailed.value = false
  const ticket = requestScope.capture()
  try {
    const { data } = await listPlatforms(ticket.context)
    if (ticket.isCurrent())
      platforms.value = data
  }
  catch (e) {
    if (ticket.isCurrent()) {
      platformLoadFailed.value = true
      toast.error(errorMessage(e))
    }
  }
}
function platformNames(t: TermItem, limit?: number) {
  const ordered = t.platforms?.slice().sort((a, b) => Number(b.platform_id === t.platform_id) - Number(a.platform_id === t.platform_id))
  return ordered?.slice(0, limit).map(l => platforms.value.find(p => p.id === l.platform_id)?.name).join('、') || ''
}
function openPlatforms(t?: TermItem) {
  platformTerm.value = t
  platformDialog.value = true
}
</script>

<template>
  <PlatformConfirm ref="confirmation" />
  <div :class="{ 'compare-view': compareView }" class="workspace-page term-workspace @container flex min-w-0 flex-col gap-4">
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
            @click="openRelease"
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
                <UiDropdownMenuItem v-permission="'term.import'" class="items-start gap-2 rounded-lg px-2 py-2" :disabled="importingJson || isGlobalEditing" @click="openImport(triggerJsonImport)">
                  <Loader2 v-if="importingJson" class="mt-0.5 size-4 shrink-0 animate-spin" />
                  <Upload v-else class="mt-0.5 size-4 shrink-0 text-primary" />
                  <span class="min-w-0">
                    <span class="block text-sm font-medium">{{ importingJson ? '正在导入 JSON' : '导入多语言 JSON' }}</span>
                    <span class="mt-0.5 block text-xs text-muted-foreground">一次选择多个语言文件并合并词条</span>
                  </span>
                </UiDropdownMenuItem>
                <UiDropdownMenuItem v-permission="'term.import'" class="items-start gap-2 rounded-lg px-2 py-2" :disabled="importingObjectJson || isGlobalEditing" @click="openImport(openObjectImportModal)">
                  <Loader2 v-if="importingObjectJson" class="mt-0.5 size-4 shrink-0 animate-spin" />
                  <Copy v-else class="mt-0.5 size-4 shrink-0 text-primary" />
                  <span class="min-w-0">
                    <span class="block text-sm font-medium">粘贴对象</span>
                    <span class="mt-0.5 block text-xs text-muted-foreground">粘贴代码对象并导入指定语言</span>
                  </span>
                </UiDropdownMenuItem>
                <UiDropdownMenuItem v-permission="'term.import'" class="items-start gap-2 rounded-lg px-2 py-2" :disabled="isGlobalEditing || importingExcel" @click="openImport(triggerExcelImport)">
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
                <UiDropdownMenuItem v-permission="'term.export'" :disabled="isExportingExcel" class="items-start gap-2 rounded-lg px-2 py-2" @click="exportToExcel()">
                  <Loader2 v-if="isExportingExcel" class="mt-0.5 size-4 shrink-0 animate-spin text-muted-foreground" />
                  <Download v-else class="mt-0.5 size-4 shrink-0 text-primary" />
                  <span class="min-w-0">
                    <span class="block text-sm font-medium">导出为 Excel</span>
                    <span class="mt-0.5 block text-xs text-muted-foreground">导出筛选结果或当前选中词条</span>
                  </span>
                </UiDropdownMenuItem>
                <UiDropdownMenuItem class="items-start gap-2 rounded-lg px-2 py-2" @click="openRelease">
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

    <TermStats :summary="projectSummary" :selected="selectedStatus" :disabled="!canQuickFilterStatus" @select="toggleQuickStatusFilter" />
    <section aria-label="词条列表" :class="{ 'is-compact': compactRows }" class="workspace-panel translation-table min-w-0 overflow-clip">
      <UiButton v-if="platformLoadFailed" variant="ghost" @click="loadPlatforms">
        端配置加载失败，点击重试
      </UiButton>
      <div v-if="multi" class="flex flex-wrap items-center gap-3 px-3 pt-3 text-sm">
        <select v-model="platform" aria-label="筛选端" class="h-8 max-w-52 rounded-md border bg-background px-2" :disabled="isGlobalEditing || operationInProgress">
          <option value="">
            全部端
          </option>
          <option v-for="p in platforms" :key="p.id" :value="String(p.id)">
            {{ p.name }}{{ p.enabled ? '' : '（停用）' }}
          </option>
        </select>
        <label><input v-model="missingKey" :disabled="isGlobalEditing" type="checkbox"> 未配置 Key</label>
        <UiButton v-if="selectedCount && !isGlobalEditing" v-permission="'platform.link'" variant="outline" size="sm" @click="openPlatforms()">
          批量调整适用端
        </UiButton>
        <span v-if="platforms.find(p => p.id === Number(platform))?.enabled === false" class="text-xs text-destructive">已停用，不能新增关联或发布文件。</span>
        <span class="text-xs text-muted-foreground">译文和状态由关联端共用，删除词条将影响所有端。</span>
      </div>
      <TermFilterBar :filters="filters" :target-languages="targetLanguages" :modules="modules" />

      <div class="border-t border-border/70 bg-muted/25">
        <div class="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-3 py-1.5 text-xs text-muted-foreground">
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
            <template v-if="selectionUndo && !selectedCount && canQuickFilterStatus">
              <UiButton variant="link" size="sm" class="h-7 px-0" :disabled="operationInProgress" @click="undoSelectionReset">
                <RotateCcw class="size-3" />恢复原筛选和 {{ selectionUndo.rows.size }} 条勾选
              </UiButton>
              <UiButton variant="ghost" size="icon" class="size-6" aria-label="忽略选择恢复" @click="selectionUndo = null">
                <X class="size-3" />
              </UiButton>
            </template>
            <span v-if="hasActiveFilters" class="font-medium tabular-nums text-foreground" role="status">筛选结果 {{ totalTerms }} / {{ projectSummary.total }} 条</span>
            <span v-if="!selectedCount && !isGlobalEditing">点击译文定位语种</span>
            <span v-if="!selectedCount && can('term.edit')">勾选未发布词条可批量编辑。</span>
            <span v-if="selectedCount && !hasActiveFilters">共 {{ totalTerms }} 条词条</span>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <UiButton variant="outline" size="sm" class="h-7 gap-1.5 px-2 text-xs" :aria-pressed="compactRows" aria-label="紧凑行高" @click="compactRows = !compactRows">
              <Rows3 class="size-3.5" />{{ compactRows ? '紧凑' : '标准' }}
            </UiButton>
            <UiButton v-if="hasActiveFilters" variant="ghost" size="sm" class="h-7 px-2 text-xs" :disabled="isGlobalEditing" @click="clearAllFilters">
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

      <TermSelectionToolbar
        v-if="selectedCount" :selection="selection" :total-terms="totalTerms" :page-count="paginatedTerms.length"
        :editing="isGlobalEditing" :saving="isSavingBatch" :changed-count="changedTerms.length"
        :busy="operationInProgress || loadingTerms || Boolean(termsLoadError)" :clear-disabled="operationInProgress" :translating="isBatchTranslating"
        :active-operation="isBulkPreviewing || isBulkExecuting ? pendingBulkOperation : null"
        @edit="enterEditMode" @save="saveEditMode" @discard="discardEditMode"
        @translate="openTranslation()" @prompt="openBatchTranslateDialog" @copy="openExportModal('pairs')"
        @bulk="requestBulkAction"
      />
      <div class="relative @container border-t border-border" :class="(loadingTerms || termsLoadError || paginatedTerms.length === 0) ? 'min-h-80' : ''">
        <UiTable
          class="relative w-[var(--translation-table-width)] min-w-full table-fixed"
          tabindex="0"
          role="region"
          :aria-label="compareView ? '多语言词条对照' : '多语言词条表格，可横向滚动'"
          :inert="loadingTerms || isSavingBatch || Boolean(termsLoadError)"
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
                    :disabled="isGlobalEditing" :model-value="checkboxAllState"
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
                <UiTableHead class="min-w-[220px] border-r border-border bg-[color:color-mix(in_srgb,var(--primary)_8%,var(--muted))] py-2 xl:sticky xl:left-[var(--source-column-left)] xl:z-30 sticky-col-edge">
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
              :data-selected="isTermSelected(term)" :data-modified="changedIds.has(term.id)"
              :data-interactive="!isGlobalEditing"
              :class="{
                'bg-primary/[0.03] dark:bg-primary/[0.05]': isTermSelected(term),
                'bg-muted dark:bg-muted': recentlyCreatedTermIds.includes(String(term.id)),
              }"
              @click="openRowDetails($event, term)"
            >
              <!-- 多选列 -->
              <UiTableCell class="w-10 bg-card px-0 text-center align-top transition-colors group-hover:bg-[color:color-mix(in_oklab,var(--muted)_35%,var(--card))] xl:sticky xl:left-0 xl:z-10">
                <div class="flex h-8 items-center justify-center">
                  <UiCheckbox
                    :disabled="isGlobalEditing" :model-value="isTermSelected(term)"
                    :aria-label="`选择词条 ${term.key || term.id}`"
                    @update:model-value="toggleSelectTerm(term.id, $event)"
                  />
                </div>
              </UiTableCell>

              <!-- 操作列 -->
              <UiTableCell class="w-24 bg-card px-0 text-center align-top transition-colors group-hover:bg-[color:color-mix(in_oklab,var(--muted)_35%,var(--card))] xl:sticky xl:left-10 xl:z-10">
                <UiTooltipProvider>
                  <div class="flex h-8 items-center justify-center">
                    <span v-if="isGlobalEditing" class="text-xs font-medium text-primary">{{ changedIds.has(term.id) ? '已修改' : '' }}</span>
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
                            :disabled="operationInProgress"
                            class="size-8 text-primary/70 hover:bg-primary/10 hover:text-primary disabled:opacity-30"
                            :aria-label="`AI 翻译词条 ${term.key}`"
                            @click="openTranslation(term)"
                          >
                            <Wand2 class="w-3.5 h-3.5" />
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
                              将从全部关联端删除整个词条 <strong class="text-foreground font-mono">{{ term.key }}</strong>。此操作无法撤销。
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
                          {{ term.status === 'published' ? '不可删除已发布词条' : '无权限操作' }}
                        </UiTooltipContent>
                      </UiTooltip>
                    </template>
                  </div>
                </UiTooltipProvider>
              </UiTableCell>

              <!-- 词条基础信息列 (Optimized Layout) -->
              <UiTableCell class="border-r border-border/70 bg-card p-3 align-top transition-colors group-hover:bg-[color:color-mix(in_oklab,var(--muted)_35%,var(--card))] xl:sticky xl:left-[136px] xl:z-10" :class="[{ 'sticky-col-edge': !isSourcePinned }, { 'bg-[color:color-mix(in_oklab,var(--primary)_6%,var(--card))]': (isGlobalEditing && isTermSelected(term) && term.status !== 'published') }]">
                <div class="flex min-w-0 flex-col">
                  <button v-if="multi" type="button" class="flex max-w-full items-center gap-1 text-xs text-primary" :disabled="isGlobalEditing" :title="platformNames(term)" @click.stop="openPlatforms(term)">
                    <UiBadge variant="secondary" class="max-w-32 truncate">
                      {{ platformNames(term, 1) }}
                    </UiBadge>
                    <span v-if="(term.platforms?.length || 0) > 1">+{{ (term.platforms?.length || 0) - 1 }}</span>
                    <span v-if="!platform && term.platforms?.some(l => !l.key)" title="存在未配置 Key 的端">待补</span>
                  </button>
                  <!-- Row 1: Module & Key & Sidebar Toggle -->
                  <div class="flex h-8 min-w-0 items-center gap-1.5">
                    <template v-if="(isGlobalEditing && isTermSelected(term) && term.status !== 'published')">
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
                          :placeholder="multi ? 'Key（可后补）' : 'Key不可为空'"
                          @update:model-value="handleKeyUpdate(term)"
                        />
                      </div>
                    </template>
                    <div v-else class="flex min-w-0 flex-1 items-center gap-1">
                      <span class="truncate font-mono text-[13px] font-semibold text-foreground" :title="term.key">
                        {{ term.key || '未配置 Key' }}
                      </span>
                      <button v-if="term.key" type="button" class="copy-term-key" :aria-label="`复制 Key ${term.key}`" title="复制 Key" @click.stop="copyTermKey(term.key)">
                        <Copy class="size-3.5" />
                      </button>
                    </div>
                  </div>

                  <!-- Row 2: Subtle Description -->
                  <div class="min-w-0 h-5">
                    <template v-if="(isGlobalEditing && isTermSelected(term) && term.status !== 'published')">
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
                class="sticky-col-edge border-r border-border bg-[color:color-mix(in_srgb,var(--primary)_4%,var(--card))] p-2 align-top whitespace-normal [overflow-wrap:anywhere] transition-colors group-hover:bg-[color:color-mix(in_srgb,var(--primary)_7%,var(--muted))] xl:sticky xl:left-[var(--source-column-left)] xl:z-10"
              >
                <TermTranslationCell
                  v-model="term.translations[sourceLanguage.code]"
                  :language="sourceLanguage" :identifier="term.key || term.id" :source="true"
                  :editing="isGlobalEditing && isTermSelected(term) && term.status !== 'published'"
                  :disabled="!can('term.translate')" :diff="getTranslationPlaceholderDiff(term, sourceLanguage.code)"
                  @update:model-value="handleTranslationUpdate(term)"
                />
              </UiTableCell>

              <!-- 状态列 -->
              <UiTableCell class="term-state align-top p-3 text-center w-28" :class="{ 'bg-primary/[0.02]': (isGlobalEditing && isTermSelected(term) && term.status !== 'published') }">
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
                <TermTranslationCell
                  v-model="term.translations[lang.code]"
                  :language="lang" :identifier="term.key || term.id" :source="lang.code === sourceLanguageCode"
                  :editing="isGlobalEditing && isTermSelected(term) && term.status !== 'published'"
                  :disabled="!can('term.translate')" :diff="getTranslationPlaceholderDiff(term, lang.code)"
                  @update:model-value="handleTranslationUpdate(term)"
                />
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
          <UiButton v-else-if="hasActiveFilters" variant="outline" size="sm" :disabled="isGlobalEditing" @click="clearAllFilters">
            清除全部筛选
          </UiButton>
          <UiButton v-else-if="projectId" v-permission="'term.create'" variant="outline" size="sm" @click="showAddTermModal = true">
            <Plus class="size-4" />
            新建词条
          </UiButton>
        </UiEmpty>
      </div>

      <TermPagination :filters="filters" :total-pages="totalPages" :disabled="isGlobalEditing || loadingTerms" />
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
                    {{ multi ? '适用端与 Key' : 'Key' }}
                  </UiTableHead>
                  <UiTableHead v-if="!multi" class="min-w-[150px]">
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
                    <PlatformFields v-if="row.platforms" v-model="row.platforms" :platforms="platforms" />
                    <UiInput
                      v-else
                      v-model="row.key"
                      maxlength="255"
                      class="font-mono"
                      placeholder="必填，例如 confirm_delete"
                      :aria-label="`第 ${index + 1} 条 Key`"
                      :aria-invalid="batchRowErrors.has(row.clientId)"
                    />
                  </UiTableCell>
                  <UiTableCell v-if="!multi">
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

    <TranslationReview
      v-if="review" :terms="review.rows" :drawer="review.drawer" :languages="targetLanguages" :source="sourceLanguageCode"
      :allowed="can('term.translate')" :translate="translateSuggestion" :save="saveSuggestion"
      :diff="getTranslationPlaceholderDiff" @close="finishReview"
    />
    <TermEditorSheet
      v-model:term="activeDrawerTerm"
      :platform-name="multi && activeDrawerTerm ? platformNames(activeDrawerTerm, 1) : ''"
      :shared="activeDrawerTerm && (activeDrawerTerm.platforms?.length || 0) > 1 ? platformNames(activeDrawerTerm) : ''" :open="isDrawerOpen" :languages="targetLanguages" :source-language-code="sourceLanguageCode"
      :focus-language="drawerLanguage" :has-prev="canNavigatePrevDrawer" :has-next="canNavigateNextDrawer" :position-label="drawerPositionLabel"
      :published="isDrawerTermPublished" :dirty="isDrawerDirty" :can-review="canApproveReviewInDrawer" :can-publish="canPublishInDrawer"
      :confirming="showDiscardDialog || showDrawerSaveConfirmModal || showDrawerPublishConfirmModal" :error="drawerError" :navigating="navigatingDrawer" :saving="savingDrawer" :reviewing="approvingReview" :publishing="publishingTerm" :translating="Boolean(review?.drawer)"
      :can="can" :placeholder-diff="getTranslationPlaceholderDiff"
      @focus-language="drawerLanguage = $event" @close="closeDrawer" @prev="navigateDrawer(-1)" @next="navigateDrawer(1)" @key-update="handleKeyUpdate" @translation-update="handleTranslationUpdate"
      @translate="activeDrawerTerm && openTranslation(activeDrawerTerm)" @review="approveDrawerReview" @save="triggerDrawerSave" @reset-draft="resetDrawerDraft" @publish="triggerDrawerPublish"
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
          <UiAlertDialogTitle>保存已发布词条的修改？</UiAlertDialogTitle>
          <UiAlertDialogDescription>保存后需重新发布词条。线上语言文件保持不变，直到管理员再次发布语言文件。确认继续吗？</UiAlertDialogDescription>
        </UiAlertDialogHeader>
        <UiAlertDialogFooter>
          <UiAlertDialogCancel>取消</UiAlertDialogCancel>
          <UiAlertDialogAction class="bg-primary text-primary-foreground hover:bg-primary/90" @click="confirmDrawerSave">
            保存修改
          </UiAlertDialogAction>
        </UiAlertDialogFooter>
      </UiAlertDialogContent>
    </UiAlertDialog>

    <UiAlertDialog :open="showDrawerPublishConfirmModal" @update:open="val => showDrawerPublishConfirmModal = val">
      <UiAlertDialogContent class="z-[100]">
        <UiAlertDialogHeader>
          <UiAlertDialogTitle>确认直接发布该词条？</UiAlertDialogTitle>
          <UiAlertDialogDescription>确认将该词条标记为已发布？线上语言文件需由管理员另行发布。</UiAlertDialogDescription>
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

    <PlatformActions v-if="platformDialog" v-model="platformDialog" :term="platformTerm" :scope="platformTerm ? undefined : getBulkScope()" :project-id="projectId" :platforms="platforms" @saved="clearSelectedTerms(); loadTerms()" />
    <UiDialog :open="!!pendingResource" @update:open="!$event && (pendingResource = undefined)">
      <UiDialogContent>
        <UiDialogHeader>
          <UiDialogTitle>选择目标端</UiDialogTitle>
          <UiDialogDescription>本次语言资源操作仅针对所选端。</UiDialogDescription>
        </UiDialogHeader>
        <UiButton v-for="p in platforms" :key="p.id" variant="outline" @click="resourceId = p.id; runResource()">
          {{ p.name }}{{ p.enabled ? '' : '（停用）' }}
        </UiButton>
      </UiDialogContent>
    </UiDialog>
    <LocaleReleaseDialog
      v-if="showLocaleReleaseDialog"
      :key="projectId" v-model:publishing="publishingLocaleRelease" :platform="resource"
      :project-id="projectId" :project-code="currentProject?.code || ''" :editing="isGlobalEditing"
      @close="showLocaleReleaseDialog = false"
    />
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
            选择目标语言
          </UiButton>
        </UiDialogFooter>
      </UiDialogContent>
    </UiDialog>

    <!-- 新建词条模态框 -->
    <UiDialog v-model:open="showAddTermModal">
      <UiDialogContent class="max-h-[85dvh] overflow-y-auto sm:max-w-md">
        <UiDialogHeader>
          <UiDialogTitle>新建词条</UiDialogTitle>
          <UiDialogDescription>
            创建一个新的多语言词条。
          </UiDialogDescription>
        </UiDialogHeader>
        <div class="grid gap-4 py-4">
          <PlatformFields v-if="multi" v-model="newLinks" :platforms="platforms" />
          <template v-else>
            <div class="grid gap-2">
              <UiLabel>模块 (Module)</UiLabel>
              <UiInput v-model="newTermForm.module" placeholder="例如: common, auth" />
            </div>
            <div class="grid gap-2">
              <UiLabel>键名 (Key) *</UiLabel>
              <UiInput v-model="newTermForm.key" placeholder="例如: confirm, username_placeholder" class="font-mono" />
            </div>
          </template>
          <label v-if="sourceLanguageCode">原文<UiTextarea v-model="newTermForm.translations[sourceLanguageCode]" /></label>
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
