import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Chunk, Source } from '../src/core/types';
import { LocalDatabase } from './db';
import { sanitizeFileName } from './notesFs';
import { autoFixCommonLatex } from '../src/core/latexChecker';

function registerGeneratedMdSource(
  db: LocalDatabase,
  parentSrc: Source,
  folderPath: string,
  suffixTag: string
): void {
  const pageFiles = fs
    .readdirSync(folderPath)
    .filter((f) => /^page-\d+\.md$/i.test(f))
    .sort();
  if (pageFiles.length === 0) return;

  const pageEntries: Array<{ page: number; text: string }> = [];
  for (const f of pageFiles) {
    const m = f.match(/page-(\d+)\.md/i);
    const pageNum = m ? parseInt(m[1], 10) : 1;
    const raw = fs.readFileSync(path.join(folderPath, f), 'utf-8');
    // Strip YAML frontmatter for clean combined reading
    const body = raw.replace(/^---[\s\S]*?---\s*/m, '').trim();
    pageEntries.push({ page: pageNum, text: body });
  }

  const combinedPath = path.join(folderPath, 'ALL_COMBINED.md');
  const combinedContent = [
    `# ${parentSrc.title}（${suffixTag} · 共 ${pageEntries.length} 页）`,
    '',
    ...pageEntries.map((e) => e.text)
  ].join('\n\n---\n\n');
  fs.writeFileSync(combinedPath, combinedContent, 'utf-8');

  const now = Date.now();
  const existing = db
    .listSources(parentSrc.notebookId)
    .find((s) => s.filePath && path.resolve(s.filePath) === path.resolve(combinedPath));

  const minP = pageEntries[0].page;
  const maxP = pageEntries[pageEntries.length - 1].page;
  const title = `[${suffixTag}] ${parentSrc.title} (P.${minP}${maxP > minP ? `–${maxP}` : ''})`;

  const mdSource: Source = existing
    ? {
        ...existing,
        title,
        status: 'ready',
        pageCount: pageEntries.length,
        chunkCount: pageEntries.length,
        fileSize: Buffer.byteLength(combinedContent, 'utf-8'),
        updatedAt: now
      }
    : {
        id: crypto.randomUUID(),
        notebookId: parentSrc.notebookId,
        title,
        type: 'markdown',
        filePath: combinedPath,
        status: 'ready',
        pageCount: pageEntries.length,
        chunkCount: pageEntries.length,
        enabled: true,
        fileSize: Buffer.byteLength(combinedContent, 'utf-8'),
        createdAt: now,
        updatedAt: now
      };

  const chunks: Chunk[] = pageEntries.map((e, idx) => ({
    id: crypto.randomUUID(),
    sourceId: mdSource.id,
    notebookId: parentSrc.notebookId,
    chunkIndex: idx,
    text: e.text,
    pageNumber: e.page
  }));

  db.upsertSource(mdSource);
  db.replaceSourceChunks(mdSource.id, chunks);
}

export interface PaginatedExportResult {
  folderPath: string;
  filePath: string;
  pageCount: number;
  charCount: number;
  files: string[];
}

function padPage(p: number): string {
  return String(p).padStart(4, '0');
}

function rebuildFolderIndexReadme(
  folderPath: string,
  title: string,
  sourceFile: string,
  modeLabel: 'PDF 文本层分页导出' | 'AI 视觉公式分页 OCR'
): string {
  const existingPageFiles = fs
    .readdirSync(folderPath)
    .filter((f) => /^page-\d+\.md$/i.test(f))
    .sort();

  const lines: string[] = [
    '---',
    `title: "${title.replace(/"/g, '\\"')}"`,
    `mode: "${modeLabel}"`,
    `sourceFile: "${sourceFile.replace(/\\/g, '/')}"`,
    `exportedPages: ${existingPageFiles.length}`,
    `updatedAt: ${new Date().toISOString()}`,
    '---',
    '',
    `# ${title}（${modeLabel}）`,
    '',
    `共已分页转换 **${existingPageFiles.length}** 页，点击下方页码即可打开对应单页 Markdown：`,
    ''
  ];

  for (const file of existingPageFiles) {
    const m = file.match(/page-(\d+)\.md/i);
    const pageNum = m ? parseInt(m[1], 10) : 0;
    lines.push(`- [第 ${pageNum} 页](./${file})`);
  }
  lines.push('');

  const readmePath = path.join(folderPath, 'README.md');
  fs.writeFileSync(readmePath, lines.join('\n'), 'utf-8');
  return readmePath;
}

