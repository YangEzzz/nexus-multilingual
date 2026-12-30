<script setup lang="ts">
import type { Platform, PlatformLink, TermItem } from '@/types/domain'
import { ref } from 'vue'
import { toast } from 'vue-sonner'
import { changePlatforms } from '@/api/platforms'
import PlatformConfirm from '@/components/PlatformConfirm.vue'
import { usePermission } from '@/composables/use-permission'
import { copyText } from '@/lib/clipboard'
import { errorMessage } from '@/lib/errors'
import PlatformFields from './PlatformFields.vue'

const props = defineProps<{ projectId: string, platforms: Platform[], term?: TermItem, scope?: unknown }>()
const emit = defineEmits<{ saved: [] }>()
const confirmation = ref<InstanceType<typeof PlatformConfirm>>()
const { can } = usePermission()
const links = ref<PlatformLink[]>(props.term?.platforms?.map(l => ({ ...l })) ?? [])
const action = ref(props.term ? 'edit' : 'add')
const ids = ref<number[]>([])
const target = ref(0)
const source = ref(0)
const busy = ref(false)
const open = defineModel<boolean>({ required: true })
const name = (id: number) => props.platforms.find(p => p.id === id)?.name || String(id)
async function copy(key: string) {
  try {
    await copyText(key)
    toast.success('Key 已复制')
  }
  catch { toast.error('复制失败') }
}
async function submit() {
  if (!can('platform.link') || busy.value || (action.value === 'split' && !can('term.structure')))
    return
  const removed = props.term?.platforms?.filter(l => !links.value.some(n => n.platform_id === l.platform_id))
  if (action.value === 'edit' && removed?.length && !await confirmation.value?.ask(`移除 ${removed.map(l => name(l.platform_id)).join('、')} 的技术配置？其他端及译文保留。`))
    return
  const data = { action: action.value, ids: ids.value, scope: props.term ? { mode: 'explicit', ids: [Number(props.term.id)] } : props.scope, platform_id: target.value, source: action.value === 'add' ? source.value : 0, links: links.value, previous: props.term?.platforms }
  busy.value = true
  try {
    if (!props.term) {
      const { data: r } = await changePlatforms(props.projectId, { ...data, preview: true })
      if (!await confirmation.value?.ask(`${action.value === 'add' ? '添加' : '移除'}「${name(target.value)}」将影响 ${r.success} 条，跳过 ${r.skipped} 条，失败 ${r.failed} 条。共享译文保留。\n${r.reasons?.join('\n') || ''}`))
        return
    }
    const { data: r } = await changePlatforms(props.projectId, data)
    if (props.term)
      toast.success(r.new_id ? `已拆分为独立词条 #${r.new_id}` : '已保存端配置')
    else
      toast.info(`成功 ${r.success}，跳过 ${r.skipped}，失败 ${r.failed}\n${r.reasons?.join('\n') || ''}`)
    open.value = false
    emit('saved')
  }
  catch (e) { toast.error(errorMessage(e)) }
  finally { busy.value = false }
}
</script>

<template>
  <PlatformConfirm ref="confirmation" />
  <UiDialog :open="open" @update:open="!busy && (open = $event)">
    <UiDialogContent class="max-h-[85dvh] overflow-y-auto">
      <UiDialogHeader>
        <UiDialogTitle>{{ term ? '适用端与 Key' : '批量调整适用端' }}</UiDialogTitle>
        <UiDialogDescription>修改共享译文会同步影响所有关联端。线上文件仅在手动发布后更新。</UiDialogDescription>
      </UiDialogHeader>
      <div v-for="l in term?.platforms" :key="l.platform_id" class="flex min-w-0 items-center gap-2 text-sm">
        <UiBadge variant="secondary">
          {{ name(l.platform_id) }}
        </UiBadge>
        <code class="flex-1 break-all">{{ l.module || '未分组' }} / {{ l.key || '未配置 Key' }}</code>
        <UiButton v-if="l.key" variant="ghost" size="sm" @click="copy(l.key)">
          复制
        </UiButton>
      </div>
      <template v-if="can('platform.link')">
        <div v-if="!term || (can('term.structure') && (term.platforms?.length || 0) > 1)" class="flex gap-3 text-sm">
          <label><input v-model="action" type="radio" :value="term ? 'edit' : 'add'"> {{ term ? '编辑关联' : '批量添加' }}</label>
          <label><input v-model="action" type="radio" :value="term ? 'split' : 'remove'"> {{ term ? '拆分到独立词条' : '批量移除' }}</label>
        </div>
        <PlatformFields v-if="action === 'edit'" v-model="links" :platforms="platforms" />
        <template v-else-if="action === 'split'">
          <p class="text-sm">
            将所选端转移到一条新词条，复制描述与全部译文。原词条需保留至少一个端。
          </p>
          <label v-for="l in term?.platforms" :key="l.platform_id"><input v-model="ids" type="checkbox" :value="l.platform_id"> {{ name(l.platform_id) }}</label>
        </template>
        <template v-else>
          <select v-model="target" class="h-9 rounded-md border bg-background px-2 text-sm" aria-label="目标端">
            <option :value="0">
              选择目标端
            </option>
            <option v-for="p in platforms" :key="p.id" :value="p.id" :disabled="action === 'add' && !p.enabled">
              {{ p.name }}
            </option>
          </select>
          <select v-if="action === 'add' && can('term.structure')" v-model="source" class="h-9 rounded-md border bg-background px-2 text-sm" aria-label="复用配置">
            <option :value="0">
              暂不设置 Key
            </option>
            <option v-for="p in platforms" :key="p.id" :value="p.id">
              复用 {{ p.name }} 的模块和 Key
            </option>
          </select>
        </template>
        <UiDialogFooter>
          <UiButton :disabled="busy || (term ? action === 'split' ? !ids.length || ids.length === term.platforms?.length : !links.length : !target)" @click="submit">
            {{ term ? action === 'split' ? '确认拆分' : '保存' : '检查影响范围' }}
          </UiButton>
        </UiDialogFooter>
      </template>
    </UiDialogContent>
  </UiDialog>
</template>
