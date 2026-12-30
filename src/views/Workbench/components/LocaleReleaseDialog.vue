<script setup lang="ts">
import type { Platform } from '@/types/domain'
import { Copy, Loader2 } from 'lucide-vue-next'

import { computed, onMounted, ref } from 'vue'
import { toast } from 'vue-sonner'
import { getLocaleRelease, getPublicLocaleUrl, publishLocaleRelease as requestPublishLocaleRelease } from '@/api/locales'
import { listTerms } from '@/api/terms'
import { usePermission } from '@/composables/use-permission'
import { copyText } from '@/lib/clipboard'
import { errorMessage } from '@/lib/errors'

interface LocaleRelease {
  id: number
  version: number
  created_at: string
  files: Array<{ language_code: string }>
}

const props = defineProps<{ platform?: Platform, projectId: string, projectCode: string, editing: boolean }>()
const emit = defineEmits<{ close: [] }>()
const publishing = defineModel<boolean>('publishing', { required: true })
const { can } = usePermission()
const open = ref(true)
const canPublish = computed(() => can('locale.publish') && props.platform?.enabled && !publishing.value && !localeReleaseLoading.value && !localeReleaseError.value && props.projectId && !props.editing)

function handleOpen(value: boolean) {
  if (value || publishing.value)
    return
  open.value = false
  emit('close')
}

const showLocalePublishConfirm = ref(false)
const localeRelease = ref<LocaleRelease | null>(null)
const localeReleaseLoading = ref(false)
const missing = ref(0)
const localeReleaseError = ref('')

onMounted(loadRelease)

async function loadRelease() {
  localeReleaseLoading.value = true
  localeReleaseError.value = ''
  localeRelease.value = null
  try {
    const [response, blank] = await Promise.all([
      getLocaleRelease<LocaleRelease | null>(props.projectId, { params: { platform_id: props.platform?.id } }),
      listTerms<{ total: number }>(props.projectId, { params: { platform_id: props.platform?.id, missing_key: true, page_size: 1 } }),
    ])
    missing.value = blank.data.total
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
  return getPublicLocaleUrl(props.projectCode, languageCode) + (props.platform && !props.platform.is_default ? `?platform_id=${props.platform.id}` : '')
}

async function copyLocaleUrl(languageCode: string) {
  try {
    await copyText(localePublicUrl(languageCode))
    toast.success('链接已复制')
  }
  catch {
    toast.error('复制失败，请手动复制链接')
  }
}

async function publishLocaleRelease() {
  if (!canPublish.value)
    return
  showLocalePublishConfirm.value = false
  publishing.value = true
  localeReleaseError.value = ''
  try {
    const response = await requestPublishLocaleRelease<LocaleRelease>(props.projectId, { params: { platform_id: props.platform?.id } })
    localeRelease.value = response.data
    toast.success('语言文件已发布', { description: `当前版本 v${response.data.version}` })
  }
  catch (error: unknown) {
    localeReleaseError.value = errorMessage(error) || '发布失败，线上版本未改变'
    toast.error('语言文件发布失败')
  }
  finally {
    publishing.value = false
  }
}
</script>

<template>
  <UiDialog :open="open" @update:open="handleOpen">
    <UiDialogContent :show-close-button="!publishing" class="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
      <UiDialogHeader>
        <UiDialogTitle>线上语言文件</UiDialogTitle>
        <UiDialogDescription>{{ platform?.name }} · 只有点击发布后，公开链接中的 JSON 才会更新。未配置 Key 将跳过，已移除的 Key 将清理。</UiDialogDescription>
      </UiDialogHeader>
      <div v-if="localeReleaseLoading" role="status" class="flex min-h-24 items-center gap-2 text-sm text-muted-foreground">
        <Loader2 class="size-4 animate-spin" /> 正在读取线上版本…
      </div>
      <div v-else class="space-y-3">
        <p v-if="localeReleaseError" role="alert" class="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          {{ localeReleaseError }}
          <UiButton variant="link" size="sm" :disabled="publishing" @click="loadRelease">
            重新读取
          </UiButton>
        </p>
        <p v-if="missing" class="text-sm text-muted-foreground">
          将跳过 {{ missing }} 条未配置 Key 的词条。
        </p>
        <p v-if="localeRelease" class="text-sm text-muted-foreground">
          当前版本 <strong class="font-mono text-foreground">v{{ localeRelease.version }}</strong> · {{ new Date(localeRelease.created_at).toLocaleString('zh-CN') }}
        </p>
        <p v-else-if="!localeReleaseError" class="text-sm text-muted-foreground">
          尚未发布。首次发布后会生成公开链接。
        </p>
        <div v-if="localeRelease && projectCode" class="max-h-64 space-y-2 overflow-y-auto">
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
        <UiButton :disabled="!canPublish" @click="showLocalePublishConfirm = true">
          <Loader2 v-if="publishing" class="size-4 animate-spin" />
          {{ publishing ? '发布中…' : '发布语言文件' }}
        </UiButton>
      </UiDialogFooter>
    </UiDialogContent>
  </UiDialog>

  <UiAlertDialog :open="showLocalePublishConfirm" @update:open="val => showLocalePublishConfirm = val">
    <UiAlertDialogContent>
      <UiAlertDialogHeader>
        <UiAlertDialogTitle>发布 {{ platform?.name }} 的语言文件？</UiAlertDialogTitle>
        <UiAlertDialogDescription>当前已发布词条将合并进新的 JSON 文件，公开链接会切换到新版本。未发布的修改保留原值，已移除或改名的旧 Key 将清理。</UiAlertDialogDescription>
      </UiAlertDialogHeader>
      <UiAlertDialogFooter>
        <UiAlertDialogCancel>取消</UiAlertDialogCancel>
        <UiAlertDialogAction v-permission="'locale.publish'" @click="publishLocaleRelease">
          {{ publishing ? '发布中…' : '发布语言文件' }}
        </UiAlertDialogAction>
      </UiAlertDialogFooter>
    </UiAlertDialogContent>
  </UiAlertDialog>
</template>
