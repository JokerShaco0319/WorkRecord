import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { WorkRecordApi } from '@shared/api'

/** Electron 会给主进程错误加上英文前缀，契约要求只保留中文原文 */
const REMOTE_PREFIX = /^Error invoking remote method '[^']*': (?:[A-Za-z]*Error: )?/

async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  try {
    return await ipcRenderer.invoke(channel, ...args)
  } catch (error) {
    throw new Error((error as Error).message.replace(REMOTE_PREFIX, ''))
  }
}

/** 订阅主进程事件，返回取消订阅函数 */
function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, payload: T): void => listener(payload)
  ipcRenderer.on(channel, handler)
  return () => {
    ipcRenderer.removeListener(channel, handler)
  }
}

const api: WorkRecordApi = {
  bootstrap: {
    init: () => invoke('bootstrap:init')
  },
  migration: {
    detectLegacy: (customPath) => invoke('migration:detectLegacy', customPath),
    chooseLegacyDir: () => invoke('migration:chooseLegacyDir'),
    start: (options) => invoke('migration:start', options),
    skip: () => invoke('migration:skip'),
    onProgress: (listener) => subscribe('migration:progress', listener)
  },
  projects: {
    list: (filter) => invoke('projects:list', filter),
    getOverview: (projectId) => invoke('projects:getOverview', projectId),
    create: (input) => invoke('projects:create', input),
    update: (projectId, input) => invoke('projects:update', projectId, input),
    setPinned: (projectId, pinned) => invoke('projects:setPinned', projectId, pinned),
    setStatus: (projectId, status) => invoke('projects:setStatus', projectId, status)
  },
  records: {
    get: (id) => invoke('records:get', id),
    history: (filter) => invoke('records:history', filter),
    list: (filter) => invoke('records:list', filter),
    create: (input) => invoke('records:create', input),
    update: (recordId, input) => invoke('records:update', recordId, input),
    remove: (recordId) => invoke('records:remove', recordId),
    trash: () => invoke('records:trash'),
    restore: (key) => invoke('records:restore', key),
    purge: (keys) => invoke('records:purge', keys),
    labelStats: () => invoke('records:labelStats'),
    saveLabel: (id, settings) => invoke('records:saveLabel', id, settings),
    mergeLabel: (id, target) => invoke('records:mergeLabel', id, target),
    cleanLabels: (ids) => invoke('records:cleanLabels', ids),
    listLabels: () => invoke('records:listLabels'),
    addAttachments: (recordId, paths) => invoke('records:addAttachments', recordId, paths)
  },
  todos: {
    get: (id) => invoke('todos:get', id),
    bySource: (id) => invoke('todos:bySource', id),
    setArchived: (ids, archived) => invoke('todos:setArchived', ids, archived),
    listActive: () => invoke('todos:listActive'),
    listArchived: (filter) => invoke('todos:listArchived', filter),
    listArchiveMonths: () => invoke('todos:listArchiveMonths'),
    create: (input) => invoke('todos:create', input),
    update: (todoId, input) => invoke('todos:update', todoId, input),
    toggle: (todoId, done) => invoke('todos:toggle', todoId, done),
    moveQuadrant: (todoId, quadrant) => invoke('todos:moveQuadrant', todoId, quadrant),
    archive: (todoId) => invoke('todos:archive', todoId),
    restore: (todoId) => invoke('todos:restore', todoId),
    remove: (todoId) => invoke('todos:remove', todoId)
  },
  files: {
    listTree: (projectId) => invoke('files:listTree', projectId),
    createFolder: (projectId, parentId, name) =>
      invoke('files:createFolder', projectId, parentId, name),
    renameFolder: (folderId, name) => invoke('files:renameFolder', folderId, name),
    deleteFolder: (folderId) => invoke('files:deleteFolder', folderId),
    chooseAndImport: (projectId, folderId) => invoke('files:chooseAndImport', projectId, folderId),
    importPaths: (projectId, folderId, paths, mode) =>
      invoke('files:importPaths', projectId, folderId, paths, mode),
    chooseLocalPaths: () => invoke('files:chooseLocalPaths'),
    renameFile: (fileId, name) => invoke('files:renameFile', fileId, name),
    batchRename: (fileIds, prefix) => invoke('files:batchRename', fileIds, prefix),
    moveFiles: (fileIds, targetFolderId) => invoke('files:moveFiles', fileIds, targetFolderId),
    deleteFiles: (fileIds) => invoke('files:deleteFiles', fileIds),
    toggleFavorite: (fileId) => invoke('files:toggleFavorite', fileId),
    setTags: (fileIds, tags, mode) => invoke('files:setTags', fileIds, tags, mode),
    linkCandidates: (fileId, keyword, page) => invoke('files:linkCandidates', fileId, keyword, page),
    listFileRecords: (fileId) => invoke('files:listFileRecords', fileId),
    setFileRecords: (fileId, recordIds) => invoke('files:setFileRecords', fileId, recordIds),
    preview: (fileId) => invoke('files:preview', fileId),
    open: (fileId) => invoke('files:open', fileId),
    reveal: (fileId) => invoke('files:reveal', fileId),
    rescan: (projectId) => invoke('files:rescan', projectId),
    pathOf: (file) => webUtils.getPathForFile(file)
  },
  catalog: {
    listSubtypes: () => invoke('catalog:listSubtypes'),
    saveSubtype: (input) => invoke('catalog:saveSubtype', input),
    deleteSubtype: (id, replacementId) => invoke('catalog:deleteSubtype', id, replacementId),
    listFileTags: () => invoke('catalog:listFileTags'),
    saveFileTag: (id, name) => invoke('catalog:saveFileTag', id, name),
    deleteFileTag: (id) => invoke('catalog:deleteFileTag', id)
  },
  security: {
    status: () => invoke('security:status'),
    setup: (password) => invoke('security:setup', password),
    unlock: (password) => invoke('security:unlock', password),
    lock: () => invoke('security:lock'),
    changePassword: (currentPassword, nextPassword) =>
      invoke('security:changePassword', currentPassword, nextPassword),
    touchActivity: () => invoke('security:touchActivity'),
    copySecret: (text) => invoke('security:copySecret', text),
    onLocked: (listener) => subscribe('security:locked', () => listener())
  },
  assets: {
    setPinned: (projectId, assetId, pinned) => invoke('assets:setPinned', projectId, assetId, pinned),
    listByProject: (projectId) => invoke('assets:listByProject', projectId),
    save: (projectId, input) => invoke('assets:save', projectId, input),
    remove: (projectId, assetId) => invoke('assets:remove', projectId, assetId),
    moveNodes: (projectId, moves) => invoke('assets:moveNodes', projectId, moves),
    saveRelation: (projectId, input) => invoke('assets:saveRelation', projectId, input),
    removeRelation: (projectId, relationId) => invoke('assets:removeRelation', projectId, relationId),
    exportWrenc: (projectId, assetIds) => invoke('assets:exportWrenc', projectId, assetIds),
    inspectWrenc: (filePath, password) => invoke('assets:inspectWrenc', filePath, password),
    importWrenc: (projectId, bundle, actions) =>
      invoke('assets:importWrenc', projectId, bundle, actions)
  },
  reports: {
    get: (kind, anchorDate) => invoke('reports:get', kind, anchorDate),
    generate: (kind, anchorDate, options) => invoke('reports:generate', kind, anchorDate, options),
    saveDraft: (kind, periodStart, autoText, extraText) =>
      invoke('reports:saveDraft', kind, periodStart, autoText, extraText),
    exportMarkdown: (title, defaultFileName, content) =>
      invoke('reports:exportMarkdown', title, defaultFileName, content),
    activeDates: (month) => invoke('reports:activeDates', month)
  },
  search: {
    query: (keyword, limits) => invoke('search:query', keyword, limits)
  },
  backups: {
    list: () => invoke('backups:list'),
    create: () => invoke('backups:create'),
    restore: (fileName) => invoke('backups:restore', fileName)
  },
  settings: {
    get: () => invoke('settings:get'),
    update: (patch) => invoke('settings:update', patch),
    chooseFileRoot: () => invoke('settings:chooseFileRoot'),
    changeFileRoot: (newRoot, mode) => invoke('settings:changeFileRoot', newRoot, mode),
    openDbFolder: () => invoke('settings:openDbFolder'),
    openFileRoot: () => invoke('settings:openFileRoot')
  },
  update: {
    bootstrap: () => invoke('update:bootstrap'),
    check: (manual) => invoke('update:check', Boolean(manual)),
    dismiss: (version) => invoke('update:dismiss', version),
    open: (url) => invoke('update:open', url),
    download: (url, sha256) => invoke('update:download', url, sha256),
    install: (filePath) => invoke('update:install', filePath),
    cancel: () => invoke('update:cancel'),
    onProgress: (listener) => subscribe('update:progress', listener)
  },
  shortcut: {
    createStartMenu: () => invoke('shortcut:createStartMenu')
  },
  capture: {
    submit: (input) => invoke('capture:submit', input),
    close: () => invoke('capture:close'),
    resize: (height) => invoke('capture:resize', height),
    onReset: (listener) => subscribe('capture:reset', () => listener())
  },
  events: {
    onDataChanged: (listener) => subscribe('data:changed', () => listener())
  }
}

contextBridge.exposeInMainWorld('api', api)
