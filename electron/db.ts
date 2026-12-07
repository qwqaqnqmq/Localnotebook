import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { Database } from 'sql.js';
import {
  AgentMemoryCategory,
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
} from '../src/core/types';
import { hybridRetrieve, makeSnippet, scoreChunksBM25 } from '../src/core/rag';

export const DEFAULT_SETTINGS: AppSettings = {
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
      name: '本地 Ollama (100% 离线)',
      kind: 'ollama',
      baseUrl: 'http://127.0.0.1:11434',
      apiKey: '',
      model: 'qwen2.5:7b',
      embeddingModel: 'nomic-embed-text',
      temperature: 0.3
    },
    {
      id: 'openai-custom',
      name: '自定义 OpenAI 兼容 API',
      kind: 'openai-compatible',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      model: 'gpt-4o-mini',
      temperature: 0.3
    }
  ],
  theme: 'dark',
  uiStyle: 'minimal',
  fontStyle: 'claude',
  accentColor: 'purple',
  topK: 16,
  syncPort: 18765,
  syncToken: Math.random().toString(36).slice(2, 10).toUpperCase(),
  mobileSyncUrl: '',
  mobileSyncToken: ''
};

export class LocalDatabase {
  private db!: Database;
  private dbPath: string;
  private wasmPath: string;
  private saveTimer: NodeJS.Timeout | null = null;
  private chunkCache = new Map<string, Chunk[]>();

  constructor(dataDir: string, wasmPath: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.dbPath = path.join(dataDir, 'localnotebook.db');
    this.wasmPath = wasmPath;
  }

