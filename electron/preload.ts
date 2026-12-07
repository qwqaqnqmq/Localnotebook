import { contextBridge, ipcRenderer } from 'electron';
import {
  AgentConfig,
  AgentMemoryItem,
  AppSettings,
  BookChapterEntry,
  BookTocInfo,
  ChatMessage,
  LocalAgentStatus,
  MasteryCard,
  NoteItem,
  Notebook,
  SearchHit,
  Source,
  SourcePagesResult,
  StudyTask,
  SyncServerStatus,
  WebResearchItem
} from '../src/core/types';
import { IndexProgressEvent } from './indexer';

export interface ElectronAPI {
  listNotebooks: () => Promise<Notebook[]>;
  upsertNotebook: (nb: Notebook) => Promise<Notebook>;
  deleteNotebook: (id: string) => Promise<void>;

  listSources: (notebookId: string) => Promise<Source[]>;
  upsertSource: (src: Source) => Promise<Source>;
  deleteSource: (id: string) => Promise<void>;
  listChunks: (notebookId: string) => Promise<import('../src/core/types').Chunk[]>;
  listChunksBySource: (sourceId: string) => Promise<import('../src/core/types').Chunk[]>;

  pickAndAddFiles: (notebookId: string) => Promise<Source[]>;
  pickFolderAndImport: (
    notebookId?: string
  ) => Promise<{ notebooksCreated: number; filesIndexed: number }>;
  importDefaultLibrary: () => Promise<{ notebooksCreated: number; filesIndexed: number }>;
  addWebOrCourseUrl: (
    notebookId: string,
    payload: { title?: string; url: string; manualTranscript?: string; kind: 'course' | 'web' }
  ) => Promise<Source>;
  reindexSource: (sourceId: string) => Promise<Source | null>;

  readSourceFile: (sourceId: string) => Promise<{ data: Uint8Array; ext: string } | null>;
  openPathInExplorer: (targetPath: string) => Promise<void>;
  openNotesFolder: (notebookTitle?: string) => Promise<void>;

  searchAll: (query: string, notebookId?: string) => Promise<SearchHit[]>;
  retrieveForChat: (
    notebookId: string,
    query: string,
    topK?: number,
    queryEmbedding?: number[]
  ) => Promise<SearchHit[]>;
  getBookToc: (notebookId: string, sourceId?: string) => Promise<BookTocInfo[]>;
  readSourcePages: (
    sourceId: string,
    startPage: number,
    endPage: number
  ) => Promise<SourcePagesResult | null>;
  readFullChapterText: (
    sourceId: string,
    startPage: number,
    endPage: number,
    maxChars?: number
  ) => Promise<SourcePagesResult | null>;
  searchNotebookRange: (
    notebookId: string,
    query: string,
    options?: { sourceId?: string; pageStart?: number; pageEnd?: number; topK?: number }
  ) => Promise<SearchHit[]>;
  getBookChapterMap: (notebookId: string, sourceId?: string) => Promise<BookChapterEntry[]>;
  listAgentMemories: (notebookId: string) => Promise<AgentMemoryItem[]>;
  upsertAgentMemory: (mem: AgentMemoryItem) => Promise<AgentMemoryItem>;
  deleteAgentMemory: (id: string) => Promise<void>;
  webDeepSearch: (query: string) => Promise<WebResearchItem[]>;

  listMessages: (notebookId: string) => Promise<ChatMessage[]>;
  addMessage: (msg: ChatMessage) => Promise<ChatMessage>;
  clearMessages: (notebookId: string) => Promise<void>;

  listNotes: (notebookId: string) => Promise<NoteItem[]>;
  upsertNote: (note: NoteItem) => Promise<NoteItem>;
  deleteNote: (id: string) => Promise<void>;

  getSettings: () => Promise<AppSettings>;
  saveSettings: (settings: AppSettings) => Promise<AppSettings>;

  startSyncServer: (port: number, token: string) => Promise<SyncServerStatus>;
  stopSyncServer: () => Promise<SyncServerStatus>;
  getSyncStatus: () => Promise<SyncServerStatus>;

  listTasks: () => Promise<StudyTask[]>;
  upsertTask: (task: StudyTask) => Promise<StudyTask>;
  deleteTask: (id: string) => Promise<void>;

  listMasteryCards: (notebookId?: string) => Promise<MasteryCard[]>;
  upsertMasteryCard: (card: MasteryCard) => Promise<MasteryCard>;
  deleteMasteryCard: (id: string) => Promise<void>;

  detectLocalAgents: (configs?: AgentConfig[]) => Promise<LocalAgentStatus[]>;
  testLocalAgent: (
    config: AgentConfig
  ) => Promise<{ ok: boolean; resolvedPath?: string; version?: string; message: string }>;
  runLocalAgentOnce: (
    agentId: string,
    prompt: string,
    customConfig?: AgentConfig
  ) => Promise<{
    ok: boolean;
    output: string;
    error?: string;
    durationMs?: number;
    exitCode?: number | null;
  }>;

  exportPdfToMarkdown: (
    sourceId: string,
    pages?: number[]
  ) => Promise<{
    folderPath: string;
    filePath: string;
    pageCount: number;
    charCount: number;
    files: string[];
  }>;
  saveOcrPagesToFolder: (
    sourceId: string,
    pages: Array<{ page: number; content: string }>
  ) => Promise<{
    folderPath: string;
    filePath: string;
    pageCount: number;
    charCount: number;
    files: string[];
  }>;

  setTitleBarTheme: (isDark: boolean) => Promise<void>;

  onIndexProgress: (cb: (ev: IndexProgressEvent) => void) => () => void;
}

