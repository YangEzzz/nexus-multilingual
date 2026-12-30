import type { EntityId } from './types'
import type { Platform } from '@/types/domain'
import { api } from '@/request'
import { encodeId } from './types'

export function listPlatforms(id: EntityId) {
  return api.get<Platform[]>({ url: `/projects/${encodeId(id)}/platforms` })
}

export function savePlatform(id: EntityId, data: Partial<Platform>, remove = false) {
  return api.post({ url: `/projects/${encodeId(id)}/platforms`, data, params: { delete: remove } })
}

export interface ChangeResult {
  success: number
  skipped: number
  failed: number
  reasons: string[] | null
  new_id: number
}

export function changePlatforms(id: EntityId, data: unknown) {
  return api.post<ChangeResult>({ url: `/projects/${encodeId(id)}/terms/platforms`, data })
}

export function previewExport(id: EntityId, scope: unknown) {
  return api.post<{ missing: number, count: number }>({ url: `/projects/${encodeId(id)}/terms/export/preview`, data: { scope } })
}
