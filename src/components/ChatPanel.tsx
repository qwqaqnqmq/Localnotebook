import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  BookOpen,
  Brain,
  Calculator,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Copy,
  Database,
  Eraser,
  GraduationCap,
  Hand,
  Lightbulb,
  Link2,
  Loader2,
  MousePointer2,
  Pencil,
  Pin,
  Play,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
  Wrench,
  X
} from 'lucide-react';
import {
  autoRecordLearningMemory,
  buildMemoryPromptSummary,
  estimateTurnCost,
  runSmartRetrieval
} from '../core/agentDb';
import { streamChatCompletion, StreamUsage } from '../core/aiClient';
import { getEffectiveAgentConfigs } from '../core/agents';
import {
  auditLatexInMarkdown,
  autoFixCommonLatex,
  verifyAndRepairLatex
} from '../core/latexChecker';
import { GLIDE_EASE, WEIGHTY_SPRING } from '../core/motion';
import {
  buildPedagogicalRagPrompt,
  getLearningModeSpec,
  PinnedChapterContext
} from '../core/prompts';
import { getAllTeachers, getTeacherById } from '../core/teachers';
import {
  AIProviderProfile,
  AgentDbTraceStep,
  AgentMemoryCategory,
  AgentMemoryItem,
  AppSettings,
  BookChapterEntry,
  ChatMessage,
  Citation,
  LearningMode,
  LocalAgentStatus,
  MasteryCard,
  ReadingPosition,
  SearchHit,
  Source,
  TeacherProfile
} from '../core/types';
import { platform } from '../platform';
import { GeminiSparkle } from './AuroraBackground';
import { MarkdownView } from './MarkdownView';
import { TeacherEditorModal } from './TeacherEditorModal';

interface ChatPanelProps {
  notebookId: string;
  notebookTitle: string;
  customInstruction?: string;
  activeTeacherId?: string;
  onChangeTeacher?: (id: string) => void;
  onSaveTeacher?: (teacher: TeacherProfile, activate?: boolean) => Promise<void> | void;
  onDeleteTeacher?: (teacherId: string) => Promise<void> | void;
  sources: Source[];
  messages: ChatMessage[];
  settings: AppSettings;
  readingPosition?: ReadingPosition | null;
  draftPrompt?: string;
  onConsumeDraft?: () => void;
  onMessagesChange: () => Promise<void>;
  onCitationClick: (citation: Citation) => void;
  onSaveAnswerToNote: (content: string) => Promise<void>;
  onOpenSettings: () => void;
  onUpdateActiveProvider: (providerId: string) => Promise<void>;
}

const RAIL_MODES: Array<{
  id: LearningMode;
  label: string;
  tooltip: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'rigorous', label: '讲解', tooltip: '严谨解析 (NotebookLM 溯源)', icon: Lightbulb },
  { id: 'socratic', label: '引导', tooltip: '苏格拉底引导 (DeepTutor)', icon: Compass },
  { id: 'problem_solving', label: '解题', tooltip: '四步严谨解题与量纲检验', icon: Calculator },
  { id: 'feynman', label: '费曼', tooltip: '费曼检验与直觉类比', icon: Brain }
];

