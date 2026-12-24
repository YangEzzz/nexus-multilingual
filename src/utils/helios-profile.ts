import type { SessionUser } from '@/types/domain'

const heliosBase = (import.meta.env.VITE_HELIOS_BASE_URL || 'https://helios-api.team-tool.top').replace(/\/$/, '')

export function avatarSrc(value?: string | null) {
  const src = value?.trim() || ''
  if (src.startsWith('/uploads/avatars/'))
    return heliosBase + src
  return /^https?:\/\//i.test(src) ? src : ''
}

export function departmentLabel(departments?: SessionUser['departments']) {
  return departments?.filter(item => item.status !== 'disabled')
    .map(item => item.name.trim())
    .filter(Boolean)
    .join('、') || ''
}
