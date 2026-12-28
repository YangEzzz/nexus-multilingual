<script setup lang="ts">
import type { useTermFilters } from '@/composables/use-term-filters'
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-vue-next'
import { PAGE_SIZES } from '@/constants/pagination'

const props = defineProps<{ filters: ReturnType<typeof useTermFilters>, totalPages: number, disabled: boolean }>()
const { currentPage, pageSize, paginationSummaryText, goToFirstPage, goToPreviousPage, goToNextPage, goToLastPage } = props.filters
</script>

<template>
  <div role="navigation" aria-label="词条分页" class="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 px-3 py-2">
    <div class="text-xs tabular-nums text-muted-foreground">
      {{ paginationSummaryText }}
    </div>

    <div class="flex flex-wrap items-center justify-end gap-2">
      <div class="flex items-center gap-2">
        <span class="text-xs text-muted-foreground">每页</span>
        <UiSelect :disabled="disabled" :model-value="String(pageSize)" @update:model-value="value => pageSize = Number(value)">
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
        <UiButton variant="outline" size="icon" class="size-8" aria-label="第一页" :disabled="disabled || currentPage === 1" @click="goToFirstPage">
          <ChevronsLeft class="size-4" />
        </UiButton>
        <UiButton variant="outline" size="icon" class="size-8" aria-label="上一页" :disabled="disabled || currentPage === 1" @click="goToPreviousPage">
          <ChevronLeft class="size-4" />
        </UiButton>
        <UiButton variant="outline" size="icon" class="size-8" aria-label="下一页" :disabled="disabled || currentPage === totalPages" @click="goToNextPage">
          <ChevronRight class="size-4" />
        </UiButton>
        <UiButton variant="outline" size="icon" class="size-8" aria-label="最后一页" :disabled="disabled || currentPage === totalPages" @click="goToLastPage">
          <ChevronsRight class="size-4" />
        </UiButton>
      </div>
    </div>
  </div>
</template>