export function exportSourcePdfToMarkdown(
  db: LocalDatabase,
  dataDir: string,
  sourceId: string,
  selectedPages?: number[]
): PaginatedExportResult {
  const src = db.getSource(sourceId);
  if (!src) {
    throw new Error('未找到目标资料');
  }
  const chunks = db.listChunksBySource(sourceId);
  if (chunks.length === 0) {
    throw new Error('该 PDF 尚未提取到文本层内容，请改用「AI 视觉公式 OCR」分页识别');
  }

  // Group chunks by pageNumber
  const byPage = new Map<number, string[]>();
  for (const c of chunks) {
    const p = c.pageNumber ?? 1;
    const list = byPage.get(p) || [];
    list.push(c.text);
    byPage.set(p, list);
  }

  const allAvailablePages = Array.from(byPage.keys()).sort((a, b) => a - b);
  const targetPages =
    selectedPages && selectedPages.length > 0
      ? Array.from(new Set(selectedPages.filter((p) => Number.isInteger(p) && p >= 1))).sort(
          (a, b) => a - b
        )
      : allAvailablePages;

  if (targetPages.length === 0) {
    throw new Error('未选择任何有效页码');
  }

  const folderName = `${sanitizeFileName(src.title)}_MD`;
  const folderPath = path.join(dataDir, 'exports', folderName);
  fs.mkdirSync(folderPath, { recursive: true });

  const writtenFiles: string[] = [];
  let totalChars = 0;

  for (const p of targetPages) {
    const rawText = (byPage.get(p) || []).join('\n\n').trim();
    const body = rawText
      ? autoFixCommonLatex(rawText)
      : '（该页未提取到文本层内容，建议使用「AI 视觉公式 OCR」重新识别此页）';

    const pageDoc = [
      '---',
      `title: "${src.title.replace(/"/g, '\\"')}"`,
      `page: ${p}`,
      `mode: "text-layer-md"`,
      `exportedAt: ${new Date().toISOString()}`,
      '---',
      '',
      `# ${src.title} · 第 ${p} 页`,
      '',
      body,
      ''
    ].join('\n');

    const fileName = `page-${padPage(p)}.md`;
    const fullPath = path.join(folderPath, fileName);
    fs.writeFileSync(fullPath, pageDoc, 'utf-8');
    writtenFiles.push(fullPath);
    totalChars += pageDoc.length;
  }

  const readmePath = rebuildFolderIndexReadme(
    folderPath,
    src.title,
    src.filePath || '',
    'PDF 文本层分页导出'
  );

  // Automatically register combined Markdown into the dedicated MD Documents shelf
  registerGeneratedMdSource(db, src, folderPath, 'MD');

  return {
    folderPath,
    filePath: readmePath,
    pageCount: targetPages.length,
    charCount: totalChars,
    files: writtenFiles
  };
}

export function saveOcrPagesToFolder(
  db: LocalDatabase,
  dataDir: string,
  sourceId: string,
  pages: Array<{ page: number; content: string }>
): PaginatedExportResult {
  const src = db.getSource(sourceId);
  if (!src) {
    throw new Error('未找到目标资料');
  }
  if (!pages || pages.length === 0) {
    throw new Error('没有可保存的 OCR 页面内容');
  }

  const folderName = `${sanitizeFileName(src.title)}_OCR`;
  const folderPath = path.join(dataDir, 'exports', folderName);
  fs.mkdirSync(folderPath, { recursive: true });

  const writtenFiles: string[] = [];
  let totalChars = 0;

  for (const item of pages) {
    const p = Math.max(1, Math.floor(item.page));
    const body = autoFixCommonLatex(item.content || '');
    const pageDoc = [
      '---',
      `title: "${src.title.replace(/"/g, '\\"')}"`,
      `page: ${p}`,
      `mode: "vision-ocr-md"`,
      `exportedAt: ${new Date().toISOString()}`,
      '---',
      '',
      `# ${src.title} · 第 ${p} 页（AI 视觉 OCR）`,
      '',
      body,
      ''
    ].join('\n');

    const fileName = `page-${padPage(p)}.md`;
    const fullPath = path.join(folderPath, fileName);
    fs.writeFileSync(fullPath, pageDoc, 'utf-8');
    writtenFiles.push(fullPath);
    totalChars += pageDoc.length;
  }

  const readmePath = rebuildFolderIndexReadme(
    folderPath,
    src.title,
    src.filePath || '',
    'AI 视觉公式分页 OCR'
  );

  // Automatically register combined LaTeX Markdown into the dedicated MD Documents shelf
  registerGeneratedMdSource(db, src, folderPath, 'LaTeX-MD');

  return {
    folderPath,
    filePath: readmePath,
    pageCount: pages.length,
    charCount: totalChars,
    files: writtenFiles
  };
}
