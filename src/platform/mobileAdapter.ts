import { Preferences } from '@capacitor/preferences';
import * as pdfjsLib from 'pdfjs-dist';
import { parseSubtitleText } from '../core/courseParser';
import { hybridRetrieve, makeSnippet, scoreChunksBM25 } from '../core/rag';
import { runInternetDeepSearch } from '../core/webResearch';
import {
  AgentMemoryItem,
  AppSettings,
  BookChapterEntry,
  BookTocInfo,
  ChatMessage,
  Chunk,
  MasteryCard,
  NoteItem,
  Notebook,
  NotebookBundle,
  SearchHit,
  Source,
  SourcePagesResult,
  StudyTask
} from '../core/types';
import { IndexProgress, PlatformAPI } from './types';

pdfjsLib.GlobalWorkerOptions.workerSrc = './pdf.worker.min.mjs';

const DEFAULT_MOBILE_SETTINGS: AppSettings = {
  activeProviderId: 'deepseek',
  providers: [
    {
      id: 'deepseek',
      name: 'DeepSeek (推荐高性价比)',
      kind: 'openai-compatible',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: '',
      model: 'deepseek-chat',
      temperature: 0.3
    },
    {
      id: 'gemini',
      name: 'Google Gemini',
      kind: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: '',
      model: 'gemini-2.5-flash',
      temperature: 0.3
    },
    {
      id: 'ollama',
      name: '局域网 Ollama',
      kind: 'ollama',
      baseUrl: 'http://192.168.1.100:11434',
      apiKey: '',
      model: 'qwen2.5:7b',
      temperature: 0.3
    }
  ],
  theme: 'dark',
  uiStyle: 'minimal',
  fontStyle: 'claude',
  accentColor: 'purple',
  topK: 16,
  syncPort: 18765,
  syncToken: '',
  mobileSyncUrl: '',
  mobileSyncToken: ''
};

