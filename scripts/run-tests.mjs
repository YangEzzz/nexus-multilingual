import assert from 'node:assert/strict'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { effectScope, nextTick, reactive, ref } from 'vue'
import { checkAPIBoundaries } from './api-contracts.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const server = await createServer({ configFile: false, root, optimizeDeps: { noDiscovery: true, include: [] }, resolve: { alias: { '@': path.join(root, 'src') } }, server: { middlewareMode: true, watch: null } })
let passed = 0
async function check(name, test) {
  await test()
  passed++
  process.stdout.write(`PASS ${name}\n`)
}
function deferred() {
  let resolve
  let reject
  const promise = new Promise((accept, fail) => {
    resolve = accept
    reject = fail
  })
  return { promise, resolve, reject }
}
function term(id = '1') {
  return { id, key: id, module: '', description: 'reference', translations: { en: 'original' }, status: 'pending' }
}

try {
  await check('Helios avatar origins and department labels', async () => {
    const { avatarSrc, departmentLabel } = await server.ssrLoadModule('/src/utils/helios-profile.ts')
    assert.equal(avatarSrc('/uploads/avatars/a.jpeg'), 'https://helios-api.team-tool.top/uploads/avatars/a.jpeg')
    assert.equal(avatarSrc('https://cdn.example/a.jpg'), 'https://cdn.example/a.jpg')
    assert.equal(avatarSrc(null), '')
    assert.equal(departmentLabel([{ name: '研发部' }, { name: '停用', status: 'disabled' }, { name: '设计部' }]), '研发部、设计部')
    assert.equal(departmentLabel(undefined), '')
  })
  const { useTermEditing } = await server.ssrLoadModule('/src/composables/use-term-editing.ts')
  await check('table edit locks scope, retries and submits only changed unpublished rows', async () => {
    const rows = ref([term(), { ...term('2'), status: 'published' }, term('3'), term('4')])
    const edit = useTermEditing(rows)
    const selected = new Map(rows.value.slice(0, 3).map(row => [row.id, row]))
    edit.begin(selected)
    selected.clear()
    for (const i of [0, 1, 3])
      rows.value[i].translations.en = 'changed'
    assert.deepEqual([...edit.changedIds.value], ['1'])
    await assert.rejects(edit.persist(async () => Promise.reject(new Error('offline'))), /offline/)
    assert.equal(edit.isGlobalEditing.value, true)
    const pending = deferred()
    const save = edit.persist((payload) => {
      assert.deepEqual(payload.map(row => row.id), [1])
      return pending.promise
    })
    assert.equal(await edit.persist(assert.fail), 0)
    assert.equal(await edit.discard(assert.fail), undefined)
    pending.resolve()
    assert.equal(await save, 1)
    assert.equal(edit.isGlobalEditing.value, false)
  })
  await check('stale saves cannot close another project draft and discard restores selection', async () => {
    const rows = ref([term()])
    const edit = useTermEditing(rows)
    edit.begin(new Map([['1', rows.value[0]]]))
    rows.value[0].key = 'old'
    const pending = deferred()
    const save = edit.persist(() => pending.promise)
    edit.reset()
    rows.value = [term('2')]
    edit.begin(new Map([['2', rows.value[0]], ['3', term('3')]]))
    rows.value[0].key = 'new'
    pending.resolve()
    assert.equal(await save, 0)
    assert.equal(await edit.discard(async () => false), undefined)
    assert.equal(rows.value[0].key, 'new')
    const restored = await edit.discard(async () => true)
    assert.equal(rows.value[0].key, '2')
    assert.equal(restored.get('3').key, '3')
  })
  const { useTermSelection } = await server.ssrLoadModule('/src/composables/use-term-selection.ts')
  const { useTermFilters } = await server.ssrLoadModule('/src/composables/use-term-filters.ts')
  await check('filtered selection preserves exclusions and counts across pages', () => {
    const rows = ref([term(), term('2')])
    const selection = useTermSelection(rows, ref(4), ref({ pending: 4, published: 0, draft: 0, review: 0 }))
    selection.handleSelectAll(true)
    assert.equal(selection.canSelectAllFiltered.value, true)
    selection.selectAllFilteredTerms()
    selection.toggleSelectTerm('1', false)
    assert.equal(selection.checkboxAllState.value, 'indeterminate')
    rows.value = [term('3'), term('4')]
    selection.handleSelectAll(false)
    assert.deepEqual(selection.excludedTermIds.value, ['1', '3', '4'])
    assert.equal(selection.selectedStatusCounts.value.pending, 1)
    selection.handleSelectAll(true)
    assert.equal(selection.selectedCount.value, 3)
    selection.forgetTerm('1')
    assert.deepEqual(selection.excludedTermIds.value, [])
  })
  await check('undo restores filters, selection, page and size, project switch cancels pending reload', async () => {
    const scope = effectScope()
    const totalTerms = ref(100)
    const selection = useTermSelection(ref([term()]), totalTerms, ref({ pending: 100 }))
    let loads = 0
    const filters = scope.run(() => useTermFilters({
      selection,
      totalTerms,
      totalPages: ref(10),
      isTranslator: ref(true),
      locked: () => false,
      busy: () => false,
      invalidate: () => {},
      reload: () => {
        loads++
      },
    }))
    filters.searchIn.value = 'lang:de'
    filters.searchQuery.value = 'Hallo'
    await nextTick()
    filters.acceptPage(3)
    selection.handleSelectAll(true)
    await nextTick()
    filters.clearAllFilters()
    await nextTick()
    filters.pageSize.value = 50
    await nextTick()
    filters.undoSelectionReset()
    await nextTick()
    assert.equal(filters.getTermListParams().search_in, 'lang:de')
    assert.equal(filters.getTermListParams().exclude_draft, true)
    assert.equal(filters.pageStart.value, 21)
    assert.deepEqual(selection.selectedTermIds.value, ['1'])
    filters.selectedModule.value = 'common'
    await nextTick()
    selection.handleSelectAll(true)
    filters.platform.value = '8'
    await nextTick()
    assert.equal(filters.getTermListParams().platform_id, 8)
    assert.equal(filters.getTermListParams().module, undefined)
    assert.equal(filters.currentPage.value, 1)
    assert.equal(selection.selectedCount.value, 0)
    assert.equal(filters.selectionUndo.value, null)
    filters.missingKey.value = true
    await nextTick()
    assert.equal(filters.getTermListParams().missing_key, true)
    filters.resetProjectFilters()
    await nextTick()
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(filters.hasActiveFilters.value, false)
    assert.equal(filters.selectionUndo.value, null)
    assert.equal(selection.selectedCount.value, 0)
    assert.equal(loads, 0)
    scope.stop()
  })
  const json = await server.ssrLoadModule('/src/lib/import-json.ts')
  const drafts = await server.ssrLoadModule('/src/lib/term-draft.ts')
  const translation = await server.ssrLoadModule('/src/composables/use-term-translation.ts')
  const requests = await server.ssrLoadModule('/src/composables/use-request-scope.ts')
  const projectSave = await server.ssrLoadModule('/src/lib/project-save.ts')
  const tables = await server.ssrLoadModule('/src/components/data-table/use-generate-vue-table.ts')
  const { resolveSourceLanguage } = await server.ssrLoadModule('/src/lib/source-language.ts')
  const { mapApiTerm, batchTermUpdatePayload } = await server.ssrLoadModule('/src/lib/terms.ts')
  await check('saving one platform preserves the current numeric ID and leading zeroes', () => {
    const row = mapApiTerm({ id: 3, platform_id: 9, module: 'err', key: '00401', platforms: [{ platform_id: 9, module: 'err', key: '00401' }] })
    const body = batchTermUpdatePayload(row)
    assert.equal(body.platform_id, 9)
    assert.equal(body.key, '00401')
    assert.equal('platforms' in body, false)
  })
  await check('batch save serializes mapped term IDs as Go-compatible JSON numbers', () => {
    const mapped = mapApiTerm({ id: 95, module: 'common', key: 'save', description: '', status: 'pending', translations: [{ language_code: 'en', content: 'Save' }] })
    assert.equal(mapped.id, '95')
    const request = JSON.parse(JSON.stringify({ terms: [batchTermUpdatePayload(mapped)] }))
    assert.equal(request.terms[0].id, 95)
    assert.deepEqual(request.terms[0].translations, { en: 'Save' })
    for (const id of ['', '0', '-1', 'abc', '1.5', '9007199254740993'])
      assert.throws(() => batchTermUpdatePayload({ ...mapped, id }), /词条 ID 无效/)
  })
  await check('legacy projects and explicit source languages resolve consistently', () => {
    const legacy = [{ code: 'en', name: 'English' }, { code: 'cn', name: '简体中文' }, { code: 'de', name: 'Deutsch' }]
    assert.equal(resolveSourceLanguage(legacy), legacy[1])
    const configured = [...legacy, { code: 'de-DE', name: 'German source', is_source: true }]
    assert.equal(resolveSourceLanguage(configured), configured[3])
    assert.equal(resolveSourceLanguage([{ code: 'zh-CN', name: '中文' }])?.code, 'zh-CN')
    assert.equal(resolveSourceLanguage([{ code: 'ar', name: 'Arabic' }])?.code, 'ar')
    assert.equal(resolveSourceLanguage([]), undefined)
    assert.equal(legacy.length, 3)
  })
  await check('pasted JavaScript is rejected without execution', () => {
    globalThis.reviewMarker = false
    assert.throws(() => json.parsePastedObject('({x: (globalThis.reviewMarker = true)})'), /JSON/)
    assert.equal(globalThis.reviewMarker, false)
    delete globalThis.reviewMarker
    assert.deepEqual(json.normalizeJsonImport(json.parsePastedObject('{"auth":{"login":{"title":"登录"}}}'), 'object'), [{ module: 'auth', key: 'login.title', content: '登录' }])
  })
  await check('discard restores page and cross-page selection with shared references', () => {
    const first = term('1')
    const second = term('2')
    const snapshot = drafts.captureTermDraft([first], new Map([['1', first], ['2', second]]))
    first.key = 'discarded'
    second.key = 'also discarded'
    const restored = drafts.restoreTermDraft(snapshot)
    assert.equal(restored.terms[0].key, '1')
    assert.equal(restored.selected.get('2').key, '2')
    assert.equal(restored.selected.get('1'), restored.terms[0])
  })
  await check('late translation cannot write into a replacement editor', async () => {
    const waiting = deferred()
    const first = term('A')
    const second = term('B')
    let active = first
    const service = translation.useTermTranslation(() => waiting.promise, () => ({ isCurrent: () => true }))
    const pending = service.translate(first, { template: '{description}', languages: ['en'], placeholderRule: '', isActive: () => active === first })
    active = second
    waiting.resolve({ translations: { en: 'result for A' } })
    assert.equal(await pending, 'skipped')
    assert.equal(first.translations.en, 'original')
    assert.equal(second.translations.en, 'original')
  })
  await check('translation failure propagates and does not mutate status', async () => {
    const target = term()
    const service = translation.useTermTranslation(async () => {
      throw new Error('AI unavailable')
    }, () => ({ isCurrent: () => true }))
    await assert.rejects(service.translate(target, { template: '', languages: ['en'], placeholderRule: '', isActive: () => true }), /AI unavailable/)
    assert.equal(target.status, 'pending')
    assert.equal(target.translations.en, 'original')
  })
  await check('editor changes invalidate a pending translation', async () => {
    const waiting = deferred()
    const target = term()
    const service = translation.useTermTranslation(() => waiting.promise, () => ({ isCurrent: () => true }))
    const pending = service.translate(target, { template: '', languages: ['en'], placeholderRule: '', isActive: () => true })
    target.translations.en = 'human edit'
    waiting.resolve({ translations: { en: 'AI edit' } })
    assert.equal(await pending, 'skipped')
    assert.equal(target.translations.en, 'human edit')
  })
  await check('partial AI responses preserve the draft for retry', async () => {
    const target = term()
    const service = translation.useTermTranslation(async () => ({ translations: { en: 'new' } }), () => ({ isCurrent: () => true }))
    await assert.rejects(service.translate(target, { template: '', languages: ['en', 'de'], placeholderRule: '', isActive: () => true }), /不完整/)
    assert.equal(target.translations.en, 'original')
  })
  await check('successful translation retains human review stage for both surfaces', async () => {
    const target = term()
    const service = translation.useTermTranslation(async () => ({ translations: { en: 'translated' } }), () => ({ isCurrent: () => true }))
    assert.equal(await service.translate(target, { template: '', languages: ['en'], placeholderRule: '', isActive: () => true }), 'success')
    assert.equal(target.status, 'pending')
    assert.equal(target.translations.en, 'translated')
  })
  await check('project switch and scope disposal invalidate old requests', () => {
    const scope = effectScope()
    let context = 'A'
    const owner = scope.run(() => requests.useRequestScope(() => context))
    const first = owner.request()
    context = 'B'
    assert.equal(first.isCurrent(), false)
    owner.invalidate()
    assert.equal(first.signal.aborted, true)
    const second = owner.request()
    scope.stop()
    assert.equal(second.isCurrent(), false)
    assert.equal(second.signal.aborted, true)
  })
  await check('failed language save retries the existing project rather than creating twice', async () => {
    const form = { id: 0, name: 'test', code: 'test', description: '' }
    let created = 0
    let updated = 0
    let attempts = 0
    const api = {
      create: async () => {
        created++
        return 7
      },
      update: async () => { updated++ },
      languages: async () => {
        if (!attempts++)
          throw new Error('language failure')
      },
    }
    await assert.rejects(projectSave.saveProjectConfiguration(form, [], api), /language failure/)
    assert.equal(form.id, 7)
    await projectSave.saveProjectConfiguration(form, [], api)
    assert.equal(created, 1)
    assert.equal(updated, 1)
  })
  await check('server table reacts to total and delegates pagination using stable IDs', () => {
    const scope = effectScope()
    const props = reactive({ data: [term('A')], columns: [{ accessorKey: 'key' }], serverPagination: { page: 1, pageSize: 10, total: 21, onPageChange: (page) => {
      props.serverPagination.page = page
    }, onPageSizeChange: (size) => {
      props.serverPagination.pageSize = size
    } } })
    const table = scope.run(() => tables.generateVueTable(props))
    assert.equal(table.getPageCount(), 3)
    props.serverPagination.total = 41
    assert.equal(table.getPageCount(), 5)
    table.nextPage()
    assert.equal(props.serverPagination.page, 2)
    table.setPageSize(20)
    assert.equal(props.serverPagination.pageSize, 20)
    assert.equal(table.getRowModel().rows[0].id, 'A')
    scope.stop()
  })
  process.stdout.write(`${passed} regression checks passed\n`)
}
finally {
  await server.close()
}

