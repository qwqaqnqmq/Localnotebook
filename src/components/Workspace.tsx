import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  BookOpen,
  BookOpenText,
  BrainCircuit,
  Columns2,
  EyeOff,
  FolderOpen,
  GripVertical,
  MessageSquare,
  Moon,
  Palette,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Sun,
  X
} from 'lucide-react';
import {
  AppSettings,
  ChatMessage,
  Citation,
  MasteryCard,
  NoteItem,
  Notebook,
  Source,
  TeacherProfile
} from '../core/types';
import { GLIDE_EASE, MODAL_BLOOM, WEIGHTY_SPRING } from '../core/motion';
import { IndexProgress, platform } from '../platform';
import { GeminiSparkle } from './AuroraBackground';
import { ChatPanel } from './ChatPanel';
import { SourceReader } from './SourceReader';
import { SourcesPanel } from './SourcesPanel';
import { StudioPanel, StudioPanelTab } from './StudioPanel';
import { UserGuideView } from './UserGuideView';

interface WorkspaceProps {
  notebook: Notebook;
  settings: AppSettings;
  activeTeacherId: string;
  onChangeTeacher: (id: string) => void;
  onSaveTeacher?: (teacher: TeacherProfile, activate?: boolean) => Promise<void> | void;
  onDeleteTeacher?: (teacherId: string) => Promise<void> | void;
  initialJump?: { sourceId?: string; page?: number; timestampSec?: number };
  onBack: () => void;
  onOpenCourseMastery?: () => void;
  onNotebookUpdated: (nb: Notebook) => void;
  onToggleTheme: () => void;
  onToggleUiStyle?: () => void;
  onOpenSettings: () => void;
  onUpdateActiveProvider: (providerId: string) => Promise<void>;
}

const SPRING = WEIGHTY_SPRING;
const SHARES_STORAGE_KEY = 'localnotebook_4pane_shares_v2';
const VISIBLE_STORAGE_KEY = 'localnotebook_4pane_visible_v1';
const DEFAULT_SHARES: [number, number, number, number] = [18, 34, 28, 20];
const DEFAULT_VISIBLE: [boolean, boolean, boolean, boolean] = [true, true, true, true];

function loadVisible(): [boolean, boolean, boolean, boolean] {
  try {
    const raw = localStorage.getItem(VISIBLE_STORAGE_KEY);
    if (raw) {
      const arr = JSON.parse(raw) as boolean[];
      if (Array.isArray(arr) && arr.length === 4 && arr.some(Boolean)) {
        return [Boolean(arr[0]), Boolean(arr[1]), Boolean(arr[2]), Boolean(arr[3])];
      }
    }
  } catch {
    // ignore
  }
  return DEFAULT_VISIBLE;
}

const PANE_META = [
  { id: 'sources', label: '资料', tint: 'bg-blue-500/20 text-blue-600 dark:text-blue-300' },
  { id: 'reader', label: '阅读', tint: 'bg-cyan-500/20 text-cyan-700 dark:text-cyan-300' },
  { id: 'chat', label: '对话', tint: 'bg-violet-500/20 text-violet-700 dark:text-violet-300' },
  { id: 'studio', label: 'Studio', tint: 'bg-pink-500/20 text-pink-700 dark:text-pink-300' }
] as const;

function loadShares(): [number, number, number, number] {
  try {
    const raw = localStorage.getItem(SHARES_STORAGE_KEY);
    if (raw) {
      const arr = JSON.parse(raw) as number[];
      if (
        Array.isArray(arr) &&
        arr.length === 4 &&
        arr.every((n) => typeof n === 'number' && n >= 0) &&
        Math.abs(arr.reduce((a, b) => a + b, 0) - 100) < 1
      ) {
        return [arr[0], arr[1], arr[2], arr[3]];
      }
    }
  } catch {
    // ignore
  }
  return DEFAULT_SHARES;
}