const DB_NAME = 'localnotebook_mobile';
const DB_VERSION = 3;
const STORES = ['notebooks', 'sources', 'chunks', 'messages', 'notes', 'files', 'tasks', 'mastery', 'memories'] as const;

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: 'id' });
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGetAll<T>(storeName: (typeof STORES)[number]): Promise<T[]> {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result as T[]);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(storeName: (typeof STORES)[number], id: string): Promise<T | undefined> {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(id);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(storeName: (typeof STORES)[number], value: unknown): Promise<void> {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbDelete(storeName: (typeof STORES)[number], id: string): Promise<void> {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function splitTextMobile(text: string, maxLen = 850, overlap = 120): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];
  const out: string[] = [];
  let start = 0;
  while (start < clean.length) {
    const end = Math.min(clean.length, start + maxLen);
    out.push(clean.slice(start, end));
    if (end >= clean.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return out;
}

export function createMobileAdapter(): PlatformAPI {
  const progressListeners = new Set<(ev: IndexProgress) => void>();
  const emit = (ev: IndexProgress) => progressListeners.forEach((fn) => fn(ev));

  const indexBrowserFile = async (notebookId: string, file: File): Promise<Source> => {
    const ext = '.' + (file.name.split('.').pop() || '').toLowerCase();
    const title = file.name.replace(/\.[^.]+$/, '');
    const now = Date.now();
    const type: Source['type'] =
      ext === '.pdf' ? 'pdf' : ext === '.srt' || ext === '.vtt' ? 'course' : 'markdown';

    const src: Source = {
      id: crypto.randomUUID(),
      notebookId,
      title,
      type,
      status: 'indexing',
      chunkCount: 0,
      enabled: true,
      fileSize: file.size,
      createdAt: now,
      updatedAt: now
    };
    await idbPut('sources', src);
    emit({ sourceId: src.id, notebookId, title, status: 'indexing' });

    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      await idbPut('files', { id: src.id, ext, data: bytes });

      const chunks: Chunk[] = [];
      let idx = 0;

      if (type === 'pdf') {
        const pdf = await pdfjsLib.getDocument({ data: bytes.slice() }).promise;
        src.pageCount = pdf.numPages;
        for (let p = 1; p <= pdf.numPages; p++) {
          const page = await pdf.getPage(p);
          const content = await page.getTextContent();
          const pageText = content.items
            .map((i) => ('str' in i ? i.str : ''))
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
          for (const piece of splitTextMobile(pageText)) {
            chunks.push({
              id: crypto.randomUUID(),
              sourceId: src.id,
              notebookId,
              chunkIndex: idx++,
              text: piece,
              pageNumber: p
            });
          }
          if (p % 10 === 0 || p === pdf.numPages) {
            emit({
              sourceId: src.id,
              notebookId,
              title,
              currentPage: p,
              totalPages: pdf.numPages,
              status: 'indexing'
            });
          }
        }
      } else {
        const text = new TextDecoder('utf-8').decode(bytes);
        if (type === 'course') {
          for (const seg of parseSubtitleText(text)) {
            chunks.push({
              id: crypto.randomUUID(),
              sourceId: src.id,
              notebookId,
              chunkIndex: idx++,
              text: seg.text,
              timestampSec: seg.timestampSec
            });
          }
        } else {
          for (const piece of splitTextMobile(text)) {
            chunks.push({
              id: crypto.randomUUID(),
              sourceId: src.id,
              notebookId,
              chunkIndex: idx++,
              text: piece
            });
          }
        }
      }

      for (const c of chunks) {
        await idbPut('chunks', c);
      }
      src.chunkCount = chunks.length;
      src.status = 'ready';
      src.updatedAt = Date.now();
      await idbPut('sources', src);
      emit({ sourceId: src.id, notebookId, title, status: 'ready' });
      return src;
    } catch (err) {
      src.status = 'error';
      src.errorMessage = err instanceof Error ? err.message : String(err);
      await idbPut('sources', src);
      emit({ sourceId: src.id, notebookId, title, status: 'error', message: src.errorMessage });
      return src;
    }
  };

  return {
    isDesktop: false,

    async listNotebooks() {
      const nbs = await idbGetAll<Notebook>('notebooks');
      const sources = await idbGetAll<Source>('sources');
      const notes = await idbGetAll<NoteItem>('notes');
      return nbs
        .map((n) => ({
          ...n,
          sourceCount: sources.filter((s) => s.notebookId === n.id).length,
          noteCount: notes.filter((nt) => nt.notebookId === n.id).length
        }))
        .sort((a, b) => b.updatedAt - a.updatedAt);
    },

    async upsertNotebook(nb) {
      await idbPut('notebooks', nb);
      return nb;
    },

    async deleteNotebook(id) {
      await idbDelete('notebooks', id);
      const sources = (await idbGetAll<Source>('sources')).filter((s) => s.notebookId === id);
      for (const s of sources) {
        await idbDelete('sources', s.id);
        await idbDelete('files', s.id);
      }
      const chunks = (await idbGetAll<Chunk>('chunks')).filter((c) => c.notebookId === id);
      for (const c of chunks) await idbDelete('chunks', c.id);
      const msgs = (await idbGetAll<ChatMessage>('messages')).filter((m) => m.notebookId === id);
      for (const m of msgs) await idbDelete('messages', m.id);
      const notes = (await idbGetAll<NoteItem>('notes')).filter((n) => n.notebookId === id);
      for (const n of notes) await idbDelete('notes', n.id);
    },

    async listSources(notebookId) {
      return (await idbGetAll<Source>('sources'))
        .filter((s) => s.notebookId === notebookId)
        .sort((a, b) => b.createdAt - a.createdAt);
    },

    async upsertSource(src) {
      await idbPut('sources', src);
      return src;
    },

    async deleteSource(id) {
      await idbDelete('sources', id);
      await idbDelete('files', id);
      const chunks = (await idbGetAll<Chunk>('chunks')).filter((c) => c.sourceId === id);
      for (const c of chunks) await idbDelete('chunks', c.id);
    },

    async listChunks(notebookId) {
      return (await idbGetAll<Chunk>('chunks'))
        .filter((c) => c.notebookId === notebookId)
        .sort((a, b) => a.chunkIndex - b.chunkIndex);
    },

    async listChunksBySource(sourceId) {
      return (await idbGetAll<Chunk>('chunks'))
        .filter((c) => c.sourceId === sourceId)
        .sort((a, b) => a.chunkIndex - b.chunkIndex);
    },

    async pickAndAddFiles(notebookId, files) {
      if (!files || files.length === 0) return [];
      const arr = Array.from(files);
      const results: Source[] = [];
      for (const f of arr) {
        results.push(await indexBrowserFile(notebookId, f));
      }
      return results;
    },

    async pickFolderAndImport() {
      return { notebooksCreated: 0, filesIndexed: 0 };
    },

    async importDefaultLibrary() {
      throw new Error('移动端请通过“从电脑同步”或点击“+ 添加文件”导入资料');
    },

    async addWebOrCourseUrl(notebookId, payload) {
      const now = Date.now();
      const src: Source = {
        id: crypto.randomUUID(),
        notebookId,
        title: payload.title?.trim() || payload.url,
        type: payload.kind,
        url: payload.url,
        status: 'ready',
        chunkCount: 0,
        enabled: true,
        createdAt: now,
        updatedAt: now
      };

      const text = payload.manualTranscript?.trim() || `在线资料：${payload.url}`;
      const chunks: Chunk[] = [];
      if (text.includes('-->')) {
        parseSubtitleText(text).forEach((seg, i) => {
          chunks.push({
            id: crypto.randomUUID(),
            sourceId: src.id,
            notebookId,
            chunkIndex: i,
            text: seg.text,
            timestampSec: seg.timestampSec
          });
        });
      } else {
        splitTextMobile(text).forEach((piece, i) => {
          chunks.push({
            id: crypto.randomUUID(),
            sourceId: src.id,
            notebookId,
            chunkIndex: i,
            text: piece
          });
        });
      }

      src.chunkCount = chunks.length;
      await idbPut('sources', src);
      for (const c of chunks) await idbPut('chunks', c);
      return src;
    },

    async reindexSource() {
      return null;
    },

    async readSourceFile(sourceId) {
      const rec = await idbGet<{ id: string; ext: string; data: Uint8Array }>('files', sourceId);
      if (rec) return { data: rec.data, ext: rec.ext };

      // Try on-demand fetch from paired Desktop Sync Server if configured
      const settings = await this.getSettings();
      if (settings.mobileSyncUrl && settings.mobileSyncToken) {
        const base = settings.mobileSyncUrl.replace(/\/+$/, '');
        const res = await fetch(
          `${base}/api/sources/${encodeURIComponent(sourceId)}/file?token=${encodeURIComponent(
            settings.mobileSyncToken
          )}`
        );
        if (res.ok) {
          const buf = new Uint8Array(await res.arrayBuffer());
          const ct = res.headers.get('content-type') || '';
          const ext = ct.includes('pdf') ? '.pdf' : '.md';
          await idbPut('files', { id: sourceId, ext, data: buf });
          return { data: buf, ext };
        }
      }
      return null;
    },

    async openPathInExplorer(targetPath) {
      if (targetPath.startsWith('http')) {
        window.open(targetPath, '_blank');
      }
    },

    async openNotesFolder() {
      // No-op on mobile
    },

    async searchAll(query, notebookId) {
      const allChunks = await idbGetAll<Chunk>('chunks');
      const scoped = notebookId ? allChunks.filter((c) => c.notebookId === notebookId) : allChunks;
      const ranked = scoreChunksBM25(query, scoped).slice(0, 25);
      const sources = await idbGetAll<Source>('sources');
      const nbs = await idbGetAll<Notebook>('notebooks');
      const srcMap = new Map(sources.map((s) => [s.id, s]));
      const nbMap = new Map(nbs.map((n) => [n.id, n.title]));
      return ranked.map(({ chunk, score }) => {
        const src = srcMap.get(chunk.sourceId);
        return {
          chunk,
          sourceTitle: src?.title || '未知资料',
          sourceType: src?.type || 'pdf',
          notebookId: chunk.notebookId,
          notebookTitle: nbMap.get(chunk.notebookId),
          score,
          snippet: makeSnippet(chunk.text, query)
        };
      });
    },

    async retrieveForChat(notebookId, query, topK = 16, queryEmbedding) {
      const sources = (await idbGetAll<Source>('sources')).filter(
        (s) => s.notebookId === notebookId
      );
      const enabledIds = new Set(sources.filter((s) => s.enabled).map((s) => s.id));
      if (enabledIds.size === 0) return [];
      const chunks = (await idbGetAll<Chunk>('chunks'))
        .filter((c) => c.notebookId === notebookId && enabledIds.has(c.sourceId))
        .sort((a, b) => a.chunkIndex - b.chunkIndex);
      if (chunks.length === 0) return [];
      const sourcesById = new Map(sources.map((s) => [s.id, s]));
      return hybridRetrieve(query, chunks, sourcesById, topK, queryEmbedding);
    },

    async getBookToc(notebookId, sourceId) {
      const sources = (await idbGetAll<Source>('sources')).filter(
        (s) => s.notebookId === notebookId && s.enabled && (!sourceId || s.id === sourceId)
      );
      const allChunks = (await idbGetAll<Chunk>('chunks'))
        .filter((c) => c.notebookId === notebookId)
        .sort((a, b) => a.chunkIndex - b.chunkIndex);
      const out: BookTocInfo[] = [];
      for (const src of sources) {
        const srcChunks = allChunks.filter((c) => c.sourceId === src.id);
        const tocChunk = srcChunks.find((c) => c.heading === '__TOC__');
        if (tocChunk) {
          out.push({
            sourceId: src.id,
            title: src.title,
            type: src.type,
            pageCount: src.pageCount,
            chunkCount: src.chunkCount,
            toc: tocChunk.text
          });
          continue;
        }
        const lines: string[] = [];
        const seen = new Set<string>();
        const headingRe =
          /(?:^|\s)((?:第[一二三四五六七八九十百零\d]+[章节篇部讲]|Chapter\s+\d+|Part\s+\d+|§\s*\d+(?:\.\d+)?)[^\n。；;]{0,42})/gi;
        for (const c of srcChunks) {
          if (lines.length >= 60) break;
          headingRe.lastIndex = 0;
          const m = headingRe.exec(c.text.slice(0, 500));
          if (m && m[1]) {
            const cleaned = m[1].replace(/\s+/g, ' ').trim();
            const key = cleaned.slice(0, 18).toLowerCase();
            if (cleaned.length >= 3 && !seen.has(key)) {
              seen.add(key);
              lines.push(`- ${cleaned}${c.pageNumber ? ` (P.${c.pageNumber})` : ''}`);
            }
          }
        }
        out.push({
          sourceId: src.id,
          title: src.title,
          type: src.type,
          pageCount: src.pageCount,
          chunkCount: src.chunkCount,
          toc:
            lines.length > 0
              ? `【章节页码索引】\n${lines.join('\n')}`.slice(0, 4000)
              : `共 ${src.pageCount || srcChunks.length} 页/段`
        });
      }
      return out;
    },

    async readSourcePages(sourceId, startPage, endPage) {
      const src = await idbGet<Source>('sources', sourceId);
      if (!src) return null;
      const s = Math.max(1, Math.floor(startPage));
      const rawEnd = Math.max(s, Math.floor(endPage));
      const span = rawEnd - s + 1;
      const srcChunks = (await idbGetAll<Chunk>('chunks'))
        .filter(
          (c) =>
            c.sourceId === sourceId &&
            c.heading !== '__TOC__' &&
            c.pageNumber != null &&
            c.pageNumber >= s &&
            c.pageNumber <= rawEnd
        )
        .sort((a, b) => a.chunkIndex - b.chunkIndex);
      const byPage = new Map<number, string[]>();
      for (const c of srcChunks) {
        const p = c.pageNumber!;
        const arr = byPage.get(p) || [];
        arr.push(c.text);
        byPage.set(p, arr);
      }
      const allPageNums = Array.from(byPage.keys()).sort((a, b) => a - b);
      let selected: number[];
      if (span <= 16 || allPageNums.length <= 16) {
        selected = allPageNums;
      } else {
        const targetCount = 20;
        const picked = new Set<number>();
        if (allPageNums.length > 0) picked.add(allPageNums[0]);
        if (allPageNums.length > 1) picked.add(allPageNums[1]);
        if (allPageNums.length > 2) picked.add(allPageNums[allPageNums.length - 1]);
        for (const p of allPageNums) {
          if (picked.size >= targetCount) break;
          const head = (byPage.get(p)?.[0] || '').slice(0, 220);
          if (/(?:^|\s)(?:\d+\.\d+(?:\.\d+)?|§\s*\d+|第[一二三四五六七八九十\d]+节)/.test(head)) {
            picked.add(p);
          }
        }
        const step = Math.max(1, (allPageNums.length - 1) / Math.max(1, targetCount - 1));
        for (let i = 0; i < targetCount && picked.size < targetCount; i++) {
          picked.add(allPageNums[Math.min(allPageNums.length - 1, Math.round(i * step))]);
        }
        selected = Array.from(picked).sort((a, b) => a - b);
      }
      const perPageLimit = selected.length > 12 ? 1400 : 2600;
      const res: SourcePagesResult = {
        sourceId: src.id,
        title: src.title,
        pageCount: src.pageCount,
        startPage: s,
        endPage: rawEnd,
        pages: selected.map((pageNumber) => ({
          pageNumber,
          text: (byPage.get(pageNumber) || []).join('\n').slice(0, perPageLimit)
        }))
      };
      return res;
    },

    async readFullChapterText(sourceId, startPage, endPage, maxChars = 65000) {
      const src = await idbGet<Source>('sources', sourceId);
      if (!src) return null;
      const s = Math.max(1, Math.floor(startPage));
      const e = Math.max(s, Math.floor(endPage));
      const srcChunks = (await idbGetAll<Chunk>('chunks'))
        .filter(
          (c) =>
            c.sourceId === sourceId &&
            c.heading !== '__TOC__' &&
            c.pageNumber != null &&
            c.pageNumber >= s &&
            c.pageNumber <= e
        )
        .sort((a, b) => a.chunkIndex - b.chunkIndex);
      const byPage = new Map<number, string[]>();
      for (const c of srcChunks) {
        const p = c.pageNumber!;
        const arr = byPage.get(p) || [];
        arr.push(c.text);
        byPage.set(p, arr);
      }
      const pages: Array<{ pageNumber: number; text: string }> = [];
      let totalChars = 0;
      for (const pageNumber of Array.from(byPage.keys()).sort((a, b) => a - b)) {
        const fullText = (byPage.get(pageNumber) || []).join('\n').trim();
        if (!fullText) continue;
        if (totalChars + fullText.length > maxChars) {
          const rem = maxChars - totalChars;
          if (rem > 200) pages.push({ pageNumber, text: `${fullText.slice(0, rem)}…` });
          break;
        }
        pages.push({ pageNumber, text: fullText });
        totalChars += fullText.length;
      }
      return {
        sourceId: src.id,
        title: src.title,
        pageCount: src.pageCount,
        startPage: s,
        endPage: e,
        pages
      };
    },

    async searchNotebookRange(notebookId, query, options) {
      const sources = (await idbGetAll<Source>('sources')).filter(
        (s) => s.notebookId === notebookId
      );
      const enabledIds = new Set(
        sources
          .filter((s) => s.enabled && (!options?.sourceId || s.id === options.sourceId))
          .map((s) => s.id)
      );
      if (enabledIds.size === 0) return [];
      let scoped = (await idbGetAll<Chunk>('chunks'))
        .filter((c) => c.notebookId === notebookId && enabledIds.has(c.sourceId))
        .sort((a, b) => a.chunkIndex - b.chunkIndex);
      if (options?.pageStart != null || options?.pageEnd != null) {
        const lo = options.pageStart ?? 1;
        const hi = options.pageEnd ?? Number.MAX_SAFE_INTEGER;
        const pageFiltered = scoped.filter(
          (c) =>
            c.heading === '__TOC__' ||
            (c.pageNumber != null && c.pageNumber >= lo && c.pageNumber <= hi)
        );
        if (pageFiltered.length > 0) scoped = pageFiltered;
      }
      if (scoped.length === 0) return [];
      const sourcesById = new Map(sources.map((s) => [s.id, s]));
      return hybridRetrieve(query, scoped, sourcesById, options?.topK ?? 10);
    },

    async getBookChapterMap(notebookId, sourceId) {
      const sources = (await idbGetAll<Source>('sources')).filter(
        (s) => s.notebookId === notebookId && s.enabled && (!sourceId || s.id === sourceId)
      );
      const chunks = (await idbGetAll<Chunk>('chunks')).filter((c) => c.notebookId === notebookId);
      const entries: BookChapterEntry[] = [];
      for (const src of sources) {
        const sc = chunks.filter((c) => c.sourceId === src.id && c.heading !== '__TOC__');
        if (sc.length === 0) continue;
        const maxPage = Math.max(src.pageCount || 1, ...sc.map((c) => c.pageNumber || 1));
        const step = Math.max(15, Math.min(40, Math.ceil(maxPage / 10)));
        let idx = 0;
        for (let p = 1; p <= maxPage; p += step) {
          const end = Math.min(maxPage, p + step - 1);
          const first = sc.find((c) => (c.pageNumber || 1) >= p && (c.pageNumber || 1) <= end);
          entries.push({
            id: `${src.id}-ch-${idx}`,
            sourceId: src.id,
            notebookId,
            chapterIndex: idx++,
            title: `第 ${idx} 区间 (P.${p}–P.${end})`,
            startPage: p,
            endPage: end,
            summary: (first?.text || '').slice(0, 120),
            keywords: [],
            updatedAt: Date.now()
          });
        }
      }
      return entries;
    },

    async listAgentMemories(notebookId) {
      return (await idbGetAll<AgentMemoryItem>('memories'))
        .filter((m) => m.notebookId === notebookId)
        .sort((a, b) => b.updatedAt - a.updatedAt);
    },

    async upsertAgentMemory(mem) {
      await idbPut('memories', mem);
      return mem;
    },

    async deleteAgentMemory(id) {
      await idbDelete('memories', id);
    },

    async webDeepSearch(query) {
      return runInternetDeepSearch(query);
    },

    async listMessages(notebookId) {
      return (await idbGetAll<ChatMessage>('messages'))
        .filter((m) => m.notebookId === notebookId)
        .sort((a, b) => a.createdAt - b.createdAt);
    },

    async addMessage(msg) {
      await idbPut('messages', msg);
      return msg;
    },

    async clearMessages(notebookId) {
      const msgs = (await idbGetAll<ChatMessage>('messages')).filter(
        (m) => m.notebookId === notebookId
      );
      for (const m of msgs) await idbDelete('messages', m.id);
    },

    async listNotes(notebookId) {
      return (await idbGetAll<NoteItem>('notes'))
        .filter((n) => n.notebookId === notebookId)
        .sort((a, b) => b.updatedAt - a.updatedAt);
    },

    async upsertNote(note) {
      await idbPut('notes', note);
      return note;
    },

    async deleteNote(id) {
      await idbDelete('notes', id);
    },

    async getSettings() {
      try {
        const { value } = await Preferences.get({ key: 'localnotebook_settings' });
        if (value) return { ...DEFAULT_MOBILE_SETTINGS, ...JSON.parse(value) };
      } catch {
        const raw = localStorage.getItem('localnotebook_settings');
        if (raw) return { ...DEFAULT_MOBILE_SETTINGS, ...JSON.parse(raw) };
      }
      return DEFAULT_MOBILE_SETTINGS;
    },

    async saveSettings(settings) {
      const json = JSON.stringify(settings);
      try {
        await Preferences.set({ key: 'localnotebook_settings', value: json });
      } catch {
        localStorage.setItem('localnotebook_settings', json);
      }
      return settings;
    },

    async startSyncServer() {
      return { running: false, port: 18765, token: '', urls: [] };
    },
    async stopSyncServer() {
      return { running: false, port: 18765, token: '', urls: [] };
    },
    async getSyncStatus() {
      return { running: false, port: 18765, token: '', urls: [] };
    },

    async syncFromDesktop(url, token, onProgress) {
      let base = url.trim().replace(/\/+$/, '');
      if (base && !/^https?:\/\//i.test(base)) {
        base = `http://${base}`;
      }
      const cleanToken = token.trim();
      const headers = { Authorization: `Bearer ${cleanToken}` };

      // Fast pre-flight ping with 8s timeout for clear network diagnostics
      const pingCtrl = new AbortController();
      const pingTimer = setTimeout(() => pingCtrl.abort(), 8000);
      try {
        onProgress?.(`正在连接 ${base}...`);
        const pingRes = await fetch(`${base}/api/ping`, { headers, signal: pingCtrl.signal });
        clearTimeout(pingTimer);
        if (pingRes.status === 401) {
          throw new Error('配对口令错误（401），请核对电脑端显示的口令');
        }
        if (!pingRes.ok) {
          throw new Error(`电脑端返回错误 (${pingRes.status})`);
        }
      } catch (err) {
        clearTimeout(pingTimer);
        if ((err as Error)?.name === 'AbortError') {
          throw new Error(
            `连接超时：无法访问 ${base}。请确认：① 手机与电脑连在同一个 Wi-Fi；② 电脑已点击「启动局域网同步」；③ Windows 防火墙已放行端口。`
          );
        }
        throw err instanceof Error
          ? err
          : new Error(`无法连接到 ${base}，请检查 Wi-Fi 与电脑防火墙设置`);
      }

      const listRes = await fetch(`${base}/api/notebooks`, { headers });
      if (!listRes.ok) {
        throw new Error(`拉取笔记本列表失败 (${listRes.status})`);
      }
      const { notebooks } = (await listRes.json()) as { notebooks: Notebook[] };
      let notebooksSynced = 0;
      let filesDownloaded = 0;

      for (const nb of notebooks) {
        onProgress?.(`正在同步笔记本：${nb.title}...`);
        const bundleRes = await fetch(
          `${base}/api/notebooks/${encodeURIComponent(nb.id)}/bundle`,
          { headers }
        );
        if (!bundleRes.ok) continue;
        const bundle = (await bundleRes.json()) as NotebookBundle;

        await idbPut('notebooks', bundle.notebook);
        for (const s of bundle.sources) await idbPut('sources', s);
        for (const c of bundle.chunks) await idbPut('chunks', c);
        for (const m of bundle.messages) await idbPut('messages', m);
        for (const nt of bundle.notes) await idbPut('notes', nt);
        notebooksSynced++;

        // Pre-cache smaller markdown/subtitle files immediately; PDFs can also stream on demand
        for (const s of bundle.sources) {
          if (s.type !== 'pdf' || (s.fileSize && s.fileSize < 15 * 1024 * 1024)) {
            const existingFile = await idbGet('files', s.id);
            if (!existingFile && s.filePath) {
              const fRes = await fetch(
                `${base}/api/sources/${encodeURIComponent(s.id)}/file`,
                { headers }
              );
              if (fRes.ok) {
                const bytes = new Uint8Array(await fRes.arrayBuffer());
                const ext = s.type === 'pdf' ? '.pdf' : '.md';
                await idbPut('files', { id: s.id, ext, data: bytes });
                filesDownloaded++;
              }
            }
          }
        }
      }

      return { notebooksSynced, filesDownloaded };
    },

    async listTasks() {
      return (await idbGetAll<StudyTask>('tasks')).sort(
        (a, b) => Number(a.completed) - Number(b.completed) || b.updatedAt - a.updatedAt
      );
    },
    async upsertTask(task) {
      await idbPut('tasks', task);
      return task;
    },
    async deleteTask(id) {
      await idbDelete('tasks', id);
    },

    async listMasteryCards(notebookId) {
      const all = await idbGetAll<MasteryCard>('mastery');
      return (notebookId ? all.filter((c) => c.notebookId === notebookId) : all).sort(
        (a, b) => a.level - b.level || b.updatedAt - a.updatedAt
      );
    },
    async upsertMasteryCard(card) {
      await idbPut('mastery', card);
      return card;
    },
    async deleteMasteryCard(id) {
      await idbDelete('mastery', id);
    },

    async detectLocalAgents() {
      return [];
    },
    async testLocalAgent() {
      return { ok: false, message: '本地 CLI Agent 检测仅在 Windows 桌面端可用' };
    },
    async runLocalAgentOnce() {
      return { ok: false, output: '', error: '本地 CLI Agent 协同仅在 Windows 桌面端可用' };
    },

    async exportPdfToMarkdown(sourceId, pages) {
      const chunks = await this.listChunksBySource(sourceId);
      const pageSet = pages && pages.length > 0 ? new Set(pages) : null;
      const filtered = pageSet
        ? chunks.filter((c) => pageSet.has(c.pageNumber ?? 1))
        : chunks;
      const md = filtered.map((c) => `## 第 ${c.pageNumber ?? 1} 页\n\n${c.text}`).join('\n\n');
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `export_${sourceId.slice(0, 6)}.md`;
      a.click();
      URL.revokeObjectURL(url);
      return {
        folderPath: a.download,
        filePath: a.download,
        pageCount: pages?.length || filtered.length,
        charCount: md.length,
        files: [a.download]
      };
    },

    async saveOcrPagesToFolder(sourceId, pages) {
      const md = pages.map((p) => `## 第 ${p.page} 页（AI 视觉 OCR）\n\n${p.content}`).join('\n\n');
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ocr_${sourceId.slice(0, 6)}.md`;
      a.click();
      URL.revokeObjectURL(url);
      return {
        folderPath: a.download,
        filePath: a.download,
        pageCount: pages.length,
        charCount: md.length,
        files: [a.download]
      };
    },

    async setTitleBarTheme() {
      // No-op on mobile
    },

    onIndexProgress(cb) {
      progressListeners.add(cb);
      return () => progressListeners.delete(cb);
    }
  };
}
