import type { Ref } from 'vue'
import type { useTermSelection } from './use-term-selection'
import type { TermItem } from '@/types/domain'
import { computed, nextTick, onScopeDispose, ref, watch } from 'vue'
import { DEFAULT_PAGE_SIZE } from '@/constants/pagination'

interface FilterOptions {
  totalTerms: Ref<number>
  totalPages: Ref<number>
  isTranslator: Readonly<Ref<boolean>>
  selection: ReturnType<typeof useTermSelection>
  locked: () => boolean
  busy: () => boolean
  invalidate: () => void
  reload: () => void
}

export function useTermFilters(options: FilterOptions) {
  const { totalTerms, totalPages, isTranslator } = options
  const { selectedCount, selectedTermCache, selectionMode, clearSelectedTerms } = options.selection
  const platform = ref('')
  const missingKey = ref(false)
  function getTermFilterParams() {
    return {
      platform_id: Number(platform.value) || undefined,
      missing_key: missingKey.value || undefined,
      search: searchQuery.value.trim() || undefined,
      search_in: searchQuery.value.trim() ? searchIn.value : undefined,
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

  const searchQuery = ref('')
  const searchIn = ref('all')
  const advancedOpen = ref(false)
  const filterChips = computed(() => [
    { name: '中文', field: chineseSearchQuery, label: chineseSearchQuery.value.trim() },
    { name: '英文', field: englishSearchQuery, label: englishSearchQuery.value.trim() },
    { name: '模块', field: selectedModule, label: selectedModule.value === 'all' ? '' : selectedModule.value === '__none__' ? '未分组' : selectedModule.value, reset: 'all' },
    { name: '状态', field: selectedStatus, label: statusOptions.find(opt => opt.value === selectedStatus.value)?.label, reset: 'all' },
  ].filter(item => item.label))
  const chineseSearchQuery = ref('')
  const englishSearchQuery = ref('')
  const selectedModule = ref('all')
  const selectedStatus = ref('all')
  const currentPage = ref(1)
  const pageSize = ref<number>(DEFAULT_PAGE_SIZE)

  const hasActiveFilters = computed(() => Boolean(
    platform.value || missingKey.value || searchQuery.value.trim()
    || chineseSearchQuery.value.trim()
    || englishSearchQuery.value.trim()
    || selectedModule.value !== 'all'
    || selectedStatus.value !== 'all',
  ))

  function clearAllFilters() {
    platform.value = ''
    missingKey.value = false
    searchIn.value = 'all'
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
  const canQuickFilterStatus = computed(() => !options.locked())

  function toggleQuickStatusFilter(target: 'all' | 'pending' | 'ready_review' | 'published') {
    if (!canQuickFilterStatus.value)
      return
    if (target === 'all') {
      selectedStatus.value = 'all'
      return
    }
    selectedStatus.value = selectedStatus.value === target ? 'all' : target
  }

  let termsReloadTimer: ReturnType<typeof setTimeout> | undefined
  let suppressNextPageReload = false

  function scheduleTermsReload(delay = 0, resetPage = false) {
    if (options.locked())
      return
    if (resetPage)
      acceptPage(1)
    options.invalidate()
    if (termsReloadTimer !== undefined)
      clearTimeout(termsReloadTimer)
    termsReloadTimer = setTimeout(options.reload, delay)
  }

  function acceptPage(page: number) {
    if (currentPage.value !== page) {
      suppressNextPageReload = true
      currentPage.value = page
    }
  }

  function resetProjectFilters() {
    clearTimeout(termsReloadTimer)
    selectionUndo.value = null
    clearSelectedTerms()
    // The project watcher already loads the new page.
    restoringSelection = true
    clearAllFilters()
    acceptPage(1)
    nextTick(() => {
      restoringSelection = false
    })
  }

  onScopeDispose(() => clearTimeout(termsReloadTimer))

  const filterFields = [searchQuery, chineseSearchQuery, englishSearchQuery, selectedModule, selectedStatus, searchIn]
  const selectionUndo = ref<{ page: number, size: number, filters: string[], rows: Map<string, TermItem> } | null>(null)
  let restoringSelection = false

  watch(selectedCount, (count) => {
    if (count)
      selectionUndo.value = null
  })

  function undoSelectionReset() {
    const snapshot = selectionUndo.value
    if (!snapshot || selectedCount.value || !canQuickFilterStatus.value || options.busy())
      return
    selectionUndo.value = null
    restoringSelection = true
    filterFields.forEach((field, index) => {
      field.value = snapshot.filters[index] ?? field.value
    })
    pageSize.value = snapshot.size
    currentPage.value = snapshot.page
    selectedTermCache.value = snapshot.rows
    scheduleTermsReload()
    nextTick(() => {
      restoringSelection = false
    })
  }

  watch(filterFields, (values, previous) => {
    const onlyScopeChanged = values[5] !== previous[5] && values.slice(0, 5).every((v, i) => v === previous[i])
    if (restoringSelection || (onlyScopeChanged && !values[0]?.trim()))
      return
    if (selectionMode.value === 'explicit' && selectedCount.value) {
      selectionUndo.value = { page: currentPage.value, size: pageSize.value, filters: previous, rows: new Map(selectedTermCache.value) }
    }
    clearSelectedTerms()
    scheduleTermsReload(values.slice(0, 3).some((v, i) => v !== previous[i]) ? 300 : 0, true)
  })

  watch([platform, missingKey], ([id], [old]) => {
    if (restoringSelection)
      return
    if (id !== old)
      selectedModule.value = 'all'
    selectionUndo.value = null
    clearSelectedTerms()
    scheduleTermsReload(0, true)
  })

  watch(pageSize, () => {
    if (!restoringSelection)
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

  return {
    platform,
    missingKey,
    getTermFilterParams,
    getTermListParams,
    searchQuery,
    searchIn,
    advancedOpen,
    filterChips,
    chineseSearchQuery,
    englishSearchQuery,
    selectedModule,
    selectedStatus,
    currentPage,
    pageSize,
    hasActiveFilters,
    clearAllFilters,
    clearSearchField,
    pageStart,
    paginationSummaryText,
    canQuickFilterStatus,
    toggleQuickStatusFilter,
    selectionUndo,
    undoSelectionReset,
    goToFirstPage,
    goToPreviousPage,
    goToNextPage,
    goToLastPage,
    statusOptions,
    acceptPage,
    resetProjectFilters,
  }
}
