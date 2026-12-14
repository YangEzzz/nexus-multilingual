<script lang="ts" setup>
import { storeToRefs } from 'pinia'
import ToggleTheme from '@/components/toggle-theme.vue'
import { useAuthStore } from '@/store'
import { sidebarData } from './data/sidebar-data'
import NavFooter from './nav-footer.vue'
import NavTeam from './nav-team.vue'

const { user } = storeToRefs(useAuthStore())
</script>

<template>
  <UiSidebar collapsible="icon" class="z-50">
    <UiSidebarHeader class="nexus-brand flex-row items-center justify-between gap-1 px-4 py-5 group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:px-1">
      <RouterLink to="/dashboard" aria-label="Nexus 多语言工作台，前往项目总览" class="flex min-w-0 items-center gap-3 rounded-lg px-2 py-1 focus-visible:ring-2 focus-visible:ring-ring">
        <img src="/icon.svg?v=swap" width="38" height="38" alt="" class="shrink-0">
        <span class="min-w-0 group-data-[collapsible=icon]:hidden">
          <span class="block text-2xl font-semibold tracking-tight text-foreground">Nexus</span>
          <span class="mt-0.5 block text-xs text-muted-foreground">多语言工作台</span>
        </span>
      </RouterLink>
      <UiSidebarTrigger class="hidden size-8 shrink-0 text-muted-foreground md:flex" aria-label="展开或收起导航" />
    </UiSidebarHeader>
    <UiSidebarContent class="px-2 py-1 group-data-[collapsible=icon]:px-0">
      <NavTeam :nav-main="sidebarData.navMain" />
    </UiSidebarContent>
    <UiSidebarFooter class="border-t border-sidebar-border px-3 py-4">
      <div class="sidebar-account flex min-w-0 items-center gap-1 group-data-[collapsible=icon]:flex-col-reverse">
        <NavFooter :user="user || sidebarData.user" />
        <ToggleTheme />
      </div>
    </UiSidebarFooter>
    <UiSidebarRail />
  </UiSidebar>
</template>
