<script setup lang="ts">
import type { Platform, Project } from '@/types/domain'
import { onMounted, ref } from 'vue'
import { toast } from 'vue-sonner'
import { listPlatforms, savePlatform } from '@/api/platforms'
import PlatformConfirm from '@/components/PlatformConfirm.vue'
import { usePermission } from '@/composables/use-permission'
import { errorMessage } from '@/lib/errors'

const props = defineProps<{ project: Project }>()
const emit = defineEmits<{ close: [] }>()
const confirmation = ref<InstanceType<typeof PlatformConfirm>>()
const { can } = usePermission()
const rows = ref<Platform[]>([])
const draft = ref<Partial<Platform>>()
const busy = ref(false)
const error = ref('')
async function refresh() {
  busy.value = true
  error.value = ''
  try {
    rows.value = (await listPlatforms(props.project.id)).data
  }
  catch (e) { error.value = errorMessage(e) }
  finally { busy.value = false }
}
onMounted(refresh)
async function save(remove = false) {
  if (!can('platform.manage') || !draft.value || busy.value)
    return
  if (remove && !await confirmation.value?.ask(`确定删除未使用的端「${draft.value.name}」？`))
    return
  busy.value = true
  try {
    await savePlatform(props.project.id, draft.value, remove)
    draft.value = undefined
    await refresh()
  }
  catch (e) { toast.error(errorMessage(e)) }
  finally { busy.value = false }
}
</script>

<template>
  <PlatformConfirm ref="confirmation" />
  <UiDialog open @update:open="!$event && emit('close')">
    <UiDialogContent class="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
      <UiDialogHeader>
        <UiDialogTitle>{{ project.name }} · 端管理</UiDialogTitle>
        <UiDialogDescription>停用会保留原有关联。默认端始终对应原公开链接。</UiDialogDescription>
      </UiDialogHeader>
      <form v-if="draft" class="grid gap-4" @submit.prevent="save()">
        <label>端名称<UiInput v-model="draft.name" required maxlength="100" /></label>
        <label>端标识<UiInput v-model="draft.code" required maxlength="100" /></label>
        <label>描述<UiTextarea v-model="draft.description" /></label>
        <label>排序（小值优先）<UiInput v-model.number="draft.sort" type="number" required /></label>
        <label><input v-model="draft.enabled" type="checkbox"> 启用</label>
        <p v-if="draft.count" class="text-xs text-muted-foreground">
          仍关联 {{ draft.count }} 条词条，无法删除。
        </p>
        <UiDialogFooter>
          <UiButton v-if="draft.id && !draft.is_default && !draft.count" type="button" variant="destructive" :disabled="busy" @click="save(true)">
            删除端
          </UiButton>
          <UiButton type="button" variant="outline" @click="draft = undefined">
            返回
          </UiButton>
          <UiButton type="submit" :disabled="busy">
            保存
          </UiButton>
        </UiDialogFooter>
      </form>
      <template v-else>
        <p v-if="busy">
          加载中…
        </p>
        <UiButton v-else-if="error" variant="outline" @click="refresh">
          {{ error }} · 重试
        </UiButton>
        <div v-for="p in rows" :key="p.id" class="flex items-center gap-3 border-b pb-2 text-sm">
          <div class="min-w-0 flex-1 truncate" :title="p.description">
            {{ p.name }} {{ p.is_default ? '· 默认' : '' }}
            <div class="truncate font-mono text-xs text-muted-foreground">
              {{ p.code }}
            </div>
          </div>
          <span>{{ p.count }} 条</span>
          <UiBadge variant="secondary">
            {{ p.enabled ? '启用' : '停用' }}
          </UiBadge>
          <UiButton v-permission="'platform.manage'" variant="outline" size="sm" @click="draft = { ...p }">
            编辑
          </UiButton>
        </div>
        <UiDialogFooter>
          <UiButton v-permission="'platform.manage'" @click="draft = { enabled: true, sort: rows.length }">
            新增端
          </UiButton>
        </UiDialogFooter>
      </template>
    </UiDialogContent>
  </UiDialog>
</template>
