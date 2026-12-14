import { ref } from 'vue'
import { getDefaultPrompt } from '@/api/ai'
import { DEFAULT_TRANSLATION_PROMPT } from '@/lib/terms'

export const defaultPrompt = ref(DEFAULT_TRANSLATION_PROMPT)
export const promptStorageReady = ref(false)
let revision = 0

export function applyDefaultPrompt(prompt: string) {
  revision++
  defaultPrompt.value = prompt?.trim() || DEFAULT_TRANSLATION_PROMPT
}

export async function refreshDefaultPrompt() {
  const ticket = ++revision
  const { data } = await getDefaultPrompt()
  if (ticket === revision) {
    promptStorageReady.value = data.ready === true
    applyDefaultPrompt(data.prompt)
  }
}
