<script setup lang="ts">
import type { AvailableLanguage } from '@/lib/available-languages'
import { Copy, Languages, Loader2, Pencil, Plus, RefreshCcw, Search, Trash2 } from 'lucide-vue-next'
import { computed, onMounted, ref } from 'vue'
import { toast } from 'vue-sonner'
import { createLanguage, deleteLanguage as requestDeleteLanguage, updateLanguage } from '@/api/languages'

import { usePermission } from '@/composables/use-permission'
import { fetchAvailableLanguages } from '@/lib/available-languages'
import { copyText } from '@/lib/clipboard'
import { errorMessage } from '@/lib/errors'

defineOptions({ name: 'AvailableLanguages' })

const { can } = usePermission()
const canManage = computed(() => can('language.manage'))

const languages = ref<AvailableLanguage[]>([])
const query = ref('')
const usage = ref('all')
const order = ref('default')
const used = computed(() => languages.value.filter(lang => lang.usage_count > 0).length)
const groups = computed(() => [
  { id: 'all', title: '全部语言', count: languages.value.length },
  { id: 'used', title: '已使用', count: used.value },
  { id: 'unused', title: '未使用', count: languages.value.length - used.value },
])
const visibleLanguages = computed(() => {
  const term = query.value.trim().toLowerCase()
  const result = languages.value.filter(lang =>
    (usage.value === 'all' || (lang.usage_count > 0) === (usage.value === 'used'))
    && [lang.name, lang.code].some(value => value.toLowerCase().includes(term)),
  )
  if (order.value === 'usage')
    return result.sort((a, b) => b.usage_count - a.usage_count)
  if (order.value === 'code')
    return result.sort((a, b) => a.code.localeCompare(b.code))
  return result
})

async function copyCode(code: string) {
  try {
    await copyText(code)
    toast.success(`已复制 ${code}`)
  }
  catch {
    toast.error('请手动复制语言代码')
  }
}
const loading = ref(false)
const loadError = ref('')
const showFormDialog = ref(false)
const editingLanguage = ref<AvailableLanguage | null>(null)
const submitting = ref(false)
const formError = ref('')
const formData = ref({ code: '', name: '', sort_order: 0 })

const showDeleteDialog = ref(false)
const deletingLanguage = ref<AvailableLanguage | null>(null)
const deleting = ref(false)
const deleteError = ref('')

const loadLanguages = async () => {
  loading.value = true
  loadError.value = ''
  try {
    languages.value = await fetchAvailableLanguages()
  }
  catch (error: unknown) {
    loadError.value = errorMessage(error) || '无法获取可选语言'
  }
  finally {
    loading.value = false
  }
}

const openCreateDialog = () => {
  if (!canManage.value)
    return
  editingLanguage.value = null
  formData.value = { code: '', name: '', sort_order: (languages.value.length + 1) * 10 }
  formError.value = ''
  showFormDialog.value = true
}

const openEditDialog = (language: AvailableLanguage) => {
  if (!canManage.value)
    return
  editingLanguage.value = language
  formData.value = {
    code: language.code,
    name: language.name,
    sort_order: language.sort_order,
  }
  formError.value = ''
  showFormDialog.value = true
}

const validateForm = () => {
  formData.value.code = formData.value.code.trim().toLowerCase()
  formData.value.name = formData.value.name.trim()
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(formData.value.code) || formData.value.code.length > 20) {
    formError.value = '语言代码必须以字母开头，只能包含小写字母、数字和连字符，且不超过 20 个字符。'
    return false
  }
  if (!formData.value.name || Array.from(formData.value.name).length > 100) {
    formError.value = '语言名称不能为空且不能超过 100 个字符。'
    return false
  }
  formError.value = ''
  return true
}

const saveLanguage = async () => {
  if (!canManage.value || submitting.value || !validateForm())
    return
  submitting.value = true
  try {
    if (editingLanguage.value)
      await updateLanguage(editingLanguage.value.id, { data: formData.value })
    else
      await createLanguage({ data: formData.value })
    toast.success(editingLanguage.value ? '可选语言已更新' : '可选语言已创建')
    showFormDialog.value = false
    await loadLanguages()
  }
  catch (error: unknown) {
    formError.value = errorMessage(error) || '保存失败，请检查后重试。'
  }
  finally {
    submitting.value = false
  }
}

