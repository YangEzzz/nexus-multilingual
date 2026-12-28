import type { Ref } from 'vue'
import type { TermItem } from '@/types/domain'
import { computed, ref } from 'vue'

type TermStatusCounts = Record<TermItem['status'], number>

export function useTermSelection(terms: Ref<TermItem[]>, totalTerms: Ref<number>, filteredStatusCounts: Ref<TermStatusCounts>) {
  const selectedTermIds = computed(() => Array.from(selectedTermCache.value.keys()))
  const selectedTermCache = ref(new Map<string, TermItem>())
  const selectionMode = ref<'explicit' | 'all_filtered'>('explicit')
  const excludedTermIds = computed(() => Array.from(excludedTermCache.value.keys()))
  const excludedTermCache = ref(new Map<string, TermItem>())

  function forgetTerm(id: string) {
    selectedTermCache.value.delete(id)
    excludedTermCache.value.delete(id)
  }

  function syncSelectedTermCacheFromPage() {
    terms.value.forEach((term) => {
      const id = String(term.id)
      if (selectionMode.value === 'explicit' && selectedTermCache.value.has(id)) {
        selectedTermCache.value.set(id, term)
      }
      if (selectionMode.value === 'all_filtered' && excludedTermCache.value.has(id)) {
        excludedTermCache.value.set(id, term)
      }
    })
  }

  function isTermSelected(term: TermItem) {
    if (selectionMode.value === 'all_filtered') {
      return !excludedTermCache.value.has(term.id)
    }
    return selectedTermCache.value.has(term.id)
  }

  const editableSelectedTerms = computed(() => terms.value.filter(term => selectedTermCache.value.has(term.id) && term.status !== 'published'))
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

  const selectedOnPage = computed(() => terms.value.filter(isTermSelected).length)
  const isAllSelected = computed(() => selectedOnPage.value > 0 && selectedOnPage.value === terms.value.length)
  const isIndeterminate = computed(() => selectedOnPage.value > 0 && !isAllSelected.value)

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
    return terms.value.length > 0
      && totalTerms.value > terms.value.length
      && isAllSelected.value
      && !isAllFilteredSelected.value
  })

  function setChecked(rows: TermItem[], checked: boolean | 'indeterminate') {
    const all = selectionMode.value === 'all_filtered'
    const cache = all ? excludedTermCache.value : selectedTermCache.value
    for (const row of rows) {
      if ((checked === true) !== all)
        cache.set(row.id, row)
      else
        cache.delete(row.id)
    }
  }

  function toggleSelectTerm(id: string, checked: boolean | 'indeterminate') {
    const row = terms.value.find(term => term.id === id)
    if (row)
      setChecked([row], checked)
  }

  function handleSelectAll(checked: boolean | 'indeterminate') {
    setChecked(terms.value, checked)
  }

  function selectAllFilteredTerms() {
    clearSelectedTerms()
    selectionMode.value = 'all_filtered'
  }

  function clearSelectedTerms() {
    selectionMode.value = 'explicit'
    selectedTermCache.value.clear()
    excludedTermCache.value.clear()
  }

  return {
    forgetTerm,
    selectedTermIds,
    selectedTermCache,
    selectionMode,
    excludedTermIds,
    syncSelectedTermCacheFromPage,
    isTermSelected,
    editableSelectedTerms,
    selectedCount,
    selectedOnPage,
    selectedStatusCounts,
    selectedStatusSummary,
    checkboxAllState,
    canSelectAllFiltered,
    toggleSelectTerm,
    handleSelectAll,
    clearSelectedTerms,
    selectAllFilteredTerms,
  }
}
