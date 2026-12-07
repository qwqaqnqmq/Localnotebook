import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import {
  BookOpen,
  BrainCircuit,
  ChevronLeft,
  ChevronRight,
  Eye,
  ExternalLink,
  FileCode2,
  FileText,
  FolderOpen,
  Hand,
  Loader2,
  Maximize2,
  MessageSquarePlus,
  MousePointer2,
  ScanText,
  StickyNote,
  Video,
  X,
  ZoomIn,
  ZoomOut
} from 'lucide-react';
import { buildCourseJumpUrl, formatSeconds } from '../core/courseParser';
import { AppSettings, Chunk, Source } from '../core/types';
import { platform } from '../platform';
import { MarkdownView } from './MarkdownView';
import { ConvertMode, PdfConvertModal } from './PdfConvertModal';

pdfjsLib.GlobalWorkerOptions.workerSrc = './pdf.worker.min.mjs';

interface SourceReaderProps {
  source: Source | null;
  settings?: AppSettings;
  targetPage?: number;
  targetTimestampSec?: number;
  onPageChange?: (source: Source, pageNumber: number, totalPages: number) => void;
  onAskAboutSelection: (text: string, source: Source, page?: number, promptPrefix?: string) => void;
  onSaveSelectionToNote: (text: string, source: Source, page?: number) => void;
  onAddSelectionToMastery?: (text: string, source: Source, page?: number) => void;
}

