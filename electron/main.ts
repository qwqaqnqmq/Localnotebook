import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron';
import {
  AgentConfig,
  AgentMemoryItem,
  AppSettings,
  ChatMessage,
  LocalAgentStatus,
  MasteryCard,
  NoteItem,
  Notebook,
  Source,
  StudyTask
} from '../src/core/types';
import { runInternetDeepSearch } from '../src/core/webResearch';
import { LocalDatabase } from './db';
import { LocalIndexer } from './indexer';
import { detectLocalAgents, runLocalAgentOnce, testLocalAgent } from './localAgents';
import { NotesFileMirror } from './notesFs';
import { exportSourcePdfToMarkdown, saveOcrPagesToFolder } from './pdfTools';
import { LanSyncServer } from './syncServer';

let mainWindow: BrowserWindow | null = null;
let db: LocalDatabase;
let notesMirror: NotesFileMirror;
let indexer: LocalIndexer;
let syncServer: LanSyncServer;

function resolveDataDir(): string {
  const localDevDir = path.resolve(__dirname, '..', '..');
  if (fs.existsSync(path.join(localDevDir, 'package.json')) && !app.isPackaged) {
    return path.join(localDevDir, 'data');
  }
  return path.join(app.getPath('userData'), 'data');
}

function resolveWasmPath(): string {
  const devWasm = path.resolve(__dirname, '..', '..', 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
  if (fs.existsSync(devWasm)) return devWasm;
  const prodWasm = path.join(process.resourcesPath, 'sql-wasm.wasm');
  if (fs.existsSync(prodWasm)) return prodWasm;
  return require.resolve('sql.js/dist/sql-wasm.wasm');
}

function createWindow(): void {
  // Remove default white File/Edit/View menu bar completely
  Menu.setApplicationMenu(null);

  const iconPath = path.resolve(__dirname, '..', '..', 'build', 'icon.ico');
  mainWindow = new BrowserWindow({
    width: 1460,
    height: 920,
    minWidth: 960,
    minHeight: 640,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    title: 'LocalNotebook — 本地学术知识库',
    backgroundColor: '#090d16',
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#00000000',
      symbolColor: '#e2e8f0',
      height: 34
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';
  if (!app.isPackaged && process.env.LOCALNOTEBOOK_DEV === '1') {
    mainWindow.loadURL(devUrl);
  } else {
    const distHtml = path.resolve(__dirname, '..', '..', 'dist', 'index.html');
    if (fs.existsSync(distHtml)) {
      mainWindow.loadFile(distHtml);
    } else {
      mainWindow.loadURL(devUrl);
    }
  }
}

function registerIpc(): void {
  ipcMain.handle('db:listNotebooks', () => db.listNotebooks());
  ipcMain.handle('db:upsertNotebook', (_e, nb: Notebook) => db.upsertNotebook(nb));
  ipcMain.handle('db:deleteNotebook', (_e, id: string) => db.deleteNotebook(id));

  ipcMain.handle('db:listSources', (_e, notebookId: string) => db.listSources(notebookId));
  ipcMain.handle('db:upsertSource', (_e, src: Source) => db.upsertSource(src));
  ipcMain.handle('db:deleteSource', (_e, id: string) => db.deleteSource(id));
  ipcMain.handle('db:listChunks', (_e, notebookId: string) => db.listChunks(notebookId));
  ipcMain.handle('db:listChunksBySource', (_e, sourceId: string) =>
    db.listChunksBySource(sourceId)
  );
  ipcMain.handle('db:searchAll', (_e, query: string, notebookId?: string) =>
    db.searchAcrossNotebooks(query, notebookId)
  );
  ipcMain.handle(
    'rag:retrieve',
    (_e, notebookId: string, query: string, topK?: number, queryEmbedding?: number[]) =>
      db.retrieveForChat(notebookId, query, topK ?? 16, queryEmbedding)
  );
  ipcMain.handle('agentdb:getBookToc', (_e, notebookId: string, sourceId?: string) =>
    db.getBookToc(notebookId, sourceId)
  );
  ipcMain.handle(
    'agentdb:readSourcePages',
    (_e, sourceId: string, startPage: number, endPage: number) =>
      db.readSourcePages(sourceId, startPage, endPage)
  );
  ipcMain.handle(
    'agentdb:readFullChapter',
    (_e, sourceId: string, startPage: number, endPage: number, maxChars?: number) =>
      db.readFullChapterText(sourceId, startPage, endPage, maxChars)
  );
  ipcMain.handle(
    'agentdb:searchRange',
    (
      _e,
      notebookId: string,
      query: string,
      options?: { sourceId?: string; pageStart?: number; pageEnd?: number; topK?: number }
    ) => db.searchNotebookRange(notebookId, query, options)
  );
  ipcMain.handle('agentdb:getChapterMap', (_e, notebookId: string, sourceId?: string) =>
    db.getBookChapterMap(notebookId, sourceId)
  );
  ipcMain.handle('memory:list', (_e, notebookId: string) => db.listAgentMemories(notebookId));
  ipcMain.handle('memory:upsert', (_e, mem: AgentMemoryItem) => db.upsertAgentMemory(mem));
  ipcMain.handle('memory:delete', (_e, id: string) => db.deleteAgentMemory(id));
  ipcMain.handle('web:deepSearch', (_e, query: string) => runInternetDeepSearch(query));

  ipcMain.handle('idx:pickAndAddFiles', async (_e, notebookId: string) => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: '选择本地学习资料 (零拷贝关联)',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '学习资料', extensions: ['pdf', 'md', 'txt', 'srt', 'vtt'] },
        { name: 'PDF 教材', extensions: ['pdf'] },
        { name: 'Markdown / 文本', extensions: ['md', 'txt'] },
        { name: '课程字幕', extensions: ['srt', 'vtt'] }
      ]
    });
    if (res.canceled || res.filePaths.length === 0) return [];
    const added: Source[] = [];
    for (const fp of res.filePaths) {
      added.push(await indexer.indexLocalFile(notebookId, fp));
    }
    return added;
  });

  ipcMain.handle('idx:pickFolderAndImport', async (_e, notebookId?: string) => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: '选择文件夹批量关联导入',
      properties: ['openDirectory']
    });
    if (res.canceled || res.filePaths.length === 0) {
      return { notebooksCreated: 0, filesIndexed: 0 };
    }
    const dir = res.filePaths[0];
    if (notebookId) {
      const files = fs.readdirSync(dir, { withFileTypes: true });
      const exts = new Set(['.pdf', '.md', '.txt', '.srt', '.vtt']);
      let count = 0;
      for (const f of files) {
        if (f.isFile() && exts.has(path.extname(f.name).toLowerCase())) {
          await indexer.indexLocalFile(notebookId, path.join(dir, f.name));
          count++;
        }
      }
      return { notebooksCreated: 0, filesIndexed: count };
    }
    return indexer.importFolderAsNotebooks(dir);
  });

  ipcMain.handle('idx:importDefaultLibrary', async () => {
    const envDir = process.env.LOCALNOTEBOOK_LIBRARY_DIR;
    const docsDir = path.join(app.getPath('documents'), 'LocalNotebookLibrary');
    let target =
      envDir && fs.existsSync(envDir)
        ? envDir
        : fs.existsSync(docsDir)
          ? docsDir
          : '';
    if (!target) {
      const picked = await dialog.showOpenDialog({
        title: '选择你的本地学习资料书库目录',
        properties: ['openDirectory']
      });
      if (picked.canceled || picked.filePaths.length === 0) {
        return { notebooksCreated: 0, filesIndexed: 0 };
      }
      target = picked.filePaths[0];
    }
    return indexer.importFolderAsNotebooks(target);
  });

  ipcMain.handle(
    'idx:addWebOrCourseUrl',
    (
      _e,
      notebookId: string,
      payload: { title?: string; url: string; manualTranscript?: string; kind: 'course' | 'web' }
    ) => indexer.indexWebOrCourseUrl(notebookId, payload)
  );

  ipcMain.handle('idx:reindexSource', async (_e, sourceId: string) => {
    const src = db.getSource(sourceId);
    if (!src || !src.filePath || !fs.existsSync(src.filePath)) return null;
    return indexer.indexLocalFile(src.notebookId, src.filePath);
  });

  ipcMain.handle('fs:readSourceFile', (_e, sourceId: string) => {
    const src = db.getSource(sourceId);
    if (!src || !src.filePath || !fs.existsSync(src.filePath)) return null;
    const buf = fs.readFileSync(src.filePath);
    return {
      data: new Uint8Array(buf),
      ext: path.extname(src.filePath).toLowerCase()
    };
  });

  ipcMain.handle('fs:openPath', (_e, targetPath: string) => {
    if (targetPath.startsWith('http://') || targetPath.startsWith('https://')) {
      return shell.openExternal(targetPath);
    }
    return shell.openPath(targetPath);
  });

  ipcMain.handle('fs:openNotesFolder', (_e, notebookTitle?: string) => {
    const dir = notesMirror.getNotesDir(notebookTitle);
    return shell.openPath(dir);
  });

  ipcMain.handle('db:listMessages', (_e, notebookId: string) => db.listMessages(notebookId));
  ipcMain.handle('db:addMessage', (_e, msg: ChatMessage) => db.addMessage(msg));
  ipcMain.handle('db:clearMessages', (_e, notebookId: string) => db.clearMessages(notebookId));

  ipcMain.handle('db:listNotes', (_e, notebookId: string) => db.listNotes(notebookId));
  ipcMain.handle('db:upsertNote', (_e, note: NoteItem) => {
    const nb = db.getNotebook(note.notebookId);
    if (nb) {
      note.filePath = notesMirror.writeNoteMarkdown(nb.title, note);
    }
    return db.upsertNote(note);
  });
  ipcMain.handle('db:deleteNote', (_e, id: string) => {
    const allNotes = db.listNotebooks().flatMap((n) => db.listNotes(n.id));
    const found = allNotes.find((n) => n.id === id);
    if (found) notesMirror.deleteNoteMarkdown(found);
    db.deleteNote(id);
  });

  ipcMain.handle('db:getSettings', () => db.getSettings());
  ipcMain.handle('db:saveSettings', (_e, settings: AppSettings) => db.saveSettings(settings));

  ipcMain.handle('sync:start', (_e, port: number, token: string) => syncServer.start(port, token));
  ipcMain.handle('sync:stop', () => syncServer.stop());
  ipcMain.handle('sync:status', () => syncServer.getStatus());

  // Study Tasks & Mastery Cards
  ipcMain.handle('db:listTasks', () => db.listTasks());
  ipcMain.handle('db:upsertTask', (_e, task: StudyTask) => db.upsertTask(task));
  ipcMain.handle('db:deleteTask', (_e, id: string) => db.deleteTask(id));

  ipcMain.handle('db:listMasteryCards', (_e, notebookId?: string) =>
    db.listMasteryCards(notebookId)
  );
  ipcMain.handle('db:upsertMasteryCard', (_e, card: MasteryCard) => db.upsertMasteryCard(card));
  ipcMain.handle('db:deleteMasteryCard', (_e, id: string) => db.deleteMasteryCard(id));

  // Safe Local CLI Agent Bridge (NO reverse proxy)
  ipcMain.handle('agents:detect', (_e, configs?: AgentConfig[]) => detectLocalAgents(configs));
  ipcMain.handle('agents:test', (_e, config: AgentConfig) => testLocalAgent(config));
  ipcMain.handle(
    'agents:runOnce',
    (_e, agentId: string, prompt: string, customConfig?: AgentConfig) =>
      runLocalAgentOnce(agentId, prompt, customConfig)
  );

  // Built-in PDF -> Paginated Markdown & Vision OCR Folder plugins
  ipcMain.handle('pdf:exportToMarkdown', (_e, sourceId: string, pages?: number[]) =>
    exportSourcePdfToMarkdown(db, resolveDataDir(), sourceId, pages)
  );
  ipcMain.handle(
    'pdf:saveOcrPages',
    (_e, sourceId: string, pages: Array<{ page: number; content: string }>) =>
      saveOcrPagesToFolder(db, resolveDataDir(), sourceId, pages)
  );

  // Sync native Windows titleBarOverlay button color with app dark/light theme
  ipcMain.handle('win:setTitleBarTheme', (_e, isDark: boolean) => {
    if (mainWindow && typeof mainWindow.setTitleBarOverlay === 'function') {
      mainWindow.setTitleBarOverlay({
        color: '#00000000',
        symbolColor: isDark ? '#e2e8f0' : '#1e293b',
        height: 34
      });
    }
  });
}

app.whenReady().then(async () => {
  const dataDir = resolveDataDir();
  const wasmPath = resolveWasmPath();
  db = new LocalDatabase(dataDir, wasmPath);
  await db.init();
  db.recoverStuckIndexingSources();

  notesMirror = new NotesFileMirror(dataDir);
  indexer = new LocalIndexer(db, (ev) => {
    mainWindow?.webContents.send('idx:progress', ev);
  });
  syncServer = new LanSyncServer(db, notesMirror);

  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', async () => {
  if (db) db.saveImmediate();
  if (syncServer) await syncServer.stop();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
