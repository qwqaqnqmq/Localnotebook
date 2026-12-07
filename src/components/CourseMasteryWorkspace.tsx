import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  BrainCircuit,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Compass,
  Eye,
  EyeOff,
  FileText,
  FolderOpen,
  GripVertical,
  Loader2,
  MessageSquare,
  Moon,
  Palette,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Send,
  Settings2,
  Sparkles,
  Sun,
  Trash2,
  X
} from 'lucide-react';
import { streamChatCompletion } from '../core/aiClient';
import { autoFixCommonLatex, verifyAndRepairLatex } from '../core/latexChecker';
import { SILK_EASE } from '../core/motion';
import { formatLocationLabel, hybridRetrieve } from '../core/rag';
import { getTeacherById } from '../core/teachers';
import {
  AppSettings,
  ChatMessage,
  Citation,
  MasteryCard,
  NoteItem,
  Notebook,
  SearchHit,
  Source,
  TeacherProfile
} from '../core/types';
import { IndexProgress, platform } from '../platform';
import { GeminiSparkle } from './AuroraBackground';
import { ChatPanel } from './ChatPanel';
import { CourseSyllabusPanel } from './CourseSyllabusPanel';
import { MarkdownView } from './MarkdownView';
import { SourceReader } from './SourceReader';
import { SourcesPanel } from './SourcesPanel';
import { StudioPanel } from './StudioPanel';

interface CourseMasteryWorkspaceProps {
  notebook: Notebook;
  settings: AppSettings;
  activeTeacherId: string;
  onChangeTeacher: (id: string) => void;
  onSaveTeacher?: (teacher: TeacherProfile, activate?: boolean) => Promise<void> | void;
  onDeleteTeacher?: (teacherId: string) => Promise<void> | void;
  onBack: () => void;
  onOpenRegularWorkspace: (sourceId?: string, page?: number) => void;
  onToggleTheme: () => void;
  onToggleUiStyle?: () => void;
  onOpenSettings: () => void;
  onUpdateActiveProvider: (providerId: string) => Promise<void>;
}

const MASTERY_SHARES_KEY = 'localnotebook_mastery_4pane_shares_v1';
const MASTERY_VISIBLE_KEY = 'localnotebook_mastery_4pane_visible_v1';
const DEFAULT_SHARES: [number, number, number, number] = [20, 28, 31, 21];
const DEFAULT_VISIBLE: [boolean, boolean, boolean, boolean] = [true, true, true, true];