export const SourceReader: React.FC<SourceReaderProps> = ({
  source,
  settings,
  targetPage,
  targetTimestampSec,
  onPageChange,
  onAskAboutSelection,
  onSaveSelectionToNote,
  onAddSelectionToMastery
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);

  // Fit mode & scale
  const [fitMode, setFitMode] = useState<'width' | 'page' | 'manual'>('width');
  const [scale, setScale] = useState(1.0);
  const [displayScale, setDisplayScale] = useState(1.0);
  const [renderedSize, setRenderedSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [containerSize, setContainerSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [paperMode, setPaperMode] = useState<'dark' | 'sepia' | 'original'>('original');

  const [pageInput, setPageInput] = useState('1');
  const [markdownText, setMarkdownText] = useState('');
  const [courseChunks, setCourseChunks] = useState<Chunk[]>([]);
  const [selectionText, setSelectionText] = useState('');
  const [pageTextMissing, setPageTextMissing] = useState(false);

  // Plugins state: Paginated PDF -> MD & Vision OCR Modal
  const [convertModalMode, setConvertModalMode] = useState<ConvertMode | null>(null);

  // PDF Wheel Page-Turn & Markdown Drag-to-Scroll states
  const [wheelPageTurn, setWheelPageTurn] = useState(true);
  const [mdDragMode, setMdDragMode] = useState(true);
  const [isDraggingMd, setIsDraggingMd] = useState(false);
  const [mdScrollPct, setMdScrollPct] = useState(0);

  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const renderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const activeScaleRef = useRef<number>(1.0);
  const lastWheelTurnRef = useRef<number>(0);
  const wheelAccumRef = useRef<number>(0);
  const mdDragStartRef = useRef<{ y: number; scrollTop: number } | null>(null);
  const mdScrubberRef = useRef<HTMLDivElement>(null);
  const mdScrubbingRef = useRef<boolean>(false);

  // Observe reader viewport size whenever a source is mounted (debounced to prevent canvas thrash)
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const measureNow = () => {
      if (el.clientWidth > 80 && el.clientHeight > 80) {
        setContainerSize((prev) =>
          Math.abs(prev.w - el.clientWidth) < 2 && Math.abs(prev.h - el.clientHeight) < 2
            ? prev
            : { w: el.clientWidth, h: el.clientHeight }
        );
      }
    };
    measureNow();

    let timer: ReturnType<typeof setTimeout> | null = null;
    const ro = new ResizeObserver(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(measureNow, 110);
    });
    ro.observe(el);
    return () => {
      if (timer) clearTimeout(timer);
      ro.disconnect();
    };
  }, [source?.id]);

  // Load source & properly destroy previous PDFDocumentProxy on switch or unmount
  useEffect(() => {
    let cancelled = false;
    setError(null);
    setPdfDoc(null);
    setMarkdownText('');
    setCourseChunks([]);
    setSelectionText('');
    setConvertModalMode(null);

    const prevDoc = pdfDocRef.current;
    if (prevDoc) {
      pdfDocRef.current = null;
      prevDoc.destroy().catch(() => {});
    }

    if (!source) return;

    (async () => {
      setLoading(true);
      try {
        if (source.type === 'pdf') {
          const fileRes = await platform.readSourceFile(source.id);
          if (cancelled) return;
          if (!fileRes) {
            setError('未找到本地 PDF 原文件（移动端请先连接电脑同步或重新导入）');
            return;
          }
          const task = pdfjsLib.getDocument({ data: fileRes.data.slice() });
          const doc = await task.promise;
          if (cancelled) {
            await doc.destroy().catch(() => {});
            return;
          }
          pdfDocRef.current = doc;
          setPdfDoc(doc);
          setTotalPages(doc.numPages);
          const initPage =
            targetPage && targetPage >= 1 && targetPage <= doc.numPages ? targetPage : 1;
          setCurrentPage(initPage);
          setPageInput(String(initPage));
          onPageChange?.(source, initPage, doc.numPages);
        } else if (source.type === 'markdown') {
          const fileRes = await platform.readSourceFile(source.id);
          if (cancelled) return;
          if (fileRes) {
            const text = new TextDecoder('utf-8').decode(fileRes.data);
            if (!cancelled) setMarkdownText(text);
          } else {
            const chunks = await platform.listChunksBySource(source.id);
            if (!cancelled) setMarkdownText(chunks.map((c) => c.text).join('\n\n'));
          }
        } else {
          const chunks = await platform.listChunksBySource(source.id);
          if (!cancelled) setCourseChunks(chunks);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
        renderTaskRef.current = null;
      }
      const activeDoc = pdfDocRef.current;
      if (activeDoc) {
        pdfDocRef.current = null;
        activeDoc.destroy().catch(() => {});
      }
    };
  }, [source?.id]);

  // Notify parent whenever current PDF page changes so ChatPanel / Agent DB knows active page
  useEffect(() => {
    if (source && source.type === 'pdf' && totalPages > 0 && currentPage >= 1) {
      onPageChange?.(source, currentPage, totalPages);
    }
  }, [source?.id, currentPage, totalPages]);

  useEffect(() => {
    if (targetPage && totalPages > 0 && targetPage >= 1 && targetPage <= totalPages) {
      setCurrentPage(targetPage);
      setPageInput(String(targetPage));
    }
  }, [targetPage, totalPages]);

  // Render PDF page safely (awaits previous render cancellation to prevent blank/corrupted canvas)
  useEffect(() => {
    if (!pdfDoc || !canvasRef.current || !textLayerRef.current) return;
    if ((fitMode === 'width' || fitMode === 'page') && containerSize.w < 80) return;
    let cancelled = false;

    (async () => {
      try {
        if (renderTaskRef.current) {
          const prevTask = renderTaskRef.current;
          prevTask.cancel();
          await prevTask.promise.catch(() => {});
          renderTaskRef.current = null;
        }
        if (cancelled) return;

        const page = await pdfDoc.getPage(currentPage);
        if (cancelled) return;

        const baseVp = page.getViewport({ scale: 1 });
        let effectiveScale = scale;
        if (fitMode === 'width') {
          // Leave clean 28px margin for scrollbar + breathing room
          effectiveScale = Math.max(0.35, Math.min(2.6, (containerSize.w - 28) / baseVp.width));
        } else if (fitMode === 'page') {
          const sw = (containerSize.w - 28) / baseVp.width;
          const sh = (containerSize.h - 76) / baseVp.height;
          effectiveScale = Math.max(0.35, Math.min(2.6, sw, sh));
        }
        activeScaleRef.current = effectiveScale;
        setDisplayScale(effectiveScale);

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale: effectiveScale });
        const canvas = canvasRef.current;
        if (cancelled || !canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;
        setRenderedSize({ w: Math.floor(viewport.width), h: Math.floor(viewport.height) });

        ctx.clearRect(0, 0, canvas.width, canvas.height);
        const transform = dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined;
        const task = page.render({ canvasContext: ctx, viewport, transform });
        renderTaskRef.current = task;
        await task.promise;
        renderTaskRef.current = null;
        if (cancelled) return;

        const textDiv = textLayerRef.current;
        if (!textDiv) return;
        textDiv.innerHTML = '';
        textDiv.style.width = `${Math.floor(viewport.width)}px`;
        textDiv.style.height = `${Math.floor(viewport.height)}px`;
        textDiv.style.setProperty('--scale-factor', String(effectiveScale));

        const textContent = await page.getTextContent();
        if (cancelled || !textLayerRef.current) return;

        const charLen = textContent.items
          .map((i) => ('str' in i ? i.str : ''))
          .join('')
          .trim().length;
        setPageTextMissing(charLen < 12);

        const TextLayerCtor = (pdfjsLib as unknown as {
          TextLayer?: new (params: {
            textContentSource: unknown;
            container: HTMLElement;
            viewport: unknown;
          }) => { render: () => Promise<void> };
        }).TextLayer;

        if (TextLayerCtor && textLayerRef.current) {
          const tl = new TextLayerCtor({
            textContentSource: textContent,
            container: textLayerRef.current,
            viewport
          });
          await tl.render();
        }
      } catch (err) {
        if (String(err).includes('RenderingCancelledException')) return;
      }
    })();

    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
        renderTaskRef.current = null;
      }
    };
  }, [pdfDoc, currentPage, scale, fitMode, containerSize.w, containerSize.h]);

  const handleMouseUp = () => {
    if (source?.type === 'markdown' && mdDragMode) return;
    const sel = window.getSelection()?.toString().trim() || '';
    setSelectionText(sel.length > 4 ? sel : '');
  };

  // PDF Wheel Page-Turn at top/bottom boundary (smooth with 320ms cooldown)
  const handleViewportWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!wheelPageTurn || source?.type !== 'pdf' || totalPages <= 1) return;
    if (e.ctrlKey || e.metaKey) return; // preserve browser pinch/zoom
    const el = viewportRef.current;
    if (!el) return;

    const atTop = el.scrollTop <= 6;
    const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 8;
    const fitsFully = el.scrollHeight <= el.clientHeight + 8;

    const wantsNext = e.deltaY > 0 && (atBottom || fitsFully);
    const wantsPrev = e.deltaY < 0 && (atTop || fitsFully);
    if (!wantsNext && !wantsPrev) {
      wheelAccumRef.current = 0;
      return;
    }

    const now = Date.now();
    if (now - lastWheelTurnRef.current < 320) return;

    wheelAccumRef.current += e.deltaY;
    if (wantsNext && wheelAccumRef.current >= 45 && currentPage < totalPages) {
      wheelAccumRef.current = 0;
      lastWheelTurnRef.current = now;
      const next = currentPage + 1;
      setCurrentPage(next);
      setPageInput(String(next));
      requestAnimationFrame(() => {
        if (viewportRef.current) viewportRef.current.scrollTop = 0;
      });
    } else if (wantsPrev && wheelAccumRef.current <= -45 && currentPage > 1) {
      wheelAccumRef.current = 0;
      lastWheelTurnRef.current = now;
      const prev = currentPage - 1;
      setCurrentPage(prev);
      setPageInput(String(prev));
      requestAnimationFrame(() => {
        if (viewportRef.current) {
          viewportRef.current.scrollTop = viewportRef.current.scrollHeight;
        }
      });
    }
  };

  // Markdown grab-and-drag vertical scroll handlers
  const handleMdPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (source?.type !== 'markdown') return;
    if (!mdDragMode && e.button !== 1) return;
    const el = viewportRef.current;
    if (!el) return;
    mdDragStartRef.current = { y: e.clientY, scrollTop: el.scrollTop };
    setIsDraggingMd(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handleMdPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!mdDragStartRef.current || !viewportRef.current) return;
    const dy = e.clientY - mdDragStartRef.current.y;
    viewportRef.current.scrollTop = mdDragStartRef.current.scrollTop - dy;
  };

  const handleMdPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!mdDragStartRef.current) return;
    mdDragStartRef.current = null;
    setIsDraggingMd(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handleViewportScroll = () => {
    const el = viewportRef.current;
    if (!el || source?.type !== 'markdown') return;
    const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
    setMdScrollPct(Math.round((el.scrollTop / maxScroll) * 100));
  };

  const scrubMdToClientY = (clientY: number) => {
    const track = mdScrubberRef.current;
    const el = viewportRef.current;
    if (!track || !el) return;
    const rect = track.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
    el.scrollTop = ratio * Math.max(0, el.scrollHeight - el.clientHeight);
  };

  // Also capture selection on mobile touch (selectionchange) inside the reader viewport
  useEffect(() => {
    const onSelChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) return;
      const anchor = sel.anchorNode;
      if (anchor && viewportRef.current?.contains(anchor)) {
        const text = sel.toString().trim();
        if (text.length >= 2) {
          setSelectionText(text.slice(0, 1200));
        }
      }
    };
    document.addEventListener('selectionchange', onSelChange);
    return () => document.removeEventListener('selectionchange', onSelChange);
  }, []);

  const triggerQuickAsk = (promptPrefix: string) => {
    if (!source || !selectionText) return;
    onAskAboutSelection(
      selectionText,
      source,
      source.type === 'pdf' ? currentPage : undefined,
      promptPrefix
    );
    setSelectionText('');
    window.getSelection()?.removeAllRanges();
  };

  if (!source) {
    return (
      <div className="flex h-full flex-col bg-transparent">
        <div className="flex h-[44px] shrink-0 items-center gap-1.5 border-b border-slate-200/45 px-3 text-xs dark:border-white/[0.06]">
          <BookOpen className="h-3.5 w-3.5 text-indigo-400" />
          <span className="font-medium text-slate-500 dark:text-slate-400">阅读器</span>
        </div>
        <div className="flex flex-1 flex-col items-center justify-center p-8 text-center text-slate-500 dark:text-slate-400">
          <BookOpen className="mb-3 h-10 w-10 text-indigo-400/50" />
          <p className="font-serif text-base font-medium text-slate-700 dark:text-slate-200">
            从左侧选择一份资料开始沉浸阅读
          </p>
          <p className="mt-1.5 text-xs">
            支持自适应铺满宽度、护眼暗夜纸张、分页文件夹转 Markdown 与自选页码视觉 OCR。
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex h-full flex-col bg-transparent" onMouseUp={handleMouseUp}>
      {/* Unified 44px Edge-to-Edge Toolbar */}
      <div className="flex h-[44px] shrink-0 items-center justify-between gap-1.5 overflow-x-auto border-b border-slate-200/45 px-3 text-xs dark:border-white/[0.06]">
        <div className="flex min-w-0 items-center gap-1.5">
          {source.type === 'pdf' ? (
            <FileText className="h-3.5 w-3.5 shrink-0 text-blue-500" />
          ) : source.type === 'course' ? (
            <Video className="h-3.5 w-3.5 shrink-0 text-violet-500" />
          ) : (
            <BookOpen className="h-3.5 w-3.5 shrink-0 text-cyan-500" />
          )}
          <span className="truncate text-xs font-medium text-slate-800 dark:text-slate-100">
            {source.title}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {source.type === 'markdown' && (
            <button
              type="button"
              onClick={() => setMdDragMode((v) => !v)}
              className={`flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                mdDragMode
                  ? 'gemini-btn'
                  : 'border border-slate-300/60 text-slate-600 hover:bg-indigo-500/10 dark:border-white/15 dark:text-slate-300'
              }`}
              title={
                mdDragMode
                  ? '当前：按住页面上下拖动阅读（点击切换为划词选字）'
                  : '当前：划词选字模式（点击切换为按住上下拖动）'
              }
            >
              {mdDragMode ? <Hand className="h-3 w-3" /> : <MousePointer2 className="h-3 w-3" />}
              {mdDragMode ? '拖移中' : '选字中'}
            </button>
          )}
          {source.type === 'pdf' && totalPages > 0 && (
            <>
              <button
                type="button"
                onClick={() => setFitMode('width')}
                className={`rounded-full px-2 py-0.5 text-[11px] transition-colors ${
                  fitMode === 'width'
                    ? 'bg-indigo-500/20 font-medium text-indigo-600 dark:text-indigo-300'
                    : 'text-slate-500 hover:bg-indigo-500/10'
                }`}
                title="自动铺满阅读区宽度"
              >
                适宽
              </button>
              <button
                type="button"
                onClick={() => setFitMode('page')}
                className={`rounded-full px-2 py-0.5 text-[11px] transition-colors ${
                  fitMode === 'page'
                    ? 'bg-indigo-500/20 font-medium text-indigo-600 dark:text-indigo-300'
                    : 'text-slate-500 hover:bg-indigo-500/10'
                }`}
                title="完整显示整页"
              >
                <Maximize2 className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => {
                  const base = activeScaleRef.current || scale;
                  setFitMode('manual');
                  setScale(Math.max(0.4, +(base - 0.15).toFixed(2)));
                }}
                className="rounded-full p-1 hover:bg-indigo-500/10"
                title="缩小"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className="min-w-[36px] text-center font-mono text-[10.5px] text-slate-500">
                {Math.round(displayScale * 100)}%
              </span>
              <button
                type="button"
                onClick={() => {
                  const base = activeScaleRef.current || scale;
                  setFitMode('manual');
                  setScale(Math.min(3.0, +(base + 0.15).toFixed(2)));
                }}
                className="rounded-full p-1 hover:bg-indigo-500/10"
                title="放大（可自由左右上下滚动）"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>

              {/* Paper Eye-care Toggle */}
              <button
                type="button"
                onClick={() =>
                  setPaperMode((m) =>
                    m === 'dark' ? 'sepia' : m === 'sepia' ? 'original' : 'dark'
                  )
                }
                className="flex items-center gap-1 rounded-full border border-slate-300/60 px-2 py-0.5 text-[11px] hover:bg-indigo-500/10 dark:border-white/15"
                title="切换纸张护眼模式（暗夜反色 / 羊皮纸 / 原白）"
              >
                <Eye className="h-3 w-3 text-indigo-500" />
                {paperMode === 'dark' ? '暗夜纸' : paperMode === 'sepia' ? '护眼纸' : '原纸'}
              </button>

              {/* Built-in Paginated Folder PDF -> MD & Vision OCR Plugins */}
              <button
                type="button"
                onClick={() => setConvertModalMode('md')}
                className="flex items-center gap-1 rounded-full bg-violet-500/12 px-2.5 py-0.5 text-[11px] font-medium text-violet-700 hover:bg-violet-500/20 dark:text-violet-300"
                title="自选页码，将 PDF 分页导出为文件夹内的单页 .md + 目录"
              >
                <FileCode2 className="h-3 w-3" />
                分页转 MD
              </button>
              <button
                type="button"
                onClick={() => setConvertModalMode('ocr')}
                className={`flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                  pageTextMissing
                    ? 'gemini-btn'
                    : 'bg-cyan-500/12 text-cyan-700 hover:bg-cyan-500/20 dark:text-cyan-300'
                }`}
                title="自选页码执行 AI 视觉公式 OCR，分页输出到本地文件夹"
              >
                <ScanText className="h-3 w-3" />
                {pageTextMissing ? '扫描页 OCR' : '分页 OCR'}
              </button>
            </>
          )}

          {source.filePath && platform.isDesktop && (
            <button
              type="button"
              onClick={() => platform.openPathInExplorer(source.filePath!)}
              className="rounded-full p-1 text-slate-500 hover:bg-indigo-500/10"
              title="用系统默认程序打开原文件"
            >
              <FolderOpen className="h-3.5 w-3.5" />
            </button>
          )}
          {source.url && (
            <button
              type="button"
              onClick={() => platform.openPathInExplorer(source.url!)}
              className="rounded-full p-1 text-slate-500 hover:bg-indigo-500/10"
              title="打开外部链接"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Text Selection Floating Action Bar with Quick AI Q&A Presets (PDF & MD) */}
      {selectionText && (
        <div className="space-y-1.5 border-b border-indigo-400/30 bg-indigo-500/12 px-3 py-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 flex-1 truncate font-medium text-indigo-900 dark:text-indigo-200">
              已选文字：{selectionText.slice(0, 64)}
              {selectionText.length > 64 ? '…' : ''}
            </span>
            <button
              type="button"
              onClick={() => {
                setSelectionText('');
                window.getSelection()?.removeAllRanges();
              }}
              className="shrink-0 rounded-full px-1.5 py-0.5 text-[10.5px] text-slate-500 hover:bg-slate-500/15 dark:text-slate-300"
              title="清除选中"
            >
              取消
            </button>
          </div>
          <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 tablet:flex-wrap tablet:overflow-visible tablet:pb-0">
            <button
              type="button"
              onClick={() => triggerQuickAsk('请结合前后文逐步精讲并补全中间数学推导')}
              className="gemini-btn flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-medium"
            >
              <MessageSquarePlus className="h-3 w-3" />
              精讲推导
            </button>
            <button
              type="button"
              onClick={() => triggerQuickAsk('请用直观物理图像和大白话通俗解释以下内容，不要堆砌术语')}
              className="shrink-0 whitespace-nowrap rounded-full border border-indigo-400/40 bg-white/70 px-2.5 py-1 text-[11px] font-medium text-indigo-700 hover:bg-indigo-500/15 dark:bg-slate-900/60 dark:text-indigo-200"
            >
              通俗解释
            </button>
            <button
              type="button"
              onClick={() => triggerQuickAsk('请逐项拆解以下内容中每个公式符号的含义、量纲与适用边界条件')}
              className="shrink-0 whitespace-nowrap rounded-full border border-indigo-400/40 bg-white/70 px-2.5 py-1 text-[11px] font-medium text-indigo-700 hover:bg-indigo-500/15 dark:bg-slate-900/60 dark:text-indigo-200"
            >
              公式拆解
            </button>
            <button
              type="button"
              onClick={() => triggerQuickAsk('请基于以下内容出 2 道典型巩固练习题，并给出分步解析')}
              className="shrink-0 whitespace-nowrap rounded-full border border-indigo-400/40 bg-white/70 px-2.5 py-1 text-[11px] font-medium text-indigo-700 hover:bg-indigo-500/15 dark:bg-slate-900/60 dark:text-indigo-200"
            >
              举一反三
            </button>
            <button
              type="button"
              onClick={() => triggerQuickAsk('请精准翻译以下内容，并保留关键中英文专业术语对照')}
              className="shrink-0 whitespace-nowrap rounded-full border border-indigo-400/40 bg-white/70 px-2.5 py-1 text-[11px] font-medium text-indigo-700 hover:bg-indigo-500/15 dark:bg-slate-900/60 dark:text-indigo-200"
            >
              中英精译
            </button>
            <button
              type="button"
              onClick={() => {
                onSaveSelectionToNote(
                  selectionText,
                  source,
                  source.type === 'pdf' ? currentPage : undefined
                );
                setSelectionText('');
              }}
              className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-slate-300/70 bg-white/60 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-indigo-500/10 dark:border-white/15 dark:bg-slate-900/60 dark:text-slate-200"
            >
              <StickyNote className="h-3 w-3" />
              存笔记
            </button>
            {onAddSelectionToMastery && (
              <button
                type="button"
                onClick={() => {
                  onAddSelectionToMastery(
                    selectionText,
                    source,
                    source.type === 'pdf' ? currentPage : undefined
                  );
                  setSelectionText('');
                }}
                className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-violet-500/15 px-2.5 py-1 text-[11px] font-medium text-violet-700 hover:bg-violet-500/25 dark:text-violet-300"
              >
                <BrainCircuit className="h-3 w-3" />
                加入考点
              </button>
            )}
          </div>
        </div>
      )}

      {/* Edge-to-Edge Scrollable Viewport (PDF wheel page-turn + Markdown drag-to-scroll) */}
      <div
        ref={viewportRef}
        onWheel={handleViewportWheel}
        onScroll={handleViewportScroll}
        onPointerDown={handleMdPointerDown}
        onPointerMove={handleMdPointerMove}
        onPointerUp={handleMdPointerUp}
        onPointerCancel={handleMdPointerUp}
        className={`flex-1 overflow-auto p-2 pb-16 ${
          source.type === 'markdown' && mdDragMode
            ? isDraggingMd
              ? 'cursor-grabbing select-none'
              : 'cursor-grab select-none'
            : ''
        }`}
      >
        {loading && (
          <div className="flex h-40 items-center justify-center text-sm text-slate-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-indigo-500" />
            正在加载资料内容...
          </div>
        )}
        {error && (
          <div className="rounded-2xl border border-rose-300/60 bg-rose-50/80 p-4 text-sm text-rose-700 dark:border-rose-800/50 dark:bg-rose-950/30 dark:text-rose-300">
            {error}
          </div>
        )}

        {!loading && !error && source.type === 'pdf' && pdfDoc && (
          <div
            className={`pdf-page-container ${
              paperMode === 'dark'
                ? 'pdf-paper-dark'
                : paperMode === 'sepia'
                  ? 'pdf-paper-sepia'
                  : ''
            }`}
            style={{
              width: renderedSize.w ? `${renderedSize.w}px` : 'auto',
              margin: '0 auto'
            }}
          >
            <canvas ref={canvasRef} />
            <div ref={textLayerRef} className="pdf-text-layer" />
          </div>
        )}

        {!loading && !error && source.type === 'markdown' && (
          <div className="glass-card mx-auto max-w-3xl rounded-2xl p-5">
            <MarkdownView content={markdownText || '（空文档）'} />
          </div>
        )}

        {!loading && !error && (source.type === 'course' || source.type === 'web') && (
          <div className="mx-auto max-w-3xl space-y-2">
            {courseChunks.map((c) => {
              const isHighlighted =
                targetTimestampSec !== undefined &&
                c.timestampSec !== undefined &&
                Math.abs(c.timestampSec - targetTimestampSec) <= 5;
              const jumpUrl = source.url ? buildCourseJumpUrl(source.url, c.timestampSec) : '';
              return (
                <div
                  key={c.id}
                  className={`rounded-2xl border p-3.5 text-sm transition-colors ${
                    isHighlighted ? 'border-indigo-500 bg-indigo-500/12' : 'glass-card'
                  }`}
                >
                  <div className="mb-1 flex items-center justify-between text-xs text-slate-500">
                    {c.timestampSec !== undefined ? (
                      <span className="font-mono font-semibold text-violet-600 dark:text-violet-300">
                        {formatSeconds(c.timestampSec)}
                      </span>
                    ) : (
                      <span>段落 #{c.chunkIndex + 1}</span>
                    )}
                    {jumpUrl && (
                      <button
                        type="button"
                        onClick={() => platform.openPathInExplorer(jumpUrl)}
                        className="flex items-center gap-1 text-indigo-600 hover:underline dark:text-indigo-300"
                      >
                        <ExternalLink className="h-3 w-3" />
                        跳转播放
                      </button>
                    )}
                  </div>
                  <p className="font-serif leading-relaxed text-slate-800 dark:text-slate-200">
                    {c.text}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Right-Edge Vertical Quick-Drag Scrubber for Markdown */}
      {!loading && !error && source.type === 'markdown' && (
        <div
          ref={mdScrubberRef}
          onPointerDown={(e) => {
            mdScrubbingRef.current = true;
            scrubMdToClientY(e.clientY);
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // ignore
            }
          }}
          onPointerMove={(e) => {
            if (mdScrubbingRef.current) scrubMdToClientY(e.clientY);
          }}
          onPointerUp={(e) => {
            mdScrubbingRef.current = false;
            try {
              e.currentTarget.releasePointerCapture(e.pointerId);
            } catch {
              // ignore
            }
          }}
          title={`上下拖动快速定位 Markdown（当前 ${mdScrollPct}%）`}
          className="group absolute right-2 top-14 bottom-6 z-10 flex w-4 cursor-ns-resize items-center justify-center"
        >
          <div className="relative h-full w-1.5 rounded-full bg-slate-300/45 transition-colors group-hover:bg-indigo-400/35 dark:bg-white/10">
            <div
              style={{ top: `calc(${mdScrollPct}% - 12px)` }}
              className="gemini-btn absolute -left-0.5 h-6 w-2.5 rounded-full shadow"
            />
          </div>
        </div>
      )}

      {/* Compact Floating Bottom Page-Navigation Pill (Reclaims Top Vertical Space) */}
      {source.type === 'pdf' && totalPages > 0 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
          <div className="glass-panel pointer-events-auto flex items-center gap-1.5 rounded-full px-3 py-1 text-xs shadow-lg">
            <button
              type="button"
              onClick={() => setWheelPageTurn((v) => !v)}
              className={`rounded-full px-2 py-0.5 text-[10px] font-medium transition-colors ${
                wheelPageTurn
                  ? 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                  : 'text-slate-400 hover:bg-slate-500/10'
              }`}
              title="开启后，在页面顶部或底部继续滚动鼠标滚轮可自动翻页"
            >
              滚轮翻页{wheelPageTurn ? '✓' : ''}
            </button>
            <div className="h-3.5 w-px bg-slate-300/60 dark:bg-white/15" />
            <button
              type="button"
              onClick={() => {
                const p = Math.max(1, currentPage - 1);
                setCurrentPage(p);
                setPageInput(String(p));
              }}
              disabled={currentPage <= 1}
              className="rounded-full p-1 hover:bg-indigo-500/15 disabled:opacity-35"
              title="上一页"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const p = Number(pageInput);
                if (!Number.isNaN(p) && p >= 1 && p <= totalPages) {
                  setCurrentPage(p);
                }
              }}
              className="flex items-center gap-1"
            >
              <input
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                className="w-11 rounded-full bg-slate-500/10 px-1.5 py-0.5 text-center font-mono text-xs outline-none focus:ring-1 focus:ring-indigo-500"
              />
              <span className="text-slate-500">/ {totalPages}</span>
            </form>
            <button
              type="button"
              onClick={() => {
                const p = Math.min(totalPages, currentPage + 1);
                setCurrentPage(p);
                setPageInput(String(p));
              }}
              disabled={currentPage >= totalPages}
              className="rounded-full p-1 hover:bg-indigo-500/15 disabled:opacity-35"
              title="下一页"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Paginated Folder PDF -> MD & Vision OCR Modal */}
      {convertModalMode && pdfDoc && totalPages > 0 && (
        <PdfConvertModal
          source={source}
          pdfDoc={pdfDoc}
          currentPage={currentPage}
          totalPages={totalPages}
          initialMode={convertModalMode}
          settings={settings}
          onClose={() => setConvertModalMode(null)}
          onSaveSelectionToNote={onSaveSelectionToNote}
        />
      )}
    </div>
  );
};
