<script setup lang="ts">
import type { Platform, PlatformLink } from '@/types/domain'
import { usePermission } from '@/composables/use-permission'

defineProps<{ platforms: Platform[] }>()
const links = defineModel<PlatformLink[]>({ required: true })
const { can } = usePermission()
function toggle(id: number) {
  links.value = links.value.some(l => l.platform_id === id)
    ? links.value.filter(l => l.platform_id !== id)
    : [...links.value, { platform_id: id, key: '', module: '' }]
}
</script>

<template>
  <div class="grid gap-3 text-sm">
    <div class="flex flex-wrap gap-3">
      适用端
      <label v-for="p in platforms" :key="p.id">
        <input type="checkbox" :disabled="!p.enabled && !links.some(l => l.platform_id === p.id)" :checked="links.some(l => l.platform_id === p.id)" @change="toggle(p.id)">
        {{ p.name }}{{ p.enabled ? '' : '（停用）' }}
      </label>
    </div>
    <template v-if="can('term.structure')">
      <div v-for="(l, i) in links" :key="l.platform_id" class="grid grid-cols-2 gap-2">
        <div class="col-span-2 flex items-center justify-between">
          {{ platforms.find(p => p.id === l.platform_id)?.name }}
          <button v-if="i && links[0] && platforms.find(p => p.id === l.platform_id)?.enabled" type="button" class="text-xs text-primary" @click="l.key = links[0].key; l.module = links[0].module">
            复用首端配置
          </button>
        </div>
        <UiInput v-model="l.module" :disabled="!platforms.find(p => p.id === l.platform_id)?.enabled" placeholder="模块" maxlength="100" />
        <UiInput v-model="l.key" :disabled="!platforms.find(p => p.id === l.platform_id)?.enabled" placeholder="Key（可后补）" maxlength="255" />
      </div>
      <p v-if="links.some(l => !l.key.trim())" class="text-xs text-muted-foreground">
        未配置 Key 的关联将跳过导出和线上发布。
      </p>
    </template>
  </div>
</template>
