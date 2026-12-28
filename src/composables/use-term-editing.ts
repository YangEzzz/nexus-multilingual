import type { Ref } from 'vue'
import type { TermItem } from '@/types/domain'
import { computed, shallowRef } from 'vue'
import { captureTermDraft, restoreTermDraft } from '@/lib/term-draft'
import { batchTermUpdatePayload, termUpdatePayload } from '@/lib/terms'

type BatchRow = ReturnType<typeof batchTermUpdatePayload>

export function useTermEditing(terms: Ref<TermItem[]>) {
  const draft = shallowRef<ReturnType<typeof restoreTermDraft>>()
  const saving = shallowRef(false)
  const isGlobalEditing = computed(() => Boolean(draft.value))
  const isSavingBatch = computed(() => saving.value)
  const changedTerms = computed(() => {
    const snapshot = draft.value
    if (!snapshot)
      return []
    return terms.value.filter((term) => {
      const before = snapshot.selected.get(term.id)
      return before && before.status !== 'published'
        && JSON.stringify(termUpdatePayload(before)) !== JSON.stringify(termUpdatePayload(term))
    })
  })
  const changedIds = computed(() => new Set(changedTerms.value.map(term => term.id)))

  function begin(selected: Map<string, TermItem>) {
    if (!draft.value)
      draft.value = restoreTermDraft(captureTermDraft(terms.value, selected))
  }

  function reset() {
    draft.value = undefined
    saving.value = false
  }

  async function discard(confirm: () => Promise<boolean>) {
    const snapshot = draft.value
    if (!snapshot || saving.value)
      return
    if (changedTerms.value.length && !(await confirm()))
      return
    if (draft.value !== snapshot || saving.value)
      return
    terms.value = snapshot.terms
    reset()
    return snapshot.selected
  }

  async function persist(submit: (rows: BatchRow[]) => Promise<unknown>) {
    const snapshot = draft.value
    if (!snapshot || saving.value || !changedTerms.value.length)
      return 0
    saving.value = true
    try {
      const rows = changedTerms.value.map(batchTermUpdatePayload)
      await submit(rows)
      if (draft.value !== snapshot)
        return 0
      reset()
      return rows.length
    }
    catch (error) {
      if (draft.value !== snapshot)
        return 0
      throw error
    }
    finally {
      if (draft.value === snapshot)
        saving.value = false
    }
  }

  return { isGlobalEditing, isSavingBatch, changedTerms, changedIds, begin, discard, persist, reset }
}
