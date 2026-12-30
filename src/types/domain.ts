export interface ProjectLanguage {
  code: string
  name: string
  is_source?: boolean
}

export interface Project {
  id: number
  name: string
  code: string
  description: string
  ai_prompt?: string
  created_at: string
  updated_at: string
  languages?: ProjectLanguage[]
}

export interface SessionUser {
  departments?: { id: string, name: string, status: string, is_manager: boolean }[]
  organization?: {
    version: string
    departments: { id: string, parent_id: string | null, name: string, sort_order: number, status: string }[]
  }
  id: number | string
  external_id?: string
  nickname?: string
  name?: string
  email?: string
  avatar?: string
  avatar_url?: string
  role: string
}

export type TermStatus = 'draft' | 'pending' | 'review' | 'published'
export type Translation = Record<string, string>

export interface TermItem {
  platform_id?: number
  platforms?: PlatformLink[]
  id: string
  module: string
  key: string
  description: string
  translations: Translation
  status: TermStatus
  updatedAt?: string
  created_at?: string
  updated_at?: string
  history?: Array<{ time: string, action: string, user: string }>
}

export interface TermDTO extends Omit<TermItem, 'id' | 'translations'> {
  id: number
  translations?: Array<{ language_code: string, content: string }>
}

export interface ImportResult {
  shared: number
  skipped: number
  affected: Record<string, boolean>
  created: number
  updated: number
}

export interface BatchCreateResult {
  createdCount: number
  terms?: Array<{ term?: { id: number } }>
}

export interface Platform {
  id: number
  name: string
  code: string
  description: string
  enabled: boolean
  is_default: boolean
  sort: number
  count: number
}

export interface PlatformLink {
  platform_id: number
  module: string
  key: string
}
