<script setup lang="ts">
import type { useTermFilters } from '@/composables/use-term-filters'
import type { ProjectLanguage } from '@/types/domain'
import { ChevronDown, Search, X } from 'lucide-vue-next'

const props = defineProps<{
  filters: ReturnType<typeof useTermFilters>
  targetLanguages: ProjectLanguage[]
  modules: string[]
}>()
const {
  searchQuery,
  searchIn,
  advancedOpen,
  filterChips,
  chineseSearchQuery,
  englishSearchQuery,
  selectedModule,
  selectedStatus,
  statusOptions,
  clearSearchField,
  canQuickFilterStatus,
} = props.filters
</script>

<template>
  <div role="group" aria-label="筛选词条" class="filter-bar grid grid-cols-2 gap-2 p-3 @min-[46rem]:p-4 @min-[46rem]:grid-cols-[minmax(0,1fr)_12rem_auto]">
    <div class="relative col-span-2 @min-[46rem]:col-span-1">
      <label for="term-search" class="sr-only">搜索词条</label>
      <Search class="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <UiInput
        id="term-search" v-model="searchQuery"
        aria-keyshortcuts="/" :disabled="!canQuickFilterStatus"
        :placeholder="searchIn === 'all' ? '搜索 Key、模块或译文' : searchIn === 'key' ? '搜索 Key 或模块' : '搜索指定语言的译文'"
        class="h-9 bg-background pl-9 pr-9"
      />
      <kbd v-if="!searchQuery && canQuickFilterStatus" aria-hidden="true" class="pointer-events-none absolute right-2 top-2 rounded border bg-muted px-1.5 text-xs text-muted-foreground">/</kbd>
      <UiButton v-if="searchQuery" type="button" variant="ghost" size="icon" class="absolute right-1 top-1/2 size-7 -translate-y-1/2 text-muted-foreground" :disabled="!canQuickFilterStatus" aria-label="清除搜索" @click="clearSearchField('key')">
        <X class="size-3.5" />
      </UiButton>
    </div>
    <UiSelect v-model="searchIn" :disabled="!canQuickFilterStatus">
      <UiSelectTrigger aria-label="搜索范围" class="w-full min-w-0 bg-background">
        <UiSelectValue />
      </UiSelectTrigger>
      <UiSelectContent>
        <UiSelectItem value="all">
          全部范围
        </UiSelectItem>
        <UiSelectItem value="key">
          仅 Key 和模块
        </UiSelectItem>
        <UiSelectItem v-for="lang in targetLanguages" :key="lang.code" :value="`lang:${lang.code}`">
          {{ lang.name }} · {{ lang.code }}
        </UiSelectItem>
      </UiSelectContent>
    </UiSelect>
    <UiButton :variant="advancedOpen ? 'secondary' : 'outline'" :aria-expanded="advancedOpen" aria-controls="term-advanced" @click="advancedOpen = !advancedOpen">
      高级筛选<ChevronDown class="size-4 motion-safe:transition-transform" :class="{ 'rotate-180': advancedOpen }" />
    </UiButton>
    <div v-show="advancedOpen" id="term-advanced" class="col-span-full grid min-w-0 grid-cols-2 gap-2 @min-[46rem]:grid-cols-4">
      <div class="relative">
        <label for="term-search-zh" class="sr-only">搜索中文译文</label>
        <UiInput
          id="term-search-zh"
          v-model="chineseSearchQuery" :disabled="!canQuickFilterStatus"
          placeholder="中文译文"
          class="h-9 bg-background pr-9"
        />
        <UiButton v-if="chineseSearchQuery" type="button" variant="ghost" size="icon" class="absolute right-1 top-1/2 size-7 -translate-y-1/2 text-muted-foreground" :disabled="!canQuickFilterStatus" aria-label="清除中文搜索" @click="clearSearchField('zh')">
          <X class="size-3.5" />
        </UiButton>
      </div>
      <div class="relative">
        <label for="term-search-en" class="sr-only">搜索英文译文</label>
        <UiInput
          id="term-search-en"
          v-model="englishSearchQuery" :disabled="!canQuickFilterStatus"
          placeholder="英文译文"
          class="h-9 bg-background pr-9"
        />
        <UiButton v-if="englishSearchQuery" type="button" variant="ghost" size="icon" class="absolute right-1 top-1/2 size-7 -translate-y-1/2 text-muted-foreground" :disabled="!canQuickFilterStatus" aria-label="清除英文搜索" @click="clearSearchField('en')">
          <X class="size-3.5" />
        </UiButton>
      </div>

      <UiSelect v-model="selectedModule" :disabled="!canQuickFilterStatus">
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

      <UiSelect v-model="selectedStatus" :disabled="!canQuickFilterStatus">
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
    <div v-if="filterChips.length" class="col-span-full flex flex-wrap gap-2">
      <UiButton v-for="chip in filterChips" :key="chip.name" size="sm" variant="secondary" class="h-7 max-w-full text-xs" :disabled="!canQuickFilterStatus" :aria-label="`移除${chip.name}筛选 ${chip.label}`" @click="chip.field.value = chip.reset ?? ''">
        <span class="truncate">{{ chip.name }} · {{ chip.label }}</span><X class="size-3" />
      </UiButton>
    </div>
  </div>
</template>

<style scoped>
.filter-bar :deep(:is(input, button[role='combobox']):not(:focus-visible)) {
  background: var(--muted);
  box-shadow: none;
  border-color: transparent;
}
.filter-bar :deep(:is(input, button[role='combobox']):hover:not(:disabled, :focus-visible)) {
  border-color: var(--border);
}
</style>
