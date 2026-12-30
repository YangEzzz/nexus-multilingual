<script setup lang="ts">
import { onScopeDispose, ref } from 'vue'

const message = ref('')
let pending: ((ok: boolean) => void) | undefined
function finish(ok: boolean) {
  message.value = ''
  pending?.(ok)
  pending = undefined
}
function ask(text: string) {
  finish(false)
  message.value = text
  return new Promise<boolean>((resolve) => {
    pending = resolve
  })
}
onScopeDispose(() => finish(false))
defineExpose({ ask })
</script>

<template>
  <UiAlertDialog :open="!!message" @update:open="!$event && finish(false)">
    <UiAlertDialogContent>
      <UiAlertDialogHeader>
        <UiAlertDialogTitle>确认影响范围</UiAlertDialogTitle>
        <UiAlertDialogDescription class="max-h-[55dvh] overflow-auto whitespace-pre-line break-all">
          {{ message }}
        </UiAlertDialogDescription>
      </UiAlertDialogHeader>
      <UiAlertDialogFooter>
        <UiAlertDialogCancel @click="finish(false)">
          取消
        </UiAlertDialogCancel>
        <UiAlertDialogAction @click="finish(true)">
          确定
        </UiAlertDialogAction>
      </UiAlertDialogFooter>
    </UiAlertDialogContent>
  </UiAlertDialog>
</template>