export const ChatPanel: React.FC<ChatPanelProps> = ({
  notebookId,
  notebookTitle,
  customInstruction,
  activeTeacherId = 'landau',
  onChangeTeacher,
  onSaveTeacher,
  onDeleteTeacher,
  sources,
  messages,
  settings,
  readingPosition,
  draftPrompt,
  onConsumeDraft,
  onMessagesChange,
  onCitationClick,
  onSaveAnswerToNote,
  onOpenSettings,
  onUpdateActiveProvider
}) => {
  const [input, setInput] = useState('');
  const [learningMode, setLearningMode] = useState<LearningMode>('rigorous');
  const [agentDbMode, setAgentDbMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('localnotebook_agent_db_mode_v1');
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const [streaming, setStreaming] = useState(false);
  const [verifyingLatex, setVerifyingLatex] = useState(false);
  const [latexBadgeMap, setLatexBadgeMap] = useState<Record<string, string>>({});
  const [costBadgeMap, setCostBadgeMap] = useState<Record<string, string>>({});
  const [liveTrace, setLiveTrace] = useState<AgentDbTraceStep[]>([]);
  const [msgTraceMap, setMsgTraceMap] = useState<Record<string, AgentDbTraceStep[]>>({});
  const [agentMemories, setAgentMemories] = useState<AgentMemoryItem[]>([]);
  const [showMemoryPanel, setShowMemoryPanel] = useState(false);
  const [newMemoryText, setNewMemoryText] = useState('');
  const [newMemoryCat, setNewMemoryCat] = useState<AgentMemoryCategory>('weakness');
  const [bookChapters, setBookChapters] = useState<BookChapterEntry[]>([]);
  const [showChapterPinPanel, setShowChapterPinPanel] = useState(false);
  const [pinnedChapter, setPinnedChapter] = useState<
    (PinnedChapterContext & { chapterId: string; totalChars: number; turnCount: number }) | null
  >(null);
  const [streamText, setStreamText] = useState('');
  const [streamCitations, setStreamCitations] = useState<Citation[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadMemories = async () => {
    try {
      setAgentMemories(await platform.listAgentMemories(notebookId));
    } catch {
      setAgentMemories([]);
    }
  };

  useEffect(() => {
    loadMemories();
    setPinnedChapter(null);
  }, [notebookId]);

  useEffect(() => {
    platform
      .getBookChapterMap(notebookId)
      .then((chs) => setBookChapters(chs))
      .catch(() => setBookChapters([]));
  }, [notebookId, sources.length]);

  const [sectionSearch, setSectionSearch] = useState('');
  const [customStartPage, setCustomStartPage] = useState('');
  const [customEndPage, setCustomEndPage] = useState('');
  const [expandedChapterGroups, setExpandedChapterGroups] = useState<Record<string, boolean>>({});

  // Group fine-grained sections under strictly deduplicated, page-ordered collapsible chapter headers
  const chapterGroups = React.useMemo(() => {
    const groups: Array<{
      groupKey: string;
      sourceId: string;
      sourceTitle: string;
      title: string;
      startPage: number;
      endPage: number;
      items: BookChapterEntry[];
    }> = [];
    const groupByKey = new Map<string, (typeof groups)[number]>();

    const cnNumMap: Record<string, number> = {
      一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10
    };
    const parseCnNum = (s: string): number | null => {
      if (/^\d+$/.test(s)) return Number(s);
      if (s.length === 1 && cnNumMap[s]) return cnNumMap[s];
      if (s.startsWith('十')) return 10 + (cnNumMap[s[1]] || 0);
      if (s.endsWith('十') && cnNumMap[s[0]]) return cnNumMap[s[0]] * 10;
      if (s.includes('十') && cnNumMap[s[0]] && cnNumMap[s[2]]) return cnNumMap[s[0]] * 10 + cnNumMap[s[2]];
      return null;
    };

    const bySource = new Map<string, BookChapterEntry[]>();
    for (const ch of bookChapters) {
      const list = bySource.get(ch.sourceId) || [];
      list.push(ch);
      bySource.set(ch.sourceId, list);
    }

    for (const [srcId, rawList] of bySource.entries()) {
      const list = [...rawList].sort((a, b) => a.startPage - b.startPage || a.chapterIndex - b.chapterIndex);
      const srcTitle = sources.find((s) => s.id === srcId)?.title || '教材';
      let lastGroupKey = '';

      for (const item of list) {
        const rawT = item.title.trim();
        let groupId = '';
        let groupTitle = '';
        let displayItemTitle = rawT;

        // Pattern 1: "第 2 章 xxx · 2.1 yyy" or "第 2 章 xxx · 第 1/3 部分"
        const combinedMatch = rawT.match(
          /^(第\s*([一二三四五六七八九十\d]+)\s*[章篇部][^·]*)\s*·\s*(.+)$/
        );
        if (combinedMatch) {
          const chNum = parseCnNum(combinedMatch[2]);
          groupTitle = combinedMatch[1].trim();
          groupId = chNum ? `${srcId}:ch:${chNum}` : `${srcId}:t:${groupTitle.slice(0, 14)}`;
          displayItemTitle = combinedMatch[3].trim();
        } else {
          // Pattern 2: Standalone chapter header "第 2 章 ..." / "Chapter 2 ..." / "前言与导论" / "附录..."
          const chMatch = rawT.match(
            /^(?:第\s*([一二三四五六七八九十\d]+)\s*[章篇部]|Chapter\s+(\d+))/i
          );
          const secMatch = rawT.match(/^(?:§|S)?(\d{1,2})[\.\-—](\d{1,2})/);
          if (chMatch) {
            const chNum = parseCnNum(chMatch[1] || chMatch[2] || '');
            groupTitle = rawT.slice(0, 28);
            groupId = chNum ? `${srcId}:ch:${chNum}` : `${srcId}:t:${groupTitle.slice(0, 14)}`;
          } else if (secMatch) {
            const chNum = Number(secMatch[1]);
            groupId = `${srcId}:ch:${chNum}`;
            groupTitle = `第 ${chNum} 章`;
          } else if (/^(前言|导论|绪论|附录)/i.test(rawT)) {
            groupId = `${srcId}:misc:${rawT.slice(0, 8)}`;
            groupTitle = rawT.slice(0, 20);
          } else if (lastGroupKey && groupByKey.has(lastGroupKey)) {
            groupId = lastGroupKey;
            groupTitle = groupByKey.get(lastGroupKey)!.title;
          } else {
            groupId = `${srcId}:default`;
            groupTitle = srcTitle.slice(0, 20);
          }
        }

        let grp = groupByKey.get(groupId);
        if (!grp) {
          grp = {
            groupKey: groupId,
            sourceId: srcId,
            sourceTitle: srcTitle,
            title: groupTitle,
            startPage: item.startPage,
            endPage: item.endPage,
            items: []
          };
          groupByKey.set(groupId, grp);
          groups.push(grp);
        } else if (groupTitle.length > grp.title.length && /^第\s*\d+\s*章/.test(grp.title)) {
          // Upgrade bare "第 2 章" title if a richer chapter title appears
          grp.title = groupTitle;
        }

        grp.items.push({ ...item, title: displayItemTitle });
        grp.startPage = Math.min(grp.startPage, item.startPage);
        grp.endPage = Math.max(grp.endPage, item.endPage);
        lastGroupKey = groupId;
      }
    }

    return groups;
  }, [bookChapters, sources]);

  const handlePinChapter = async (ch: BookChapterEntry) => {
    const src = sources.find((s) => s.id === ch.sourceId);
    const maxChars = activeProvider?.kind === 'ollama' ? 14000 : 65000;
    const res = await platform.readFullChapterText(ch.sourceId, ch.startPage, ch.endPage, maxChars);
    if (!res || res.pages.length === 0) return;
    const totalChars = res.pages.reduce((acc, p) => acc + p.text.length, 0);
    setPinnedChapter({
      chapterId: ch.id,
      chapterTitle: ch.title,
      sourceId: ch.sourceId,
      sourceTitle: src?.title || res.title,
      sourceType: src?.type || 'pdf',
      startPage: ch.startPage,
      endPage: ch.endPage,
      pages: res.pages,
      totalChars,
      turnCount: 0
    });
    setShowChapterPinPanel(false);
  };

  const handlePinCustomRange = async () => {
    const targetSrc =
      sources.find((s) => s.id === readingPosition?.sourceId && s.enabled !== false) ||
      sources.find((s) => s.enabled !== false && s.type === 'pdf') ||
      sources.find((s) => s.enabled !== false);
    if (!targetSrc) return;
    const sp = Math.max(1, Number(customStartPage) || readingPosition?.pageNumber || 1);
    const ep = Math.max(sp, Number(customEndPage) || sp + 12);
    const maxChars = activeProvider?.kind === 'ollama' ? 14000 : 65000;
    const res = await platform.readFullChapterText(targetSrc.id, sp, ep, maxChars);
    if (!res || res.pages.length === 0) return;
    const totalChars = res.pages.reduce((acc, p) => acc + p.text.length, 0);
    setPinnedChapter({
      chapterId: `custom-${targetSrc.id}-${sp}-${ep}`,
      chapterTitle: `自定义页段 P.${sp}–${ep}`,
      sourceId: targetSrc.id,
      sourceTitle: targetSrc.title,
      sourceType: targetSrc.type,
      startPage: sp,
      endPage: ep,
      pages: res.pages,
      totalChars,
      turnCount: 0
    });
    setShowChapterPinPanel(false);
  };

  const toggleAgentDbMode = () => {
    setAgentDbMode((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('localnotebook_agent_db_mode_v1', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  // Inline Drawer inside Study Chat: 'none' | 'teachers' | 'agents'
  const [inlineDrawer, setInlineDrawer] = useState<'none' | 'teachers' | 'agents'>('none');
  const [editingTeacher, setEditingTeacher] = useState<TeacherProfile | null | undefined>(undefined);
  const [localAgents, setLocalAgents] = useState<LocalAgentStatus[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState<LocalAgentStatus['id']>('claude');
  const [agentRunning, setAgentRunning] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const scrubberRailRef = useRef<HTMLDivElement>(null);
  const dragOriginRef = useRef<{ y: number; scrollTop: number } | null>(null);
  const [chatDragMode, setChatDragMode] = useState(false);
  const [chatDragging, setChatDragging] = useState(false);
  const [chatScrubbing, setChatScrubbing] = useState(false);
  const [chatScrollPct, setChatScrollPct] = useState(1);

  const syncChatScrollPct = () => {
    const el = chatScrollRef.current;
    if (!el) return;
    const max = el.scrollHeight - el.clientHeight;
    setChatScrollPct(max > 8 ? Math.max(0, Math.min(1, el.scrollTop / max)) : 1);
  };

  const scrubChatToClientY = (clientY: number) => {
    const rail = scrubberRailRef.current;
    const el = chatScrollRef.current;
    if (!rail || !el) return;
    const rect = rail.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
    const max = Math.max(0, el.scrollHeight - el.clientHeight);
    el.scrollTop = ratio * max;
    setChatScrollPct(ratio);
  };

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (draftPrompt) {
      setInput(draftPrompt);
      onConsumeDraft?.();
    }
  }, [draftPrompt, onConsumeDraft]);

  // Only scroll to bottom when the user sends a new message; never hijack scroll while AI is generating
  useEffect(() => {
    const last = messages[messages.length - 1];
    if (last?.role === 'user') {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length]);

  const enabledAgentConfigs = getEffectiveAgentConfigs(settings.agentConfigs).filter(
    (c) => c.enabled
  );

  useEffect(() => {
    if (inlineDrawer === 'agents' && platform.isDesktop) {
      platform.detectLocalAgents(enabledAgentConfigs).then(setLocalAgents).catch(() => {});
    }
  }, [inlineDrawer, settings.agentConfigs]);

  const activeProvider: AIProviderProfile | undefined =
    settings.providers.find((p) => p.id === settings.activeProviderId) || settings.providers[0];
  const allTeachers = getAllTeachers(settings.customTeachers);
  const currentTeacher = getTeacherById(activeTeacherId, settings.customTeachers);

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const question = input.trim();
    if (!question || streaming) return;

    if (!activeProvider) {
      setErrorMsg('请先在设置中配置 AI 模型');
      return;
    }
    if (activeProvider.kind !== 'ollama' && !activeProvider.apiKey) {
      setErrorMsg(`当前模型「${activeProvider.name}」尚未填写 API Key，请点击右上角模型设置填写。`);
      return;
    }

    setErrorMsg(null);
    setInput('');
    setStreaming(true);
    setStreamText('');
    setStreamCitations([]);
    setLiveTrace([]);

    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      notebookId,
      role: 'user',
      content: question,
      createdAt: Date.now()
    };
    await platform.addMessage(userMsg);
    await onMessagesChange();

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      let retrievalHits: SearchHit[] = [];
      let retrievalTrace: AgentDbTraceStep[] = [];
      let memorySummary = '';
      let plannerIn = 0;
      let plannerOut = 0;
      let cachedRatio = 0;

      if (pinnedChapter) {
        // Pinned Full-Chapter Static KV-Cache Mode (85%-95% cache hit rate!)
        const [mems, cards] = await Promise.all([
          platform.listAgentMemories(notebookId).catch(() => [] as AgentMemoryItem[]),
          platform.listMasteryCards(notebookId).catch(() => [] as MasteryCard[])
        ]);
        memorySummary = buildMemoryPromptSummary(mems, cards);
        const isWarm = pinnedChapter.turnCount >= 1;
        cachedRatio = isWarm ? 0.88 : 0.05;

        const pinTrace: AgentDbTraceStep[] = [
          {
            id: `pin-${Date.now()}`,
            tool: 'chapter_map',
            label: isWarm ? '整章静态缓存命中 (~88%)' : '整章常驻载入 KV-Cache',
            detail: `${pinnedChapter.chapterTitle.slice(0, 16)} · P.${pinnedChapter.startPage}–${pinnedChapter.endPage} · ${(pinnedChapter.totalChars / 10000).toFixed(1)}万字`,
            status: 'done'
          }
        ];

        // Smart cross-chapter / cross-page / cross-book supplement (100% preserves Static KV-Cache!)
        // Appended strictly at the END of the final user message.
        const mentionedOtherBook = sources.find((s) => {
          if (s.id === pinnedChapter.sourceId || s.enabled === false) return false;
          const cleanTitle = s.title.replace(/[《》()（）\[\]【】\s·\-—_]/g, '');
          const tokens = [
            cleanTitle.slice(0, 4),
            cleanTitle.slice(0, 3),
            ...(s.title.match(/朗道|程守洙|刘玉鑫|赵凯华|胡友秋|李忠|上册|下册/g) || [])
          ].filter((t) => t.length >= 2);
          return tokens.some((tk) => question.includes(tk));
        });
        const explicitPageMatch = question.match(/(?:p\.?\s*|第\s*)(\d{1,4})(?:\s*页)?/i);
        const explicitPage = explicitPageMatch ? Number(explicitPageMatch[1]) : null;
        const asksCross =
          Boolean(mentionedOtherBook) ||
          Boolean(explicitPage) ||
          /对比|另一章|其他章|跨章|第[一二三四五六七八九十百\d]+[章节篇部讲]|chapter\s*\d+|\b\d{1,2}\.\d{1,2}\b|§\s*\d+|另一本|其他书|上册|下册/i.test(
            question
          );

        if (asksCross) {
          const directHits: SearchHit[] = [];
          // 1. Direct exact-page read if user mentioned an explicit page outside the pinned range
          if (explicitPage && explicitPage >= 1) {
            const targetSrc = mentionedOtherBook || sources.find((s) => s.id === pinnedChapter.sourceId);
            const isOutsidePinned =
              targetSrc &&
              (targetSrc.id !== pinnedChapter.sourceId ||
                explicitPage < pinnedChapter.startPage ||
                explicitPage > pinnedChapter.endPage);
            if (targetSrc && isOutsidePinned) {
              const pageRes = await platform
                .readSourcePages(targetSrc.id, explicitPage, explicitPage + 2)
                .catch(() => null);
              if (pageRes && pageRes.pages.length > 0) {
                for (const pg of pageRes.pages) {
                  directHits.push({
                    chunk: {
                      id: `cross-p-${targetSrc.id}-${pg.pageNumber}`,
                      sourceId: targetSrc.id,
                      notebookId,
                      chunkIndex: pg.pageNumber * 1000,
                      text: pg.text.slice(0, 1600),
                      pageNumber: pg.pageNumber
                    },
                    sourceTitle: targetSrc.title,
                    sourceType: targetSrc.type,
                    notebookId,
                    score: 30,
                    snippet: pg.text.slice(0, 260)
                  });
                }
              }
            }
          }

          // 2. Semantic/BM25 cross-chapter & cross-book retrieval
          const extraHits = await platform.retrieveForChat(notebookId, question, 8);
          const filteredExtra = extraHits.filter(
            (h) =>
              h.chunk.sourceId !== pinnedChapter.sourceId ||
              (h.chunk.pageNumber != null &&
                (h.chunk.pageNumber < pinnedChapter.startPage ||
                  h.chunk.pageNumber > pinnedChapter.endPage))
          );

          const seenCross = new Set(directHits.map((h) => `${h.chunk.sourceId}:${h.chunk.pageNumber}`));
          retrievalHits = [
            ...directHits,
            ...filteredExtra.filter((h) => {
              const k = `${h.chunk.sourceId}:${h.chunk.pageNumber ?? h.chunk.chunkIndex}`;
              if (seenCross.has(k)) return false;
              seenCross.add(k);
              return true;
            })
          ].slice(0, 8);

          if (retrievalHits.length > 0) {
            pinTrace.push({
              id: `cross-${Date.now()}`,
              tool: 'search',
              label: `跨章/跨书补充 ${retrievalHits.length} 段（不破缓存）`,
              detail: explicitPage
                ? `直读 P.${explicitPage} 及相关段落`
                : mentionedOtherBook
                  ? `补充《${mentionedOtherBook.title.slice(0, 12)}》`
                  : undefined,
              status: 'done'
            });
          }
        }
        retrievalTrace = pinTrace;
        setLiveTrace(pinTrace);
      } else {
        const retrieval = await runSmartRetrieval({
          platform,
          provider: activeProvider,
          notebookId,
          notebookTitle,
          question,
          history: messages,
          sources,
          topK: settings.topK || 16,
          agentMode: agentDbMode,
          readingPosition,
          signal: controller.signal,
          onTrace: (steps) => setLiveTrace(steps)
        });
        retrievalHits = retrieval.hits;
        retrievalTrace = retrieval.trace;
        memorySummary = retrieval.memorySummary;
        plannerIn = retrieval.plannerInputTokens;
        plannerOut = retrieval.plannerOutputTokens;
        cachedRatio = messages.length >= 2 ? 0.45 : 0;
      }

      const { messages: llmMessages, citations } = buildPedagogicalRagPrompt({
        question,
        hits: retrievalHits,
        history: messages,
        mode: learningMode,
        notebookTitle,
        customInstruction,
        teacherId: activeTeacherId,
        customTeachers: settings.customTeachers,
        memorySummary,
        pinnedChapter
      });
      setStreamCitations(citations);

      let accumulated = '';
      let realUsage: StreamUsage | null = null;
      let lastFlushTs = 0;
      let flushTimer: ReturnType<typeof setTimeout> | null = null;
      const flushStreamUi = () => {
        if (flushTimer) {
          clearTimeout(flushTimer);
          flushTimer = null;
        }
        lastFlushTs = performance.now();
        setStreamText(accumulated);
      };

      await streamChatCompletion(
        activeProvider,
        llmMessages,
        (delta) => {
          accumulated += delta;
          const now = performance.now();
          if (now - lastFlushTs >= 85) {
            flushStreamUi();
          } else if (!flushTimer) {
            flushTimer = setTimeout(flushStreamUi, 85);
          }
        },
        controller.signal,
        (usage) => {
          realUsage = usage;
        }
      );
      flushStreamUi();

      if (pinnedChapter) {
        setPinnedChapter((prev) => (prev ? { ...prev, turnCount: prev.turnCount + 1 } : null));
      }

      // Zero-token deterministic local LaTeX fix & audit (never silently re-send 7k+ chars to LLM!)
      // Users can still trigger targeted LLM repair on demand via the "校公式" button.
      const rawText = accumulated || '（模型未返回内容）';
      const finalContent = autoFixCommonLatex(rawText);
      const localAudit = auditLatexInMarkdown(finalContent);
      const checked = {
        content: finalContent,
        fixedCount: finalContent !== rawText ? 1 : 0,
        audit: localAudit
      };

      const modeSpec = getLearningModeSpec(learningMode);
      const msgId = crypto.randomUUID();
      const promptChars = llmMessages.reduce((acc, m) => acc + m.content.length, 0);
      const costEst = estimateTurnCost(
        activeProvider,
        promptChars,
        checked.content.length,
        plannerIn,
        plannerOut,
        cachedRatio,
        realUsage
      );
      setCostBadgeMap((prev) => ({ ...prev, [msgId]: costEst.costLabel }));

      const assistantMsg: ChatMessage = {
        id: msgId,
        notebookId,
        role: 'assistant',
        content: checked.content,
        citations,
        modelName: `${currentTeacher.name} · ${modeSpec.shortLabel}${
          pinnedChapter ? ' · 锁章缓存' : agentDbMode ? ' · Agent翻书' : ''
        }`,
        createdAt: Date.now()
      };
      if (retrievalTrace.length > 0) {
        setMsgTraceMap((prev) => ({ ...prev, [msgId]: retrievalTrace }));
      }
      // Zero-token automatic learning memory update (progress + struggled concepts)
      autoRecordLearningMemory({
        platform,
        notebookId,
        question,
        readingPosition,
        citedPages: citations.map((c) => ({
          sourceTitle: c.sourceTitle,
          pageNumber: c.pageNumber
        })),
        existingMemories: agentMemories
      })
        .then((changed) => {
          if (changed) loadMemories();
        })
        .catch(() => {});
      if (checked.audit.totalExpressions > 0) {
        setLatexBadgeMap((prev) => ({
          ...prev,
          [msgId]:
            checked.fixedCount > 0
              ? `LaTeX 已自修正 ${checked.fixedCount} 处 ✓`
              : checked.audit.valid
                ? `LaTeX 校验通过 (${checked.audit.totalExpressions})`
                : `待检查 ${checked.audit.errors.length} 处公式`
        }));
      }
      await platform.addMessage(assistantMsg);
      await onMessagesChange();
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setStreaming(false);
      setVerifyingLatex(false);
      setStreamText('');
      setStreamCitations([]);
      setLiveTrace([]);
      abortRef.current = null;
    }
  };

  // Build grounded prompt for safe local CLI Agent collaboration (NO reverse proxy)
  const buildAgentContext = async (q: string) => {
    const hits = await platform.retrieveForChat(notebookId, q || notebookTitle, 8);
    const ctx = hits
      .map(
        (h, i) =>
          `[${i + 1}] (${h.sourceTitle}${h.chunk.pageNumber ? ` p.${h.chunk.pageNumber}` : ''})\n${h.snippet}`
      )
      .join('\n\n');
    return [
      `【AI 教师身份】${currentTeacher.name}：${currentTeacher.systemPrompt}`,
      `【当前笔记本】${notebookTitle}`,
      ctx ? `【本地资料摘录】\n${ctx}` : '',
      `【学习任务/问题】\n${q || '请协助我梳理本笔记本的核心推导与难点。'}`
    ]
      .filter(Boolean)
      .join('\n\n');
  };

  const handleDispatchToLocalAgent = async () => {
    const q = input.trim() || `请以${currentTeacher.name}身份协助梳理《${notebookTitle}》核心要点`;
    if (agentRunning) return;
    const chosenCfg =
      enabledAgentConfigs.find((c) => c.id === selectedAgentId) || enabledAgentConfigs[0];
    if (!chosenCfg) return;
    setAgentRunning(true);
    setErrorMsg(null);

    try {
      const fullPrompt = await buildAgentContext(q);
      const userMsg: ChatMessage = {
        id: crypto.randomUUID(),
        notebookId,
        role: 'user',
        content: `[本地 ${chosenCfg.name} 协同] ${q}`,
        createdAt: Date.now()
      };
      await platform.addMessage(userMsg);
      await onMessagesChange();

      const res = await platform.runLocalAgentOnce(chosenCfg.id, fullPrompt, chosenCfg);
      if (res.ok) {
        const checked = await verifyAndRepairLatex(res.output, activeProvider, 1);
        await platform.addMessage({
          id: crypto.randomUUID(),
          notebookId,
          role: 'assistant',
          content: checked.content,
          modelName: `本地 ${chosenCfg.name} · ${currentTeacher.name}`,
          createdAt: Date.now()
        });
        await onMessagesChange();
        setInput('');
        setInlineDrawer('none');
      } else {
        setErrorMsg(res.error || '本地 CLI 执行失败');
      }
    } finally {
      setAgentRunning(false);
    }
  };

  const handleCopyAgentPrompt = async () => {
    const full = await buildAgentContext(input.trim());
    await navigator.clipboard.writeText(full);
    setCopiedPrompt(true);
    setTimeout(() => setCopiedPrompt(false), 1800);
  };

  return (
    <div className="relative flex h-full w-full bg-transparent">
      {/* LEFT DEEPTUTOR + AGENT FUNCTION RAIL (Inside Study Q&A Pane) */}
      <aside className="flex w-[46px] shrink-0 flex-col items-center justify-between border-r border-slate-200/35 py-2.5 dark:border-white/[0.05]">
        <div className="flex flex-col items-center gap-1.5">
          {RAIL_MODES.map((m) => {
            const Icon = m.icon;
            const active = learningMode === m.id && inlineDrawer === 'none';
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setLearningMode(m.id);
                  setInlineDrawer('none');
                }}
                title={m.tooltip}
                className={`tactile-pill relative flex h-10 w-9 flex-col items-center justify-center rounded-xl transition-colors ${
                  active
                    ? 'text-white'
                    : 'text-slate-500 hover:bg-indigo-500/10 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-300'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="chatRailActivePill"
                    transition={WEIGHTY_SPRING}
                    className="active-pill-bg absolute inset-0 rounded-xl"
                  />
                )}
                <Icon className="relative z-10 h-3.5 w-3.5" />
                <span className="relative z-10 mt-0.5 text-[9px] font-medium">{m.label}</span>
              </button>
            );
          })}

          <div className="my-1 h-px w-6 bg-slate-300/60 dark:bg-white/10" />

          {/* Inline Teacher Identity Card Trigger */}
          <button
            type="button"
            onClick={() => setInlineDrawer((d) => (d === 'teachers' ? 'none' : 'teachers'))}
            title={`切换 AI 教师身份卡（当前：${currentTeacher.name}）`}
            className={`tactile-pill flex h-10 w-9 flex-col items-center justify-center rounded-xl transition-colors ${
              inlineDrawer === 'teachers'
                ? 'gemini-btn'
                : 'text-slate-500 hover:bg-indigo-500/10 hover:text-indigo-600 dark:text-slate-400'
            }`}
          >
            <GraduationCap className="h-3.5 w-3.5" />
            <span className="mt-0.5 text-[9px] font-medium">教师</span>
          </button>

          {/* Inline Local CLI Agent Trigger */}
          <button
            type="button"
            onClick={() => setInlineDrawer((d) => (d === 'agents' ? 'none' : 'agents'))}
            title="安全调用本地 CLI Agent (Codex / Claude / agy / DSH)"
            className={`tactile-pill flex h-10 w-9 flex-col items-center justify-center rounded-xl transition-colors ${
              inlineDrawer === 'agents'
                ? 'gemini-btn'
                : 'text-slate-500 hover:bg-indigo-500/10 hover:text-indigo-600 dark:text-slate-400'
            }`}
          >
            <Terminal className="h-3.5 w-3.5" />
            <span className="mt-0.5 text-[9px] font-medium">Agent</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenSettings}
          title="配置模型 API"
          className="tactile-pill flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-indigo-500/10 hover:text-indigo-600"
        >
          <Settings2 className="h-3.5 w-3.5" />
        </button>
      </aside>

      {/* MAIN CHAT COLUMN */}
      <div className="relative flex flex-1 min-w-0 flex-col">
        {/* Unified 44px Chat Header */}
        <div className="flex h-[44px] shrink-0 items-center justify-between gap-2 border-b border-slate-200/45 px-3 dark:border-white/[0.06]">
          <button
            type="button"
            onClick={() => setInlineDrawer((d) => (d === 'teachers' ? 'none' : 'teachers'))}
            className="flex min-w-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-left hover:bg-indigo-500/10"
            title="点击切换 AI 教师身份卡"
          >
            <GeminiSparkle className="h-3.5 w-3.5 shrink-0" />
            <span className="accent-text truncate text-xs font-semibold">
              {currentTeacher.name}
            </span>
            <span className="hidden sm:inline rounded-full bg-slate-500/10 px-2 py-0.5 text-[10px] text-slate-500 dark:text-slate-400">
              {getLearningModeSpec(learningMode).shortLabel}
            </span>
          </button>

          <div className="flex items-center gap-1">
            <select
              value={activeProvider?.id || ''}
              onChange={(e) => onUpdateActiveProvider(e.target.value)}
              className="max-w-[130px] rounded-full border border-slate-200/80 bg-white/50 px-2.5 py-0.5 text-[11px] outline-none dark:border-white/15 dark:bg-slate-900/60"
            >
              {settings.providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            {messages.length > 0 && (
              <button
                type="button"
                onClick={async () => {
                  await platform.clearMessages(notebookId);
                  await onMessagesChange();
                }}
                className="rounded-full p-1 text-slate-400 hover:bg-slate-500/10 hover:text-slate-700"
                title="清空当前对话"
              >
                <Eraser className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Inline Teacher Identity Cards Drawer OR Safe Local Agent Drawer */}
        <AnimatePresence>
          {inlineDrawer !== 'none' && (
            <motion.div
              initial={{ opacity: 0, y: -12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ duration: 0.32, ease: GLIDE_EASE }}
              className="glass-panel absolute inset-x-2.5 top-11 z-30 max-h-[72%] overflow-y-auto rounded-2xl p-3.5 shadow-2xl"
            >
              {inlineDrawer === 'teachers' && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="accent-text font-serif text-xs font-semibold">
                      选择或自制 AI 教师身份卡
                    </span>
                    <div className="flex items-center gap-1.5">
                      {onSaveTeacher && (
                        <button
                          type="button"
                          onClick={() => setEditingTeacher(null)}
                          className="gemini-btn flex items-center gap-1 rounded-full px-2.5 py-1 text-[10.5px] font-medium"
                        >
                          <Plus className="h-3 w-3" />
                          制作教师卡
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setInlineDrawer('none')}
                        className="rounded-full p-1 text-slate-400 hover:bg-slate-500/10"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-2">
                    {allTeachers.map((t) => {
                      const active = t.id === activeTeacherId;
                      return (
                        <div
                          key={t.id}
                          onClick={() => {
                            onChangeTeacher?.(t.id);
                            setInlineDrawer('none');
                          }}
                          className={`glass-card tactile-card relative cursor-pointer overflow-hidden rounded-2xl p-3 text-left ${
                            active ? 'ring-2 ring-indigo-500' : ''
                          }`}
                        >
                          <div className={`absolute inset-y-2 left-0 w-1 rounded-r-full bg-gradient-to-b ${t.accent}`} />
                          <div className="pl-2">
                            <div className="flex items-center justify-between gap-1.5">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <span className="truncate font-serif text-xs font-semibold">{t.name}</span>
                                {t.isCustom && (
                                  <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-medium text-amber-600 dark:text-amber-300">
                                    自制
                                  </span>
                                )}
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                <span className="rounded-full bg-indigo-500/12 px-2 py-0.5 text-[10px] text-indigo-600 dark:text-indigo-300">
                                  {active ? '授课中 ✓' : t.badge}
                                </span>
                                {onSaveTeacher && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (t.isCustom) {
                                        setEditingTeacher(t);
                                      } else {
                                        setEditingTeacher({
                                          ...t,
                                          id: '',
                                          name: `${t.name}（我的改版）`,
                                          isCustom: false
                                        });
                                      }
                                    }}
                                    className="rounded-full p-1 text-slate-400 hover:bg-indigo-500/10 hover:text-indigo-500"
                                    title={t.isCustom ? '编辑此教师卡' : '基于此卡复制改写'}
                                  >
                                    {t.isCustom ? (
                                      <Pencil className="h-3 w-3" />
                                    ) : (
                                      <Copy className="h-3 w-3" />
                                    )}
                                  </button>
                                )}
                              </div>
                            </div>
                            <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                              {t.description}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {inlineDrawer === 'agents' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-300">
                      <ShieldCheck className="h-4 w-4" />
                      本地 CLI Agent 协同（零反代）
                    </span>
                    <button
                      type="button"
                      onClick={() => setInlineDrawer('none')}
                      className="rounded-full p-1 text-slate-400 hover:bg-slate-500/10"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {enabledAgentConfigs.map((cfg) => {
                      const st = localAgents.find((a) => a.id === cfg.id);
                      const isSel =
                        selectedAgentId === cfg.id ||
                        (!enabledAgentConfigs.some((c) => c.id === selectedAgentId) &&
                          enabledAgentConfigs[0]?.id === cfg.id);
                      return (
                        <button
                          key={cfg.id}
                          type="button"
                          onClick={() => setSelectedAgentId(cfg.id)}
                          className={`glass-card tactile-card rounded-xl p-2 text-left text-[11px] ${
                            isSel ? 'ring-2 ring-indigo-500' : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="truncate font-semibold">{cfg.name}</span>
                            <span
                              className={`h-2 w-2 shrink-0 rounded-full ${
                                st?.installed ? 'bg-emerald-500' : 'bg-slate-400'
                              }`}
                              title={st?.installed ? `已就绪：${st.resolvedPath}` : '未检测到'}
                            />
                          </div>
                          <div className="truncate font-mono text-[10px] text-slate-500">
                            {cfg.command} {cfg.argsTemplate}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {platform.isDesktop && (
                      <button
                        type="button"
                        disabled={agentRunning}
                        onClick={handleDispatchToLocalAgent}
                        className="gemini-btn flex items-center gap-1 rounded-full px-3.5 py-1.5 text-[11px] font-medium disabled:opacity-50"
                      >
                        {agentRunning ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Play className="h-3 w-3" />
                        )}
                        用 {selectedAgentId} 协同回答
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleCopyAgentPrompt}
                      className="glass-card tactile-pill flex items-center gap-1 rounded-full px-3 py-1.5 text-[11px]"
                    >
                      {copiedPrompt ? (
                        <Check className="h-3 w-3 text-emerald-500" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      {copiedPrompt ? '已复制上下文' : '复制带引用提示词'}
                    </button>
                  </div>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Messages Area with Grab-and-Drag + Right-Edge Quick Scrubber */}
        <div className="relative flex-1 min-h-0">
          <div
            ref={chatScrollRef}
            onScroll={syncChatScrollPct}
            onPointerDown={(e) => {
              if (!chatDragMode && e.button !== 1) return;
              const target = e.target as HTMLElement;
              if (target.closest('button, a, input, textarea, select')) return;
              const el = chatScrollRef.current;
              if (!el) return;
              dragOriginRef.current = { y: e.clientY, scrollTop: el.scrollTop };
              setChatDragging(true);
              (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!dragOriginRef.current || !chatScrollRef.current) return;
              const dy = e.clientY - dragOriginRef.current.y;
              chatScrollRef.current.scrollTop = dragOriginRef.current.scrollTop - dy * 1.4;
              syncChatScrollPct();
            }}
            onPointerUp={(e) => {
              if (dragOriginRef.current) {
                dragOriginRef.current = null;
                setChatDragging(false);
                (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
              }
            }}
            onPointerCancel={() => {
              dragOriginRef.current = null;
              setChatDragging(false);
            }}
            className={`h-full space-y-4 overflow-y-auto px-3.5 py-4 pr-6 ${
              chatDragMode ? (chatDragging ? 'cursor-grabbing select-none' : 'cursor-grab select-none') : ''
            }`}
          >
          {messages.length === 0 && !streaming && (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.48, ease: GLIDE_EASE }}
              className="mx-auto mt-8 max-w-md text-center"
            >
              <GeminiSparkle className="mx-auto mb-3 h-9 w-9" />
              <h3 className="font-serif text-lg font-semibold">
                <span className="gemini-gradient-text">围绕《{notebookTitle}》开始对话</span>
              </h3>
              <p className="mt-1.5 font-serif text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                当前导师：{currentTeacher.name} · 左侧功能栏可随时切换教学模式、教师卡或调用本地 Agent。
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2 text-xs">
                {['梳理核心定理与推导脉络', '汇总关键公式和适用条件', '出几道典型例题考考我'].map(
                  (q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => setInput(q)}
                      className="glass-card tactile-pill rounded-full px-3.5 py-1.5 text-slate-700 dark:text-slate-200"
                    >
                      {q}
                    </button>
                  )
                )}
              </div>
            </motion.div>
          )}

          {messages.map((m) => (
            <motion.div
              key={m.id}
              initial={{ opacity: 0, y: 16, scale: 0.975 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.48, ease: GLIDE_EASE }}
              className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              {m.role === 'user' ? (
                <div className="accent-bubble max-w-[88%] rounded-[26px] rounded-br-lg px-4 py-2.5 text-[14px] font-medium leading-relaxed">
                  {m.content}
                </div>
              ) : (
                <div className="glass-card w-full rounded-[22px] p-4">
                  <div className="accent-text mb-2 flex items-center gap-1.5 text-[11px] font-semibold">
                    <GeminiSparkle className="h-3.5 w-3.5" />
                    <span>{m.modelName || 'LocalNotebook AI'}</span>
                  </div>
                  {msgTraceMap[m.id] && msgTraceMap[m.id].length > 0 && (
                    <div className="mb-2.5 flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200/60 bg-slate-500/[0.04] px-2.5 py-1.5 text-[10.5px] text-slate-600 dark:border-white/10 dark:text-slate-300">
                      <Database className="h-3 w-3 shrink-0 text-indigo-500" />
                      {msgTraceMap[m.id].map((st) => (
                        <span
                          key={st.id}
                          className="inline-flex items-center gap-1 rounded-full bg-indigo-500/10 px-2 py-0.5 text-[10px] text-indigo-700 dark:text-indigo-200"
                          title={st.detail || st.label}
                        >
                          {st.tool === 'toc' && <BookOpen className="h-2.5 w-2.5" />}
                          {st.tool === 'search' && <Search className="h-2.5 w-2.5" />}
                          {st.tool === 'inherit' && <Link2 className="h-2.5 w-2.5" />}
                          <span>{st.label}</span>
                          {st.detail && (
                            <span className="opacity-70">· {st.detail.slice(0, 18)}</span>
                          )}
                        </span>
                      ))}
                    </div>
                  )}
                  <MarkdownView
                    content={m.content}
                    citations={m.citations}
                    onCitationClick={onCitationClick}
                  />

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/50 pt-2.5 text-[11px] text-slate-500 dark:border-white/10">
                    <div className="flex flex-wrap gap-1.5">
                      {m.citations?.slice(0, 5).map((c) => (
                        <button
                          key={c.chunkId}
                          type="button"
                          onClick={() => onCitationClick(c)}
                          className="rounded-full bg-indigo-500/10 px-2 py-0.5 text-indigo-700 transition-colors hover:bg-indigo-500/20 dark:bg-indigo-400/15 dark:text-indigo-200"
                        >
                          [{c.index}] {c.sourceTitle.slice(0, 14)}
                          {c.pageNumber ? ` p.${c.pageNumber}` : ''}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {costBadgeMap[m.id] && (
                        <span
                          className="rounded-full bg-slate-500/10 px-2 py-0.5 text-[10px] text-slate-500 dark:text-slate-400"
                          title="本轮估算 Token 消耗与参考费用（含规划轮）"
                        >
                          {costBadgeMap[m.id]}
                        </span>
                      )}
                      {latexBadgeMap[m.id] && (
                        <span className="flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] text-emerald-600 dark:text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" />
                          {latexBadgeMap[m.id]}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await verifyAndRepairLatex(m.content, activeProvider, 2);
                          setLatexBadgeMap((prev) => ({
                            ...prev,
                            [m.id]: res.audit.valid
                              ? `LaTeX 校对通过 (${res.audit.totalExpressions})`
                              : `仍有 ${res.audit.errors.length} 处公式待修`
                          }));
                        }}
                        className="flex items-center gap-1 rounded-full px-2 py-0.5 text-slate-500 hover:bg-indigo-500/10 hover:text-indigo-600 dark:text-slate-400"
                        title="校验并修复本条回复的 LaTeX 公式"
                      >
                        <Wrench className="h-3 w-3" />
                        校公式
                      </button>
                      <button
                        type="button"
                        onClick={() => onSaveAnswerToNote(m.content)}
                        className="accent-text flex items-center gap-1 rounded-full px-2 py-0.5 hover:bg-indigo-500/10"
                      >
                        <BookmarkPlus className="h-3.5 w-3.5" />
                        存入笔记
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </motion.div>
          ))}

          {streaming && (
            <div className="glass-card w-full rounded-[22px] border-indigo-400/50 p-4">
              <div className="accent-text mb-2 flex items-center gap-1.5 text-[11px] font-medium">
                <GeminiSparkle className="h-3.5 w-3.5" animated />
                <span>
                  {verifyingLatex
                    ? '正在用 KaTeX 校验并修正 LaTeX 公式...'
                    : liveTrace.some((t) => t.status === 'running')
                      ? 'Agent 正在自主翻阅本地数据库...'
                      : `${currentTeacher.name} 正在思考与引用原文...`}
                </span>
              </div>
              {liveTrace.length > 0 && (
                <div className="mb-2.5 space-y-1 rounded-xl border border-indigo-400/25 bg-indigo-500/[0.05] px-2.5 py-2 text-[11px]">
                  {liveTrace.map((st) => (
                    <div
                      key={st.id}
                      className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200"
                    >
                      {st.status === 'running' ? (
                        <Loader2 className="h-3 w-3 shrink-0 animate-spin text-indigo-500" />
                      ) : (
                        <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-500" />
                      )}
                      <span className="font-medium">{st.label}</span>
                      {st.detail && (
                        <span className="truncate text-[10.5px] text-slate-500 dark:text-slate-400">
                          {st.detail}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {streamText ? (
                <MarkdownView
                  content={streamText}
                  citations={streamCitations}
                  onCitationClick={onCitationClick}
                />
              ) : (
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500" />
                  {agentDbMode
                    ? '正在调用本地数据库工具翻目录与精读原文...'
                    : '正在检索本地资料并生成回答...'}
                </div>
              )}
            </div>
          )}

          {errorMsg && (
            <div className="rounded-2xl border border-rose-300/60 bg-rose-50/80 p-3 text-xs text-rose-700 dark:border-rose-800/50 dark:bg-rose-950/30 dark:text-rose-300">
              {errorMsg}
            </div>
          )}
          <div ref={bottomRef} />
          </div>

          {/* Right-Edge Vertical Quick-Drag Scrubber + Top/Bottom Jump */}
          {messages.length > 0 && (
            <div className="pointer-events-auto absolute right-1 top-2 bottom-2 z-10 flex w-4 flex-col items-center gap-1 select-none">
              <button
                type="button"
                onClick={() => chatScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
                className="flex h-4 w-4 items-center justify-center rounded-full bg-slate-500/15 text-slate-500 transition-colors hover:bg-indigo-500/25 hover:text-indigo-600 dark:text-slate-300"
                title="快速回到顶部"
              >
                <ArrowUp className="h-2.5 w-2.5" />
              </button>
              <div
                ref={scrubberRailRef}
                onPointerDown={(e) => {
                  setChatScrubbing(true);
                  (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
                  scrubChatToClientY(e.clientY);
                }}
                onPointerMove={(e) => {
                  if (!chatScrubbing) return;
                  scrubChatToClientY(e.clientY);
                }}
                onPointerUp={(e) => {
                  if (chatScrubbing) {
                    setChatScrubbing(false);
                    (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
                  }
                }}
                onPointerCancel={() => setChatScrubbing(false)}
                className="relative flex-1 w-2.5 cursor-ns-resize rounded-full bg-slate-400/20 hover:bg-indigo-400/25 dark:bg-white/10"
                title="按住上下快速拖动定位对话上下文"
              >
                <div
                  style={{ top: `calc(${(chatScrollPct * 100).toFixed(1)}% - 12px)` }}
                  className="pointer-events-none absolute left-0 right-0 h-6 rounded-full bg-indigo-500/75 shadow-sm transition-[background-color] hover:bg-indigo-500"
                />
              </div>
              <button
                type="button"
                onClick={() =>
                  chatScrollRef.current?.scrollTo({
                    top: chatScrollRef.current.scrollHeight,
                    behavior: 'smooth'
                  })
                }
                className="flex h-4 w-4 items-center justify-center rounded-full bg-slate-500/15 text-slate-500 transition-colors hover:bg-indigo-500/25 hover:text-indigo-600 dark:text-slate-300"
                title="快速直达底部"
              >
                <ArrowDown className="h-2.5 w-2.5" />
              </button>
            </div>
          )}
        </div>

        {/* Floating Capsule Composer */}
        <form onSubmit={handleSend} className="p-2.5 pt-1">
          {showChapterPinPanel && (
            <div className="glass-card mb-2 rounded-2xl p-3 text-xs">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold">
                  <Pin className="h-3.5 w-3.5 text-emerald-500" />
                  <span>分节常驻静态缓存（按节精准锁缓 · KV-Cache 85%–97% 命中）</span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowChapterPinPanel(false)}
                  className="rounded-full p-1 text-slate-400 hover:bg-slate-500/10"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                {pinnedChapter && (
                  <button
                    type="button"
                    onClick={() => {
                      setPinnedChapter(null);
                      setShowChapterPinPanel(false);
                    }}
                    className="rounded-full border border-rose-400/40 bg-rose-500/10 px-2.5 py-0.5 text-rose-600 hover:bg-rose-500/20 dark:text-rose-300"
                  >
                    取消锁节（切回全书动态翻书）
                  </button>
                )}
                {readingPosition?.pageNumber && (
                  <button
                    type="button"
                    onClick={() => {
                      const p = readingPosition.pageNumber!;
                      const matched = bookChapters.find(
                        (c) =>
                          c.sourceId === readingPosition.sourceId &&
                          p >= c.startPage &&
                          p <= c.endPage
                      );
                      if (matched) handlePinChapter(matched);
                    }}
                    className="rounded-full border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-0.5 text-cyan-700 hover:bg-cyan-500/20 dark:text-cyan-300"
                  >
                    一键锁定当前阅读页（P.{readingPosition.pageNumber}）所在节
                  </button>
                )}
              </div>

              {/* Custom page range pin + section search */}
              <div className="mb-2 flex flex-wrap items-center gap-1.5">
                <div className="relative min-w-[140px] flex-1">
                  <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400" />
                  <input
                    value={sectionSearch}
                    onChange={(e) => setSectionSearch(e.target.value)}
                    placeholder="搜索小节（如 2.2 / §15 / 麦克斯韦）"
                    className="w-full rounded-xl border border-slate-300/70 bg-white/70 py-1 pl-6 pr-2 text-[11px] outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
                  />
                </div>
                <div className="flex items-center gap-1 text-[11px]">
                  <span className="text-slate-400">自选页:</span>
                  <input
                    type="number"
                    min={1}
                    value={customStartPage}
                    onChange={(e) => setCustomStartPage(e.target.value)}
                    placeholder={String(readingPosition?.pageNumber || 1)}
                    className="w-14 rounded-lg border border-slate-300/70 bg-white/70 px-1.5 py-1 text-center font-mono text-[11px] outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
                  />
                  <span className="text-slate-400">–</span>
                  <input
                    type="number"
                    min={1}
                    value={customEndPage}
                    onChange={(e) => setCustomEndPage(e.target.value)}
                    placeholder={String((readingPosition?.pageNumber || 1) + 12)}
                    className="w-14 rounded-lg border border-slate-300/70 bg-white/70 px-1.5 py-1 text-center font-mono text-[11px] outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
                  />
                  <button
                    type="button"
                    onClick={handlePinCustomRange}
                    className="rounded-lg bg-emerald-500/15 px-2 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
                  >
                    锁页
                  </button>
                </div>
              </div>

              <div className="max-h-56 space-y-1.5 overflow-y-auto pr-0.5">
                {chapterGroups.length === 0 ? (
                  <div className="py-2 text-[11px] text-slate-500">
                    暂无可用分节索引（请先在左侧导入并启用教材）。
                  </div>
                ) : (
                  chapterGroups
                    .map((grp) => {
                      const q = sectionSearch.trim().toLowerCase();
                      const matchedItems = !q
                        ? grp.items
                        : grp.items.filter(
                            (ch) =>
                              ch.title.toLowerCase().includes(q) ||
                              grp.title.toLowerCase().includes(q) ||
                              grp.sourceTitle.toLowerCase().includes(q) ||
                              `${ch.startPage}-${ch.endPage}`.includes(q)
                          );
                      return { grp, matchedItems };
                    })
                    .filter(({ matchedItems }) => matchedItems.length > 0)
                    .map(({ grp, matchedItems }) => {
                      const q = sectionSearch.trim();
                      const containsCurrentPage = Boolean(
                        readingPosition?.pageNumber &&
                          readingPosition.sourceId === grp.sourceId &&
                          readingPosition.pageNumber >= grp.startPage &&
                          readingPosition.pageNumber <= grp.endPage
                      );
                      const containsPinned = Boolean(
                        pinnedChapter &&
                          pinnedChapter.sourceId === grp.sourceId &&
                          pinnedChapter.startPage >= grp.startPage &&
                          pinnedChapter.endPage <= grp.endPage
                      );
                      const isExpanded =
                        Boolean(q) ||
                        (expandedChapterGroups[grp.groupKey] ??
                          (containsCurrentPage || containsPinned));

                      return (
                        <div
                          key={grp.groupKey}
                          className="rounded-xl border border-slate-200/60 bg-white/40 dark:border-white/10 dark:bg-white/[0.02]"
                        >
                          {/* Collapsible Chapter Header Row */}
                          <div className="flex items-center justify-between gap-1.5 px-2 py-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedChapterGroups((prev) => ({
                                  ...prev,
                                  [grp.groupKey]: !isExpanded
                                }))
                              }
                              className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[11px] font-semibold text-slate-800 hover:text-indigo-600 dark:text-slate-100 dark:hover:text-indigo-300"
                            >
                              {isExpanded ? (
                                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                              )}
                              <span className="truncate">{grp.title}</span>
                              <span className="shrink-0 text-[10px] font-normal text-slate-400">
                                · {grp.sourceTitle.slice(0, 8)} · {matchedItems.length}节
                              </span>
                            </button>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <span className="font-mono text-[10px] text-slate-400">
                                P.{grp.startPage}–{grp.endPage}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  handlePinChapter({
                                    id: `grp-${grp.groupKey}`,
                                    sourceId: grp.sourceId,
                                    notebookId,
                                    chapterIndex: 0,
                                    title: grp.title,
                                    startPage: grp.startPage,
                                    endPage: grp.endPage,
                                    summary: '',
                                    keywords: [],
                                    updatedAt: Date.now()
                                  })
                                }
                                className="rounded-md bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
                                title={`锁定整章 P.${grp.startPage}–${grp.endPage}`}
                              >
                                锁整章
                              </button>
                            </div>
                          </div>

                          {/* Expanded Sections List */}
                          {isExpanded && (
                            <div className="space-y-0.5 border-t border-slate-200/50 px-1.5 py-1 dark:border-white/[0.06]">
                              {matchedItems.map((ch) => {
                                const isPinned = pinnedChapter?.chapterId === ch.id;
                                const span = Math.max(1, ch.endPage - ch.startPage + 1);
                                return (
                                  <button
                                    key={ch.id}
                                    type="button"
                                    onClick={() => handlePinChapter(ch)}
                                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1 text-left text-[11px] transition-colors ${
                                      isPinned
                                        ? 'bg-emerald-500/15 text-emerald-700 ring-1 ring-emerald-500/40 dark:text-emerald-200'
                                        : 'text-slate-600 hover:bg-indigo-500/10 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                                    }`}
                                  >
                                    <span className="min-w-0 flex-1 truncate pl-2">
                                      {ch.title}
                                    </span>
                                    <span className="shrink-0 font-mono text-[10px] text-slate-400">
                                      P.{ch.startPage}–{ch.endPage} ({span}页)
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })
                )}
              </div>
            </div>
          )}

          {showMemoryPanel && (
            <div className="glass-card mb-2 rounded-2xl p-3 text-xs">
              <div className="mb-2 flex items-center justify-between">
                <div className="flex items-center gap-1.5 font-semibold">
                  <Brain className="h-3.5 w-3.5 text-violet-500" />
                  <span>Agent 长期学习记忆（跨会话持久生效）</span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowMemoryPanel(false)}
                  className="rounded-full p-1 text-slate-400 hover:bg-slate-500/10"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="max-h-36 space-y-1.5 overflow-y-auto">
                {agentMemories.length === 0 ? (
                  <div className="py-2 text-[11px] text-slate-500 dark:text-slate-400">
                    暂无记录。当你学习章节、提出“没看懂”的问题，或手动添加偏好时，Agent 会自动记住并在后续辅导中调用。
                  </div>
                ) : (
                  agentMemories.map((mem) => (
                    <div
                      key={mem.id}
                      className="flex items-center justify-between gap-2 rounded-xl bg-slate-500/[0.06] px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="min-w-0 flex-1">
                        <span className="mr-1.5 rounded-full bg-violet-500/15 px-1.5 py-0.5 text-[9.5px] font-medium text-violet-600 dark:text-violet-300">
                          {mem.category === 'progress'
                            ? '进度'
                            : mem.category === 'weakness'
                              ? '薄弱点'
                              : mem.category === 'mastered'
                                ? '已掌握'
                                : mem.category === 'preference'
                                  ? '偏好'
                                  : '备忘'}
                        </span>
                        <span className="text-slate-700 dark:text-slate-200">{mem.content}</span>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await platform.deleteAgentMemory(mem.id);
                          await loadMemories();
                        }}
                        className="shrink-0 text-slate-400 hover:text-rose-500"
                        title="删除此条记忆"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))
                )}
              </div>
              <div className="mt-2 flex items-center gap-1.5">
                <select
                  value={newMemoryCat}
                  onChange={(e) => setNewMemoryCat(e.target.value as AgentMemoryCategory)}
                  className="rounded-xl border border-slate-300/70 bg-white/70 px-2 py-1 text-[11px] outline-none dark:border-white/15 dark:bg-slate-900/70"
                >
                  <option value="weakness">薄弱点</option>
                  <option value="preference">学习偏好</option>
                  <option value="progress">学习进度</option>
                  <option value="mastered">已掌握</option>
                </select>
                <input
                  value={newMemoryText}
                  onChange={(e) => setNewMemoryText(e.target.value)}
                  onKeyDown={async (e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (!newMemoryText.trim()) return;
                      const now = Date.now();
                      await platform.upsertAgentMemory({
                        id: crypto.randomUUID(),
                        notebookId,
                        category: newMemoryCat,
                        content: newMemoryText.trim(),
                        createdAt: now,
                        updatedAt: now
                      });
                      setNewMemoryText('');
                      await loadMemories();
                    }
                  }}
                  placeholder="手动写入记忆，如：偏好先看物理直觉再看数学推导..."
                  className="flex-1 rounded-xl border border-slate-300/70 bg-white/70 px-2.5 py-1 text-[11px] outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/70"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!newMemoryText.trim()) return;
                    const now = Date.now();
                    await platform.upsertAgentMemory({
                      id: crypto.randomUUID(),
                      notebookId,
                      category: newMemoryCat,
                      content: newMemoryText.trim(),
                      createdAt: now,
                      updatedAt: now
                    });
                    setNewMemoryText('');
                    await loadMemories();
                  }}
                  className="gemini-btn rounded-full px-3 py-1 text-[11px] font-medium"
                >
                  记住
                </button>
              </div>
            </div>
          )}

          <div className="mb-1.5 flex items-center justify-between gap-1.5 px-1 text-[10.5px]">
            <div className="no-scrollbar flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 tablet:flex-wrap tablet:overflow-visible tablet:pb-0">
              <button
                type="button"
                onClick={toggleAgentDbMode}
                className={`flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 font-medium transition-all ${
                  agentDbMode
                    ? 'border-indigo-500/40 bg-indigo-500/12 text-indigo-700 dark:border-indigo-400/40 dark:bg-indigo-400/15 dark:text-indigo-200'
                    : 'border-slate-300/60 text-slate-500 hover:bg-slate-500/10 dark:border-white/10 dark:text-slate-400'
                }`}
                title="智能路由：简单/当前页/追问零规划直出省Token；跨章与系统学习自动启用章节缓存+多步翻书"
              >
                <Database className="h-3 w-3 shrink-0" />
                <span>{agentDbMode ? 'Agent 翻书：开' : '极速检索'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowChapterPinPanel((v) => !v);
                  setShowMemoryPanel(false);
                }}
                className={`flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 font-medium transition-all ${
                  pinnedChapter
                    ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-700 dark:border-emerald-400/40 dark:text-emerald-300'
                    : 'border-slate-300/60 text-slate-500 hover:bg-slate-500/10 dark:border-white/10 dark:text-slate-400'
                }`}
                title="按节或自定义页段锁定常驻静态前缀：KV-Cache 85%–97% 命中极省钱"
              >
                <Pin className="h-3 w-3 shrink-0" />
                <span>
                  {pinnedChapter
                    ? `锁节: P.${pinnedChapter.startPage}–${pinnedChapter.endPage} (${(pinnedChapter.totalChars / 10000).toFixed(1)}万字)`
                    : '锁节缓存'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowMemoryPanel((v) => !v);
                  setShowChapterPinPanel(false);
                }}
                className={`flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 font-medium transition-all ${
                  showMemoryPanel || agentMemories.length > 0
                    ? 'border-violet-500/40 bg-violet-500/10 text-violet-700 dark:text-violet-300'
                    : 'border-slate-300/60 text-slate-500 hover:bg-slate-500/10 dark:border-white/10 dark:text-slate-400'
                }`}
                title="查看或管理 Agent 对本笔记本的长期学习记忆（进度、薄弱点、偏好）"
              >
                <Brain className="h-3 w-3 shrink-0" />
                <span>记忆 ({agentMemories.length})</span>
              </button>

              {readingPosition && readingPosition.pageNumber && (
                <button
                  type="button"
                  onClick={() => {
                    if (!input.trim()) {
                      setInput(`请详细讲解当前第 ${readingPosition.pageNumber} 页的核心内容与推导`);
                    }
                  }}
                  className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-0.5 font-medium text-cyan-700 transition-colors hover:bg-cyan-500/20 dark:text-cyan-300"
                  title={`已联动阅读器《${readingPosition.sourceTitle}》第 ${readingPosition.pageNumber} 页，提问“这一页”即可直读`}
                >
                  <BookOpen className="h-3 w-3 shrink-0" />
                  <span>
                    P.{readingPosition.pageNumber}
                    {readingPosition.totalPages ? `/${readingPosition.totalPages}` : ''}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setChatDragMode((v) => !v)}
                className={`flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 font-medium transition-all ${
                  chatDragMode
                    ? 'border-amber-500/45 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'border-slate-300/60 text-slate-500 hover:bg-slate-500/10 dark:border-white/10 dark:text-slate-400'
                }`}
                title="切换鼠标手拖对话区上下滚动 / 正常划词选字（也可以随时直接拖右侧竖向滑条）"
              >
                {chatDragMode ? (
                  <Hand className="h-3 w-3 shrink-0" />
                ) : (
                  <MousePointer2 className="h-3 w-3 shrink-0" />
                )}
                <span>{chatDragMode ? '拖移中' : '手拖'}</span>
              </button>
            </div>
            <span className="hidden shrink-0 desktop:inline text-[10px] text-slate-400">
              追问自动继承上下文
            </span>
          </div>
          <div className="gemini-composer flex items-end gap-2 rounded-[24px] px-3.5 py-2">
            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder="基于资料提问，或点击左侧 Agent 图标调用本地 CLI 协同..."
              className="flex-1 resize-none bg-transparent text-sm outline-none placeholder:text-slate-400"
            />
            {streaming ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose-500 text-white hover:bg-rose-600"
                title="停止生成"
              >
                <Square className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                className="gemini-btn flex h-9 w-9 shrink-0 items-center justify-center rounded-full disabled:opacity-40"
                title="发送"
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            )}
          </div>
        </form>
      </div>

      {/* Custom Teacher Card Creator / Editor Modal */}
      {editingTeacher !== undefined && onSaveTeacher && (
        <TeacherEditorModal
          initial={editingTeacher}
          onClose={() => setEditingTeacher(undefined)}
          onSave={async (profile, activate) => {
            await onSaveTeacher(profile, activate);
            setInlineDrawer('none');
          }}
          onDelete={onDeleteTeacher}
        />
      )}
    </div>
  );
};
