import {
  AgentConfig,
  AgentMemoryItem,
  AppSettings,
  BookChapterEntry,
  BookTocInfo,
  ChatMessage,
  Chunk,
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
} from '../core/types';

export interface IndexProgress {
  sourceId: string;
  notebookId: string;
  title: string;
  currentPage?: number;
  totalPages?: number;
  status: 'indexing' | 'ready' | 'error';
  message?: string;
}

export interface PlatformAPI {
  isDesktop: boolean;

  listNotebooks: () => Promise<Notebook[]>;
  upsertNotebook: (nb: Notebook) => Promise<Notebook>;
  deleteNotebook: (id: string) => Promise<void>;

  listSources: (notebookId: string) => Promise<Source[]>;
  upsertSource: (src: Source) => Promise<Source>;
  deleteSource: (id: string) => Promise<void>;
  listChunks: (notebookId: string) => Promise<Chunk[]>;
  listChunksBySource: (sourceId: string) => Promise<Chunk[]>;

  pickAndAddFiles: (notebookId: string, files?: FileList | File[]) => Promise<Source[]>;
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

  // Desktop Sync Server
  startSyncServer: (port: number, token: string) => Promise<SyncServerStatus>;
  stopSyncServer: () => Promise<SyncServerStatus>;
  getSyncStatus: () => Promise<SyncServerStatus>;

  // Mobile Sync Client
  syncFromDesktop: (
    url: string,
    token: string,
    onProgress?: (msg: string) => void
  ) => Promise<{ notebooksSynced: number; filesDownloaded: number }>;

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

  onIndexProgress: (cb: (ev: IndexProgress) => void) => () => void;
}
