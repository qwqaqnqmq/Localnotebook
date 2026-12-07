import React, { useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  BookmarkPlus,
  CheckCircle2,
  FileCode2,
  FolderOpen,
  Loader2,
  ScanText,
  Square,
  X
} from 'lucide-react';
import { streamChatCompletion } from '../core/aiClient';
import { autoFixCommonLatex } from '../core/latexChecker';
import { MODAL_BLOOM } from '../core/motion';
import { AppSettings, Source } from '../core/types';
import { platform } from '../platform';
import { MarkdownView } from './MarkdownView';

export type ConvertMode = 'md' | 'ocr';

interface PdfConvertModalProps {
  source: Source;
  pdfDoc: PDFDocumentProxy;
  currentPage: number;
  totalPages: number;
  initialMode: ConvertMode;
  settings?: AppSettings;
  onClose: () => void;
  onSaveSelectionToNote: (text: string, source: Source, page?: number) => void;
}

/**
 * Parses expressions like "1-5, 8, 12-15" into sorted unique 1-based page numbers within [1, maxPage].
 */
export function parsePageExpression(expr: string, maxPage: number): number[] {
  const result = new Set<number>();
  const parts = expr
    .replace(/，/g, ',')
    .replace(/[～~—–]/g, '-')
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const part of parts) {
    if (part.includes('-')) {
      const [aStr, bStr] = part.split('-');
      const a = parseInt(aStr, 10);
      const b = parseInt(bStr, 10);
      if (Number.isFinite(a) && Number.isFinite(b)) {
        const start = Math.max(1, Math.min(a, b));
        const end = Math.min(maxPage, Math.max(a, b));
        for (let p = start; p <= end; p++) result.add(p);
      }
    } else {
      const n = parseInt(part, 10);
      if (Number.isFinite(n) && n >= 1 && n <= maxPage) {
        result.add(n);
      }
    }
  }
  return Array.from(result).sort((a, b) => a - b);
}

async function renderPdfPageToPngDataUrl(pdfDoc: PDFDocumentProxy, pageNum: number): Promise<string> {
  const page = await pdfDoc.getPage(pageNum);
  const viewport = page.getViewport({ scale: 1.65 });
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建离屏画布');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvas.toDataURL('image/png');
}