const requestDelete = (language: AvailableLanguage) => {
  if (!canManage.value || language.usage_count > 0)
    return
  deletingLanguage.value = language
  deleteError.value = ''
  showDeleteDialog.value = true
}

const deleteLanguage = async () => {
  if (!canManage.value)
    return
  if (!deletingLanguage.value || deleting.value)
    return
  deleting.value = true
  deleteError.value = ''
  try {
    await requestDeleteLanguage(deletingLanguage.value.id)
    toast.success('可选语言已删除')
    showDeleteDialog.value = false
    await loadLanguages()
  }
  catch (error: unknown) {
    deleteError.value = errorMessage(error) || '删除失败，请检查后重试。'
  }
  finally {
    deleting.value = false
  }
}

onMounted(() => {
  document.title = '可选语言 — Nexus Multilingual'
  loadLanguages()
})
</script>

<template>
  <div class="workspace-page min-h-0 space-y-6">
    <header class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 class="text-2xl font-semibold tracking-tight text-foreground">
          可选语言
        </h1>
        <p class="mt-1 text-sm text-muted-foreground">
          管理项目可选的语言。已使用的语言可修改名称，不能修改代码或删除。
        </p>
      </div>

      <UiTooltip>
        <UiTooltipTrigger as-child>
          <span>
            <UiButton v-permission="'language.manage'" :disabled="!canManage" @click="openCreateDialog">
              <Plus class="mr-2 size-4" />
              新增语言
            </UiButton>
          </span>
        </UiTooltipTrigger>
        <UiTooltipContent v-if="!canManage">
          仅管理员可以管理可选语言
        </UiTooltipContent>
      </UiTooltip>
    </header>

    <section class="language-panel workspace-panel overflow-hidden" aria-label="语言库">
      <div class="flex flex-wrap items-center justify-between gap-3 border-b p-4">
        <div class="flex flex-wrap gap-1" role="group" aria-label="使用情况筛选">
          <button v-for="group in groups" :key="group.id" :aria-pressed="group.id === usage" class="rounded-lg px-3 py-2 text-sm transition-colors" :class="group.id === usage ? 'bg-accent font-medium text-accent-foreground' : 'text-muted-foreground hover:bg-muted'" @click="usage = group.id">
            {{ group.title }} <span class="ml-1 text-xs tabular-nums">{{ loading || loadError ? '—' : group.count }}</span>
          </button>
        </div>
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <div class="relative min-w-0 flex-1">
            <Search class="absolute left-3 top-2.5 size-4 text-muted-foreground" />
            <UiInput v-model="query" type="search" aria-label="搜索语言" placeholder="搜索名称或代码" class="h-9 min-w-36 border-0 bg-muted pl-9 shadow-none" />
          </div>
          <select v-model="order" class="h-9 rounded-lg bg-muted px-2 text-sm" aria-label="语言排序">
            <option value="default">
              默认顺序
            </option>
            <option value="usage">
              使用最多
            </option>
            <option value="code">
              代码升序
            </option>
          </select>
          <UiButton variant="ghost" size="icon" aria-label="刷新可选语言" :disabled="loading" @click="loadLanguages">
            <RefreshCcw class="size-4" :class="loading && 'animate-spin'" />
          </UiButton>
        </div>
      </div>
      <div v-if="loading" class="flex min-h-64 items-center justify-center text-muted-foreground" role="status" aria-live="polite">
        <Loader2 class="mr-2 size-5 animate-spin" />
        正在加载可选语言
      </div>

      <div v-else-if="loadError" class="flex min-h-64 flex-col items-center justify-center gap-3 p-6 text-center" role="alert">
        <p class="text-sm text-destructive">
          {{ loadError }}
        </p>
        <UiButton variant="outline" size="sm" @click="loadLanguages">
          重新加载
        </UiButton>
      </div>

      <div v-else-if="languages.length === 0" class="flex min-h-64 flex-col items-center justify-center gap-3 p-6 text-center">
        <div class="flex size-12 items-center justify-center rounded-xl border border-dashed bg-muted/30">
          <Languages class="size-5 text-muted-foreground" />
        </div>
        <div>
          <p class="text-sm font-medium text-foreground">
            还没有可选语言
          </p>
          <p class="mt-1 text-xs text-muted-foreground">
            新增后即可在创建和编辑项目时选择。
          </p>
        </div>
        <UiButton v-permission="'language.manage'" variant="outline" size="sm" @click="openCreateDialog">
          新增第一种语言
        </UiButton>
      </div>

      <div v-else-if="!visibleLanguages.length" class="grid min-h-52 place-content-center gap-3 text-center text-sm" role="status">
        没有匹配的语言
        <UiButton variant="outline" size="sm" @click="query = ''; usage = 'all'">
          重置筛选
        </UiButton>
      </div>
      <div v-else class="overflow-x-auto">
        <UiTable>
          <UiTableHeader>
            <UiTableRow>
              <UiTableHead class="w-20">
                顺序
              </UiTableHead>
              <UiTableHead class="min-w-44">
                语言名称
              </UiTableHead>
              <UiTableHead class="min-w-40">
                语言代码
              </UiTableHead>
              <UiTableHead class="min-w-32">
                使用情况
              </UiTableHead>
              <UiTableHead class="w-28 text-right">
                操作
              </UiTableHead>
            </UiTableRow>
          </UiTableHeader>
          <UiTableBody>
            <UiTableRow v-for="language in visibleLanguages" :key="language.id">
              <UiTableCell class="tabular-nums text-muted-foreground">
                {{ language.sort_order }}
              </UiTableCell>
              <UiTableCell class="font-medium">
                <div class="flex items-center gap-3">
                  <span data-tone="info" class="detail-icon flex size-8 items-center justify-center rounded-lg font-mono text-xs uppercase">{{ language.code.slice(0, 2) }}</span>{{ language.name }}
                </div>
              </UiTableCell>
              <UiTableCell>
                <button class="inline-flex items-center gap-2 rounded-md bg-muted px-2 py-1 text-xs hover:text-primary" :aria-label="`复制语言代码 ${language.code}`" @click="copyCode(language.code)">
                  <code>{{ language.code }}</code><Copy class="size-3" />
                </button>
              </UiTableCell>
              <UiTableCell>
                <span v-if="language.usage_count > 0" class="rounded-full bg-accent px-2.5 py-1 text-xs font-medium text-accent-foreground">{{ language.usage_count }} 个项目</span>
                <span v-else class="text-sm text-muted-foreground">未使用</span>
              </UiTableCell>
              <UiTableCell>
                <div class="flex justify-end gap-1">
                  <UiTooltip>
                    <UiTooltipTrigger as-child>
                      <span>
                        <UiButton
                          v-permission="'language.manage'"
                          variant="ghost"
                          size="icon"
                          :aria-label="`编辑${language.name}`"
                          :disabled="!canManage"
                          @click="openEditDialog(language)"
                        >
                          <Pencil class="size-4" />
                        </UiButton>
                      </span>
                    </UiTooltipTrigger>
                    <UiTooltipContent v-if="!canManage">
                      仅管理员可以编辑
                    </UiTooltipContent>
                  </UiTooltip>
                  <UiTooltip>
                    <UiTooltipTrigger as-child>
                      <span>
                        <UiButton
                          v-permission="'language.manage'"
                          variant="ghost"
                          size="icon"
                          class="text-muted-foreground hover:text-destructive"
                          :aria-label="`删除${language.name}`"
                          :disabled="!canManage || language.usage_count > 0"
                          @click="requestDelete(language)"
                        >
                          <Trash2 class="size-4" />
                        </UiButton>
                      </span>
                    </UiTooltipTrigger>
                    <UiTooltipContent v-if="language.usage_count > 0">
                      已有项目使用，不能删除
                    </UiTooltipContent>
                    <UiTooltipContent v-else-if="!canManage">
                      仅管理员可以删除
                    </UiTooltipContent>
                  </UiTooltip>
                </div>
              </UiTableCell>
            </UiTableRow>
          </UiTableBody>
        </UiTable>
        <p class="border-t px-5 py-3 text-xs text-muted-foreground" role="status">
          显示 {{ visibleLanguages.length }} / {{ languages.length }} 种语言
        </p>
      </div>
    </section>

    <UiDialog v-model:open="showFormDialog">
      <UiDialogContent class="sm:max-w-md">
        <form v-permission="'language.manage'" novalidate @submit.prevent="saveLanguage">
          <UiDialogHeader>
            <UiDialogTitle>{{ editingLanguage ? '编辑可选语言' : '新增可选语言' }}</UiDialogTitle>
            <UiDialogDescription>语言代码将用于 Excel 表头、JSON 文件名和翻译数据标识。</UiDialogDescription>
          </UiDialogHeader>

          <div class="grid gap-4 py-5">
            <div class="grid gap-2">
              <UiLabel for="language-name">
                语言名称
              </UiLabel>
              <UiInput id="language-name" v-model="formData.name" maxlength="100" placeholder="例如：阿拉伯语" :aria-invalid="Boolean(formError)" />
            </div>
            <div class="grid gap-2">
              <UiLabel for="language-code">
                语言代码
              </UiLabel>
              <UiInput
                id="language-code"
                v-model="formData.code"
                maxlength="20"
                class="font-mono"
                placeholder="例如：ar"
                :aria-invalid="Boolean(formError)"
                :disabled="Boolean(editingLanguage?.usage_count)"
              />
              <p class="text-xs text-muted-foreground">
                {{ editingLanguage?.usage_count ? '该语言已被项目使用，代码不可修改。' : '使用小写字母、数字和连字符。' }}
              </p>
            </div>
            <div class="grid gap-2">
              <UiLabel for="language-sort-order">
                显示顺序
              </UiLabel>
              <UiInput id="language-sort-order" v-model.number="formData.sort_order" type="number" min="0" step="10" />
            </div>
            <p v-if="formError" role="alert" class="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              {{ formError }}
            </p>
          </div>

          <UiDialogFooter>
            <UiButton type="button" variant="outline" :disabled="submitting" @click="showFormDialog = false">
              取消
            </UiButton>
            <UiButton type="submit" :disabled="submitting">
              <Loader2 v-if="submitting" class="mr-2 size-4 animate-spin" />
              {{ submitting ? '正在保存' : '保存语言' }}
            </UiButton>
          </UiDialogFooter>
        </form>
      </UiDialogContent>
    </UiDialog>

    <UiAlertDialog v-model:open="showDeleteDialog">
      <UiAlertDialogContent>
        <UiAlertDialogHeader>
          <UiAlertDialogTitle>删除可选语言？</UiAlertDialogTitle>
          <UiAlertDialogDescription>
            将永久删除“{{ deletingLanguage?.name }}（{{ deletingLanguage?.code }}）”。删除后，新项目将无法再选择它。
          </UiAlertDialogDescription>
        </UiAlertDialogHeader>
        <p v-if="deleteError" role="alert" class="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {{ deleteError }}
        </p>
        <UiAlertDialogFooter>
          <UiAlertDialogCancel :disabled="deleting">
            取消
          </UiAlertDialogCancel>
          <UiButton v-permission="'language.manage'" class="bg-destructive text-destructive-foreground hover:bg-destructive/90" :disabled="deleting" @click="deleteLanguage">
            <Loader2 v-if="deleting" class="mr-2 size-4 animate-spin" />
            {{ deleting ? '正在删除' : '永久删除' }}
          </UiButton>
        </UiAlertDialogFooter>
      </UiAlertDialogContent>
    </UiAlertDialog>
  </div>
</template>

<style scoped>
.language-panel {
  container-type: inline-size;
  border-radius: 14px;
}
.language-panel :deep(td) {
  padding-block: 12px;
}
.language-panel :deep(td:first-child),
.language-panel :deep(th:first-child) {
  padding-left: 20px;
}
.language-panel :deep(td:last-child),
.language-panel :deep(th:last-child) {
  padding-right: 20px;
}
@container (max-width: 42rem) {
  .language-panel :deep(thead) {
    display: none;
  }
  .language-panel :deep(tr) {
    display: grid;
    grid-template-columns: auto 1fr auto;
    align-items: center;
    padding: 10px;
  }
  .language-panel :deep(tr td) {
    padding: 4px;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .language-panel :deep(td:nth-child(2)) {
    grid-area: 1 / 1 / 2 / 3;
  }
  .language-panel :deep(td:nth-child(5)) {
    grid-area: 1 / 3;
  }
  .language-panel :deep(td:first-child)::before {
    content: '顺序 ';
  }
}
</style>
