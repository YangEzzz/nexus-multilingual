<script setup lang="ts">
import type { SessionUser } from '@/types/domain'
import {
  ChevronsUpDown,
  LogOut,
} from 'lucide-vue-next'

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from '@/components/ui/sidebar'
import { useAuth } from '@/composables/use-auth'

const { user } = defineProps<{
  user: {
    nickname?: string
    avatar?: string
    role?: string
    name?: string
    email?: string
    departments?: SessionUser['departments']
  }
}>()

const roleLabels: Record<string, string> = { admin: '管理员', developer: '开发者', translator: '翻译人员', productor: '产品人员', owner: '管理员' }
const departmentNames = computed(() => user.departments?.map(department => department.name).join('、')
  || (user.departments ? '未分配' : '暂无部门信息'))
const { logout } = useAuth()
const { isMobile, open } = useSidebar()
</script>

<template>
  <SidebarMenu>
    <SidebarMenuItem>
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <SidebarMenuButton
            size="lg"
            :aria-label="`账号菜单 · ${user.nickname || user.name || '用户'}`"
            class="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
          >
            <Avatar class="size-8 rounded-lg">
              <AvatarImage :src="user.avatar || ''" :alt="user.nickname || user.name" />
              <AvatarFallback class="rounded-lg bg-primary text-primary-foreground font-bold">
                {{ (user.nickname || user.name || 'U').charAt(0).toUpperCase() }}
              </AvatarFallback>
            </Avatar>
            <div class="grid flex-1 text-sm leading-tight text-left group-data-[collapsible=icon]:hidden">
              <span class="font-semibold truncate">{{ user.nickname || user.name }}</span>
              <span class="text-xs truncate text-muted-foreground">{{ roleLabels[user.role || ''] || '成员' }}</span>
            </div>
            <ChevronsUpDown class="ml-auto size-4 opacity-50 transition-opacity group-hover:opacity-100 group-data-[collapsible=icon]:hidden" />
          </SidebarMenuButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          class="w-(--reka-dropdown-menu-trigger-width) min-w-56 rounded-lg"
          :side="(isMobile || open) ? 'bottom' : 'right'"
          align="start"
          :side-offset="4"
        >
          <DropdownMenuLabel class="p-0 font-normal">
            <div class="flex items-center gap-2 px-1 py-1.5 text-left text-sm">
              <Avatar class="size-8 rounded-lg">
                <AvatarImage :src="user.avatar || ''" :alt="user.nickname || user.name" />
                <AvatarFallback class="rounded-lg bg-primary text-primary-foreground font-bold text-[10px]">
                  {{ (user.nickname || user.name || 'U').charAt(0).toUpperCase() }}
                </AvatarFallback>
              </Avatar>
              <div class="grid flex-1 text-sm leading-tight text-left">
                <span class="font-semibold truncate">{{ user.nickname || user.name }}</span>
                <span class="text-xs truncate text-muted-foreground">{{ roleLabels[user.role || ''] || '成员' }}</span>
              </div>
            </div>
            <dl class="flex gap-2 px-1 pb-1.5 text-xs leading-5">
              <dt class="shrink-0 text-muted-foreground">
                所属部门
              </dt>
              <dd class="min-w-0 [overflow-wrap:anywhere]">
                {{ departmentNames }}
              </dd>
            </dl>
          </DropdownMenuLabel>

          <DropdownMenuSeparator />

          <DropdownMenuItem
            class="cursor-pointer transition-colors focus:bg-destructive focus:text-destructive-foreground"
            @click="logout"
          >
            <LogOut class="size-4 mr-2" />
            退出登录
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarMenuItem>
  </SidebarMenu>
</template>