  async init(): Promise<void> {
    const SQL = await initSqlJs({
      locateFile: () => this.wasmPath
    });

    if (fs.existsSync(this.dbPath)) {
      const buf = fs.readFileSync(this.dbPath);
      this.db = new SQL.Database(buf);
    } else {
      this.db = new SQL.Database();
    }

    this.db.run(`
      CREATE TABLE IF NOT EXISTS notebooks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        custom_instruction TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sources (
        id TEXT PRIMARY KEY,
        notebook_id TEXT NOT NULL,
        title TEXT NOT NULL,
        type TEXT NOT NULL,
        file_path TEXT,
        url TEXT,
        status TEXT NOT NULL,
        error_message TEXT,
        page_count INTEGER,
        chunk_count INTEGER NOT NULL DEFAULT 0,
        enabled INTEGER NOT NULL DEFAULT 1,
        file_size INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS chunks (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL,
        notebook_id TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        text TEXT NOT NULL,
        page_number INTEGER,
        heading TEXT,
        timestamp_sec INTEGER,
        embedding_json TEXT
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        notebook_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        citations_json TEXT,
        model_name TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY,
        notebook_id TEXT NOT NULL,
        title TEXT NOT NULL,
        kind TEXT NOT NULL,
        content TEXT NOT NULL,
        file_path TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS study_tasks (
        id TEXT PRIMARY KEY,
        notebook_id TEXT,
        title TEXT NOT NULL,
        phase TEXT NOT NULL DEFAULT '今日计划',
        priority TEXT NOT NULL DEFAULT 'medium',
        completed INTEGER NOT NULL DEFAULT 0,
        due_date TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mastery_cards (
        id TEXT PRIMARY KEY,
        notebook_id TEXT NOT NULL,
        concept TEXT NOT NULL,
        summary TEXT NOT NULL,
        question TEXT NOT NULL,
        answer TEXT NOT NULL,
        level INTEGER NOT NULL DEFAULT 0,
        review_count INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS book_chapters (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL,
        notebook_id TEXT NOT NULL,
        chapter_index INTEGER NOT NULL,
        title TEXT NOT NULL,
        start_page INTEGER NOT NULL,
        end_page INTEGER NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        keywords_json TEXT NOT NULL DEFAULT '[]',
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_memories (
        id TEXT PRIMARY KEY,
        notebook_id TEXT NOT NULL,
        category TEXT NOT NULL,
        content TEXT NOT NULL,
        source_ref TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_sources_nb ON sources(notebook_id);
      CREATE INDEX IF NOT EXISTS idx_chunks_nb ON chunks(notebook_id);
      CREATE INDEX IF NOT EXISTS idx_chunks_src ON chunks(source_id);
      CREATE INDEX IF NOT EXISTS idx_messages_nb ON messages(notebook_id);
      CREATE INDEX IF NOT EXISTS idx_notes_nb ON notes(notebook_id);
      CREATE INDEX IF NOT EXISTS idx_chapters_src ON book_chapters(source_id);
      CREATE INDEX IF NOT EXISTS idx_chapters_nb ON book_chapters(notebook_id);
      CREATE INDEX IF NOT EXISTS idx_memories_nb ON agent_memories(notebook_id);
    `);

    // Safe migration for existing databases lacking custom_instruction column
    try {
      this.db.run(`ALTER TABLE notebooks ADD COLUMN custom_instruction TEXT NOT NULL DEFAULT ''`);
    } catch {
      // Column already exists
    }
    this.saveImmediate();
  }

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.saveImmediate(), 250);
  }

  saveImmediate(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    const data = this.db.export();
    const tmpPath = `${this.dbPath}.tmp`;
    fs.writeFileSync(tmpPath, Buffer.from(data));
    fs.renameSync(tmpPath, this.dbPath);
  }

  private queryAll<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T[] {
    const stmt = this.db.prepare(sql);
    stmt.bind(params as (string | number | null | Uint8Array)[]);
    const rows: T[] = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as T);
    }
    stmt.free();
    return rows;
  }

  private run(sql: string, params: unknown[] = []): void {
    this.db.run(sql, params as (string | number | null | Uint8Array)[]);
    this.scheduleSave();
  }

  listNotebooks(): Notebook[] {
    const rows = this.queryAll<{
      id: string;
      title: string;
      description: string;
      custom_instruction?: string;
      created_at: number;
      updated_at: number;
      source_count: number;
      note_count: number;
    }>(`
      SELECT n.*,
        (SELECT COUNT(*) FROM sources s WHERE s.notebook_id = n.id) AS source_count,
        (SELECT COUNT(*) FROM notes nt WHERE nt.notebook_id = n.id) AS note_count
      FROM notebooks n
      ORDER BY n.updated_at DESC
    `);

    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      description: r.description,
      customInstruction: r.custom_instruction || '',
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      sourceCount: Number(r.source_count || 0),
      noteCount: Number(r.note_count || 0)
    }));
  }

  getNotebook(id: string): Notebook | null {
    const rows = this.queryAll<{
      id: string;
      title: string;
      description: string;
      custom_instruction?: string;
      created_at: number;
      updated_at: number;
    }>(`SELECT * FROM notebooks WHERE id = ?`, [id]);
    if (rows.length === 0) return null;
    const r = rows[0];
    return {
      id: r.id,
      title: r.title,
      description: r.description,
      customInstruction: r.custom_instruction || '',
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }

  upsertNotebook(nb: Notebook): Notebook {
    this.run(
      `INSERT INTO notebooks (id, title, description, custom_instruction, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         description = excluded.description,
         custom_instruction = excluded.custom_instruction,
         updated_at = excluded.updated_at`,
      [nb.id, nb.title, nb.description, nb.customInstruction ?? '', nb.createdAt, nb.updatedAt]
    );
    return nb;
  }

  deleteNotebook(id: string): void {
    this.chunkCache.delete(id);
    this.run(`DELETE FROM chunks WHERE notebook_id = ?`, [id]);
    this.run(`DELETE FROM book_chapters WHERE notebook_id = ?`, [id]);
    this.run(`DELETE FROM agent_memories WHERE notebook_id = ?`, [id]);
    this.run(`DELETE FROM sources WHERE notebook_id = ?`, [id]);
    this.run(`DELETE FROM messages WHERE notebook_id = ?`, [id]);
    this.run(`DELETE FROM notes WHERE notebook_id = ?`, [id]);
    this.run(`DELETE FROM notebooks WHERE id = ?`, [id]);
  }

  listSources(notebookId: string): Source[] {
    const rows = this.queryAll<Record<string, unknown>>(
      `SELECT * FROM sources WHERE notebook_id = ? ORDER BY created_at DESC`,
      [notebookId]
    );
    return rows.map(this.mapSourceRow);
  }

  getSource(id: string): Source | null {
    const rows = this.queryAll<Record<string, unknown>>(`SELECT * FROM sources WHERE id = ?`, [id]);
    return rows.length ? this.mapSourceRow(rows[0]) : null;
  }

  private mapSourceRow(r: Record<string, unknown>): Source {
    return {
      id: String(r.id),
      notebookId: String(r.notebook_id),
      title: String(r.title),
      type: r.type as Source['type'],
      filePath: r.file_path ? String(r.file_path) : undefined,
      url: r.url ? String(r.url) : undefined,
      status: r.status as Source['status'],
      errorMessage: r.error_message ? String(r.error_message) : undefined,
      pageCount: r.page_count != null ? Number(r.page_count) : undefined,
      chunkCount: Number(r.chunk_count || 0),
      enabled: Number(r.enabled) === 1,
      fileSize: r.file_size != null ? Number(r.file_size) : undefined,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at)
    };
  }

  upsertSource(src: Source): Source {
    this.run(
      `INSERT INTO sources (
         id, notebook_id, title, type, file_path, url, status, error_message,
         page_count, chunk_count, enabled, file_size, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         type = excluded.type,
         file_path = excluded.file_path,
         url = excluded.url,
         status = excluded.status,
         error_message = excluded.error_message,
         page_count = excluded.page_count,
         chunk_count = excluded.chunk_count,
         enabled = excluded.enabled,
         file_size = excluded.file_size,
         updated_at = excluded.updated_at`,
      [
        src.id,
        src.notebookId,
        src.title,
        src.type,
        src.filePath ?? null,
        src.url ?? null,
        src.status,
        src.errorMessage ?? null,
        src.pageCount ?? null,
        src.chunkCount,
        src.enabled ? 1 : 0,
        src.fileSize ?? null,
        src.createdAt,
        src.updatedAt
      ]
    );
    this.run(`UPDATE notebooks SET updated_at = ? WHERE id = ?`, [Date.now(), src.notebookId]);
    return src;
  }

  deleteSource(id: string): void {
    const src = this.getSource(id);
    if (src) this.chunkCache.delete(src.notebookId);
    this.run(`DELETE FROM chunks WHERE source_id = ?`, [id]);
    this.run(`DELETE FROM book_chapters WHERE source_id = ?`, [id]);
    this.run(`DELETE FROM sources WHERE id = ?`, [id]);
  }

  recoverStuckIndexingSources(): number {
    const stuck = this.queryAll<{ id: string }>(`SELECT id FROM sources WHERE status = 'indexing'`);
    if (stuck.length === 0) return 0;
    this.run(
      `UPDATE sources
       SET status = 'error',
           error_message = '上次索引未完成（程序意外关闭），请点击“重新索引”继续',
           updated_at = ?
       WHERE status = 'indexing'`,
      [Date.now()]
    );
    return stuck.length;
  }

  replaceSourceChunks(sourceId: string, chunks: Chunk[]): void {
    const src = this.getSource(sourceId);
    if (src) this.chunkCache.delete(src.notebookId);
    if (chunks.length > 0) this.chunkCache.delete(chunks[0].notebookId);
    this.db.run(`DELETE FROM chunks WHERE source_id = ?`, [sourceId]);
    this.db.run(`DELETE FROM book_chapters WHERE source_id = ?`, [sourceId]);
    const stmt = this.db.prepare(`
      INSERT INTO chunks (
        id, source_id, notebook_id, chunk_index, text, page_number, heading, timestamp_sec, embedding_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const c of chunks) {
      stmt.run([
        c.id,
        c.sourceId,
        c.notebookId,
        c.chunkIndex,
        c.text,
        c.pageNumber ?? null,
        c.heading ?? null,
        c.timestampSec ?? null,
        c.embedding ? JSON.stringify(c.embedding) : null
      ]);
    }
    stmt.free();
    this.scheduleSave();
  }

  listChunks(notebookId: string): Chunk[] {
    const cached = this.chunkCache.get(notebookId);
    if (cached) return cached;
    const rows = this.queryAll<Record<string, unknown>>(
      `SELECT * FROM chunks WHERE notebook_id = ? ORDER BY source_id ASC, chunk_index ASC`,
      [notebookId]
    );
    const chunks: Chunk[] = rows.map((r) => ({
      id: String(r.id),
      sourceId: String(r.source_id),
      notebookId: String(r.notebook_id),
      chunkIndex: Number(r.chunk_index),
      text: String(r.text),
      pageNumber: r.page_number != null ? Number(r.page_number) : undefined,
      heading: r.heading ? String(r.heading) : undefined,
      timestampSec: r.timestamp_sec != null ? Number(r.timestamp_sec) : undefined,
      embedding: r.embedding_json ? JSON.parse(String(r.embedding_json)) : undefined
    }));
    // Keep cache bounded to 4 notebooks to avoid excess RAM on huge libraries
    if (this.chunkCache.size >= 4) {
      const oldestKey = this.chunkCache.keys().next().value;
      if (oldestKey) this.chunkCache.delete(oldestKey);
    }
    this.chunkCache.set(notebookId, chunks);
    return chunks;
  }

  retrieveForChat(
    notebookId: string,
    query: string,
    topK = 16,
    queryEmbedding?: number[]
  ): SearchHit[] {
    const sources = this.listSources(notebookId);
    const enabledIds = new Set(sources.filter((s) => s.enabled).map((s) => s.id));
    if (enabledIds.size === 0) return [];
    const allChunks = this.listChunks(notebookId);
    const enabledChunks = allChunks.filter((c) => enabledIds.has(c.sourceId));
    if (enabledChunks.length === 0) return [];
    const sourcesById = new Map(sources.map((s) => [s.id, s]));
    return hybridRetrieve(query, enabledChunks, sourcesById, topK, queryEmbedding);
  }

  getBookToc(notebookId: string, sourceId?: string): BookTocInfo[] {
    const sources = this.listSources(notebookId).filter(
      (s) => s.enabled && (!sourceId || s.id === sourceId)
    );
    const allChunks = this.listChunks(notebookId);
    const results: BookTocInfo[] = [];

    for (const src of sources) {
      const srcChunks = allChunks.filter((c) => c.sourceId === src.id);
      const tocChunk = srcChunks.find((c) => c.heading === '__TOC__');
      if (tocChunk) {
        results.push({
          sourceId: src.id,
          title: src.title,
          type: src.type,
          pageCount: src.pageCount,
          chunkCount: src.chunkCount,
          toc: tocChunk.text
        });
        continue;
      }

      // Dynamic TOC extraction for already-indexed books without a __TOC__ chunk
      const lines: string[] = [];
      const seen = new Set<string>();
      const headingRe =
        /(?:^|\s)((?:第[一二三四五六七八九十百零\d]+[章节篇部讲]|Chapter\s+\d+|Part\s+\d+|§\s*\d+(?:\.\d+)?)[^\n。；;]{0,42})/gi;

      // Also check early pages (1..15) for a printed Table of Contents
      const printedTocPages = srcChunks
        .filter(
          (c) =>
            (c.pageNumber ?? 999) <= 15 &&
            /(目\s*录|Contents|Table of Contents)/i.test(c.text.slice(0, 300))
        )
        .slice(0, 3);

      for (const c of srcChunks) {
        if (lines.length >= 80) break;
        if (c.heading && c.heading !== '__TOC__') {
          const key = c.heading.slice(0, 24).toLowerCase();
          if (!seen.has(key)) {
            seen.add(key);
            lines.push(`- ${c.heading}${c.pageNumber ? ` (P.${c.pageNumber})` : ''}`);
          }
          continue;
        }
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

      const parts: string[] = [];
      if (printedTocPages.length > 0) {
        parts.push(
          `【书内印刷目录摘录】\n${printedTocPages
            .map((p) => `[P.${p.pageNumber}] ${p.text.slice(0, 900)}`)
            .join('\n')}`
        );
      }
      if (lines.length > 0) {
        parts.push(`【章节页码索引】\n${lines.join('\n')}`);
      }

      results.push({
        sourceId: src.id,
        title: src.title,
        type: src.type,
        pageCount: src.pageCount,
        chunkCount: src.chunkCount,
        toc:
          parts.join('\n\n').slice(0, 4200) ||
          `共 ${src.pageCount || srcChunks.length} 页/段，无显式目录，请使用 search_book 或 read_pages 翻阅。`
      });
    }

    return results;
  }

  readSourcePages(sourceId: string, startPage: number, endPage: number): SourcePagesResult | null {
    const src = this.getSource(sourceId);
    if (!src) return null;
    const s = Math.max(1, Math.floor(startPage));
    const rawEnd = Math.max(s, Math.floor(endPage));
    const span = rawEnd - s + 1;
    const srcChunks = this.listChunks(src.notebookId).filter(
      (c) =>
        c.sourceId === sourceId &&
        c.heading !== '__TOC__' &&
        c.pageNumber != null &&
        c.pageNumber >= s &&
        c.pageNumber <= rawEnd
    );

    const byPage = new Map<number, string[]>();
    for (const c of srcChunks) {
      const p = c.pageNumber!;
      const arr = byPage.get(p) || [];
      arr.push(c.text);
      byPage.set(p, arr);
    }

    const allPageNums = Array.from(byPage.keys()).sort((a, b) => a - b);
    let selectedPageNums: number[];
    if (span <= 16 || allPageNums.length <= 16) {
      // Contiguous deep reading for <= 16 pages
      selectedPageNums = allPageNums;
    } else {
      // Whole-chapter mode (e.g. 50-80 page chapter): cover EVERY section uniformly from startPage to endPage!
      const targetCount = 20;
      const picked = new Set<number>();
      // Always include first 2 pages, last page, and any page starting a new section (e.g. 2.1, 2.2, §5)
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
      // Fill remaining slots with uniform stratified spacing across the entire chapter
      const step = Math.max(1, (allPageNums.length - 1) / Math.max(1, targetCount - 1));
      for (let i = 0; i < targetCount && picked.size < targetCount; i++) {
        const idx = Math.min(allPageNums.length - 1, Math.round(i * step));
        picked.add(allPageNums[idx]);
      }
      selectedPageNums = Array.from(picked).sort((a, b) => a - b);
    }

    const perPageLimit = selectedPageNums.length > 12 ? 1400 : 2600;
    const pages = selectedPageNums.map((pageNumber) => ({
      pageNumber,
      text: (byPage.get(pageNumber) || []).join('\n').slice(0, perPageLimit)
    }));

    return {
      sourceId: src.id,
      title: src.title,
      pageCount: src.pageCount,
      startPage: s,
      endPage: rawEnd,
      pages
    };
  }

  /**
   * Reads EVERY contiguous page of a chapter (up to maxChars, default 65,000 chars)
   * for Pinned Static KV-Cache study mode (85%+ cache hit rate across turns).
   */
  readFullChapterText(
    sourceId: string,
    startPage: number,
    endPage: number,
    maxChars = 65000
  ): SourcePagesResult | null {
    const src = this.getSource(sourceId);
    if (!src) return null;
    const s = Math.max(1, Math.floor(startPage));
    const e = Math.max(s, Math.floor(endPage));
    const srcChunks = this.listChunks(src.notebookId).filter(
      (c) =>
        c.sourceId === sourceId &&
        c.heading !== '__TOC__' &&
        c.pageNumber != null &&
        c.pageNumber >= s &&
        c.pageNumber <= e
    );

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
        if (rem > 200) {
          pages.push({ pageNumber, text: `${fullText.slice(0, rem)}…` });
        }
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
  }

  searchNotebookRange(
    notebookId: string,
    query: string,
    options?: { sourceId?: string; pageStart?: number; pageEnd?: number; topK?: number }
  ): SearchHit[] {
    const sources = this.listSources(notebookId);
    const enabledIds = new Set(
      sources
        .filter((s) => s.enabled && (!options?.sourceId || s.id === options.sourceId))
        .map((s) => s.id)
    );
    if (enabledIds.size === 0) return [];
    let scoped = this.listChunks(notebookId).filter((c) => enabledIds.has(c.sourceId));
    if (options?.pageStart != null || options?.pageEnd != null) {
      const lo = options.pageStart ?? 1;
      const hi = options.pageEnd ?? Number.MAX_SAFE_INTEGER;
      const pageFiltered = scoped.filter(
        (c) => c.heading === '__TOC__' || (c.pageNumber != null && c.pageNumber >= lo && c.pageNumber <= hi)
      );
      if (pageFiltered.length > 0) scoped = pageFiltered;
    }
    if (scoped.length === 0) return [];
    const sourcesById = new Map(sources.map((s) => [s.id, s]));
    return hybridRetrieve(query, scoped, sourcesById, options?.topK ?? 10);
  }

  listChunksBySource(sourceId: string): Chunk[] {
    const rows = this.queryAll<Record<string, unknown>>(
      `SELECT * FROM chunks WHERE source_id = ? ORDER BY chunk_index ASC`,
      [sourceId]
    );
    return rows.map((r) => ({
      id: String(r.id),
      sourceId: String(r.source_id),
      notebookId: String(r.notebook_id),
      chunkIndex: Number(r.chunk_index),
      text: String(r.text),
      pageNumber: r.page_number != null ? Number(r.page_number) : undefined,
      heading: r.heading ? String(r.heading) : undefined,
      timestampSec: r.timestamp_sec != null ? Number(r.timestamp_sec) : undefined,
      embedding: r.embedding_json ? JSON.parse(String(r.embedding_json)) : undefined
    }));
  }

  searchAcrossNotebooks(query: string, notebookId?: string, limit = 25): SearchHit[] {
    const chunks = notebookId
      ? this.listChunks(notebookId)
      : this.queryAll<Record<string, unknown>>(`SELECT * FROM chunks`).map((r) => ({
          id: String(r.id),
          sourceId: String(r.source_id),
          notebookId: String(r.notebook_id),
          chunkIndex: Number(r.chunk_index),
          text: String(r.text),
          pageNumber: r.page_number != null ? Number(r.page_number) : undefined,
          heading: r.heading ? String(r.heading) : undefined,
          timestampSec: r.timestamp_sec != null ? Number(r.timestamp_sec) : undefined
        }));

    const ranked = scoreChunksBM25(query, chunks).slice(0, limit);
    const sourcesMap = new Map<string, Source>();
    const nbMap = new Map<string, string>();

    for (const nb of this.listNotebooks()) {
      nbMap.set(nb.id, nb.title);
    }

    return ranked.map(({ chunk, score }) => {
      let src = sourcesMap.get(chunk.sourceId);
      if (!src) {
        src = this.getSource(chunk.sourceId) || undefined;
        if (src) sourcesMap.set(src.id, src);
      }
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
  }

  listMessages(notebookId: string): ChatMessage[] {
    const rows = this.queryAll<Record<string, unknown>>(
      `SELECT * FROM messages WHERE notebook_id = ? ORDER BY created_at ASC`,
      [notebookId]
    );
    return rows.map((r) => ({
      id: String(r.id),
      notebookId: String(r.notebook_id),
      role: r.role as ChatMessage['role'],
      content: String(r.content),
      citations: r.citations_json ? JSON.parse(String(r.citations_json)) : undefined,
      modelName: r.model_name ? String(r.model_name) : undefined,
      createdAt: Number(r.created_at)
    }));
  }

  addMessage(msg: ChatMessage): ChatMessage {
    this.run(
      `INSERT INTO messages (id, notebook_id, role, content, citations_json, model_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        msg.id,
        msg.notebookId,
        msg.role,
        msg.content,
        msg.citations ? JSON.stringify(msg.citations) : null,
        msg.modelName ?? null,
        msg.createdAt
      ]
    );
    return msg;
  }

  clearMessages(notebookId: string): void {
    this.run(`DELETE FROM messages WHERE notebook_id = ?`, [notebookId]);
  }

  listNotes(notebookId: string): NoteItem[] {
    const rows = this.queryAll<Record<string, unknown>>(
      `SELECT * FROM notes WHERE notebook_id = ? ORDER BY updated_at DESC`,
      [notebookId]
    );
    return rows.map((r) => ({
      id: String(r.id),
      notebookId: String(r.notebook_id),
      title: String(r.title),
      kind: r.kind as NoteItem['kind'],
      content: String(r.content),
      filePath: r.file_path ? String(r.file_path) : undefined,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at)
    }));
  }

  upsertNote(note: NoteItem): NoteItem {
    this.run(
      `INSERT INTO notes (id, notebook_id, title, kind, content, file_path, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         kind = excluded.kind,
         content = excluded.content,
         file_path = excluded.file_path,
         updated_at = excluded.updated_at`,
      [
        note.id,
        note.notebookId,
        note.title,
        note.kind,
        note.content,
        note.filePath ?? null,
        note.createdAt,
        note.updatedAt
      ]
    );
    return note;
  }

  deleteNote(id: string): void {
    this.run(`DELETE FROM notes WHERE id = ?`, [id]);
  }

  getSettings(): AppSettings {
    const rows = this.queryAll<{ value: string }>(
      `SELECT value FROM settings WHERE key = 'app_settings'`
    );
    if (rows.length === 0) return DEFAULT_SETTINGS;
    try {
      return { ...DEFAULT_SETTINGS, ...JSON.parse(rows[0].value) };
    } catch {
      return DEFAULT_SETTINGS;
    }
  }

  saveSettings(settings: AppSettings): AppSettings {
    this.run(
      `INSERT INTO settings (key, value) VALUES ('app_settings', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [JSON.stringify(settings)]
    );
    return settings;
  }

  getNotebookBundle(notebookId: string): NotebookBundle | null {
    const notebook = this.getNotebook(notebookId);
    if (!notebook) return null;
    return {
      notebook,
      sources: this.listSources(notebookId),
      chunks: this.listChunks(notebookId),
      messages: this.listMessages(notebookId),
      notes: this.listNotes(notebookId)
    };
  }

  listTasks(): StudyTask[] {
    const rows = this.queryAll<Record<string, unknown>>(
      `SELECT * FROM study_tasks ORDER BY completed ASC, updated_at DESC`
    );
    return rows.map((r) => ({
      id: String(r.id),
      notebookId: r.notebook_id ? String(r.notebook_id) : undefined,
      title: String(r.title),
      phase: String(r.phase || '今日计划'),
      priority: (r.priority as StudyTask['priority']) || 'medium',
      completed: Number(r.completed) === 1,
      dueDate: r.due_date ? String(r.due_date) : undefined,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at)
    }));
  }

  upsertTask(task: StudyTask): StudyTask {
    this.run(
      `INSERT INTO study_tasks (id, notebook_id, title, phase, priority, completed, due_date, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         notebook_id = excluded.notebook_id,
         title = excluded.title,
         phase = excluded.phase,
         priority = excluded.priority,
         completed = excluded.completed,
         due_date = excluded.due_date,
         updated_at = excluded.updated_at`,
      [
        task.id,
        task.notebookId ?? null,
        task.title,
        task.phase,
        task.priority,
        task.completed ? 1 : 0,
        task.dueDate ?? null,
        task.createdAt,
        task.updatedAt
      ]
    );
    return task;
  }

  deleteTask(id: string): void {
    this.run(`DELETE FROM study_tasks WHERE id = ?`, [id]);
  }

  listMasteryCards(notebookId?: string): MasteryCard[] {
    const rows = notebookId
      ? this.queryAll<Record<string, unknown>>(
          `SELECT * FROM mastery_cards WHERE notebook_id = ? ORDER BY level ASC, updated_at DESC`,
          [notebookId]
        )
      : this.queryAll<Record<string, unknown>>(
          `SELECT * FROM mastery_cards ORDER BY level ASC, updated_at DESC`
        );
    return rows.map((r) => ({
      id: String(r.id),
      notebookId: String(r.notebook_id),
      concept: String(r.concept),
      summary: String(r.summary),
      question: String(r.question),
      answer: String(r.answer),
      level: Number(r.level || 0) as 0 | 1 | 2,
      reviewCount: Number(r.review_count || 0),
      updatedAt: Number(r.updated_at)
    }));
  }

  upsertMasteryCard(card: MasteryCard): MasteryCard {
    this.run(
      `INSERT INTO mastery_cards (id, notebook_id, concept, summary, question, answer, level, review_count, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         concept = excluded.concept,
         summary = excluded.summary,
         question = excluded.question,
         answer = excluded.answer,
         level = excluded.level,
         review_count = excluded.review_count,
         updated_at = excluded.updated_at`,
      [
        card.id,
        card.notebookId,
        card.concept,
        card.summary,
        card.question,
        card.answer,
        card.level,
        card.reviewCount,
        card.updatedAt
      ]
    );
    return card;
  }

  deleteMasteryCard(id: string): void {
    this.run(`DELETE FROM mastery_cards WHERE id = ?`, [id]);
  }

  // ---------------------------------------------------------------------------
  // Permanent Full-Book Section-Level Structured Index Cache (0-Token Auto-Build)
  // ---------------------------------------------------------------------------
  rebuildBookChapters(src: Source): BookChapterEntry[] {
    this.db.run(`DELETE FROM book_chapters WHERE source_id = ?`, [src.id]);
    return this.buildAndCacheBookChapters(src);
  }

  getBookChapterMap(notebookId: string, sourceId?: string): BookChapterEntry[] {
    const sources = this.listSources(notebookId).filter(
      (s) => s.enabled && s.status === 'ready' && (!sourceId || s.id === sourceId)
    );
    const allEntries: BookChapterEntry[] = [];

    for (const src of sources) {
      const cached = this.queryAll<Record<string, unknown>>(
        `SELECT * FROM book_chapters WHERE source_id = ? ORDER BY chapter_index ASC`,
        [src.id]
      );
      // Auto-upgrade legacy or noisy cache to strict monotonic v3 chapter-section cache
      const needsUpgrade =
        cached.length === 0 || !String(cached[0].id || '').startsWith('v3:');

      if (needsUpgrade) {
        const built = this.rebuildBookChapters(src);
        allEntries.push(...built);
      } else {
        allEntries.push(
          ...cached.map((r) => ({
            id: String(r.id),
            sourceId: String(r.source_id),
            notebookId: String(r.notebook_id),
            chapterIndex: Number(r.chapter_index),
            title: String(r.title),
            startPage: Number(r.start_page),
            endPage: Number(r.end_page),
            summary: String(r.summary || ''),
            keywords: (() => {
              try {
                return JSON.parse(String(r.keywords_json || '[]')) as string[];
              } catch {
                return [];
              }
            })(),
            updatedAt: Number(r.updated_at)
          }))
        );
      }
    }
    return allEntries;
  }

  private buildAndCacheBookChapters(src: Source): BookChapterEntry[] {
    const allSrcChunks = this.listChunks(src.notebookId).filter((c) => c.sourceId === src.id);
    const tocChunk = allSrcChunks.find((c) => c.heading === '__TOC__');
    const chunks = allSrcChunks.filter((c) => c.heading !== '__TOC__');
    if (chunks.length === 0) return [];

    const maxPage = Math.max(
      src.pageCount || 1,
      ...chunks.map((c) => c.pageNumber || 1)
    );

    // Group chunks by page
    const pageMap = new Map<number, string>();
    for (const c of chunks) {
      const p = c.pageNumber || 1;
      pageMap.set(p, (pageMap.get(p) ? `${pageMap.get(p)} ` : '') + c.text);
    }
    const sortedPages = Array.from(pageMap.keys()).sort((a, b) => a - b);

    // Helper: parse Chinese or Arabic chapter number (1..30)
    const cnDigit: Record<string, number> = {
      零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10
    };
    const parseNum = (raw: string): number | null => {
      const s = raw.trim();
      if (/^\d+$/.test(s)) return Number(s);
      if (s.length === 1 && cnDigit[s] !== undefined) return cnDigit[s];
      if (s.startsWith('十')) return 10 + (cnDigit[s[1]] || 0);
      if (s.endsWith('十') && cnDigit[s[0]]) return cnDigit[s[0]] * 10;
      if (s.includes('十') && cnDigit[s[0]] && cnDigit[s[2]]) return cnDigit[s[0]] * 10 + cnDigit[s[2]];
      return null;
    };

    const isPrintedTocPage = (p: number, txt: string): boolean => {
      const head = txt.slice(0, 420);
      return (
        p <= 18 &&
        (/(目\s*录|Contents)/i.test(head) || (head.match(/\.{3,}|·{3,}/g)?.length || 0) >= 2)
      );
    };

    const segments: Array<{ title: string; startPage: number; endPage: number }> = [];

    // Strategy A (Highest Accuracy): Native PDF Bookmark Outline (__TOC__) with page numbers
    if (tocChunk && tocChunk.text) {
      const tocLines = tocChunk.text.split(/\r?\n/);
      const outlineEntries: Array<{ page: number; title: string; isChild: boolean }> = [];
      for (const line of tocLines) {
        const m = line.match(/^(\s*)-\s+(.+?)\s*\(P\.(\d+)\)\s*$/i);
        if (!m) continue;
        const indent = m[1].length;
        const title = m[2].replace(/\s+/g, ' ').trim().slice(0, 38);
        const page = Number(m[3]);
        if (!title || !Number.isFinite(page) || page < 1 || page > maxPage) continue;
        if (/^(封面|书名页|版权页|目录|目\s*录|扉页|contents|封底)$/i.test(title)) continue;
        outlineEntries.push({ page, title, isChild: indent >= 2 });
      }
      if (outlineEntries.length >= 6) {
        outlineEntries.sort((a, b) => a.page - b.page);
        const deduped: Array<{ page: number; title: string }> = [];
        for (const e of outlineEntries) {
          const prev = deduped[deduped.length - 1];
          if (prev && prev.page === e.page) {
            // Keep parent chapter if child starts on same page, or merge cleanly
            if (e.isChild && !prev.title.includes(e.title.slice(0, 8))) {
              deduped.push({ page: e.page, title: e.title });
            }
            continue;
          }
          deduped.push({ page: e.page, title: e.title });
        }
        for (let i = 0; i < deduped.length; i++) {
          const sp = deduped[i].page;
          let ep = maxPage;
          for (let j = i + 1; j < deduped.length; j++) {
            if (deduped[j].page > sp) {
              ep = deduped[j].page - 1;
              break;
            }
          }
          segments.push({ title: deduped[i].title, startPage: sp, endPage: Math.max(sp, ep) });
        }
      }
    }

    // Strategy B: Two-Stage Strict Monotonic Chapter -> Section Parser (zero header/decimal noise!)
    if (segments.length < 4) {
      // Stage 1: Find strictly monotonic Chapter anchors (deduplicates running page headers like "第十二章 光学")
      const chapterAnchors: Array<{ chNum: number; page: number; title: string }> = [];
      const seenChNums = new Set<number>();
      const chRe =
        /(?:^|\s)(?:第([一二三四五六七八九十百零\d]+)[章篇部]|Chapter\s+(\d+))\s*([\u4e00-\u9fa5A-Za-z][^\n。；;，,()（）\d]{1,22})?/i;

      for (const p of sortedPages) {
        const txt = pageMap.get(p) || '';
        if (isPrintedTocPage(p, txt)) continue;
        if (p > maxPage * 0.9 && /习题答案|参考答案|部分习题/.test(txt.slice(0, 300))) continue;

        // Check top of page for chapter opener
        const head = txt.slice(0, 260);
        const m = chRe.exec(head);
        if (!m) continue;
        const chNum = parseNum(m[1] || m[2] || '');
        if (!chNum || chNum < 1 || chNum > 30) continue;
        if (seenChNums.has(chNum)) continue; // Kills repeated running headers on every page!

        const lastCh = chapterAnchors[chapterAnchors.length - 1];
        // Enforce monotonic chapter numbering & minimum 5-page gap
        if (lastCh && (chNum <= lastCh.chNum || p - lastCh.page < 5)) continue;

        const sub = (m[3] || '')
          .replace(/[\d.·…\s]+$/, '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 22);
        const cleanTitle = `第 ${chNum} 章${sub ? ` ${sub}` : ''}`;
        seenChNums.add(chNum);
        chapterAnchors.push({ chNum, page: p, title: cleanTitle });
      }

      // Stage 2: Inside each chapter's page range, extract strictly monotonic sections belonging ONLY to that chapter!
      if (chapterAnchors.length >= 2) {
        if (chapterAnchors[0].page > 4) {
          segments.push({
            title: '前言与导论',
            startPage: 1,
            endPage: chapterAnchors[0].page - 1
          });
        }

        for (let ci = 0; ci < chapterAnchors.length; ci++) {
          const ch = chapterAnchors[ci];
          const chStart = ch.page;
          const chEnd = ci + 1 < chapterAnchors.length ? chapterAnchors[ci + 1].page - 1 : maxPage;

          // Match ONLY sections starting with this chapter's exact number:
          // e.g. "2.1 统计规律...", "§2-1 ...", "S12-1 ..." (NOT decimals like "3.18x10" or "1.8 u/up")
          const secRe = new RegExp(
            `(?:^|\\s)(?:§|S)?(${ch.chNum})[\\.\\-—](\\d{1,2})(?!\\.\\d)(?:\\s*)([\\u4e00-\\u9fa5][\\u4e00-\\u9fa5A-Za-z0-9·—\\-（）()]{1,22})`,
            'g'
          );
          const secAnchors: Array<{ secNum: number; page: number; title: string }> = [];
          let lastSecNum = 0;

          for (const p of sortedPages) {
            if (p < chStart || p > chEnd) continue;
            const txt = pageMap.get(p) || '';
            // Stop scanning sections once we hit the end-of-chapter exercises
            if (p > chStart + 3 && /(?:^|\s)(?:思考题|习\s*题|本章小结|复习题|练习题)(?:\s|$)/.test(txt.slice(0, 600))) {
              break;
            }
            secRe.lastIndex = 0;
            const pageCandidates: Array<{ secNum: number; name: string }> = [];
            let m: RegExpExecArray | null;
            while ((m = secRe.exec(txt.slice(0, 1600))) !== null) {
              const secNum = Number(m[2]);
              const name = (m[3] || '').replace(/[\d.·…\s]+$/, '').trim();
              if (!name || name.length < 2) continue;
              if (/^(所示|式|图|表|题|略|节中|给出|表明|可得|代入|中|的|由|在|为|是|与|和|对)/.test(name)) {
                continue;
              }
              pageCandidates.push({ secNum, name });
            }
            // Skip chapter-opener outline pages (e.g. P.13 listing 10.1..10.5 all on 1 page)
            // and exercise-list pages (e.g. P.51 listing 1.7..1.20 all on 1 page)
            const uniqueSecNumsOnPage = new Set(pageCandidates.map((c) => c.secNum));
            if (uniqueSecNumsOnPage.size >= 3) {
              // If already past sec 2 and near end of chapter, this dense numbered list is chapter exercises -> stop!
              if (lastSecNum >= 2 && p > chStart + (chEnd - chStart) * 0.65) {
                break;
              }
              continue;
            }

            for (const cand of pageCandidates) {
              // Strict monotonic section number: must advance sequentially (1, 2, 3...) without jumping wildly
              if (cand.secNum <= lastSecNum || cand.secNum > lastSecNum + 2 || cand.secNum > 18) continue;
              lastSecNum = cand.secNum;
              secAnchors.push({
                secNum: cand.secNum,
                page: p,
                title: `${ch.chNum}.${cand.secNum} ${cand.name.slice(0, 22)}`
              });
            }
          }

          // Emit chapter header + its verified sections
          if (secAnchors.length >= 2) {
            // Put chapter anchor first (so UI groups sections cleanly under this chapter)
            for (let si = 0; si < secAnchors.length; si++) {
              const sp = si === 0 ? Math.min(chStart, secAnchors[si].page) : secAnchors[si].page;
              const ep =
                si + 1 < secAnchors.length
                  ? Math.max(sp, secAnchors[si + 1].page - 1)
                  : chEnd;
              segments.push({
                title: si === 0 ? `${ch.title} · ${secAnchors[si].title}` : secAnchors[si].title,
                startPage: sp,
                endPage: Math.max(sp, ep)
              });
            }
          } else {
            // No explicit numbered sections found in this chapter -> subdivide cleanly into ~14-page parts
            const span = chEnd - chStart + 1;
            if (span <= 20) {
              segments.push({ title: ch.title, startPage: chStart, endPage: chEnd });
            } else {
              const parts = Math.ceil(span / 14);
              const step = Math.ceil(span / parts);
              for (let k = 0; k < parts; k++) {
                const sp = chStart + k * step;
                const ep = Math.min(chEnd, sp + step - 1);
                if (sp > chEnd) break;
                segments.push({
                  title: `${ch.title} · 第 ${k + 1}/${parts} 部分`,
                  startPage: sp,
                  endPage: ep
                });
              }
            }
          }
        }
      } else {
        // Strategy C: Uniform clean ~12-page sections for books without explicit chapter headings
        const step = Math.max(8, Math.min(15, Math.ceil(maxPage / 20)));
        let idx = 1;
        for (let p = 1; p <= maxPage; p += step) {
          const end = Math.min(maxPage, p + step - 1);
          segments.push({ title: `第 ${idx++} 部分 (P.${p}–P.${end})`, startPage: p, endPage: end });
        }
      }
    }

    const STOP = new Set([
      '我们', '可以', '因此', '所以', '但是', '如果', '一个', '这个', '那个', '就是', '不是',
      '通过', '进行', '其中', '以及', '或者', '具有', '得到', '问题', '情况', '条件', '方法',
      '系统', '过程', '状态', '关系', '结果', '分析', '讨论', '证明', '定义', '定理', '习题',
      'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'which', 'have', 'been'
    ]);

    const now = Date.now();
    const built: BookChapterEntry[] = segments.slice(0, 180).map((seg, idx) => {
      const segTexts: string[] = [];
      for (const p of sortedPages) {
        if (p >= seg.startPage && p <= seg.endPage) {
          segTexts.push(pageMap.get(p) || '');
        }
      }
      const joined = segTexts.join(' ');
      const freq = new Map<string, number>();
      const terms = joined.match(/[\u4e00-\u9fa5]{2,5}|[a-zA-Z]{4,18}/g) || [];
      for (const rawT of terms) {
        const t = rawT.toLowerCase();
        if (STOP.has(t)) continue;
        freq.set(t, (freq.get(t) || 0) + 1);
      }
      const keywords = Array.from(freq.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([k]) => k);

      const firstPageText = (segTexts[0] || '').replace(/\s+/g, ' ').trim();
      const summary = firstPageText.slice(0, 140);

      return {
        id: `v3:${src.id}-sec-${idx}`,
        sourceId: src.id,
        notebookId: src.notebookId,
        chapterIndex: idx,
        title: seg.title,
        startPage: seg.startPage,
        endPage: seg.endPage,
        summary,
        keywords,
        updatedAt: now
      };
    });

    // Persist in SQLite for permanent reuse (0 recomputation on future chats)
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO book_chapters (
        id, source_id, notebook_id, chapter_index, title, start_page, end_page, summary, keywords_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const ch of built) {
      stmt.run([
        ch.id,
        ch.sourceId,
        ch.notebookId,
        ch.chapterIndex,
        ch.title,
        ch.startPage,
        ch.endPage,
        ch.summary,
        JSON.stringify(ch.keywords),
        ch.updatedAt
      ]);
    }
    stmt.free();
    this.scheduleSave();
    return built;
  }

  // ---------------------------------------------------------------------------
  // Persistent Long-Term Agent Learning Memory (agent_memories)
  // ---------------------------------------------------------------------------
  listAgentMemories(notebookId: string): AgentMemoryItem[] {
    const rows = this.queryAll<Record<string, unknown>>(
      `SELECT * FROM agent_memories WHERE notebook_id = ? ORDER BY updated_at DESC`,
      [notebookId]
    );
    return rows.map((r) => ({
      id: String(r.id),
      notebookId: String(r.notebook_id),
      category: (r.category as AgentMemoryCategory) || 'note',
      content: String(r.content),
      sourceRef: r.source_ref ? String(r.source_ref) : undefined,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at)
    }));
  }

  upsertAgentMemory(mem: AgentMemoryItem): AgentMemoryItem {
    this.run(
      `INSERT INTO agent_memories (id, notebook_id, category, content, source_ref, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         category = excluded.category,
         content = excluded.content,
         source_ref = excluded.source_ref,
         updated_at = excluded.updated_at`,
      [
        mem.id,
        mem.notebookId,
        mem.category,
        mem.content,
        mem.sourceRef ?? null,
        mem.createdAt,
        mem.updatedAt
      ]
    );
    return mem;
  }

  deleteAgentMemory(id: string): void {
    this.run(`DELETE FROM agent_memories WHERE id = ?`, [id]);
  }
}