function loadVisible(): [boolean, boolean, boolean, boolean] {
  try {
    const raw = localStorage.getItem(MASTERY_VISIBLE_KEY);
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
  { id: 'map', label: '路线/资料', tint: 'bg-violet-500/20 text-violet-700 dark:text-violet-300' },
  { id: 'reader', label: '原文阅读', tint: 'bg-cyan-500/20 text-cyan-700 dark:text-cyan-300' },
  { id: 'arena', label: '精通/导师', tint: 'bg-indigo-500/20 text-indigo-700 dark:text-indigo-300' },
  { id: 'plan', label: '方案/笔记', tint: 'bg-pink-500/20 text-pink-700 dark:text-pink-300' }
] as const;

const LEVEL_META = [
  {
    level: 0 as const,
    label: '待攻克',
    dot: 'bg-rose-500',
    pill: 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
  },
  {
    level: 1 as const,
    label: '模糊',
    dot: 'bg-amber-500',
    pill: 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
  },
  {
    level: 2 as const,
    label: '已精通',
    dot: 'bg-emerald-500',
    pill: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
  }
];

function loadShares(): [number, number, number, number] {
  try {
    const raw = localStorage.getItem(MASTERY_SHARES_KEY);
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

export const CourseMasteryWorkspace: React.FC<CourseMasteryWorkspaceProps> = ({
  notebook,
  settings,
  activeTeacherId,
  onChangeTeacher,
  onSaveTeacher,
  onDeleteTeacher,
  onBack,
  onOpenRegularWorkspace,
  onToggleTheme,
  onToggleUiStyle,
  onOpenSettings,
  onUpdateActiveProvider
}) => {
  // Core course data
  const [cards, setCards] = useState<MasteryCard[]>([]);
  const [sources, setSources] = useState<Source[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [progressMap, setProgressMap] = useState<Record<string, IndexProgress>>({});

  // Reader state
  const [selectedSource, setSelectedSource] = useState<Source | null>(null);
  const [targetPage, setTargetPage] = useState<number | undefined>();
  const [targetTimestampSec, setTargetTimestampSec] = useState<number | undefined>();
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

  // 4-Zone Percentage Allocation [map/sources, reader, arena/chat, plan/studio] & Visibility
  const [shares, setShares] = useState<[number, number, number, number]>(() => loadShares());
  const [visiblePanes, setVisiblePanes] = useState<[boolean, boolean, boolean, boolean]>(() =>
    loadVisible()
  );
  const [dragging, setDragging] = useState<{
    leftIdx: 0 | 1 | 2 | 3;
    rightIdx: 0 | 1 | 2 | 3;
    origin: 'bar' | 'stage';
  } | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  // Per-zone sub-tabs
  const [zone1Tab, setZone1Tab] = useState<'map' | 'sources'>('map');
  const [zone3Tab, setZone3Tab] = useState<'arena' | 'chat'>('arena');
  const [zone4Tab, setZone4Tab] = useState<'plan' | 'studio'>('plan');
  const [mobileTab, setMobileTab] = useState<'map' | 'reader' | 'arena' | 'plan'>('arena');

  // Mastery checkpoint states
  const [activeCardId, setActiveCardId] = useState<string | null>(null);
  const [levelFilter, setLevelFilter] = useState<'all' | 0 | 1 | 2>('all');
  const [revealed, setRevealed] = useState(false);
  const [attemptText, setAttemptText] = useState('');
  const [grading, setGrading] = useState(false);
  const [gradeFeedback, setGradeFeedback] = useState('');
  const [relatedHits, setRelatedHits] = useState<SearchHit[]>([]);
  const [generatingCards, setGeneratingCards] = useState(false);
  const [addingManual, setAddingManual] = useState(false);
  const [manualConcept, setManualConcept] = useState('');
  const [manualSummary, setManualSummary] = useState('');
  const [manualQuestion, setManualQuestion] = useState('');
  const [manualAnswer, setManualAnswer] = useState('');

  // Course Study Plan editor in Zone 4
  const [editingPlan, setEditingPlan] = useState(false);
  const [planDraft, setPlanDraft] = useState('');
  const [generatingPlan, setGeneratingPlan] = useState(false);

  // Chat draft prompt (when clicking "问 AI" on PDF selection or checkpoint)
  const [draftPrompt, setDraftPrompt] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeProvider = useMemo(
    () => settings.providers.find((p) => p.id === settings.activeProviderId) || settings.providers[0],
    [settings]
  );
  const currentTeacher = useMemo(
    () => getTeacherById(activeTeacherId, settings.customTeachers),
    [activeTeacherId, settings.customTeachers]
  );

  const loadAll = useCallback(async () => {
    const [cardList, srcList, msgList, noteList] = await Promise.all([
      platform.listMasteryCards(notebook.id),
      platform.listSources(notebook.id),
      platform.listMessages(notebook.id),
      platform.listNotes(notebook.id)
    ]);
    setCards(cardList);
    setSources(srcList);
    setMessages(msgList);
    setNotes(noteList);

    setActiveCardId((prev) => {
      if (prev && cardList.some((c) => c.id === prev)) return prev;
      return cardList[0]?.id || null;
    });
    setSelectedSource((prev) => {
      if (prev && srcList.some((s) => s.id === prev.id)) return prev;
      return srcList[0] || null;
    });
  }, [notebook.id]);

  useEffect(() => {
    loadAll();
    const unsub = platform.onIndexProgress((ev) => {
      if (ev.notebookId !== notebook.id) return;
      setProgressMap((prev) => ({ ...prev, [ev.sourceId]: ev }));
      if (ev.status === 'ready' || ev.status === 'error') {
        loadAll();
      }
    });
    return unsub;
  }, [loadAll, notebook.id]);

  // Persist 4-zone shares & visibility
  useEffect(() => {
    try {
      localStorage.setItem(MASTERY_SHARES_KEY, JSON.stringify(shares));
      localStorage.setItem(MASTERY_VISIBLE_KEY, JSON.stringify(visiblePanes));
    } catch {
      // ignore
    }
  }, [shares, visiblePanes]);

  const visibleIndices = ([0, 1, 2, 3] as const).filter((i) => visiblePanes[i]);
  const activeShareSum = visibleIndices.reduce<number>((sum, idx) => sum + shares[idx], 0) || 100;
  const effectiveShares: [number, number, number, number] = [
    visiblePanes[0] ? (shares[0] / activeShareSum) * 100 : 0,
    visiblePanes[1] ? (shares[1] / activeShareSum) * 100 : 0,
    visiblePanes[2] ? (shares[2] / activeShareSum) * 100 : 0,
    visiblePanes[3] ? (shares[3] / activeShareSum) * 100 : 0
  ];

  const togglePaneVisible = (idx: 0 | 1 | 2 | 3) => {
    setVisiblePanes((prev) => {
      const visibleCount = prev.filter(Boolean).length;
      if (prev[idx] && visibleCount <= 1) return prev;
      const next: [boolean, boolean, boolean, boolean] = [...prev];
      next[idx] = !prev[idx];
      return next;
    });
  };

  // Pointer drag for synced top allocation bar + hidden inner seams
  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => {
      const container = dragging.origin === 'bar' ? barRef.current : stageRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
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
        next[dragging.leftIdx] = Number((pairRaw * ratio).toFixed(1));
        next[dragging.rightIdx] = Number((pairRaw - next[dragging.leftIdx]).toFixed(1));
        return next;
      });
    };
    const onUp = () => setDragging(null);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [dragging, visiblePanes]);

  const filteredCards = useMemo(() => {
    if (levelFilter === 'all') return cards;
    return cards.filter((c) => c.level === levelFilter);
  }, [cards, levelFilter]);

  const activeCard = useMemo(
    () => cards.find((c) => c.id === activeCardId) || filteredCards[0] || cards[0] || null,
    [cards, filteredCards, activeCardId]
  );

  const studyPlanNote = useMemo(
    () =>
      notes.find((n) => n.kind === 'study_guide' && n.title.includes('学习方案')) ||
      notes.find((n) => n.kind === 'study_guide') ||
      null,
    [notes]
  );

  // Sync related textbook hits for active checkpoint
  useEffect(() => {
    setRevealed(false);
    setAttemptText('');
    setGradeFeedback('');
    if (!activeCard) {
      setRelatedHits([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const allChunks = await platform.listChunks(notebook.id);
        const sourcesById = new Map(sources.map((s) => [s.id, s]));
        const hits = hybridRetrieve(
          `${activeCard.concept} ${activeCard.question}`,
          allChunks,
          sourcesById,
          4
        );
        if (!cancelled) setRelatedHits(hits);
      } catch {
        if (!cancelled) setRelatedHits([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeCard?.id, notebook.id, sources]);

  const masteredCount = cards.filter((c) => c.level === 2).length;
  const fuzzyCount = cards.filter((c) => c.level === 1).length;
  const todoCount = cards.filter((c) => c.level === 0).length;
  const masteryPct = cards.length ? Math.round((masteredCount / cards.length) * 100) : 0;

  const ensureProviderReady = (): boolean => {
    if (!activeProvider || (activeProvider.kind !== 'ollama' && !activeProvider.apiKey)) {
      setErrorMsg('请先点击右上角设置配置 AI 模型 API Key 或本地 Ollama');
      return false;
    }
    return true;
  };

  const handleGenerateCourseCards = async () => {
    if (!ensureProviderReady() || generatingCards) return;
    setGeneratingCards(true);
    setErrorMsg(null);
    try {
      const chunks = await platform.listChunks(notebook.id);
      const existingNames = cards.map((c) => c.concept).join('、');
      const offset = Math.min(cards.length * 3, Math.max(0, chunks.length - 12));
      const sample = chunks
        .slice(offset, offset + 12)
        .map((c) => c.text.slice(0, 380))
        .join('\n---\n');

      let raw = '';
      await streamChatCompletion(
        activeProvider!,
        [
          {
            role: 'system',
            content:
              '你是课程精通路径设计专家。请根据课程资料输出严格 JSON 数组（不要 markdown 围栏），包含 4 张高价值课程核心考点精通卡。每项格式：{"concept":"考点名","summary":"一句话直觉核心(可含LaTeX)","question":"深度自测追问","answer":"严谨推导与完整解析(公式用 $...$ 或 $$...$$)"}。避免与已有考点重复。'
          },
          {
            role: 'user',
            content: [
              `课程：《${notebook.title}》`,
              studyPlanNote ? `课程学习方案：\n${studyPlanNote.content.slice(0, 800)}` : '',
              existingNames ? `已有考点（避开重复）：${existingNames}` : '',
              `课程资料摘录：\n${sample || notebook.description || notebook.title}`
            ]
              .filter(Boolean)
              .join('\n\n')
          }
        ],
        (d) => {
          raw += d;
        }
      );

      const match = raw.match(/\[[\s\S]*\]/);
      if (!match) throw new Error('未能解析模型返回的考点 JSON，请重试');
      const parsed = JSON.parse(match[0]) as Array<{
        concept: string;
        summary: string;
        question: string;
        answer: string;
      }>;
      const now = Date.now();
      let firstNewId: string | null = null;
      for (const item of parsed.slice(0, 6)) {
        if (!item.concept) continue;
        const id = crypto.randomUUID();
        if (!firstNewId) firstNewId = id;
        await platform.upsertMasteryCard({
          id,
          notebookId: notebook.id,
          concept: item.concept,
          summary: autoFixCommonLatex(item.summary || ''),
          question: autoFixCommonLatex(item.question || ''),
          answer: autoFixCommonLatex(item.answer || ''),
          level: 0,
          reviewCount: 0,
          updatedAt: now
        });
      }
      await loadAll();
      if (firstNewId) setActiveCardId(firstNewId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setGeneratingCards(false);
    }
  };

  const handleGenerateStudyPlanInWorkspace = async () => {
    if (!ensureProviderReady() || generatingPlan) return;
    setGeneratingPlan(true);
    setErrorMsg(null);
    try {
      const chunks = await platform.listChunks(notebook.id);
      const sample = chunks
        .slice(0, 10)
        .map((c) => c.text.slice(0, 300))
        .join('\n---\n');
      let acc = '';
      await streamChatCompletion(
        activeProvider!,
        [
          {
            role: 'system',
            content: [
              `你是《${notebook.title}》课程精通规划导师（${currentTeacher.name}）。`,
              currentTeacher.systemPrompt,
              '请结合已导入教材，生成一份清晰的「课程精通学习方案」（分阶段路线、每阶段验收标准、核心考点与防踩坑建议）。'
            ].join('\n')
          },
          {
            role: 'user',
            content: `课程：《${notebook.title}》\n简介：${notebook.description || ''}\n资料概览：\n${sample || '（暂未导入资料，请按学科标准大纲设计）'}`
          }
        ],
        (d) => {
          acc += d;
          setPlanDraft(acc);
        }
      );
      const finalMd = autoFixCommonLatex(acc);
      const now = Date.now();
      await platform.upsertNote({
        id: studyPlanNote?.id || crypto.randomUUID(),
        notebookId: notebook.id,
        title: studyPlanNote?.title || `课程学习方案 · ${notebook.title}`,
        kind: 'study_guide',
        content: finalMd,
        createdAt: studyPlanNote?.createdAt || now,
        updatedAt: now
      });
      setPlanDraft('');
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setGeneratingPlan(false);
    }
  };

  const handleSaveManualCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualConcept.trim() || !manualQuestion.trim()) return;
    const id = crypto.randomUUID();
    await platform.upsertMasteryCard({
      id,
      notebookId: notebook.id,
      concept: manualConcept.trim(),
      summary: autoFixCommonLatex(manualSummary.trim() || manualConcept.trim()),
      question: autoFixCommonLatex(manualQuestion.trim()),
      answer: autoFixCommonLatex(manualAnswer.trim() || '（待补充解析）'),
      level: 0,
      reviewCount: 0,
      updatedAt: Date.now()
    });
    setManualConcept('');
    setManualSummary('');
    setManualQuestion('');
    setManualAnswer('');
    setAddingManual(false);
    await loadAll();
    setActiveCardId(id);
  };

  const handleSetLevel = async (card: MasteryCard, lvl: 0 | 1 | 2) => {
    await platform.upsertMasteryCard({
      ...card,
      level: lvl,
      reviewCount: card.reviewCount + 1,
      updatedAt: Date.now()
    });
    await loadAll();
  };

  const handleGradeAttempt = async () => {
    if (!activeCard || !attemptText.trim() || grading || !ensureProviderReady()) return;
    setGrading(true);
    setGradeFeedback('');
    setErrorMsg(null);
    try {
      const ctx = relatedHits
        .slice(0, 3)
        .map(
          (h, i) =>
            `[${i + 1}] (${h.sourceTitle}${h.chunk.pageNumber ? ` p.${h.chunk.pageNumber}` : ''})\n${h.snippet}`
        )
        .join('\n\n');

      let acc = '';
      await streamChatCompletion(
        activeProvider!,
        [
          {
            role: 'system',
            content: [
              `你是《${notebook.title}》课程精通导师：${currentTeacher.name}。`,
              currentTeacher.systemPrompt,
              '请批改学习者的主动回忆/费曼复述作答，按「1. 掌握度判定」「2. 亮点肯定」「3. 漏洞与修正」输出（公式用 LaTeX $...$ / $$...$$）。'
            ].join('\n')
          },
          {
            role: 'user',
            content: [
              `【当前考点】${activeCard.concept}`,
              `【自测问题】${activeCard.question}`,
              `【参考解析】${activeCard.answer}`,
              ctx ? `【教材原文摘录】\n${ctx}` : '',
              `【学习者作答】\n${attemptText.trim()}`
            ]
              .filter(Boolean)
              .join('\n\n')
          }
        ],
        (d) => {
          acc += d;
          setGradeFeedback(acc);
        }
      );
      const checked = await verifyAndRepairLatex(acc, activeProvider!, 1);
      setGradeFeedback(checked.content);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setGrading(false);
    }
  };

  const handleJumpReader = (sourceId: string, page?: number, ts?: number) => {
    const src = sources.find((s) => s.id === sourceId);
    if (src) {
      setSelectedSource(src);
      setTargetPage(page);
      setTargetTimestampSec(ts);
      if (!visiblePanes[1]) {
        setVisiblePanes((prev) => [prev[0], true, prev[2], prev[3]]);
      }
      setMobileTab('reader');
    }
  };

  const handleCitationClick = (c: Citation) => {
    handleJumpReader(c.sourceId, c.pageNumber, c.timestampSec);
  };

  const handleAskSelection = (
    text: string,
    src: Source,
    page?: number,
    promptPrefix?: string
  ) => {
    const loc = page ? `（《${src.title}》第 ${page} 页）` : `（《${src.title}》）`;
    const prefix = promptPrefix || '请结合本课程精通目标详细讲解以下原文';
    setDraftPrompt(`${prefix}${loc}：\n\n> ${text}`);
    setZone3Tab('chat');
    setMobileTab('arena');
  };

  const handleSaveSelectionToNote = async (text: string, src: Source, page?: number) => {
    const now = Date.now();
    const loc = page ? `第 ${page} 页` : '摘录';
    await platform.upsertNote({
      id: crypto.randomUUID(),
      notebookId: notebook.id,
      title: `摘录 · ${src.title.slice(0, 20)} (${loc})`,
      kind: 'note',
      content: `> ${text}\n\n—— 来源：**${src.title}** ${page ? `· 第 ${page} 页` : ''}\n`,
      createdAt: now,
      updatedAt: now
    });
    await loadAll();
  };

  const handleAddSelectionAsCheckpoint = async (text: string, src: Source, page?: number) => {
    const id = crypto.randomUUID();
    const title = text.replace(/\s+/g, ' ').slice(0, 28) + (text.length > 28 ? '…' : '');
    await platform.upsertMasteryCard({
      id,
      notebookId: notebook.id,
      concept: title,
      summary: `摘自《${src.title}》${page ? `第 ${page} 页` : ''}`,
      question: `请用自己的话完整解释并推导以下教材要点：\n\n> ${text}`,
      answer: '可点击下方教材溯源核对原页，或切换至「导师对话」让 AI 导师给出完整推导。',
      level: 0,
      reviewCount: 0,
      updatedAt: Date.now()
    });
    await loadAll();
    setActiveCardId(id);
    setZone1Tab('map');
    setZone3Tab('arena');
  };

  const handleSaveAnswerToNote = async (content: string) => {
    const now = Date.now();
    await platform.upsertNote({
      id: crypto.randomUUID(),
      notebookId: notebook.id,
      title: `导师精讲 · ${new Date(now).toLocaleTimeString('zh-CN')}`,
      kind: 'note',
      content,
      createdAt: now,
      updatedAt: now
    });
    await loadAll();
  };

  // Zero-width hidden seam divider (exact same seamless design as Workspace.tsx)
  const renderInnerDivider = (leftIdx: 0 | 1 | 2 | 3, rightIdx: 0 | 1 | 2 | 3) => {
    const isActive = dragging?.leftIdx === leftIdx && dragging?.rightIdx === rightIdx;
    return (
      <div
        key={`mdiv-${leftIdx}-${rightIdx}`}
        onPointerDown={() => setDragging({ leftIdx, rightIdx, origin: 'stage' })}
        onDoubleClick={() => {
          setShares(DEFAULT_SHARES);
          setVisiblePanes(DEFAULT_VISIBLE);
        }}
        title="左右拖动调节分栏比例（双击复位）"
        className="group relative z-20 w-0 shrink-0 overflow-visible select-none"
      >
        <div className="absolute inset-y-0 -left-[5px] flex w-[10px] cursor-col-resize items-center justify-center">
          <div
            className={`h-full w-px transition-colors duration-200 ${
              isActive ? 'bg-indigo-500/80' : 'bg-transparent group-hover:bg-indigo-400/45'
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

  const activeIdx = activeCard ? filteredCards.findIndex((c) => c.id === activeCard.id) : -1;

  // Reusable Zone 1 Content (Map vs Sources)
  const renderZone1 = () => (
    <div className="flex h-full flex-col bg-transparent">
      <div className="flex h-[44px] shrink-0 items-center justify-between gap-1 border-b border-slate-200/45 px-2.5 dark:border-white/[0.06]">
        <div className="recessed-well flex items-center rounded-full p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setZone1Tab('map')}
            className={`rounded-full px-2.5 py-0.5 font-medium transition-colors ${
              zone1Tab === 'map' ? 'gemini-btn' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            考点 ({cards.length})
          </button>
          <button
            type="button"
            onClick={() => setZone1Tab('sources')}
            className={`rounded-full px-2.5 py-0.5 font-medium transition-colors ${
              zone1Tab === 'sources' ? 'gemini-btn' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            资料 ({sources.length})
          </button>
        </div>

        {zone1Tab === 'map' && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={generatingCards}
              onClick={handleGenerateCourseCards}
              className="gemini-btn flex items-center gap-1 rounded-full px-2 py-1 text-[10.5px] font-medium disabled:opacity-50"
              title="AI 结合课程方案与资料抽取新考点"
            >
              {generatingCards ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Sparkles className="h-3 w-3" />
              )}
              抽取
            </button>
            <button
              type="button"
              onClick={() => setAddingManual((v) => !v)}
              className="rounded-full p-1 text-slate-500 hover:bg-indigo-500/10 hover:text-indigo-500"
              title="手动添加考点"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {zone1Tab === 'sources' ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <SourcesPanel
            notebookId={notebook.id}
            sources={sources}
            selectedSourceId={selectedSource?.id || null}
            progressMap={progressMap}
            onSelectSource={(src) => {
              setSelectedSource(src);
              setTargetPage(undefined);
              setMobileTab('reader');
            }}
            onRefresh={loadAll}
          />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Filter Pills */}
          <div className="flex flex-wrap gap-1 px-2.5 pt-2.5 pb-1 text-[10px]">
            {[
              { key: 'all' as const, label: `全部 ${cards.length}` },
              { key: 0 as const, label: `待攻克 ${todoCount}` },
              { key: 1 as const, label: `模糊 ${fuzzyCount}` },
              { key: 2 as const, label: `精通 ${masteredCount}` }
            ].map((f) => (
              <button
                key={String(f.key)}
                type="button"
                onClick={() => setLevelFilter(f.key)}
                className={`rounded-full px-2 py-0.5 font-medium transition-colors ${
                  levelFilter === f.key
                    ? 'gemini-btn'
                    : 'bg-slate-200/55 text-slate-600 hover:bg-indigo-500/10 dark:bg-white/[0.06] dark:text-slate-300'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {addingManual && (
            <form
              onSubmit={handleSaveManualCard}
              className="mx-2.5 mt-1.5 space-y-1.5 rounded-2xl border border-indigo-400/30 bg-indigo-500/[0.05] p-2.5 text-xs"
            >
              <input
                required
                value={manualConcept}
                onChange={(e) => setManualConcept(e.target.value)}
                placeholder="考点名（如：诺特定理）"
                className="w-full rounded-xl border border-slate-300/60 bg-white/70 px-2.5 py-1 outline-none dark:border-white/15 dark:bg-slate-900/60"
              />
              <textarea
                required
                rows={2}
                value={manualQuestion}
                onChange={(e) => setManualQuestion(e.target.value)}
                placeholder="自测追问 / 推导题目"
                className="w-full rounded-xl border border-slate-300/60 bg-white/70 px-2.5 py-1 outline-none dark:border-white/15 dark:bg-slate-900/60"
              />
              <div className="flex justify-end gap-1">
                <button
                  type="button"
                  onClick={() => setAddingManual(false)}
                  className="rounded-full px-2 py-0.5 text-[11px] text-slate-500"
                >
                  取消
                </button>
                <button type="submit" className="gemini-btn rounded-full px-2.5 py-0.5 text-[11px]">
                  添加
                </button>
              </div>
            </form>
          )}

          <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
            {filteredCards.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300/60 p-5 text-center text-xs text-slate-500 dark:border-white/15">
                点击右上角「抽取」即可基于学习方案与教材自动生成核心考点路线图。
              </div>
            ) : (
              filteredCards.map((c, idx) => {
                const isSelected = activeCard?.id === c.id;
                const meta = LEVEL_META[c.level];
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setActiveCardId(c.id);
                      setZone3Tab('arena');
                      setMobileTab('arena');
                    }}
                    className={`flex w-full items-start gap-2 rounded-2xl p-2.5 text-left transition-colors ${
                      isSelected ? 'glass-card ring-1 ring-indigo-500/60' : 'hover:bg-slate-500/[0.06]'
                    }`}
                  >
                    <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${meta.dot}`} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate font-serif text-xs font-semibold">
                          {idx + 1}. {c.concept}
                        </span>
                      </div>
                      <p className="mt-0.5 line-clamp-1 text-[10.5px] text-slate-500 dark:text-slate-400">
                        {c.summary}
                      </p>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );

  // Reusable Zone 3 Content (Mastery Arena vs Full ChatPanel with Teacher/Agent Rail)
  const renderZone3 = () => (
    <div className="flex h-full flex-col bg-transparent">
      <div className="flex h-[44px] shrink-0 items-center justify-between gap-2 border-b border-slate-200/45 px-3 dark:border-white/[0.06]">
        <div className="recessed-well flex items-center rounded-full p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setZone3Tab('arena')}
            className={`flex items-center gap-1 rounded-full px-3 py-0.5 font-medium transition-colors ${
              zone3Tab === 'arena' ? 'gemini-btn' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <BrainCircuit className="h-3 w-3" />
            考点攻克台
          </button>
          <button
            type="button"
            onClick={() => setZone3Tab('chat')}
            className={`flex items-center gap-1 rounded-full px-3 py-0.5 font-medium transition-colors ${
              zone3Tab === 'chat' ? 'gemini-btn' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <MessageSquare className="h-3 w-3" />
            导师与 Agent
          </button>
        </div>

        {zone3Tab === 'arena' && activeCard && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={activeIdx <= 0}
              onClick={() => activeIdx > 0 && setActiveCardId(filteredCards[activeIdx - 1].id)}
              className="rounded-full p-1 text-slate-500 hover:bg-indigo-500/10 disabled:opacity-30"
              title="上一考点"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <span className="text-[10.5px] text-slate-500">
              {activeIdx + 1}/{filteredCards.length}
            </span>
            <button
              type="button"
              disabled={activeIdx < 0 || activeIdx >= filteredCards.length - 1}
              onClick={() =>
                activeIdx >= 0 &&
                activeIdx < filteredCards.length - 1 &&
                setActiveCardId(filteredCards[activeIdx + 1].id)
              }
              className="rounded-full p-1 text-slate-500 hover:bg-indigo-500/10 disabled:opacity-30"
              title="下一考点"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={async () => {
                if (!window.confirm(`删除考点「${activeCard.concept}」？`)) return;
                await platform.deleteMasteryCard(activeCard.id);
                await loadAll();
              }}
              className="rounded-full p-1 text-slate-400 hover:text-rose-500"
              title="删除考点"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {zone3Tab === 'chat' ? (
        <div className="min-h-0 flex-1 overflow-hidden">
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
      ) : !activeCard ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <BrainCircuit className="h-9 w-9 text-violet-400/70" />
          <div className="font-serif text-base font-semibold">开启《{notebook.title}》精通攻克</div>
          <p className="max-w-xs text-xs text-slate-500 dark:text-slate-400">
            先从左侧「抽取」首批核心考点，或切换到「导师与 Agent」直接开始一对一精讲。
          </p>
          <button
            type="button"
            disabled={generatingCards}
            onClick={handleGenerateCourseCards}
            className="gemini-btn flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium"
          >
            {generatingCards ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            AI 抽取首批考点
          </button>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-3.5 overflow-y-auto p-4">
            <motion.div
              key={activeCard.id}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.34, ease: SILK_EASE }}
              className="space-y-3.5"
            >
              <div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-medium ${LEVEL_META[activeCard.level].pill}`}
                >
                  {LEVEL_META[activeCard.level].label} · 复习 {activeCard.reviewCount} 次
                </span>
                <h2 className="mt-2 font-serif text-xl font-semibold">{activeCard.concept}</h2>
                <div className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                  <MarkdownView content={activeCard.summary} />
                </div>
              </div>

              <div className="accent-bubble rounded-[24px] p-3.5">
                <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-white/85">
                  深度自测追问
                </div>
                <div className="text-xs leading-relaxed text-white">
                  <MarkdownView content={activeCard.question} />
                </div>
              </div>

              {/* Active Recall Box */}
              <div className="glass-card space-y-2 rounded-2xl p-3">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold">主动回忆 / 费曼复述作答</span>
                  <button
                    type="button"
                    onClick={() => {
                      setDraftPrompt(
                        `请以 ${currentTeacher.name} 身份帮我彻底讲透考点「${activeCard.concept}」，并回答自测题：${activeCard.question}`
                      );
                      setZone3Tab('chat');
                    }}
                    className="accent-text font-medium hover:underline"
                  >
                    转给导师对话精讲 →
                  </button>
                </div>
                <textarea
                  rows={3}
                  value={attemptText}
                  onChange={(e) => setAttemptText(e.target.value)}
                  placeholder="试着写出你的推导或直觉理解，点击「AI 批改诊断」由当前导师逐点点评..."
                  className="w-full resize-none rounded-xl border border-slate-300/60 bg-white/55 p-2.5 text-xs leading-relaxed outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/55"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setRevealed((v) => !v)}
                    className="flex items-center gap-1 rounded-full border border-slate-300/60 px-3 py-1 text-[11px] font-medium hover:bg-indigo-500/10 dark:border-white/15"
                  >
                    {revealed ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                    {revealed ? '收起解析' : '查看解析'}
                  </button>
                  <button
                    type="button"
                    disabled={!attemptText.trim() || grading}
                    onClick={handleGradeAttempt}
                    className="gemini-btn flex items-center gap-1 rounded-full px-3.5 py-1 text-[11px] font-medium disabled:opacity-45"
                  >
                    {grading ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Send className="h-3 w-3" />
                    )}
                    AI 批改诊断
                  </button>
                </div>
              </div>

              {gradeFeedback && (
                <div className="rounded-2xl border border-indigo-400/35 bg-indigo-500/[0.07] p-3.5 text-xs">
                  <div className="mb-1.5 flex items-center gap-1 font-semibold text-indigo-600 dark:text-indigo-300">
                    <GeminiSparkle className="h-3.5 w-3.5" />
                    {currentTeacher.name} · 诊断批改
                  </div>
                  <MarkdownView content={gradeFeedback} />
                </div>
              )}

              {revealed && (
                <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.08] p-3.5 text-xs">
                  <div className="mb-1.5 flex items-center gap-1 font-semibold text-emerald-600 dark:text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    严谨标准解析
                  </div>
                  <MarkdownView content={activeCard.answer} />
                </div>
              )}

              {/* Grounded Textbook Excerpts (jumps Zone 2 PDF Reader directly!) */}
              {relatedHits.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center gap-1 text-[11px] font-semibold text-slate-500">
                    <FileText className="h-3 w-3" />
                    本课教材原文溯源（点击在左侧阅读器定位）
                  </div>
                  {relatedHits.slice(0, 3).map((hit, idx) => (
                    <button
                      key={hit.chunk.id}
                      type="button"
                      onClick={() =>
                        handleJumpReader(
                          hit.chunk.sourceId,
                          hit.chunk.pageNumber,
                          hit.chunk.timestampSec
                        )
                      }
                      className="glass-card flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-[11px] hover:border-indigo-400/60"
                    >
                      <span className="truncate font-medium accent-text">
                        [{idx + 1}]{' '}
                        {formatLocationLabel({
                          sourceTitle: hit.sourceTitle,
                          pageNumber: hit.chunk.pageNumber,
                          heading: hit.chunk.heading,
                          timestampSec: hit.chunk.timestampSec
                        })}
                      </span>
                      <ArrowRight className="h-3 w-3 shrink-0 text-slate-400" />
                    </button>
                  ))}
                </div>
              )}
            </motion.div>
          </div>

          {/* Mastery Rating Bar */}
          <div className="flex items-center justify-between gap-2 border-t border-slate-200/45 px-3.5 py-2.5 dark:border-white/[0.06]">
            <span className="text-[11px] text-slate-500">掌握度：</span>
            <div className="flex items-center gap-1">
              {LEVEL_META.map((m) => (
                <button
                  key={m.level}
                  type="button"
                  onClick={() => handleSetLevel(activeCard, m.level)}
                  className={`rounded-full px-3 py-1 text-[11px] font-medium transition-colors ${
                    activeCard.level === m.level
                      ? 'gemini-btn'
                      : 'bg-slate-200/60 text-slate-600 hover:bg-indigo-500/10 dark:bg-white/[0.06] dark:text-slate-300'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );

  // Reusable Zone 4 Content (Dedicated Syllabus + Ordered Roadmap vs StudioPanel)
  const renderZone4 = () => (
    <div className="flex h-full flex-col bg-transparent">
      <div className="flex h-[44px] shrink-0 items-center justify-between gap-1 border-b border-slate-200/45 px-2.5 dark:border-white/[0.06]">
        <div className="recessed-well flex items-center rounded-full p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setZone4Tab('plan')}
            className={`rounded-full px-2.5 py-0.5 font-medium transition-colors ${
              zone4Tab === 'plan' ? 'gemini-btn' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            教纲与顺序
          </button>
          <button
            type="button"
            onClick={() => setZone4Tab('studio')}
            className={`rounded-full px-2.5 py-0.5 font-medium transition-colors ${
              zone4Tab === 'studio' ? 'gemini-btn' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            Studio ({notes.length})
          </button>
        </div>
      </div>

      {zone4Tab === 'studio' ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <StudioPanel
            notebookId={notebook.id}
            notebookTitle={notebook.title}
            customInstruction={notebook.customInstruction}
            sources={sources}
            notes={notes}
            settings={settings}
            onNotesChange={async () => setNotes(await platform.listNotes(notebook.id))}
          />
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-hidden">
          <CourseSyllabusPanel
            notebook={notebook}
            notes={notes}
            activeProvider={activeProvider}
            currentTeacher={currentTeacher}
            onNotesChange={loadAll}
            onStartStepInChat={(prompt) => {
              setDraftPrompt(prompt);
              setZone3Tab('chat');
              setMobileTab('arena');
            }}
            onOpenSourceInReader={(src) => {
              setSelectedSource(src);
              setTargetPage(undefined);
              if (!visiblePanes[1]) {
                setVisiblePanes((prev) => [prev[0], true, prev[2], prev[3]]);
              }
              setMobileTab('reader');
            }}
          />
        </div>
      )}
    </div>
  );

  return (
    <div className="safe-pb flex h-full flex-col gap-2 px-2.5 pb-2.5 pt-1 text-slate-900 dark:text-slate-100">
      {/* TOP BAR: Exact same unified rhythm as Workspace.tsx + Visual 4-Zone Allocation Slider */}
      <header className="glass-panel flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-full px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onBack}
            className="tactile-pill flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-slate-600 hover:bg-indigo-500/10 hover:text-indigo-600 dark:text-slate-300"
          >
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden tablet:inline">课程精通</span>
          </button>

          <BrainCircuit className="h-4 w-4 shrink-0 accent-text" />
          <h1 className="max-w-[160px] truncate font-serif text-sm font-semibold tablet:max-w-[220px]">
            {notebook.title}
          </h1>
          <span className="hidden sm:inline-flex items-center gap-1 rounded-full bg-violet-500/15 px-2.5 py-0.5 text-[10.5px] font-semibold text-violet-700 dark:text-violet-300">
            精通 {masteryPct}% ({masteredCount}/{cards.length})
          </span>
        </div>

        {/* DESKTOP VISUAL 4-ZONE ALLOCATION SLIDER BAR + CLICK-TO-HIDE/SHOW */}
        <div className="hidden desktop:flex items-center gap-1.5">
          <div
            ref={barRef}
            className="recessed-well relative flex h-7 w-[340px] items-center overflow-hidden rounded-full p-0.5 select-none"
            title="拖动分隔手柄分配占比 · 点击色块隐藏该窗口"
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
                    className={`flex h-full items-center justify-center gap-1 overflow-hidden rounded-full px-1 text-[10.5px] font-medium transition-opacity hover:opacity-80 ${pane.tint}`}
                  >
                    <span className="truncate">{pane.label}</span>
                    <span className="font-mono text-[9.5px] opacity-75">
                      {Math.round(effectiveShares[idx])}%
                    </span>
                  </button>
                  {nextIdx !== undefined && (
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setDragging({ leftIdx: idx, rightIdx: nextIdx, origin: 'bar' });
                      }}
                      className={`z-10 -mx-1.5 flex h-full w-3.5 shrink-0 cursor-col-resize items-center justify-center rounded-full transition-colors ${
                        isDraggingThis
                          ? 'bg-indigo-500 text-white shadow-md'
                          : 'text-slate-500 hover:bg-indigo-500/20 hover:text-indigo-600 dark:text-slate-300'
                      }`}
                    >
                      <GripVertical className="h-3 w-3" />
                    </div>
                  )}
                </React.Fragment>
              );
            })}
          </div>

          {/* Restore pills for hidden panes */}
          {([0, 1, 2, 3] as const)
            .filter((idx) => !visiblePanes[idx])
            .map((idx) => (
              <button
                key={`mhidden-${PANE_META[idx].id}`}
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
            className="rounded-full p-1.5 text-slate-400 hover:bg-indigo-500/10 hover:text-indigo-500"
            title="复位四区默认比例并显示全部窗口"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onOpenRegularWorkspace()}
            className="tactile-pill flex h-8 items-center gap-1 rounded-full bg-indigo-500/10 px-2.5 text-xs font-medium text-indigo-700 hover:bg-indigo-500/20 dark:text-indigo-300"
            title="切换为普通四栏精读页"
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span className="hidden tablet:inline">四栏精读</span>
          </button>
          {onToggleUiStyle && (
            <button
              type="button"
              onClick={onToggleUiStyle}
              className="flex h-8 w-8 items-center justify-center rounded-full text-slate-600 hover:bg-indigo-500/10 dark:text-slate-300"
              title="切换 Gemini / Claude / 极简风格"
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
          <button
            type="button"
            onClick={onOpenSettings}
            className="flex h-8 w-8 items-center justify-center rounded-full text-slate-600 hover:bg-indigo-500/10 dark:text-slate-300"
            title="模型与外观设置"
          >
            <Settings2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {errorMsg && (
        <div className="flex items-center justify-between rounded-2xl border border-rose-400/40 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-600 dark:text-rose-300">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* DESKTOP (>= 1180px): UNIFIED 4-ZONE SEAMLESS GLASS STAGE (With Hide/Show per Zone) */}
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
                {idx === 0 && renderZone1()}
                {idx === 1 && (
                  <SourceReader
                    source={selectedSource}
                    settings={settings}
                    targetPage={targetPage}
                    targetTimestampSec={targetTimestampSec}
                    onPageChange={handleReaderPageChange}
                    onAskAboutSelection={handleAskSelection}
                    onSaveSelectionToNote={handleSaveSelectionToNote}
                    onAddSelectionToMastery={handleAddSelectionAsCheckpoint}
                  />
                )}
                {idx === 2 && renderZone3()}
                {idx === 3 && renderZone4()}
              </div>
              {nextIdx !== undefined && renderInnerDivider(idx, nextIdx)}
            </React.Fragment>
          );
        })}
      </div>

      {/* MOBILE & TABLET (< 1180px): 4-Tab Unified Stage */}
      <div className="flex flex-1 min-h-0 flex-col gap-2 desktop:hidden">
        <div className="glass-panel flex-1 min-h-0 overflow-hidden rounded-[26px]">
          {mobileTab === 'map' && renderZone1()}
          {mobileTab === 'reader' && (
            <SourceReader
              source={selectedSource}
              settings={settings}
              targetPage={targetPage}
              targetTimestampSec={targetTimestampSec}
              onPageChange={handleReaderPageChange}
              onAskAboutSelection={handleAskSelection}
              onSaveSelectionToNote={handleSaveSelectionToNote}
              onAddSelectionToMastery={handleAddSelectionAsCheckpoint}
            />
          )}
          {mobileTab === 'arena' && renderZone3()}
          {mobileTab === 'plan' && renderZone4()}
        </div>
        <nav className="glass-panel recessed-well grid grid-cols-4 rounded-full p-1 text-[11px]">
          {[
            { id: 'map' as const, label: '路线/资料', icon: FolderOpen },
            { id: 'reader' as const, label: '阅读', icon: BookOpen },
            { id: 'arena' as const, label: '精通/导师', icon: BrainCircuit },
            { id: 'plan' as const, label: '方案/笔记', icon: Sparkles }
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setMobileTab(t.id)}
                className={`flex flex-col items-center gap-0.5 rounded-full py-1.5 font-medium transition-colors ${
                  mobileTab === t.id ? 'gemini-btn' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
};
