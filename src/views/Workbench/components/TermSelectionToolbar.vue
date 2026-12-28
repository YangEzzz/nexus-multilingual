<script setup lang="ts">
import type { useTermSelection } from '@/composables/use-term-selection'
import { CheckCircle2, ChevronDown, Copy, Edit3, Loader2, Save, Trash2, Wand2, X } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import { toast } from 'vue-sonner'
import { usePermission } from '@/composables/use-permission'

type Operation = 'approve_review' | 'publish' | 'delete'
const props = defineProps<{
  selection: ReturnType<typeof useTermSelection>
  totalTerms: number
  pageCount: number
  changedCount: number
  editing: boolean
  saving: boolean
  translating: boolean
  busy: boolean
  clearDisabled: boolean
  activeOperation: Operation | null
}>()
const emit = defineEmits<{
  edit: []
  discard: []
  save: []
  translate: []
  prompt: []
  copy: []
  bulk: [operation: Operation]
}>()
const { can } = usePermission()
const { selectedCount, selectedStatusSummary, selectedStatusCounts, selectionMode, editableSelectedTerms, excludedTermIds, canSelectAllFiltered, clearSelectedTerms, selectedOnPage } = props.selection
const selectionCollapsed = ref(false)
const canEnterEditMode = computed(() => selectionMode.value === 'explicit' && editableSelectedTerms.value.length > 0
  && !props.busy)
const editModeHint = computed(() => {
  if (selectedCount.value === 0)
    return '勾选未发布词条可批量编辑。'
  if (selectionMode.value === 'all_filtered')
    return '表格编辑不支持跨页全选，请取消全选后逐页勾选。'
  if (editableSelectedTerms.value.length === 0)
    return '请勾选本页未发布词条。已发布词条请在详情中修改。'
  const otherPages = selectedCount.value - selectedOnPage.value
  const published = selectedCount.value - otherPages - editableSelectedTerms.value.length
  return [published ? `跳过本页已发布的 ${published} 条` : '', otherPages ? `其他页勾选的 ${otherPages} 条不参与本页编辑` : ''].filter(Boolean).join('，')
})

const publishableSelectedCount = computed(() => selectedStatusCounts.value.review)
const reviewableSelectedCount = computed(() => selectedStatusCounts.value.draft + selectedStatusCounts.value.pending)
const deletableSelectedCount = computed(() => selectedCount.value - selectedStatusCounts.value.published)

function selectAllFilteredTerms() {
  props.selection.selectAllFilteredTerms()
  toast.success('已选择全部筛选结果', {
    description: `共 ${selectedCount.value} 条词条。`,
  })
}
</script>

