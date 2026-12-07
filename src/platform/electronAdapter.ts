import type { ElectronAPI } from '../../electron/preload';
import { PlatformAPI } from './types';

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}

export function createElectronAdapter(): PlatformAPI {
  const api = window.electronAPI!;
  return {
    isDesktop: true,
    listNotebooks: () => api.listNotebooks(),
    upsertNotebook: (nb) => api.upsertNotebook(nb),
    deleteNotebook: (id) => api.deleteNotebook(id),

    listSources: (notebookId) => api.listSources(notebookId),
    upsertSource: (src) => api.upsertSource(src),
    deleteSource: (id) => api.deleteSource(id),
    listChunks: (notebookId) => api.listChunks(notebookId),
    listChunksBySource: (sourceId) => api.listChunksBySource(sourceId),

    pickAndAddFiles: (notebookId) => api.pickAndAddFiles(notebookId),
    pickFolderAndImport: (notebookId) => api.pickFolderAndImport(notebookId),
    importDefaultLibrary: () => api.importDefaultLibrary(),
    addWebOrCourseUrl: (notebookId, payload) => api.addWebOrCourseUrl(notebookId, payload),
    reindexSource: (sourceId) => api.reindexSource(sourceId),

    readSourceFile: (sourceId) => api.readSourceFile(sourceId),
    openPathInExplorer: (targetPath) => api.openPathInExplorer(targetPath),
    openNotesFolder: (notebookTitle) => api.openNotesFolder(notebookTitle),

    searchAll: (query, notebookId) => api.searchAll(query, notebookId),
    retrieveForChat: (notebookId, query, topK, queryEmbedding) =>
      api.retrieveForChat(notebookId, query, topK, queryEmbedding),
    getBookToc: (notebookId, sourceId) => api.getBookToc(notebookId, sourceId),
    readSourcePages: (sourceId, startPage, endPage) =>
      api.readSourcePages(sourceId, startPage, endPage),
    readFullChapterText: (sourceId, startPage, endPage, maxChars) =>
      api.readFullChapterText(sourceId, startPage, endPage, maxChars),
    searchNotebookRange: (notebookId, query, options) =>
      api.searchNotebookRange(notebookId, query, options),
    getBookChapterMap: (notebookId, sourceId) => api.getBookChapterMap(notebookId, sourceId),
    listAgentMemories: (notebookId) => api.listAgentMemories(notebookId),
    upsertAgentMemory: (mem) => api.upsertAgentMemory(mem),
    deleteAgentMemory: (id) => api.deleteAgentMemory(id),
    webDeepSearch: (query) => api.webDeepSearch(query),

    listMessages: (notebookId) => api.listMessages(notebookId),
    addMessage: (msg) => api.addMessage(msg),
    clearMessages: (notebookId) => api.clearMessages(notebookId),

    listNotes: (notebookId) => api.listNotes(notebookId),
    upsertNote: (note) => api.upsertNote(note),
    deleteNote: (id) => api.deleteNote(id),

    getSettings: () => api.getSettings(),
    saveSettings: (settings) => api.saveSettings(settings),

    startSyncServer: (port, token) => api.startSyncServer(port, token),
    stopSyncServer: () => api.stopSyncServer(),
    getSyncStatus: () => api.getSyncStatus(),

    syncFromDesktop: async () => ({ notebooksSynced: 0, filesDownloaded: 0 }),

    listTasks: () => api.listTasks(),
    upsertTask: (task) => api.upsertTask(task),
    deleteTask: (id) => api.deleteTask(id),

    listMasteryCards: (notebookId) => api.listMasteryCards(notebookId),
    upsertMasteryCard: (card) => api.upsertMasteryCard(card),
    deleteMasteryCard: (id) => api.deleteMasteryCard(id),

    detectLocalAgents: (configs) => api.detectLocalAgents(configs),
    testLocalAgent: (config) => api.testLocalAgent(config),
    runLocalAgentOnce: (agentId, prompt, customConfig) =>
      api.runLocalAgentOnce(agentId, prompt, customConfig),

    exportPdfToMarkdown: (sourceId, pages) => api.exportPdfToMarkdown(sourceId, pages),
    saveOcrPagesToFolder: (sourceId, pages) => api.saveOcrPagesToFolder(sourceId, pages),
    setTitleBarTheme: (isDark) => api.setTitleBarTheme(isDark),

    onIndexProgress: (cb) => api.onIndexProgress(cb)
  };
}
