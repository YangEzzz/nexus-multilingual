import type { ContentLayout, Radius, Theme } from '@/constants/themes'

import { defineStore } from 'pinia'

export const useThemeStore = defineStore('system-config', () => {
  const radius = ref(0.375)
  const setRadius = (newRadius: Radius) => {
    radius.value = newRadius
  }
  const theme = ref<Theme>('indigo')
  const themeChosen = ref(false)
  const setTheme = (newTheme: Theme) => {
    themeChosen.value = true
    theme.value = newTheme
  }

  const contentLayout = ref<ContentLayout>('full')
  const setContentLayout = (newContentLayout: ContentLayout) => {
    contentLayout.value = newContentLayout
  }
  return {
    radius,
    setRadius,

    theme,
    themeChosen,
    setTheme,

    contentLayout,
    setContentLayout,
  }
}, {
  persist: {
    afterHydrate({ store }) {
      // Older installations persisted teal even when no theme was chosen.
      if (store.theme === 'teal' && !store.themeChosen)
        store.theme = 'indigo'
    },
  },
})