<template>
  <div class="selection-anchor">
    <div class="selection-bubble" role="region" aria-label="已选词条操作">
      <div v-if="editing" class="selection-controls flex-wrap">
        <span class="mr-auto text-sm font-medium" role="status">编辑本页 · 已修改 {{ changedCount }} 条</span>
        <UiButton variant="outline" size="sm" :disabled="saving" @click="emit('discard')">
          {{ changedCount ? '放弃修改' : '退出编辑' }}
        </UiButton>
        <UiButton v-permission="'term.edit'" size="sm" :disabled="saving || !changedCount" @click="emit('save')">
          <Loader2 v-if="saving" class="size-4 animate-spin" /><Save v-else class="size-4" />
          {{ saving ? '保存中…' : `保存 ${changedCount} 条修改` }}
        </UiButton>
      </div>
      <div v-else class="selection-controls">
        <UiTooltipProvider>
          <UiTooltip>
            <UiTooltipTrigger as-child>
              <UiButton
                variant="outline"
                size="icon"
                class="size-8 rounded-full" :disabled="clearDisabled"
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
          <span v-if="selectedStatusSummary && !selectionCollapsed" class="ml-2 hidden text-xs text-muted-foreground @min-[76rem]:inline">{{ selectedStatusSummary }}</span>
        </section>

        <UiButton variant="ghost" size="icon" class="size-8 shrink-0 rounded-full" :aria-expanded="!selectionCollapsed" :aria-label="selectionCollapsed ? '展开批量操作' : '收起批量操作'" @click="selectionCollapsed = !selectionCollapsed">
          <ChevronDown class="size-4" :class="{ 'rotate-180': !selectionCollapsed }" />
        </UiButton>
        <div v-show="!selectionCollapsed" class="selection-actions">
          <UiButton v-permission="'term.edit'" variant="outline" size="sm" :disabled="!canEnterEditMode" :aria-describedby="editModeHint ? 'table-edit-hint' : undefined" @click="emit('edit')">
            <Edit3 class="size-4" />表格编辑<span v-if="canEnterEditMode"> · {{ editableSelectedTerms.length }} 条</span>
          </UiButton>
          <!-- Split Batch Translate Button: Developer cannot self-translate -->
          <div v-permission="'term.translate'" class="inline-flex items-center rounded-md shadow-xs">
            <UiButton v-permission="'term.translate'" variant="default" size="sm" :disabled="busy" class="rounded-r-none" @click="emit('translate')">
              <Loader2 v-if="translating" class="size-4 animate-spin" />
              <Wand2 v-else class="size-4" />
              AI 批量翻译
            </UiButton>
            <UiTooltipProvider>
              <UiTooltip>
                <UiTooltipTrigger as-child>
                  <UiButton v-permission="'term.translate'" variant="default" size="sm" :disabled="busy" class="rounded-l-none border-l border-primary-foreground/20 px-1.5" aria-label="自定义提示词批量翻译" @click="emit('prompt')">
                    <ChevronDown class="size-4" />
                  </UiButton>
                </UiTooltipTrigger>
                <UiTooltipContent>自定义提示词批量翻译</UiTooltipContent>
              </UiTooltip>
            </UiTooltipProvider>
          </div>

          <UiButton
            v-permission="'term.review'"
            variant="outline"
            size="sm"
            :disabled="busy || reviewableSelectedCount === 0"
            class="border-border text-foreground hover:bg-muted dark:hover:bg-muted disabled:opacity-50 disabled:cursor-not-allowed"
            @click="emit('bulk', 'approve_review')"
          >
            <Loader2 v-if="activeOperation === 'approve_review'" class="size-4 animate-spin" />
            <CheckCircle2 v-else class="size-4" />
            批量校对通过 {{ reviewableSelectedCount > 0 ? `(${reviewableSelectedCount})` : '' }}
          </UiButton>

          <UiButton
            v-permission="'term.publish'"
            variant="outline"
            size="sm"
            :disabled="busy || publishableSelectedCount === 0"
            class="action-tone-success disabled:cursor-not-allowed"
            @click="emit('bulk', 'publish')"
          >
            <Loader2 v-if="activeOperation === 'publish'" class="size-4 animate-spin" />
            <CheckCircle2 v-else class="size-4" />
            批量发布 {{ publishableSelectedCount > 0 ? `(${publishableSelectedCount})` : '' }}
          </UiButton>

          <UiDropdownMenu v-if="can('term.export') || can('term.delete')">
            <UiDropdownMenuTrigger as-child>
              <UiButton size="sm" variant="outline" aria-label="更多批量操作">
                更多<ChevronDown class="size-4" />
              </UiButton>
            </UiDropdownMenuTrigger>
            <UiDropdownMenuContent align="end">
              <UiDropdownMenuItem v-permission="'term.export'" :disabled="busy" @select="emit('copy')">
                <Copy class="size-4" />复制键值对
              </UiDropdownMenuItem>
              <UiDropdownMenuItem v-permission="'term.delete'" class="text-destructive" :disabled="busy || deletableSelectedCount === 0" @select="emit('bulk', 'delete')">
                <Trash2 class="size-4" />批量删除
              </UiDropdownMenuItem>
            </UiDropdownMenuContent>
          </UiDropdownMenu>
        </div>
      </div>
      <div v-if="!editing && !selectionCollapsed">
        <p v-if="can('term.edit') && editModeHint" id="table-edit-hint" class="px-3 pb-2 text-center text-xs text-muted-foreground" role="status">
          {{ editModeHint }}
        </p>
        <div
          v-if="canSelectAllFiltered"
          class="flex flex-wrap items-center justify-center gap-2 border-t border-primary/15 bg-primary/[0.04] px-3 py-2 text-sm text-muted-foreground"
        >
          <span>已选择当前页 {{ pageCount }} 条。</span>
          <UiButton variant="link" size="sm" class="h-8 px-2" :disabled="busy" @click="selectAllFilteredTerms">
            选择符合当前筛选条件的全部 {{ totalTerms }} 条
          </UiButton>
        </div>
        <div
          v-else-if="selectionMode === 'all_filtered'"
          class="flex flex-wrap items-center justify-center gap-2 border-t border-primary/15 bg-primary/[0.04] px-3 py-2 text-sm text-muted-foreground"
        >
          <span>
            已选择符合当前筛选条件的全部 {{ selectedCount }} 条
            <template v-if="excludedTermIds.length > 0">（已排除 {{ excludedTermIds.length }} 条）</template>。更改筛选将取消全选。
          </span>
          <UiButton variant="link" size="sm" class="h-8 px-2" :disabled="clearDisabled" @click="clearSelectedTerms">
            取消跨页全选
          </UiButton>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.selection-anchor {
  position: sticky;
  top: 0;
  z-index: 35;
  background: var(--card);
}
.selection-bubble {
  background: color-mix(in srgb, var(--primary) 6%, var(--card));
  border-block: 1px solid color-mix(in srgb, var(--primary) 22%, var(--border));
}
.selection-controls,
.selection-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.selection-controls {
  padding: 8px 12px;
}
.selection-actions {
  min-width: 0;
  flex-wrap: wrap;
  margin-left: auto;
  padding: 0;
}
.selection-actions > * {
  flex-shrink: 0;
}
@container (max-width: 52rem) {
  .selection-controls {
    flex-wrap: wrap;
  }
  .selection-actions {
    flex-basis: 100%;
  }
  .selection-controls > button:last-of-type {
    margin-left: auto;
  }
}
@media (max-width: 767px) {
  .selection-anchor {
    top: 54px;
  }
}
</style>