export const PdfConvertModal: React.FC<PdfConvertModalProps> = ({
  source,
  pdfDoc,
  currentPage,
  totalPages,
  initialMode,
  settings,
  onClose,
  onSaveSelectionToNote
}) => {
  const [mode, setMode] = useState<ConvertMode>(initialMode);
  const [aiLatexRefine, setAiLatexRefine] = useState<boolean>(true);
  const [rangeKind, setRangeKind] = useState<'current' | 'range' | 'custom' | 'all'>(
    initialMode === 'ocr' ? 'current' : 'range'
  );
  const [startPage, setStartPage] = useState<number>(currentPage);
  const [endPage, setEndPage] = useState<number>(
    Math.min(totalPages, initialMode === 'ocr' ? currentPage : currentPage + 4)
  );
  const [customExpr, setCustomExpr] = useState<string>(
    `${currentPage}-${Math.min(totalPages, currentPage + 4)}`
  );

  // Execution state
  const [running, setRunning] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [progressPct, setProgressPct] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [exportResult, setExportResult] = useState<{
    folderPath: string;
    pageCount: number;
    charCount: number;
  } | null>(null);

  // Paginated preview for OCR results
  const [ocrPages, setOcrPages] = useState<Array<{ page: number; content: string }>>([]);
  const [previewPage, setPreviewPage] = useState<number | null>(null);
  const cancelRef = useRef(false);

  const selectedPages = useMemo<number[]>(() => {
    if (rangeKind === 'current') return [currentPage];
    if (rangeKind === 'all') {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    if (rangeKind === 'range') {
      const a = Math.max(1, Math.min(totalPages, startPage || 1));
      const b = Math.max(1, Math.min(totalPages, endPage || a));
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      const arr: number[] = [];
      for (let p = lo; p <= hi; p++) arr.push(p);
      return arr;
    }
    return parsePageExpression(customExpr, totalPages);
  }, [rangeKind, currentPage, totalPages, startPage, endPage, customExpr]);

  const previewSummary = useMemo(() => {
    if (selectedPages.length === 0) return '未选中有效页码';
    if (selectedPages.length <= 8) return selectedPages.join(', ');
    return `${selectedPages.slice(0, 5).join(', ')} ... ${selectedPages.slice(-2).join(', ')}`;
  }, [selectedPages]);

  const folderSuffix = mode === 'md' ? '_MD' : '_OCR';

  const handleRunMdExport = async () => {
    if (selectedPages.length === 0 || running) return;
    setRunning(true);
    setErrorMsg(null);
    setExportResult(null);
    setOcrPages([]);
    cancelRef.current = false;

    const provider =
      settings?.providers.find((p) => p.id === settings.activeProviderId) ||
      settings?.providers[0];
    const canUseAiRefine =
      aiLatexRefine && provider && (provider.kind === 'ollama' || Boolean(provider.apiKey));

    try {
      if (canUseAiRefine && provider) {
        // Efficient Text-Model LaTeX Formula Reconstruction (20x cheaper than Vision OCR!)
        const allChunks = await platform.listChunksBySource(source.id);
        const byPage = new Map<number, string>();
        for (const c of allChunks) {
          if (c.heading === '__TOC__' || c.pageNumber == null) continue;
          byPage.set(c.pageNumber, (byPage.get(c.pageNumber) ? `${byPage.get(c.pageNumber)}\n` : '') + c.text);
        }

        const completedMap = new Map<number, string>();
        const total = selectedPages.length;
        const concurrency = provider.kind === 'ollama' ? 2 : 6;
        let cursor = 0;
        let finishedCount = 0;

        const systemPrompt =
          '你是学术教材 LaTeX Markdown 排版专家。将输入的 PDF 抽取文本精准还原为干净 Markdown：1. 所有行内公式用 $...$，独立公式用 $$...$$，完整修复断裂的上下标、分式、积分、矢量和希腊字母；2. 保留章节标题与全部正文推导，去掉多余页眉页脚和乱码空格；3. 只输出还原后的 Markdown 正文，不要加任何开场白或解释。';

        const worker = async () => {
          while (!cancelRef.current) {
            const idx = cursor++;
            if (idx >= total) break;
            const p = selectedPages[idx];
            const rawText = (byPage.get(p) || '').trim();
            if (!rawText) {
              completedMap.set(p, '（该页无文本层，请改用「AI 视觉 OCR」识别扫描图）');
            } else {
              try {
                const refined = await streamChatCompletion(
                  provider,
                  [
                    { role: 'system', content: systemPrompt },
                    { role: 'user', content: `【教材】${source.title} 第 ${p} 页\n\n${rawText}` }
                  ],
                  () => {}
                );
                completedMap.set(p, autoFixCommonLatex(refined || rawText));
              } catch {
                completedMap.set(p, autoFixCommonLatex(rawText));
              }
            }
            finishedCount++;
            setProgressText(
              `正在 ${concurrency} 路并行还原 LaTeX 公式：已完成 ${finishedCount} / ${total} 页（最新 P.${p}）...`
            );
            setProgressPct(Math.round((finishedCount / total) * 95));
            const ordered = selectedPages
              .filter((pg) => completedMap.has(pg))
              .map((pg) => ({ page: pg, content: completedMap.get(pg)! }));
            setOcrPages(ordered);
            if (finishedCount === 1) setPreviewPage(p);
          }
        };

        await Promise.all(
          Array.from({ length: Math.min(concurrency, total) }, () => worker())
        );

        const completed = selectedPages
          .filter((pg) => completedMap.has(pg))
          .map((pg) => ({ page: pg, content: completedMap.get(pg)! }));

        if (completed.length > 0) {
          setProgressText('正在写入分页 MD 并同步到左侧「MD 文档」栏位...');
          setProgressPct(96);
          const res = await platform.saveOcrPagesToFolder(source.id, completed);
          setProgressPct(100);
          setProgressText('');
          setExportResult({
            folderPath: res.folderPath,
            pageCount: res.pageCount,
            charCount: res.charCount
          });
          window.dispatchEvent(new CustomEvent('localnotebook:sources-updated'));
        }
      } else {
        setProgressText(`正在按页导出 ${selectedPages.length} 页到文件夹...`);
        setProgressPct(45);
        const res = await platform.exportPdfToMarkdown(source.id, selectedPages);
        setProgressPct(100);
        setProgressText('');
        setExportResult({
          folderPath: res.folderPath,
          pageCount: res.pageCount,
          charCount: res.charCount
        });
        window.dispatchEvent(new CustomEvent('localnotebook:sources-updated'));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const handleRunOcrExport = async () => {
    if (selectedPages.length === 0 || running) return;
    const provider =
      settings?.providers.find((p) => p.id === settings.activeProviderId) ||
      settings?.providers[0];
    if (!provider || (provider.kind !== 'ollama' && !provider.apiKey)) {
      setErrorMsg('请先在「模型设置」中配置支持视觉识别的模型 API Key（如 Gemini / GPT-4o）');
      return;
    }

    cancelRef.current = false;
    setRunning(true);
    setErrorMsg(null);
    setExportResult(null);
    setOcrPages([]);
    setPreviewPage(null);

    const prompt =
      '请精准识别这张教材页面的全部文字与数学公式，输出为结构清晰的 Markdown。所有行内公式用 $...$，独立公式用 $$...$$，不要遗漏推导步骤。';

    const completed: Array<{ page: number; content: string }> = [];

    try {
      for (let i = 0; i < selectedPages.length; i++) {
        if (cancelRef.current) break;
        const pageNum = selectedPages[i];
        setProgressText(
          `正在视觉 OCR 识别第 ${i + 1} / ${selectedPages.length} 页（原书第 ${pageNum} 页）...`
        );
        setProgressPct(Math.round((i / selectedPages.length) * 100));

        const dataUrl = await renderPdfPageToPngDataUrl(pdfDoc, pageNum);
        const base64 = dataUrl.split(',')[1];

        let recognized = '';
        if (provider.kind === 'gemini') {
          const base = (
            provider.baseUrl || 'https://generativelanguage.googleapis.com/v1beta'
          ).replace(/\/+$/, '');
          const url = `${base}/models/${encodeURIComponent(provider.model)}:generateContent?key=${encodeURIComponent(provider.apiKey)}`;
          const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [
                {
                  parts: [
                    { text: prompt },
                    { inlineData: { mimeType: 'image/png', data: base64 } }
                  ]
                }
              ]
            })
          });
          if (!res.ok) throw new Error(`第 ${pageNum} 页 Gemini OCR 失败 (${res.status})`);
          const json = await res.json();
          recognized =
            json.candidates?.[0]?.content?.parts
              ?.map((p: { text?: string }) => p.text || '')
              .join('') || '';
        } else {
          const base = provider.baseUrl.replace(/\/+$/, '');
          const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
          const res = await fetch(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(provider.apiKey ? { Authorization: `Bearer ${provider.apiKey}` } : {})
            },
            body: JSON.stringify({
              model: provider.model,
              messages: [
                {
                  role: 'user',
                  content: [
                    { type: 'text', text: prompt },
                    { type: 'image_url', image_url: { url: dataUrl } }
                  ]
                }
              ]
            })
          });
          if (!res.ok) {
            throw new Error(`第 ${pageNum} 页视觉 OCR 失败 (${res.status})，请确认当前模型支持图片输入`);
          }
          const json = await res.json();
          recognized = json.choices?.[0]?.message?.content || '';
        }

        const cleaned = autoFixCommonLatex(recognized || '（未识别出文本）');
        completed.push({ page: pageNum, content: cleaned });
        setOcrPages([...completed]);
        if (completed.length === 1) setPreviewPage(pageNum);
      }

      if (completed.length > 0) {
        setProgressText('正在按页写入本地 OCR 文件夹并更新 README.md 目录...');
        const saved = await platform.saveOcrPagesToFolder(source.id, completed);
        setProgressPct(100);
        setProgressText('');
        setExportResult({
          folderPath: saved.folderPath,
          pageCount: saved.pageCount,
          charCount: saved.charCount
        });
        window.dispatchEvent(new CustomEvent('localnotebook:sources-updated'));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      // Even if a later page failed, persist already-completed pages so work is never lost
      if (completed.length > 0) {
        try {
          const saved = await platform.saveOcrPagesToFolder(source.id, completed);
          setExportResult({
            folderPath: saved.folderPath,
            pageCount: saved.pageCount,
            charCount: saved.charCount
          });
          window.dispatchEvent(new CustomEvent('localnotebook:sources-updated'));
        } catch {
          // ignore
        }
      }
    } finally {
      setRunning(false);
    }
  };

  const activeOcrPreview = ocrPages.find((p) => p.page === previewPage) || ocrPages[0] || null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-3 backdrop-blur-md">
      <motion.div
        initial={MODAL_BLOOM.initial}
        animate={MODAL_BLOOM.animate}
        exit={MODAL_BLOOM.exit}
        transition={MODAL_BLOOM.transition}
        className="glass-panel flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-[28px] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200/50 px-5 py-3.5 dark:border-white/[0.08]">
          <div className="flex min-w-0 items-center gap-2">
            {mode === 'md' ? (
              <FileCode2 className="h-4 w-4 shrink-0 text-violet-500" />
            ) : (
              <ScanText className="h-4 w-4 shrink-0 text-cyan-500" />
            )}
            <div className="min-w-0">
              <h2 className="truncate font-serif text-base font-semibold">
                分页文件夹转换 · {source.title}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                共 {totalPages} 页 · 每页生成独立 `.md` 文件并自动维护 `README.md` 目录索引
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={onClose}
            className="rounded-full p-1.5 text-slate-400 hover:bg-slate-500/10 disabled:opacity-35"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Mode Switcher */}
          <div className="recessed-well grid grid-cols-2 rounded-2xl p-1 text-xs">
            <button
              type="button"
              disabled={running}
              onClick={() => setMode('md')}
              className={`flex items-center justify-center gap-1.5 rounded-xl py-2 font-medium transition-colors ${
                mode === 'md' ? 'gemini-btn' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <FileCode2 className="h-3.5 w-3.5" />
              高效转 LaTeX MD
            </button>
            <button
              type="button"
              disabled={running}
              onClick={() => setMode('ocr')}
              className={`flex items-center justify-center gap-1.5 rounded-xl py-2 font-medium transition-colors ${
                mode === 'ocr' ? 'gemini-btn' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <ScanText className="h-3.5 w-3.5" />
              AI 视觉公式分页 OCR
            </button>
          </div>

          {mode === 'md' && (
            <div className="flex items-center justify-between gap-2 rounded-2xl border border-indigo-400/30 bg-indigo-500/[0.06] px-3.5 py-2.5 text-xs">
              <div>
                <div className="font-semibold text-indigo-700 dark:text-indigo-200">
                  AI 高效公式精修（推荐 · 自动归集到左侧「MD 文档」栏位）
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  用文本模型精准还原断行公式、上下标、分式与希腊字母为标准 LaTeX，比视觉 OCR 省 95% 费用
                </div>
              </div>
              <button
                type="button"
                disabled={running}
                onClick={() => setAiLatexRefine((v) => !v)}
                className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                  aiLatexRefine
                    ? 'gemini-btn'
                    : 'border border-slate-300/80 text-slate-500 dark:border-white/15 dark:text-slate-400'
                }`}
              >
                {aiLatexRefine ? '已开启' : '纯本地 0 费'}
              </button>
            </div>
          )}

          {/* Page Range Selector */}
          <div className="glass-card space-y-3 rounded-2xl p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold">选择要转换的页数</span>
              <span className="rounded-full bg-indigo-500/12 px-2.5 py-0.5 text-[11px] font-medium text-indigo-600 dark:text-indigo-300">
                已选 {selectedPages.length} 页（{previewSummary}）
              </span>
            </div>

            {/* Quick Presets */}
            <div className="flex flex-wrap gap-1.5 text-xs">
              {[
                { id: 'current' as const, label: `仅当前页 (第 ${currentPage} 页)` },
                { id: 'range' as const, label: '起止区间' },
                { id: 'custom' as const, label: '自定义页码 (如 1-5, 8)' },
                { id: 'all' as const, label: `全部页面 (1–${totalPages})` }
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={running}
                  onClick={() => setRangeKind(opt.id)}
                  className={`rounded-full px-3 py-1 font-medium transition-colors ${
                    rangeKind === opt.id
                      ? 'gemini-btn'
                      : 'bg-slate-200/60 text-slate-600 hover:bg-indigo-500/10 dark:bg-white/[0.06] dark:text-slate-300'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {rangeKind === 'range' && (
              <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                <span>从第</span>
                <input
                  type="number"
                  min={1}
                  max={totalPages}
                  value={startPage}
                  disabled={running}
                  onChange={(e) => setStartPage(Number(e.target.value))}
                  className="w-20 rounded-xl border border-slate-300/70 bg-white/65 px-2.5 py-1.5 text-center font-mono outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/65"
                />
                <span>页 到 第</span>
                <input
                  type="number"
                  min={1}
                  max={totalPages}
                  value={endPage}
                  disabled={running}
                  onChange={(e) => setEndPage(Number(e.target.value))}
                  className="w-20 rounded-xl border border-slate-300/70 bg-white/65 px-2.5 py-1.5 text-center font-mono outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/65"
                />
                <span>页</span>
                <button
                  type="button"
                  disabled={running}
                  onClick={() => {
                    setStartPage(currentPage);
                    setEndPage(Math.min(totalPages, currentPage + 4));
                  }}
                  className="ml-auto rounded-full bg-indigo-500/10 px-2.5 py-1 text-[11px] font-medium text-indigo-600 dark:text-indigo-300"
                >
                  当前起 5 页
                </button>
                <button
                  type="button"
                  disabled={running}
                  onClick={() => {
                    setStartPage(currentPage);
                    setEndPage(Math.min(totalPages, currentPage + 9));
                  }}
                  className="rounded-full bg-indigo-500/10 px-2.5 py-1 text-[11px] font-medium text-indigo-600 dark:text-indigo-300"
                >
                  当前起 10 页
                </button>
              </div>
            )}

            {rangeKind === 'custom' && (
              <div className="pt-1">
                <input
                  type="text"
                  disabled={running}
                  value={customExpr}
                  onChange={(e) => setCustomExpr(e.target.value)}
                  placeholder="输入页码或区间，用逗号分隔，例如：1-5, 8, 12-15"
                  className="w-full rounded-xl border border-slate-300/70 bg-white/65 px-3 py-2 font-mono text-xs outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/65"
                />
              </div>
            )}

            {/* Output Folder Structure Preview */}
            <div className="rounded-xl bg-slate-500/[0.06] px-3 py-2 font-mono text-[11px] text-slate-600 dark:text-slate-300">
              <div>输出目录结构：</div>
              <div className="mt-0.5 text-indigo-600 dark:text-indigo-300">
                data/exports/{source.title.slice(0, 26)}
                {folderSuffix}/
              </div>
              <div className="pl-3 text-slate-500 dark:text-slate-400">
                ├── README.md（总目录索引）
                <br />
                └── page-{String(selectedPages[0] || currentPage).padStart(4, '0')}.md
                {selectedPages.length > 1
                  ? ` … page-${String(selectedPages[selectedPages.length - 1]).padStart(4, '0')}.md（共 ${selectedPages.length} 个分页文件）`
                  : ''}
              </div>
            </div>

            {mode === 'ocr' && selectedPages.length > 12 && (
              <div className="rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300">
                提示：当前选择了 {selectedPages.length} 页进行 AI 视觉 OCR，每页将调用一次多模态模型接口；转换过程中随时可点击「停止」，已完成页面会自动保存。
              </div>
            )}
          </div>

          {/* Live Progress Bar */}
          {running && (
            <div className="glass-card space-y-2 rounded-2xl p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-medium">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500" />
                  {progressText}
                </span>
                <span className="font-mono text-[11px] text-slate-500">{progressPct}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200/70 dark:bg-white/10">
                <div
                  style={{ width: `${progressPct}%` }}
                  className="gemini-btn h-full rounded-full transition-all duration-300"
                />
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-2xl border border-rose-400/40 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          {/* Export Result Banner */}
          {exportResult && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 text-xs">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <div>
                  <div className="font-semibold">
                    已分页输出 {exportResult.pageCount} 页（约{' '}
                    {Math.max(1, Math.round(exportResult.charCount / 1000))}k 字）
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[10.5px] opacity-85">
                    {exportResult.folderPath}
                  </div>
                </div>
              </div>
              {platform.isDesktop && (
                <button
                  type="button"
                  onClick={() => platform.openPathInExplorer(exportResult.folderPath)}
                  className="gemini-btn flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  打开输出文件夹
                </button>
              )}
            </div>
          )}

          {/* Paginated OCR Result Preview Tabs */}
          {ocrPages.length > 0 && activeOcrPreview && (
            <div className="glass-card space-y-2.5 rounded-2xl p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1">
                  {ocrPages.map((p) => (
                    <button
                      key={p.page}
                      type="button"
                      onClick={() => setPreviewPage(p.page)}
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                        activeOcrPreview.page === p.page
                          ? 'gemini-btn'
                          : 'bg-slate-200/60 text-slate-600 hover:bg-indigo-500/10 dark:bg-white/[0.06] dark:text-slate-300'
                      }`}
                    >
                      第 {p.page} 页
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onSaveSelectionToNote(activeOcrPreview.content, source, activeOcrPreview.page)
                  }
                  className="flex items-center gap-1 rounded-full bg-emerald-500/15 px-3 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
                >
                  <BookmarkPlus className="h-3 w-3" />
                  本页存入笔记
                </button>
              </div>
              <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200/50 bg-white/40 p-3 text-xs dark:border-white/10 dark:bg-slate-950/35">
                <MarkdownView content={activeOcrPreview.content} />
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-slate-200/50 px-5 py-3.5 dark:border-white/[0.08]">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            同一本书多次分页转换会自动合并更新目录 `README.md`
          </span>
          <div className="flex items-center gap-2">
            {running && mode === 'ocr' ? (
              <button
                type="button"
                onClick={() => {
                  cancelRef.current = true;
                }}
                className="flex items-center gap-1.5 rounded-full bg-rose-500 px-4 py-2 text-xs font-medium text-white hover:bg-rose-600"
              >
                <Square className="h-3.5 w-3.5" />
                停止并保存已完成页
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={running}
                  onClick={onClose}
                  className="rounded-full px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-500/10 dark:text-slate-300"
                >
                  关闭
                </button>
                <button
                  type="button"
                  disabled={running || selectedPages.length === 0}
                  onClick={mode === 'md' ? handleRunMdExport : handleRunOcrExport}
                  className="gemini-btn flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-medium disabled:opacity-45"
                >
                  {running ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : mode === 'md' ? (
                    <FileCode2 className="h-3.5 w-3.5" />
                  ) : (
                    <ScanText className="h-3.5 w-3.5" />
                  )}
                  开始分页{mode === 'md' ? '转 MD' : '视觉 OCR'}（{selectedPages.length} 页）
                </button>
              </>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
};
