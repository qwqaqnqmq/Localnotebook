import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Chunk, Notebook, Source } from '../src/core/types';
import { parseSubtitleText } from '../src/core/courseParser';
import { LocalDatabase } from './db';

const dynamicImport = new Function('specifier', 'return import(specifier)') as (
  specifier: string
) => Promise<Record<string, unknown>>;

export interface IndexProgressEvent {
  sourceId: string;
  notebookId: string;
  title: string;
  currentPage?: number;
  totalPages?: number;
  status: 'indexing' | 'ready' | 'error';
  message?: string;
}

function splitIntoChunks(text: string, maxLen = 850, overlap = 120): string[] {
  const clean = text.replace(/\u0000/g, '').replace(/[ \t]+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const chunks: string[] = [];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(clean.length, start + maxLen);
    if (end < clean.length) {
      const lastPeriod = Math.max(
        clean.lastIndexOf('。', end),
        clean.lastIndexOf('.', end),
        clean.lastIndexOf('\n', end)
      );
      if (lastPeriod > start + maxLen * 0.45) {
        end = lastPeriod + 1;
      }
    }
    const piece = clean.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= clean.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}

interface PdfOutlineItem {
  title?: string;
  dest?: string | unknown[] | null;
  items?: PdfOutlineItem[];
}

async function extractPdfOutlineText(pdfDoc: {
  getOutline?: () => Promise<PdfOutlineItem[] | null>;
  getDestination?: (dest: string) => Promise<unknown[] | null>;
  getPageIndex?: (ref: unknown) => Promise<number>;
}): Promise<string> {
  if (!pdfDoc.getOutline) return '';
  try {
    const outline = await pdfDoc.getOutline();
    if (!outline || outline.length === 0) return '';
    const lines: string[] = [];

    const walk = async (items: PdfOutlineItem[], depth: number) => {
      if (depth > 2 || lines.length >= 260) return;
      for (const item of items) {
        if (lines.length >= 260) break;
        const title = (item.title || '').replace(/\s+/g, ' ').trim();
        if (title) {
          let pageLabel = '';
          try {
            let dest = item.dest;
            if (typeof dest === 'string' && pdfDoc.getDestination) {
              dest = await pdfDoc.getDestination(dest);
            }
            if (Array.isArray(dest) && dest[0] && pdfDoc.getPageIndex) {
              const pageIdx = await pdfDoc.getPageIndex(dest[0]);
              if (Number.isFinite(pageIdx) && pageIdx >= 0) {
                pageLabel = ` (P.${pageIdx + 1})`;
              }
            }
          } catch {
            // ignore unresolved bookmark destination
          }
          const indent = '  '.repeat(depth);
          lines.push(`${indent}- ${title}${pageLabel}`);
        }
        if (item.items && item.items.length > 0) {
          await walk(item.items, depth + 1);
        }
      }
    };

    await walk(outline, 0);
    if (lines.length < 2) return '';
    return `【全书目录 / PDF书签大纲】\n${lines.join('\n')}`.slice(0, 12000);
  } catch {
    return '';
  }
}

function buildFallbackTocFromPages(
  pages: Array<{ pageNumber: number; text: string }>
): string {
  const lines: string[] = [];
  const seen = new Set<string>();
  const headingRe =
    /(?:^|\s)((?:第[一二三四五六七八九十百零\d]+[章节篇部讲]|Chapter\s+\d+|Part\s+\d+|§\s*\d+(?:\.\d+)?)[^\n。；;]{0,42})/gi;

  for (const p of pages) {
    if (lines.length >= 90) break;
    // Scan first 600 chars of each page where chapter titles normally appear
    const head = p.text.slice(0, 600);
    headingRe.lastIndex = 0;
    const match = headingRe.exec(head);
    if (match && match[1]) {
      const cleaned = match[1].replace(/\s+/g, ' ').trim();
      const key = cleaned.slice(0, 18).toLowerCase();
      if (cleaned.length >= 3 && !seen.has(key)) {
        seen.add(key);
        lines.push(`- ${cleaned} (P.${p.pageNumber})`);
      }
    }
  }

  if (lines.length < 3) return '';
  return `【全书章节结构（自动提取）】\n${lines.join('\n')}`.slice(0, 4000);
}

async function extractPdfPages(
  filePath: string,
  onPage?: (pageNum: number, totalPages: number) => void
): Promise<{
  totalPages: number;
  pages: Array<{ pageNumber: number; text: string }>;
  tocText: string;
}> {
  const pdfjs = (await dynamicImport('pdfjs-dist/legacy/build/pdf.mjs')) as {
    getDocument: (params: Record<string, unknown>) => { promise: Promise<unknown> };
    GlobalWorkerOptions?: { workerSrc: string };
  };

  if (pdfjs.GlobalWorkerOptions) {
    try {
      const workerPath = require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(workerPath).href;
    } catch {
      // ignore if worker path resolution is not needed in Node
    }
  }

  const data = new Uint8Array(fs.readFileSync(filePath));
  const loadingTask = pdfjs.getDocument({
    data,
    useWorkerFetch: false,
    isEvalSupported: false,
    verbosity: 0
  });
  const pdfDoc = (await loadingTask.promise) as {
    numPages: number;
    getOutline?: () => Promise<PdfOutlineItem[] | null>;
    getDestination?: (dest: string) => Promise<unknown[] | null>;
    getPageIndex?: (ref: unknown) => Promise<number>;
    getPage: (n: number) => Promise<{
      getTextContent: () => Promise<{ items: Array<{ str?: string }> }>;
      cleanup?: () => void;
    }>;
    destroy?: () => Promise<void>;
  };

  const totalPages = pdfDoc.numPages;
  const pages: Array<{ pageNumber: number; text: string }> = [];
  let tocText = await extractPdfOutlineText(pdfDoc);

  for (let i = 1; i <= totalPages; i++) {
    const page = await pdfDoc.getPage(i);
    const content = await page.getTextContent();
    const pageText = content.items
      .map((item) => item.str || '')
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (pageText) {
      pages.push({ pageNumber: i, text: pageText });
    }
    page.cleanup?.();

    if (onPage && (i % 10 === 0 || i === totalPages)) {
      onPage(i, totalPages);
    }
    // Yield to event loop so Electron UI stays responsive on 600+ page textbooks
    if (i % 12 === 0) {
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }

  if (!tocText) {
    tocText = buildFallbackTocFromPages(pages);
  }

  if (pdfDoc.destroy) {
    await pdfDoc.destroy().catch(() => {});
  }
  return { totalPages, pages, tocText };
}

function parseMarkdownSections(content: string): Array<{ heading?: string; text: string }> {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const sections: Array<{ heading?: string; text: string }> = [];
  let currentHeading: string | undefined;
  let buffer: string[] = [];

  for (const line of lines) {
    const m = line.match(/^(#{1,4})\s+(.+)$/);
    if (m) {
      const joined = buffer.join('\n').trim();
      if (joined) sections.push({ heading: currentHeading, text: joined });
      currentHeading = m[2].trim();
      buffer = [line];
    } else {
      buffer.push(line);
    }
  }
  const tail = buffer.join('\n').trim();
  if (tail) sections.push({ heading: currentHeading, text: tail });
  return sections;
}

export class LocalIndexer {
  private indexQueue: Promise<unknown> = Promise.resolve();

  constructor(
    private db: LocalDatabase,
    private onProgress?: (ev: IndexProgressEvent) => void
  ) {}

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.indexQueue.then(task, task);
    this.indexQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  async indexLocalFile(notebookId: string, filePath: string): Promise<Source> {
    return this.enqueue(() => this.runIndexLocalFile(notebookId, filePath));
  }

  private async runIndexLocalFile(notebookId: string, filePath: string): Promise<Source> {
    const ext = path.extname(filePath).toLowerCase();
    const title = path.basename(filePath, ext);
    const stat = fs.statSync(filePath);
    const now = Date.now();

    let type: Source['type'] = 'markdown';
    if (ext === '.pdf') type = 'pdf';
    else if (ext === '.srt' || ext === '.vtt') type = 'course';

    // Reuse existing source if same filePath in this notebook
    const existing = this.db
      .listSources(notebookId)
      .find((s) => s.filePath && path.resolve(s.filePath) === path.resolve(filePath));

    const source: Source = existing
      ? { ...existing, status: 'indexing', errorMessage: undefined, updatedAt: now }
      : {
          id: crypto.randomUUID(),
          notebookId,
          title,
          type,
          filePath,
          status: 'indexing',
          chunkCount: 0,
          enabled: true,
          fileSize: stat.size,
          createdAt: now,
          updatedAt: now
        };

    this.db.upsertSource(source);
    this.onProgress?.({
      sourceId: source.id,
      notebookId,
      title: source.title,
      status: 'indexing'
    });

    try {
      const chunks: Chunk[] = [];
      let chunkIndex = 0;

      if (type === 'pdf') {
        const { totalPages, pages, tocText } = await extractPdfPages(filePath, (currentPage, total) => {
          this.onProgress?.({
            sourceId: source.id,
            notebookId,
            title: source.title,
            currentPage,
            totalPages: total,
            status: 'indexing'
          });
        });

        source.pageCount = totalPages;
        if (tocText) {
          chunks.push({
            id: crypto.randomUUID(),
            sourceId: source.id,
            notebookId,
            chunkIndex: -1,
            text: tocText,
            pageNumber: 1,
            heading: '__TOC__'
          });
        }
        for (const p of pages) {
          for (const piece of splitIntoChunks(p.text)) {
            chunks.push({
              id: crypto.randomUUID(),
              sourceId: source.id,
              notebookId,
              chunkIndex: chunkIndex++,
              text: piece,
              pageNumber: p.pageNumber
            });
          }
        }
      } else if (type === 'course') {
        const raw = fs.readFileSync(filePath, 'utf-8');
        const segments = parseSubtitleText(raw);
        for (const seg of segments) {
          chunks.push({
            id: crypto.randomUUID(),
            sourceId: source.id,
            notebookId,
            chunkIndex: chunkIndex++,
            text: seg.text,
            timestampSec: seg.timestampSec
          });
        }
      } else {
        const raw = fs.readFileSync(filePath, 'utf-8');
        const sections = parseMarkdownSections(raw);
        const headings = sections.map((s) => s.heading).filter((h): h is string => Boolean(h));
        if (headings.length >= 3) {
          chunks.push({
            id: crypto.randomUUID(),
            sourceId: source.id,
            notebookId,
            chunkIndex: -1,
            text: `【文档目录结构】\n${headings.slice(0, 100).map((h) => `- ${h}`).join('\n')}`.slice(0, 4000),
            heading: '__TOC__'
          });
        }
        for (const sec of sections) {
          for (const piece of splitIntoChunks(sec.text)) {
            chunks.push({
              id: crypto.randomUUID(),
              sourceId: source.id,
              notebookId,
              chunkIndex: chunkIndex++,
              text: piece,
              heading: sec.heading
            });
          }
        }
      }

      this.db.replaceSourceChunks(source.id, chunks);
      source.chunkCount = chunks.length;
      source.status = 'ready';
      source.updatedAt = Date.now();
      this.db.upsertSource(source);
      // Auto-build fine-grained section-level index immediately on import (0-token)
      try {
        this.db.rebuildBookChapters(source);
      } catch {
        // non-fatal
      }

      this.onProgress?.({
        sourceId: source.id,
        notebookId,
        title: source.title,
        status: 'ready'
      });
      return source;
    } catch (err) {
      source.status = 'error';
      source.errorMessage = err instanceof Error ? err.message : String(err);
      source.updatedAt = Date.now();
      this.db.upsertSource(source);

      this.onProgress?.({
        sourceId: source.id,
        notebookId,
        title: source.title,
        status: 'error',
        message: source.errorMessage
      });
      return source;
    }
  }

  async indexWebOrCourseUrl(
    notebookId: string,
    payload: { title?: string; url: string; manualTranscript?: string; kind: 'course' | 'web' }
  ): Promise<Source> {
    const now = Date.now();
    let resolvedTitle = payload.title?.trim() || payload.url;
    let bodyText = payload.manualTranscript?.trim() || '';

    if (!bodyText && payload.url) {
      try {
        const res = await fetch(payload.url, {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36'
          }
        });
        if (res.ok) {
          const html = await res.text();
          const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
          if (titleMatch && !payload.title?.trim()) {
            resolvedTitle = titleMatch[1].replace(/\s+/g, ' ').trim();
          }
          const descMatch = html.match(
            /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i
          );
          const stripped = html
            .replace(/<script[\s\S]*?<\/script>/gi, ' ')
            .replace(/<style[\s\S]*?<\/style>/gi, ' ')
            .replace(/<[^>]+>/g, '\n')
            .replace(/\n{2,}/g, '\n')
            .trim();
          bodyText = [descMatch?.[1] || '', stripped.slice(0, 20000)].filter(Boolean).join('\n\n');
        }
      } catch {
        // Network fetch may be blocked or offline; fall back to metadata-only source
      }
    }

    const source: Source = {
      id: crypto.randomUUID(),
      notebookId,
      title: resolvedTitle,
      type: payload.kind,
      url: payload.url,
      status: 'ready',
      chunkCount: 0,
      enabled: true,
      createdAt: now,
      updatedAt: now
    };
    this.db.upsertSource(source);

    const chunks: Chunk[] = [];
    let idx = 0;

    if (bodyText.includes('-->')) {
      const segs = parseSubtitleText(bodyText);
      for (const seg of segs) {
        chunks.push({
          id: crypto.randomUUID(),
          sourceId: source.id,
          notebookId,
          chunkIndex: idx++,
          text: seg.text,
          timestampSec: seg.timestampSec
        });
      }
    } else if (bodyText) {
      for (const piece of splitIntoChunks(bodyText)) {
        chunks.push({
          id: crypto.randomUUID(),
          sourceId: source.id,
          notebookId,
          chunkIndex: idx++,
          text: piece
        });
      }
    } else {
      chunks.push({
        id: crypto.randomUUID(),
        sourceId: source.id,
        notebookId,
        chunkIndex: 0,
        text: `在线资料链接：${payload.url}`
      });
    }

    this.db.replaceSourceChunks(source.id, chunks);
    source.chunkCount = chunks.length;
    this.db.upsertSource(source);
    return source;
  }

  async importFolderAsNotebooks(
    rootFolder: string
  ): Promise<{ notebooksCreated: number; filesIndexed: number }> {
    const entries = fs.readdirSync(rootFolder, { withFileTypes: true });
    const subDirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith('_') && !e.name.startsWith('.'));

    let notebooksCreated = 0;
    let filesIndexed = 0;
    const supportedExts = new Set(['.pdf', '.md', '.txt', '.srt', '.vtt']);

    const importFilesIntoNotebook = async (nb: Notebook, dirPath: string) => {
      const items = fs.readdirSync(dirPath, { withFileTypes: true });
      for (const item of items) {
        if (item.isFile() && supportedExts.has(path.extname(item.name).toLowerCase())) {
          await this.indexLocalFile(nb.id, path.join(dirPath, item.name));
          filesIndexed++;
        }
      }
    };

    if (subDirs.length > 0) {
      const existingNbs = this.db.listNotebooks();
      for (const dir of subDirs) {
        const cleanTitle = dir.name.replace(/^\d+_/, '').trim() || dir.name;
        let nb = existingNbs.find((n) => n.title === cleanTitle || n.title === dir.name);
        if (!nb) {
          const now = Date.now();
          nb = this.db.upsertNotebook({
            id: crypto.randomUUID(),
            title: cleanTitle,
            description: `本地目录关联：${path.join(rootFolder, dir.name)}`,
            createdAt: now,
            updatedAt: now
          });
          notebooksCreated++;
        }
        await importFilesIntoNotebook(nb, path.join(rootFolder, dir.name));
      }
    } else {
      // Single folder -> single notebook
      const cleanTitle = path.basename(rootFolder);
      const now = Date.now();
      const nb = this.db.upsertNotebook({
        id: crypto.randomUUID(),
        title: cleanTitle,
        description: `本地目录关联：${rootFolder}`,
        createdAt: now,
        updatedAt: now
      });
      notebooksCreated++;
      await importFilesIntoNotebook(nb, rootFolder);
    }

    return { notebooksCreated, filesIndexed };
  }
}