export const Workspace: React.FC<WorkspaceProps> = ({
  notebook,
  settings,
  activeTeacherId,
  onChangeTeacher,
  onSaveTeacher,
  onDeleteTeacher,
  initialJump,
  onBack,
  onOpenCourseMastery,
  onNotebookUpdated,
  onToggleTheme,
  onToggleUiStyle,
  onOpenSettings,
  onUpdateActiveProvider
}) => {
  const [sources, setSources] = useState<Source[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [masteryCards, setMasteryCards] = useState<MasteryCard[]>([]);
  const [progressMap, setProgressMap] = useState<Record<string, IndexProgress>>({});
  const [showGuideModal, setShowGuideModal] = useState(false);
  const [studioTabSignal, setStudioTabSignal] = useState<{
    tab: StudioPanelTab;
    seq: number;
  } | null>(null);

  const [selectedSource, setSelectedSource] = useState<Source | null>(null);
  const [targetPage, setTargetPage] = useState<number | undefined>(initialJump?.page);
  const [targetTimestampSec, setTargetTimestampSec] = useState<number | undefined>(
    initialJump?.timestampSec
  );
  const [readingPosition, setReadingPosition] = useState<
    import('../core/types').ReadingPosition | null
  >(null);

  useEffect(() => {
    if (!selectedSource) {
      setReadingPosition(null);
    } else if (selectedSource.type !== 'pdf') {
      setReadingPosition({
        sourceId: selectedSource.id,
        sourceTitle: selectedSource.title,
        sourceType: selectedSource.type
      });
    } else {
      setReadingPosition((prev) =>
        prev?.sourceId === selectedSource.id
          ? prev
          : {
              sourceId: selectedSource.id,
              sourceTitle: selectedSource.title,
              sourceType: selectedSource.type,
              pageNumber: targetPage || 1,
              totalPages: selectedSource.pageCount
            }
      );
    }
  }, [selectedSource?.id, selectedSource?.title, selectedSource?.type, selectedSource?.pageCount]);

  const handleReaderPageChange = (src: Source, pageNumber: number, totalPages: number) => {
    setReadingPosition({
      sourceId: src.id,
      sourceTitle: src.title,
      sourceType: src.type,
      pageNumber,
      totalPages
    });
  };

  // Unified 4-Zone Percentage Allocation [sources, reader, chat, studio] & Visibility
  const [shares, setShares] = useState<[number, number, number, number]>(() => loadShares());
  const [visiblePanes, setVisiblePanes] = useState<[boolean, boolean, boolean, boolean]>(() =>
    loadVisible()
  );
  // Dragging between any two adjacent visible panes (leftIdx, rightIdx)
  const [dragging, setDragging] = useState<{
    leftIdx: 0 | 1 | 2 | 3;
    rightIdx: 0 | 1 | 2 | 3;
    origin: 'bar' | 'stage';
  } | null>(null);

  const barRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  // Notebook custom instruction modal
  const [showPersonaModal, setShowPersonaModal] = useState(false);
  const [personaDraft, setPersonaDraft] = useState(notebook.customInstruction || '');

  // Tablet & Phone adaptive states
  const [tabletDrawer, setTabletDrawer] = useState<'none' | 'sources' | 'studio'>('none');
  const [tabletCenterMode, setTabletCenterMode] = useState<'split' | 'reader' | 'chat'>('split');
  const [mobileTab, setMobileTab] = useState<'sources' | 'reader' | 'chat' | 'studio'>('chat');
  const [draftPrompt, setDraftPrompt] = useState<string>('');

  useEffect(() => {
    setPersonaDraft(notebook.customInstruction || '');
  }, [notebook.id, notebook.customInstruction]);

  useEffect(() => {
    try {
      localStorage.setItem(SHARES_STORAGE_KEY, JSON.stringify(shares));
    } catch {
      // ignore
    }
  }, [shares]);

  const loadAll = useCallback(async () => {
    const [srcs, msgs, nts, mCards] = await Promise.all([
      platform.listSources(notebook.id),
      platform.listMessages(notebook.id),
      platform.listNotes(notebook.id),
      platform.listMasteryCards(notebook.id)
    ]);
    setSources(srcs);
    setMessages(msgs);
    setNotes(nts);
    setMasteryCards(mCards);

    if (initialJump?.sourceId) {
      const target = srcs.find((s) => s.id === initialJump.sourceId);
      if (target) {
        setSelectedSource(target);
        setMobileTab('reader');
      }
    } else if (!selectedSource && srcs.length > 0) {
      setSelectedSource(srcs[0]);
    }
  }, [notebook.id, initialJump?.sourceId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    const unsub = platform.onIndexProgress((ev) => {
      if (ev.notebookId !== notebook.id) return;
      setProgressMap((prev) => ({ ...prev, [ev.sourceId]: ev }));
      if (ev.status === 'ready' || ev.status === 'error') {
        platform.listSources(notebook.id).then(setSources);
      }
    });
    return unsub;
  }, [notebook.id]);

  useEffect(() => {
    try {
      localStorage.setItem(SHARES_STORAGE_KEY, JSON.stringify(shares));
      localStorage.setItem(VISIBLE_STORAGE_KEY, JSON.stringify(visiblePanes));
    } catch {
      // ignore
    }
  }, [shares, visiblePanes]);

  const visibleIndices = ([0, 1, 2, 3] as const).filter((i) => visiblePanes[i]);
  const activeShareSum =
    visibleIndices.reduce<number>((sum, idx) => sum + shares[idx], 0) || 100;
  const effectiveShares: [number, number, number, number] = [
    visiblePanes[0] ? (shares[0] / activeShareSum) * 100 : 0,
    visiblePanes[1] ? (shares[1] / activeShareSum) * 100 : 0,
    visiblePanes[2] ? (shares[2] / activeShareSum) * 100 : 0,
    visiblePanes[3] ? (shares[3] / activeShareSum) * 100 : 0
  ];

  const togglePaneVisible = (idx: 0 | 1 | 2 | 3) => {
    setVisiblePanes((prev) => {
      const visibleCount = prev.filter(Boolean).length;
      if (prev[idx] && visibleCount <= 1) return prev; // Keep at least 1 pane visible
      const next: [boolean, boolean, boolean, boolean] = [...prev];
      next[idx] = !prev[idx];
      return next;
    });
  };

  // Unified real-time pointer drag for both top allocation bar & inner stage hairlines
  useEffect(() => {
    if (!dragging) return;

    const onMove = (e: PointerEvent) => {
      const refEl = dragging.origin === 'bar' ? barRef.current : stageRef.current;
      if (!refEl) return;
      const rect = refEl.getBoundingClientRect();
      if (rect.width <= 0) return;
      const rawPct = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));

      setShares((prev) => {
        const curVis = ([0, 1, 2, 3] as const).filter((i) => visiblePanes[i]);
        const totalVis = curVis.reduce<number>((s, i) => s + prev[i], 0) || 100;
        const leftPos = curVis.indexOf(dragging.leftIdx);
        const beforePct =
          (curVis.slice(0, leftPos).reduce<number>((s, i) => s + prev[i], 0) / totalVis) * 100;
        const pairEffective =
          ((prev[dragging.leftIdx] + prev[dragging.rightIdx]) / totalVis) * 100;
        const minEffective = Math.min(10, pairEffective / 3);
        const newLeftEffective = Math.max(
          minEffective,
          Math.min(pairEffective - minEffective, rawPct - beforePct)
        );
        const pairRaw = prev[dragging.leftIdx] + prev[dragging.rightIdx];
        const ratio = newLeftEffective / pairEffective;

        const next: [number, number, number, number] = [...prev];
        next[dragging.leftIdx] = Math.round(pairRaw * ratio * 10) / 10;
        next[dragging.rightIdx] = Math.round((pairRaw - next[dragging.leftIdx]) * 10) / 10;
        return next;
      });
    };

    const onUp = () => {
      setDragging(null);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [dragging, visiblePanes]);

  const handleSavePersona = async (e: React.FormEvent) => {
    e.preventDefault();
    const updated = await platform.upsertNotebook({
      ...notebook,
      customInstruction: personaDraft.trim(),
      updatedAt: Date.now()
    });
    onNotebookUpdated(updated);
    setShowPersonaModal(false);
  };

  const handleSelectSource = (src: Source, page?: number, timestampSec?: number) => {
    setSelectedSource(src);
    setTargetPage(page);
    setTargetTimestampSec(timestampSec);
    if (tabletCenterMode === 'chat') setTabletCenterMode('split');
    setMobileTab('reader');
    setTabletDrawer('none');
  };

  const handleCitationClick = (cite: Citation) => {
    const src = sources.find((s) => s.id === cite.sourceId);
    if (!src) return;
    setSelectedSource(src);
    setTargetPage(cite.pageNumber);
    setTargetTimestampSec(cite.timestampSec);
    if (tabletCenterMode === 'chat') setTabletCenterMode('split');
    setMobileTab('reader');
  };

  const handleAskSelection = (
    text: string,
    src: Source,
    page?: number,
    promptPrefix?: string
  ) => {
    const loc = page ? `（《${src.title}》第 ${page} 页）` : `（《${src.title}》）`;
    const prefix = promptPrefix || '请结合资料详细解释以下内容';
    setDraftPrompt(`${prefix}${loc}：\n\n> ${text}`);
    if (tabletCenterMode === 'reader') setTabletCenterMode('split');
    setMobileTab('chat');
  };

  const handleSaveSelectionToNote = async (text: string, src: Source, page?: number) => {
    const now = Date.now();
    const loc = page ? `第 ${page} 页` : '摘录';
    const note: NoteItem = {
      id: crypto.randomUUID(),
      notebookId: notebook.id,
      title: `摘录 · ${src.title.slice(0, 20)} (${loc})`,
      kind: 'note',
      content: `> ${text}\n\n—— 来源：**${src.title}** ${page ? `· 第 ${page} 页` : ''}\n`,
      createdAt: now,
      updatedAt: now
    };
    await platform.upsertNote(note);
    setNotes(await platform.listNotes(notebook.id));
  };

  const handleAddSelectionToMastery = async (text: string, src: Source, page?: number) => {
    const title = text.replace(/\s+/g, ' ').slice(0, 28) + (text.length > 28 ? '…' : '');
    await platform.upsertMasteryCard({
      id: crypto.randomUUID(),
      notebookId: notebook.id,
      concept: title,
      summary: `摘自《${src.title}》${page ? `第 ${page} 页` : ''}`,
      question: `请用自己的话完整解释并推导以下教材要点：\n\n> ${text}`,
      answer: '可在专属精通页向 AI 导师发起精讲，或对照教材原页补充标准推导。',
      level: 0,
      reviewCount: 0,
      updatedAt: Date.now()
    });
    setMasteryCards(await platform.listMasteryCards(notebook.id));
  };

  const handleSaveAnswerToNote = async (content: string) => {
    const now = Date.now();
    const headingMatch = content.match(/^#{1,3}\s+(.+)$/m);
    const extracted = headingMatch?.[1]
      ?.replace(/[*`$[\]]/g, '')
      .trim()
      .slice(0, 32);
    const note: NoteItem = {
      id: crypto.randomUUID(),
      notebookId: notebook.id,
      title: extracted
        ? `AI 问答 · ${extracted}`
        : `AI 问答 · ${new Date(now).toLocaleTimeString('zh-CN')}`,
      kind: 'note',
      content,
      createdAt: now,
      updatedAt: now
    };
    await platform.upsertNote(note);
    setNotes(await platform.listNotes(notebook.id));
    setStudioTabSignal((prev) => ({ tab: 'md_notes', seq: (prev?.seq || 0) + 1 }));
  };

  const renderInnerDivider = (leftIdx: 0 | 1 | 2 | 3, rightIdx: 0 | 1 | 2 | 3) => {
    const isActive = dragging?.leftIdx === leftIdx && dragging?.rightIdx === rightIdx;
    return (
      <div
        key={`div-${leftIdx}-${rightIdx}`}
        onPointerDown={() => setDragging({ leftIdx, rightIdx, origin: 'stage' })}
        onDoubleClick={() => {
          setShares(DEFAULT_SHARES);
          setVisiblePanes(DEFAULT_VISIBLE);
        }}
        title="左右拖动调节分栏比例（双击复位）"
        className="group relative z-20 w-0 shrink-0 overflow-visible select-none"
      >
        {/* Invisible 10px hit area centered on the hidden seam */}
        <div className="absolute inset-y-0 -left-[5px] flex w-[10px] cursor-col-resize items-center justify-center">
          <div
            className={`h-full w-px transition-colors duration-200 ${
              isActive
                ? 'bg-indigo-500/80'
                : 'bg-transparent group-hover:bg-indigo-400/45'
            }`}
          />
          <div
            className={`pointer-events-none absolute w-[3px] rounded-full transition-all duration-200 ${
              isActive
                ? 'h-24 bg-indigo-500 shadow-[0_0_12px_rgba(99,102,241,0.75)]'
                : 'h-8 bg-transparent group-hover:h-16 group-hover:bg-indigo-400/75'
            }`}
          />
        </div>
      </div>
    );
  };

  return (
    <div className="safe-pb flex h-full flex-col gap-2 px-2.5 pb-2.5 pt-1 text-slate-900 dark:text-slate-100">
      {/* Top Bar: Navigation + Visual 4-Zone Allocation Slider (Desktop) + Controls */}
      <header className="glass-panel flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-full px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onBack}
            className="tactile-pill flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-slate-600 hover:bg-indigo-500/10 hover:text-indigo-600 dark:text-slate-300"
          >
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden tablet:inline">主页</span>
          </button>

          {/* Tablet Drawer Buttons */}
          <button
            type="button"
            onClick={() => setTabletDrawer((d) => (d === 'sources' ? 'none' : 'sources'))}
            className={`hidden tablet:flex desktop:hidden h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium ${
              tabletDrawer === 'sources'
                ? 'gemini-btn'
                : 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300'
            }`}
          >
            <FolderOpen className="h-3.5 w-3.5" />
            资料 ({sources.length})
          </button>

          <div className="mx-1 h-4 w-px bg-slate-300/70 dark:bg-white/10" />
          <GeminiSparkle className="h-4 w-4 shrink-0" />
          <h1 className="max-w-[96px] tablet:max-w-[180px] truncate font-serif text-[13.5px] tablet:text-[14.5px] font-semibold">
            {notebook.title}
          </h1>
        </div>

        {/* DESKTOP TOP 4-ZONE PROPORTION DRAG BAR + CLICK-TO-HIDE/SHOW */}
        <div className="hidden desktop:flex flex-1 max-w-2xl items-center gap-1.5 px-2">
          <div
            ref={barRef}
            onDoubleClick={() => {
              setShares(DEFAULT_SHARES);
              setVisiblePanes(DEFAULT_VISIBLE);
            }}
            title="拖动滑块分配宽度 · 点击色块可隐藏该窗口"
            className="recessed-well relative flex h-7 flex-1 items-center overflow-hidden rounded-full p-0.5 select-none"
          >
            {visibleIndices.map((idx, pos) => {
              const pane = PANE_META[idx];
              const nextIdx = visibleIndices[pos + 1];
              const isDraggingThis =
                nextIdx !== undefined &&
                dragging?.leftIdx === idx &&
                dragging?.rightIdx === nextIdx;
              return (
                <React.Fragment key={pane.id}>
                  <button
                    type="button"
                    onClick={() => togglePaneVisible(idx)}
                    style={{ width: `${effectiveShares[idx]}%` }}
                    title={
                      visibleIndices.length > 1
                        ? `点击隐藏「${pane.label}」窗口`
                        : '至少保留一个可见窗口'
                    }
                    className={`flex h-full items-center justify-center truncate rounded-full px-1.5 text-[10.5px] font-medium transition-opacity hover:opacity-80 ${pane.tint}`}
                  >
                    <span className="truncate">
                      {pane.label} {Math.round(effectiveShares[idx])}%
                    </span>
                  </button>

                  {nextIdx !== undefined && (
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setDragging({ leftIdx: idx, rightIdx: nextIdx, origin: 'bar' });
                      }}
                      className={`group z-10 -mx-1.5 flex h-6 w-3.5 shrink-0 cursor-col-resize items-center justify-center rounded-full transition-colors ${
                        isDraggingThis
                          ? 'bg-indigo-500 text-white shadow-md'
                          : 'bg-white/85 text-slate-500 shadow hover:bg-indigo-500 hover:text-white dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      <GripVertical className="h-3 w-3" />
                    </div>
                  )}
                </React.Fragment>
              );
            })}
          </div>

          {/* Restore pills for any hidden panes */}
          {([0, 1, 2, 3] as const)
            .filter((idx) => !visiblePanes[idx])
            .map((idx) => (
              <button
                key={`hidden-${PANE_META[idx].id}`}
                type="button"
                onClick={() => togglePaneVisible(idx)}
                title={`点击恢复显示「${PANE_META[idx].label}」窗口`}
                className="flex h-7 shrink-0 items-center gap-1 rounded-full border border-dashed border-slate-400/60 bg-slate-500/10 px-2 text-[10.5px] font-medium text-slate-600 hover:border-indigo-400 hover:text-indigo-600 dark:text-slate-300 dark:hover:text-indigo-300"
              >
                <EyeOff className="h-3 w-3 opacity-75" />
                <span>{PANE_META[idx].label}</span>
              </button>
            ))}

          <button
            type="button"
            onClick={() => {
              setShares(DEFAULT_SHARES);
              setVisiblePanes(DEFAULT_VISIBLE);
            }}
            className="tactile-pill flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-indigo-500/10 hover:text-indigo-600 dark:text-slate-400"
            title="重置四区默认比例并显示全部窗口"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Tablet Center Mode Switcher */}
        <div className="recessed-well hidden tablet:flex desktop:hidden items-center rounded-full p-0.5 text-xs">
          {[
            { id: 'split' as const, label: '分栏', icon: Columns2 },
            { id: 'reader' as const, label: '阅读', icon: BookOpen },
            { id: 'chat' as const, label: '对话', icon: MessageSquare }
          ].map((opt) => {
            const Icon = opt.icon;
            const active = tabletCenterMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTabletCenterMode(opt.id)}
                className={`relative flex items-center gap-1 rounded-full px-2.5 py-1 font-medium ${
                  active ? 'text-white' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="tabletCenterPill"
                    transition={SPRING}
                    className="active-pill-bg absolute inset-0 rounded-full"
                  />
                )}
                <Icon className="relative z-10 h-3.5 w-3.5" />
                <span className="relative z-10">{opt.label}</span>
              </button>
            );
          })}
        </div>

        {/* Right Controls */}
        <div className="flex shrink-0 items-center gap-0.5 tablet:gap-1">
          {onOpenCourseMastery && (
            <button
              type="button"
              onClick={onOpenCourseMastery}
              className="tactile-pill flex h-8 items-center gap-1.5 rounded-full bg-violet-500/12 px-2.5 text-xs font-medium text-violet-700 hover:bg-violet-500/20 dark:text-violet-300"
              title="进入本课程专属精通学习页"
            >
              <BrainCircuit className="h-3.5 w-3.5" />
              <span className="hidden tablet:inline">
                专属精通
                {masteryCards.length > 0 &&
                  ` ${Math.round((masteryCards.filter((c) => c.level === 2).length / masteryCards.length) * 100)}%`}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowGuideModal(true)}
            className="tactile-pill flex h-8 items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 text-xs font-medium text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
            title="打开完整功能使用指南（锁章缓存、Agent 翻书、MD 笔记等）"
          >
            <BookOpenText className="h-3.5 w-3.5" />
            <span className="hidden tablet:inline">使用指南</span>
          </button>

          <button
            type="button"
            onClick={() => setShowPersonaModal(true)}
            className={`tactile-pill flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium ${
              notebook.customInstruction
                ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300'
                : 'text-slate-600 hover:bg-indigo-500/10 dark:text-slate-300'
            }`}
            title="本笔记本专属学习设定"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span className="hidden tablet:inline">设定</span>
          </button>

          <button
            type="button"
            onClick={() => setTabletDrawer((d) => (d === 'studio' ? 'none' : 'studio'))}
            className={`hidden tablet:flex desktop:hidden h-8 items-center gap-1 rounded-full px-3 text-xs font-medium ${
              tabletDrawer === 'studio'
                ? 'gemini-btn'
                : 'bg-violet-500/10 text-violet-700 dark:text-violet-300'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Studio
          </button>

          {onToggleUiStyle && (
            <button
              type="button"
              onClick={onToggleUiStyle}
              className="tactile-pill flex h-8 items-center gap-1 rounded-full px-2 text-xs text-slate-600 hover:bg-indigo-500/10 dark:text-slate-300"
              title="切换 Gemini 流光 / 极简风格"
            >
              <Palette className="h-3.5 w-3.5 text-pink-500" />
            </button>
          )}

          <button
            type="button"
            onClick={onToggleTheme}
            className="flex h-8 w-8 items-center justify-center rounded-full text-slate-600 hover:bg-indigo-500/10 dark:text-slate-300"
            title="切换深浅模式"
          >
            {settings.theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </header>

      {/* DESKTOP (>= 1180px): ONE UNIFIED 4-ZONE GLASS STAGE (With Hide/Show per Zone) */}
      <div
        ref={stageRef}
        className="glass-panel hidden desktop:flex flex-1 min-h-0 w-full overflow-hidden rounded-[26px]"
      >
        {visibleIndices.map((idx, pos) => {
          const nextIdx = visibleIndices[pos + 1];
          return (
            <React.Fragment key={PANE_META[idx].id}>
              <div
                style={{ width: `${effectiveShares[idx]}%` }}
                className="h-full min-w-0 overflow-hidden"
              >
                {idx === 0 && (
                  <SourcesPanel
                    notebookId={notebook.id}
                    sources={sources}
                    selectedSourceId={selectedSource?.id || null}
                    progressMap={progressMap}
                    onSelectSource={(src) => {
                      handleSelectSource(src);
                      if (!visiblePanes[1]) {
                        setVisiblePanes((prev) => [prev[0], true, prev[2], prev[3]]);
                      }
                    }}
                    onRefresh={loadAll}
                  />
                )}
                {idx === 1 && (
                  <SourceReader
                    source={selectedSource}
                    settings={settings}
                    targetPage={targetPage}
                    targetTimestampSec={targetTimestampSec}
                    onPageChange={handleReaderPageChange}
                    onAskAboutSelection={handleAskSelection}
                    onSaveSelectionToNote={handleSaveSelectionToNote}
                    onAddSelectionToMastery={handleAddSelectionToMastery}
                  />
                )}
                {idx === 2 && (
                  <ChatPanel
                    notebookId={notebook.id}
                    notebookTitle={notebook.title}
                    customInstruction={notebook.customInstruction}
                    activeTeacherId={activeTeacherId}
                    onChangeTeacher={onChangeTeacher}
                    onSaveTeacher={onSaveTeacher}
                    onDeleteTeacher={onDeleteTeacher}
                    sources={sources}
                    messages={messages}
                    settings={settings}
                    readingPosition={readingPosition}
                    draftPrompt={draftPrompt}
                    onConsumeDraft={() => setDraftPrompt('')}
                    onMessagesChange={async () =>
                      setMessages(await platform.listMessages(notebook.id))
                    }
                    onCitationClick={(c) => {
                      if (!visiblePanes[1]) {
                        setVisiblePanes((prev) => [prev[0], true, prev[2], prev[3]]);
                      }
                      handleCitationClick(c);
                    }}
                    onSaveAnswerToNote={handleSaveAnswerToNote}
                    onOpenSettings={onOpenSettings}
                    onUpdateActiveProvider={onUpdateActiveProvider}
                  />
                )}
                {idx === 3 && (
                  <StudioPanel
                    notebookId={notebook.id}
                    notebookTitle={notebook.title}
                    customInstruction={notebook.customInstruction}
                    sources={sources}
                    notes={notes}
                    settings={settings}
                    onNotesChange={async () => setNotes(await platform.listNotes(notebook.id))}
                    externalTabSignal={studioTabSignal}
                  />
                )}
              </div>
              {nextIdx !== undefined && renderInnerDivider(idx, nextIdx)}
            </React.Fragment>
          );
        })}
      </div>

      {/* TABLET (768px - 1179px): Unified 2-Pane Glass Stage + Slide-Over Drawers */}
      <div className="glass-panel relative hidden tablet:flex desktop:hidden flex-1 min-h-0 w-full overflow-hidden rounded-[26px]">
        {(tabletCenterMode === 'split' || tabletCenterMode === 'reader') && (
          <div
            className={`h-full min-w-0 overflow-hidden ${
              tabletCenterMode === 'split' ? 'w-1/2' : 'w-full'
            }`}
          >
            <SourceReader
              source={selectedSource}
              settings={settings}
              targetPage={targetPage}
              targetTimestampSec={targetTimestampSec}
              onPageChange={handleReaderPageChange}
              onAskAboutSelection={handleAskSelection}
              onSaveSelectionToNote={handleSaveSelectionToNote}
            />
          </div>
        )}
        {(tabletCenterMode === 'split' || tabletCenterMode === 'chat') && (
          <div
            className={`h-full min-w-0 overflow-hidden ${
              tabletCenterMode === 'split' ? 'w-1/2' : 'w-full'
            }`}
          >
            <ChatPanel
              notebookId={notebook.id}
              notebookTitle={notebook.title}
              customInstruction={notebook.customInstruction}
              activeTeacherId={activeTeacherId}
              onChangeTeacher={onChangeTeacher}
              onSaveTeacher={onSaveTeacher}
              onDeleteTeacher={onDeleteTeacher}
              sources={sources}
              messages={messages}
              settings={settings}
              readingPosition={readingPosition}
              draftPrompt={draftPrompt}
              onConsumeDraft={() => setDraftPrompt('')}
              onMessagesChange={async () => setMessages(await platform.listMessages(notebook.id))}
              onCitationClick={handleCitationClick}
              onSaveAnswerToNote={handleSaveAnswerToNote}
              onOpenSettings={onOpenSettings}
              onUpdateActiveProvider={onUpdateActiveProvider}
            />
          </div>
        )}

        <AnimatePresence>
          {tabletDrawer !== 'none' && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setTabletDrawer('none')}
              className="fixed inset-0 z-40 flex bg-slate-950/35 backdrop-blur-[2px]"
            >
              {tabletDrawer === 'sources' && (
                <motion.div
                  initial={{ x: -340 }}
                  animate={{ x: 0 }}
                  exit={{ x: -340 }}
                  transition={SPRING}
                  onClick={(e) => e.stopPropagation()}
                  className="glass-panel safe-pt safe-pb m-3 flex h-[calc(100%-1.5rem)] w-80 flex-col overflow-hidden rounded-[26px] shadow-2xl"
                >
                  <div className="flex justify-end px-3 pt-2">
                    <button
                      type="button"
                      onClick={() => setTabletDrawer('none')}
                      className="rounded-full p-1.5 text-slate-400 hover:bg-slate-500/10"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="flex-1 min-h-0">
                    <SourcesPanel
                      notebookId={notebook.id}
                      sources={sources}
                      selectedSourceId={selectedSource?.id || null}
                      progressMap={progressMap}
                      onSelectSource={handleSelectSource}
                      onRefresh={loadAll}
                    />
                  </div>
                </motion.div>
              )}

              {tabletDrawer === 'studio' && (
                <motion.div
                  initial={{ x: 360 }}
                  animate={{ x: 0 }}
                  exit={{ x: 360 }}
                  transition={SPRING}
                  onClick={(e) => e.stopPropagation()}
                  className="glass-panel safe-pt safe-pb ml-auto m-3 flex h-[calc(100%-1.5rem)] w-96 flex-col overflow-hidden rounded-[26px] shadow-2xl"
                >
                  <div className="flex justify-end px-3 pt-2">
                    <button
                      type="button"
                      onClick={() => setTabletDrawer('none')}
                      className="rounded-full p-1.5 text-slate-400 hover:bg-slate-500/10"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="flex-1 min-h-0">
                    <StudioPanel
                      notebookId={notebook.id}
                      notebookTitle={notebook.title}
                      customInstruction={notebook.customInstruction}
                      sources={sources}
                      notes={notes}
                      settings={settings}
                      onNotesChange={async () => setNotes(await platform.listNotes(notebook.id))}
                      externalTabSignal={studioTabSignal}
                    />
                  </div>
                </motion.div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* PHONE (< 768px): Unified Glass Stage + Floating Bottom Nav */}
      <div className="flex tablet:hidden flex-1 flex-col min-h-0 gap-2">
        <div className="glass-panel flex-1 min-h-0 overflow-hidden rounded-[24px]">
          <AnimatePresence mode="wait">
            <motion.div
              key={mobileTab}
              initial={{ opacity: 0, y: 14, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -12, scale: 0.98 }}
              transition={{ duration: 0.36, ease: GLIDE_EASE }}
              className="h-full w-full"
            >
              {mobileTab === 'sources' && (
                <SourcesPanel
                  notebookId={notebook.id}
                  sources={sources}
                  selectedSourceId={selectedSource?.id || null}
                  progressMap={progressMap}
                  onSelectSource={handleSelectSource}
                  onRefresh={loadAll}
                />
              )}
              {mobileTab === 'reader' && (
                <SourceReader
                  source={selectedSource}
                  settings={settings}
                  targetPage={targetPage}
                  targetTimestampSec={targetTimestampSec}
                  onPageChange={handleReaderPageChange}
                  onAskAboutSelection={handleAskSelection}
                  onSaveSelectionToNote={handleSaveSelectionToNote}
                />
              )}
              {mobileTab === 'chat' && (
                <ChatPanel
                  notebookId={notebook.id}
                  notebookTitle={notebook.title}
                  customInstruction={notebook.customInstruction}
                  activeTeacherId={activeTeacherId}
                  onChangeTeacher={onChangeTeacher}
                  onSaveTeacher={onSaveTeacher}
                  onDeleteTeacher={onDeleteTeacher}
                  sources={sources}
                  messages={messages}
                  settings={settings}
                  readingPosition={readingPosition}
                  draftPrompt={draftPrompt}
                  onConsumeDraft={() => setDraftPrompt('')}
                  onMessagesChange={async () => setMessages(await platform.listMessages(notebook.id))}
                  onCitationClick={handleCitationClick}
                  onSaveAnswerToNote={handleSaveAnswerToNote}
                  onOpenSettings={onOpenSettings}
                  onUpdateActiveProvider={onUpdateActiveProvider}
                />
              )}
              {mobileTab === 'studio' && (
                <StudioPanel
                  notebookId={notebook.id}
                  notebookTitle={notebook.title}
                  customInstruction={notebook.customInstruction}
                  sources={sources}
                  notes={notes}
                  settings={settings}
                  onNotesChange={async () => setNotes(await platform.listNotes(notebook.id))}
                  externalTabSignal={studioTabSignal}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        <nav className="glass-panel recessed-well grid grid-cols-4 rounded-full p-1 text-[11px]">
          {[
            { id: 'sources' as const, label: '资料', icon: FolderOpen },
            { id: 'reader' as const, label: '阅读', icon: BookOpen },
            { id: 'chat' as const, label: '对话', icon: MessageSquare },
            { id: 'studio' as const, label: 'Studio', icon: Sparkles }
          ].map((item) => {
            const Icon = item.icon;
            const active = mobileTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setMobileTab(item.id)}
                className={`relative flex flex-col items-center gap-0.5 rounded-full py-2 font-medium transition-colors ${
                  active ? 'text-white' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="mobileNavPill"
                    transition={SPRING}
                    className="active-pill-bg absolute inset-0 rounded-full"
                  />
                )}
                <Icon className="relative z-10 h-4 w-4" />
                <span className="relative z-10">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Full-Featured User Guide Modal */}
      <AnimatePresence>
        {showGuideModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowGuideModal(false)}
            className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 p-3 backdrop-blur-sm tablet:items-center tablet:p-4"
          >
            <motion.div
              initial={MODAL_BLOOM.initial}
              animate={MODAL_BLOOM.animate}
              exit={MODAL_BLOOM.exit}
              transition={MODAL_BLOOM.transition}
              onClick={(e) => e.stopPropagation()}
              className="glass-panel flex max-h-[86vh] w-full max-w-4xl flex-col rounded-[28px] p-5 shadow-2xl"
            >
              <div className="mb-3 flex items-center justify-between border-b border-slate-200/60 pb-3 dark:border-white/10">
                <div className="flex items-center gap-2">
                  <BookOpenText className="h-4.5 w-4.5 text-emerald-500" />
                  <div>
                    <h3 className="font-serif text-base font-semibold">
                      LocalNotebook 功能使用指南
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      详细说明锁章缓存、Agent 自主翻书、实测 Token 统计、MD 笔记与全部学习选项
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowGuideModal(false)}
                  className="rounded-full p-1.5 text-slate-400 hover:bg-slate-500/10 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto pr-1">
                <UserGuideView />
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Notebook Custom Instruction Modal */}
      <AnimatePresence>
        {showPersonaModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 p-3 backdrop-blur-sm tablet:items-center tablet:p-4"
          >
            <motion.form
              initial={MODAL_BLOOM.initial}
              animate={MODAL_BLOOM.animate}
              exit={MODAL_BLOOM.exit}
              transition={MODAL_BLOOM.transition}
              onSubmit={handleSavePersona}
              className="glass-panel w-full max-w-lg rounded-[28px] p-6 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="h-4 w-4 text-violet-500" />
                  <h3 className="font-serif text-base font-semibold">
                    本笔记本专属学习设定 (Custom Instruction)
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPersonaModal(false)}
                  className="rounded-full p-1 text-slate-400 hover:bg-slate-500/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                为当前学科定制专属背景、难度与输出规范，所有对话和 Studio 生成都会自动遵循。
              </p>
              <textarea
                rows={5}
                value={personaDraft}
                onChange={(e) => setPersonaDraft(e.target.value)}
                placeholder="例如：我是物理系本科生，推导请保持朗道风格的严谨性，保留关键英文术语，并重点提示物理图像与量纲检验。"
                className="mt-3 w-full rounded-2xl border border-slate-300/80 bg-white/50 p-3.5 text-xs leading-relaxed outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
              />
              <div className="mt-4 flex justify-end gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setShowPersonaModal(false)}
                  className="rounded-full border border-slate-300/80 px-4 py-1.5 dark:border-white/15"
                >
                  取消
                </button>
                <button type="submit" className="gemini-btn rounded-full px-5 py-1.5 font-medium">
                  保存设定
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