const api: ElectronAPI = {
  listNotebooks: () => ipcRenderer.invoke('db:listNotebooks'),
  upsertNotebook: (nb) => ipcRenderer.invoke('db:upsertNotebook', nb),
  deleteNotebook: (id) => ipcRenderer.invoke('db:deleteNotebook', id),

  listSources: (notebookId) => ipcRenderer.invoke('db:listSources', notebookId),
  upsertSource: (src) => ipcRenderer.invoke('db:upsertSource', src),
  deleteSource: (id) => ipcRenderer.invoke('db:deleteSource', id),
  listChunks: (notebookId) => ipcRenderer.invoke('db:listChunks', notebookId),
  listChunksBySource: (sourceId) => ipcRenderer.invoke('db:listChunksBySource', sourceId),

  pickAndAddFiles: (notebookId) => ipcRenderer.invoke('idx:pickAndAddFiles', notebookId),
  pickFolderAndImport: (notebookId) => ipcRenderer.invoke('idx:pickFolderAndImport', notebookId),
  importDefaultLibrary: () => ipcRenderer.invoke('idx:importDefaultLibrary'),
  addWebOrCourseUrl: (notebookId, payload) =>
    ipcRenderer.invoke('idx:addWebOrCourseUrl', notebookId, payload),
  reindexSource: (sourceId) => ipcRenderer.invoke('idx:reindexSource', sourceId),

  readSourceFile: (sourceId) => ipcRenderer.invoke('fs:readSourceFile', sourceId),
  openPathInExplorer: (targetPath) => ipcRenderer.invoke('fs:openPath', targetPath),
  openNotesFolder: (notebookTitle) => ipcRenderer.invoke('fs:openNotesFolder', notebookTitle),

  searchAll: (query, notebookId) => ipcRenderer.invoke('db:searchAll', query, notebookId),
  retrieveForChat: (notebookId, query, topK, queryEmbedding) =>
    ipcRenderer.invoke('rag:retrieve', notebookId, query, topK, queryEmbedding),
  getBookToc: (notebookId, sourceId) =>
    ipcRenderer.invoke('agentdb:getBookToc', notebookId, sourceId),
  readSourcePages: (sourceId, startPage, endPage) =>
    ipcRenderer.invoke('agentdb:readSourcePages', sourceId, startPage, endPage),
  readFullChapterText: (sourceId, startPage, endPage, maxChars) =>
    ipcRenderer.invoke('agentdb:readFullChapter', sourceId, startPage, endPage, maxChars),
  searchNotebookRange: (notebookId, query, options) =>
    ipcRenderer.invoke('agentdb:searchRange', notebookId, query, options),
  getBookChapterMap: (notebookId, sourceId) =>
    ipcRenderer.invoke('agentdb:getChapterMap', notebookId, sourceId),
  listAgentMemories: (notebookId) => ipcRenderer.invoke('memory:list', notebookId),
  upsertAgentMemory: (mem) => ipcRenderer.invoke('memory:upsert', mem),
  deleteAgentMemory: (id) => ipcRenderer.invoke('memory:delete', id),
  webDeepSearch: (query) => ipcRenderer.invoke('web:deepSearch', query),

  listMessages: (notebookId) => ipcRenderer.invoke('db:listMessages', notebookId),
  addMessage: (msg) => ipcRenderer.invoke('db:addMessage', msg),
  clearMessages: (notebookId) => ipcRenderer.invoke('db:clearMessages', notebookId),

  listNotes: (notebookId) => ipcRenderer.invoke('db:listNotes', notebookId),
  upsertNote: (note) => ipcRenderer.invoke('db:upsertNote', note),
  deleteNote: (id) => ipcRenderer.invoke('db:deleteNote', id),

  getSettings: () => ipcRenderer.invoke('db:getSettings'),
  saveSettings: (settings) => ipcRenderer.invoke('db:saveSettings', settings),

  startSyncServer: (port, token) => ipcRenderer.invoke('sync:start', port, token),
  stopSyncServer: () => ipcRenderer.invoke('sync:stop'),
  getSyncStatus: () => ipcRenderer.invoke('sync:status'),

  listTasks: () => ipcRenderer.invoke('db:listTasks'),
  upsertTask: (task) => ipcRenderer.invoke('db:upsertTask', task),
  deleteTask: (id) => ipcRenderer.invoke('db:deleteTask', id),

  listMasteryCards: (notebookId) => ipcRenderer.invoke('db:listMasteryCards', notebookId),
  upsertMasteryCard: (card) => ipcRenderer.invoke('db:upsertMasteryCard', card),
  deleteMasteryCard: (id) => ipcRenderer.invoke('db:deleteMasteryCard', id),

  detectLocalAgents: (configs) => ipcRenderer.invoke('agents:detect', configs),
  testLocalAgent: (config) => ipcRenderer.invoke('agents:test', config),
  runLocalAgentOnce: (agentId, prompt, customConfig) =>
    ipcRenderer.invoke('agents:runOnce', agentId, prompt, customConfig),

  exportPdfToMarkdown: (sourceId, pages) =>
    ipcRenderer.invoke('pdf:exportToMarkdown', sourceId, pages),
  saveOcrPagesToFolder: (sourceId, pages) =>
    ipcRenderer.invoke('pdf:saveOcrPages', sourceId, pages),

  setTitleBarTheme: (isDark) => ipcRenderer.invoke('win:setTitleBarTheme', isDark),

  onIndexProgress: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: IndexProgressEvent) => cb(payload);
    ipcRenderer.on('idx:progress', listener);
    return () => ipcRenderer.removeListener('idx:progress', listener);
  }
};

contextBridge.exposeInMainWorld('electronAPI', api);