const apiTestSignal = new AbortController().signal
await checkAPIBoundaries(root, [
  ['platforms', 'listPlatforms', [7], { method: 'get', url: '/projects/7/platforms' }],
  ['platforms', 'changePlatforms', [7, { action: 'split', ids: [2] }], { method: 'post', url: '/projects/7/terms/platforms', data: { action: 'split', ids: [2] } }],
  ['platforms', 'savePlatform', [7, { id: 2 }, true], { method: 'post', url: '/projects/7/platforms', data: { id: 2 }, params: { delete: true } }],
  ['projects', 'listProjects', [], { method: 'get', url: '/projects' }],
  ['projects', 'getProject', ['a/b', { params: { limit: 10 } }], { method: 'get', url: '/projects/a%2Fb', params: { limit: 10 } }],
  ['projects', 'createProject', [{ data: { name: 'test' } }], { method: 'post', url: '/projects', data: { name: 'test' } }],
  ['projects', 'updateProjectLanguages', [7, { data: [{ code: 'en' }] }], { method: 'post', url: '/projects/7/languages/update', data: [{ code: 'en' }] }],
  ['terms', 'listTerms', [7, { params: { page: 2 }, signal: apiTestSignal }], { method: 'get', url: '/projects/7/terms', params: { page: 2 }, signal: apiTestSignal }],
  ['terms', 'updateTerm', [7, 'a/b', { data: { status: 'review' } }], { method: 'post', url: '/projects/7/terms/a%2Fb/update', data: { status: 'review' } }],
  ['terms', 'previewTermBulk', [7, { data: { operation: 'delete' } }], { method: 'post', url: '/projects/7/terms/bulk/preview', data: { operation: 'delete' } }],
  ['terms', 'executeTermBulk', [7, { data: { operation: 'delete' } }], { method: 'post', url: '/projects/7/terms/bulk/execute', data: { operation: 'delete' } }],
  ['terms', 'importTermsJson', [7, { data: { language_code: 'en', items: [] } }], { method: 'post', url: '/projects/7/terms/import-json', data: { language_code: 'en', items: [] } }],
  ['terms', 'downloadTermsJson', [7, { data: { languages: ['en'] } }], { method: 'downloadPost', url: '/projects/7/terms/export/json', data: { languages: ['en'] } }],
  ['terms', 'downloadTermsExcel', [7, { data: { scope: { mode: 'all' } } }], { method: 'downloadPost', url: '/projects/7/terms/export/excel', data: { scope: { mode: 'all' } } }],
  ['locales', 'publishLocaleRelease', [7], { method: 'post', url: '/projects/7/locale-release/publish' }],
  ['languages', 'updateLanguage', [7, { data: { code: 'en' } }], { method: 'post', url: '/languages/7/update', data: { code: 'en' } }],
  ['ai', 'getDefaultPrompt', [], { method: 'get', url: '/ai/prompt' }],
  ['ai', 'saveDefaultPrompt', ['{translations}'], { method: 'post', url: '/ai/prompt', data: { prompt: '{translations}' } }],
  ['projects', 'updateProject', [7, { data: { ai_prompt: '' } }], { method: 'post', url: '/projects/7/update', data: { ai_prompt: '' } }],
  ['ai', 'saveAISettings', [{ data: { model: 'test' } }], { method: 'post', url: '/ai/settings', data: { model: 'test' } }],
  ['auth', 'getLoginStatus', ['a&b'], { path: '/sso/status?transaction=a%26b' }],
  ['auth', 'cancelSSOLogin', ['t'], { path: '/sso/cancel', data: { transaction: 't' } }],
])
