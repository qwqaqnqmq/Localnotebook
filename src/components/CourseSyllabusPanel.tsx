import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookMarked,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Compass,
  FolderCheck,
  ListOrdered,
  Loader2,
  MessageSquare,
  Pencil,
  Plus,
  Save,
  Sparkles,
  Trash2
} from 'lucide-react';
import { streamChatCompletion } from '../core/aiClient';
import { autoFixCommonLatex } from '../core/latexChecker';
import { AIProviderProfile, NoteItem, Notebook, Source, TeacherProfile } from '../core/types';
import { platform } from '../platform';
import { MarkdownView } from './MarkdownView';

export interface LearningOrderStep {
  id: string;
  order: number;
  phase: string;
  title: string;
  goal: string;
  sourceHint?: string;
  estimatedMinutes?: number;
  done: boolean;
}

interface CourseSyllabusPanelProps {
  notebook: Notebook;
  notes: NoteItem[];
  activeProvider?: AIProviderProfile;
  currentTeacher: TeacherProfile;
  onNotesChange: () => Promise<void>;
  onStartStepInChat: (prompt: string) => void;
  onOpenSourceInReader?: (src: Source) => void;
}

const LINKED_NB_KEY = (nbId: string) => `localnotebook_mastery_linked_nbs_v1_${nbId}`;
const ORDER_STEPS_KEY = (nbId: string) => `localnotebook_mastery_order_steps_v1_${nbId}`;

function loadLinkedNotebookIds(currentNotebookId: string): string[] {
  try {
    const raw = localStorage.getItem(LINKED_NB_KEY(currentNotebookId));
    if (raw) {
      const parsed = JSON.parse(raw) as string[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        return Array.from(new Set(parsed));
      }
    }
  } catch {
    // ignore
  }
  return [currentNotebookId];
}

function loadOrderSteps(currentNotebookId: string): LearningOrderStep[] {
  try {
    const raw = localStorage.getItem(ORDER_STEPS_KEY(currentNotebookId));
    if (raw) {
      const parsed = JSON.parse(raw) as LearningOrderStep[];
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore
  }
  return [];
}

function parseStepsJson(raw: string): LearningOrderStep[] {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const tryParse = (str: string): LearningOrderStep[] | null => {
    try {
      const parsed = JSON.parse(str);
      const arr = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.steps)
          ? parsed.steps
          : null;
      if (!arr) return null;
      return arr
        .filter((x: Record<string, unknown>) => x && typeof x.title === 'string')
        .map((x: Record<string, unknown>, idx: number) => ({
          id: crypto.randomUUID(),
          order: idx + 1,
          phase: String(x.phase || '核心阶段').trim(),
          title: String(x.title || '').trim(),
          goal: String(x.goal || x.description || '').trim(),
          sourceHint: x.sourceHint ? String(x.sourceHint).trim() : undefined,
          estimatedMinutes: Number(x.estimatedMinutes) || 45,
          done: false
        }));
    } catch {
      return null;
    }
  };
  const direct = tryParse(cleaned);
  if (direct && direct.length > 0) return direct;
  const arrMatch = cleaned.match(/\[[\s\S]*\]/);
  if (arrMatch) {
    const res = tryParse(arrMatch[0]);
    if (res && res.length > 0) return res;
  }
  return [];
}

export const CourseSyllabusPanel: React.FC<CourseSyllabusPanelProps> = ({
  notebook,
  notes,
  activeProvider,
  currentTeacher,
  onNotesChange,
  onStartStepInChat,
  onOpenSourceInReader
}) => {
  const [subTab, setSubTab] = useState<'order' | 'syllabus'>('order');
  const [allNotebooks, setAllNotebooks] = useState<Notebook[]>([]);
  const [linkedNotebookIds, setLinkedNotebookIds] = useState<string[]>(() =>
    loadLinkedNotebookIds(notebook.id)
  );
  const [linkedSourcesMap, setLinkedSourcesMap] = useState<Record<string, Source[]>>({});
  const [showNotebookPicker, setShowNotebookPicker] = useState(false);

  const [steps, setSteps] = useState<LearningOrderStep[]>(() => loadOrderSteps(notebook.id));
  const [generatingSyllabus, setGeneratingSyllabus] = useState(false);
  const [generatingOrder, setGeneratingOrder] = useState(false);
  const [syllabusStream, setSyllabusStream] = useState('');
  const [editingSyllabus, setEditingSyllabus] = useState(false);
  const [syllabusDraft, setSyllabusDraft] = useState('');
  const [addingStep, setAddingStep] = useState(false);
  const [newStepTitle, setNewStepTitle] = useState('');
  const [newStepPhase, setNewStepPhase] = useState('自定义阶段');
  const [newStepGoal, setNewStepGoal] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Locate dedicated syllabus note (compatible with existing study_guide notes)
  const syllabusNote = useMemo(
    () =>
      notes.find((n) => n.kind === 'study_guide' && n.title.includes('专门教纲')) ||
      notes.find((n) => n.kind === 'study_guide' && n.title.includes('学习方案')) ||
      notes.find((n) => n.kind === 'study_guide') ||
      null,
    [notes]
  );

  // Reload per-notebook state when switching course
  useEffect(() => {
    setLinkedNotebookIds(loadLinkedNotebookIds(notebook.id));
    setSteps(loadOrderSteps(notebook.id));
    setEditingSyllabus(false);
    setSyllabusStream('');
    setErrorMsg(null);
  }, [notebook.id]);

  // Persist linked notebooks & learning order steps
  useEffect(() => {
    try {
      localStorage.setItem(LINKED_NB_KEY(notebook.id), JSON.stringify(linkedNotebookIds));
    } catch {
      // ignore
    }
  }, [notebook.id, linkedNotebookIds]);

  useEffect(() => {
    try {
      localStorage.setItem(ORDER_STEPS_KEY(notebook.id), JSON.stringify(steps));
    } catch {
      // ignore
    }
  }, [notebook.id, steps]);

  // Load all available notebooks + sources of linked notebooks
  const loadNotebooksAndSources = useCallback(async () => {
    const nbs = await platform.listNotebooks().catch(() => [] as Notebook[]);
    setAllNotebooks(nbs);
    const validIds = linkedNotebookIds.filter((id) => nbs.some((n) => n.id === id));
    const idsToLoad = validIds.length > 0 ? validIds : [notebook.id];
    const entries = await Promise.all(
      idsToLoad.map(async (id) => {
        const srcs = await platform.listSources(id).catch(() => [] as Source[]);
        return [id, srcs.filter((s) => s.enabled !== false)] as const;
      })
    );
    setLinkedSourcesMap(Object.fromEntries(entries));
  }, [linkedNotebookIds, notebook.id]);

  useEffect(() => {
    loadNotebooksAndSources();
  }, [loadNotebooksAndSources]);

  const linkedSources = useMemo(() => {
    const out: Array<{ nbTitle: string; source: Source }> = [];
    for (const id of linkedNotebookIds) {
      const nb = allNotebooks.find((n) => n.id === id);
      const srcs = linkedSourcesMap[id] || [];
      for (const s of srcs) {
        out.push({ nbTitle: nb?.title || notebook.title, source: s });
      }
    }
    return out;
  }, [linkedNotebookIds, allNotebooks, linkedSourcesMap, notebook.title]);

  const toggleLinkedNotebook = (id: string) => {
    setLinkedNotebookIds((prev) => {
      if (prev.includes(id)) {
        if (prev.length <= 1) return prev; // Keep at least 1 reference notebook
        return prev.filter((x) => x !== id);
      }
      return [...prev, id];
    });
  };

  // Gather compact TOC/section index + sample chunks from ALL selected notebooks
  const buildMaterialsDigest = async (): Promise<string> => {
    const blocks: string[] = [];
    for (const nbId of linkedNotebookIds) {
      const nb = allNotebooks.find((n) => n.id === nbId);
      const nbTitle = nb?.title || notebook.title;
      const srcs = linkedSourcesMap[nbId] || (await platform.listSources(nbId).catch(() => []));
      const chapters = await platform.getBookChapterMap(nbId).catch(() => []);
      const chunks = await platform.listChunks(nbId).catch(() => []);

      const tocLines = chapters
        .slice(0, 48)
        .map((c) => `- ${c.title} (P.${c.startPage}–${c.endPage})`)
        .join('\n');
      const sampleText = chunks
        .filter((c) => c.heading !== '__TOC__')
        .slice(0, 6)
        .map((c) => c.text.slice(0, 220))
        .join('\n');

      blocks.push(
        [
          `### 参考笔记本：《${nbTitle}》（共 ${srcs.length} 份资料：${srcs.map((s) => s.title.slice(0, 22)).join('、') || '暂无'}）`,
          tocLines ? `【分节目录结构】\n${tocLines}` : '',
          sampleText ? `【内容摘录】\n${sampleText}` : ''
        ]
          .filter(Boolean)
          .join('\n')
      );
    }
    return blocks.join('\n\n').slice(0, 14000);
  };

  const ensureProviderReady = (): boolean => {
    if (!activeProvider || (activeProvider.kind !== 'ollama' && !activeProvider.apiKey)) {
      setErrorMsg('请先在设置中配置当前 AI 模型的 API Key');
      return false;
    }
    return true;
  };

  // Step 1: Generate Dedicated Course Syllabus (专门教纲)
  const handleGenerateSyllabus = async (alsoBuildOrder = false) => {
    if (!ensureProviderReady() || generatingSyllabus || generatingOrder) return;
    setGeneratingSyllabus(true);
    setErrorMsg(null);
    setSubTab('syllabus');
    setSyllabusStream('');

    try {
      const digest = await buildMaterialsDigest();
      let out = '';
      await streamChatCompletion(
        activeProvider!,
        [
          {
            role: 'system',
            content:
              `你是世界一流高校的课程教研主任兼 ${currentTeacher.name}。请基于学习者选定的笔记本教材与分节目录，制定一份严谨、清晰、可直接执行的《课程专门教学大纲（Syllabus）》。\n` +
              `要求使用标准 Markdown + LaTeX（行内 $...$，独立 $$...$$），包含：\n` +
              `1. **课程定位与核心脉络**（先修知识、核心主线逻辑）\n` +
              `2. **模块与章节教学大纲**（按教学逻辑分模块列出核心概念、必须推导的定理/公式、对应的参考教材与页码范围）\n` +
              `3. **重点难点与高频误区**\n` +
              `4. **阶段检验标准与自测要求**\n` +
              `不要空泛套话，务必紧扣所选笔记本里的真实目录与章节。`
          },
          {
            role: 'user',
            content: [
              `课程名称：《${notebook.title}》`,
              notebook.description ? `课程说明：${notebook.description}` : '',
              notebook.customInstruction ? `学习者目标设定：${notebook.customInstruction}` : '',
              `已选参考笔记本资料与分节目录：\n${digest || '（暂无导入资料，请基于本学科标准体系设计教纲）'}`
            ]
              .filter(Boolean)
              .join('\n\n')
          }
        ],
        (delta) => {
          out += delta;
          setSyllabusStream(out);
        }
      );

      const cleaned = autoFixCommonLatex(out.trim() || '（未生成内容）');
      const now = Date.now();
      await platform.upsertNote({
        id: syllabusNote?.id || crypto.randomUUID(),
        notebookId: notebook.id,
        title: `专门教纲 · ${notebook.title}`,
        kind: 'study_guide',
        content: cleaned,
        createdAt: syllabusNote?.createdAt || now,
        updatedAt: now
      });
      await onNotesChange();
      setSyllabusStream('');

      if (alsoBuildOrder) {
        setGeneratingSyllabus(false);
        await handleGenerateOrderFromSyllabus(cleaned);
        return;
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setGeneratingSyllabus(false);
    }
  };

  // Step 2: Generate Ordered Learning Sequence strictly from the Syllabus
  const handleGenerateOrderFromSyllabus = async (overrideSyllabus?: string) => {
    if (!ensureProviderReady() || generatingOrder) return;
    const baseSyllabus = overrideSyllabus || syllabusNote?.content || '';
    if (!baseSyllabus.trim()) {
      setErrorMsg('请先点击「生成专门教纲」，再根据教纲排定学习顺序。');
      return;
    }

    setGeneratingOrder(true);
    setErrorMsg(null);
    setSubTab('order');

    try {
      const digest = await buildMaterialsDigest();
      let raw = '';
      await streamChatCompletion(
        activeProvider!,
        [
          {
            role: 'system',
            content:
              '你是课程学习路线架构师。请严格依据给定的《专门教纲》与参考教材目录，拆解出一份**严格按前置知识依赖排序**的学习顺序 JSON 数组（8–15 步）。\n' +
              '只输出纯 JSON 数组，不要任何 Markdown 代码围栏或额外说明。每个元素格式：\n' +
              '{"phase":"阶段一：基础奠基","title":"学习步骤标题","goal":"这一步要彻底掌握的核心概念/推导目标（一句话）","sourceHint":"参考教材名与具体章节/页码（如《热学》2.1–2.2 P.57–81）","estimatedMinutes":45}'
          },
          {
            role: 'user',
            content: `【课程】《${notebook.title}》\n\n【专门教纲】\n${baseSyllabus.slice(0, 7500)}\n\n【已选参考笔记本目录】\n${digest.slice(0, 5000)}`
          }
        ],
        (delta) => {
          raw += delta;
        }
      );

      const parsed = parseStepsJson(raw);
      if (parsed.length === 0) {
        throw new Error('未能解析出有效的学习顺序步骤，请重试。');
      }
      setSteps(parsed);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setGeneratingOrder(false);
    }
  };

  const toggleStepDone = (id: string) => {
    setSteps((prev) => prev.map((s) => (s.id === id ? { ...s, done: !s.done } : s)));
  };

  const moveStep = (index: number, delta: -1 | 1) => {
    setSteps((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next.map((s, i) => ({ ...s, order: i + 1 }));
    });
  };

  const deleteStep = (id: string) => {
    setSteps((prev) => prev.filter((s) => s.id !== id).map((s, i) => ({ ...s, order: i + 1 })));
  };

  const handleAddManualStep = () => {
    if (!newStepTitle.trim()) return;
    setSteps((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        order: prev.length + 1,
        phase: newStepPhase.trim() || '自定义阶段',
        title: newStepTitle.trim(),
        goal: newStepGoal.trim() || '结合参考教材精读并完成推导',
        estimatedMinutes: 45,
        done: false
      }
    ]);
    setNewStepTitle('');
    setNewStepGoal('');
    setAddingStep(false);
  };

  const doneCount = steps.filter((s) => s.done).length;
  const pct = steps.length > 0 ? Math.round((doneCount / steps.length) * 100) : 0;

  return (
    <div className="flex h-full flex-col overflow-hidden text-xs">
      {/* Reference Notebooks Selector Bar */}
      <div className="shrink-0 border-b border-slate-200/45 px-3 py-2 dark:border-white/[0.06]">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowNotebookPicker((v) => !v)}
            className="flex min-w-0 items-center gap-1.5 text-left text-[11px] font-semibold text-slate-700 hover:text-indigo-600 dark:text-slate-200 dark:hover:text-indigo-300"
          >
            <FolderCheck className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
            <span className="truncate">
              参考笔记本（已选 {linkedNotebookIds.length} 个 · {linkedSources.length} 份资料）
            </span>
            {showNotebookPicker ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            )}
          </button>
        </div>

        {showNotebookPicker && (
          <div className="mt-2 space-y-2 rounded-2xl border border-slate-200/60 bg-white/55 p-2.5 dark:border-white/10 dark:bg-white/[0.03]">
            <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
              勾选任意笔记本作为本课「专门教纲」与「学习顺序」的资料来源：
            </div>
            <div className="max-h-32 space-y-1 overflow-y-auto">
              {allNotebooks.map((nb) => {
                const checked = linkedNotebookIds.includes(nb.id);
                const srcCnt = linkedSourcesMap[nb.id]?.length;
                return (
                  <button
                    key={nb.id}
                    type="button"
                    onClick={() => toggleLinkedNotebook(nb.id)}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl px-2 py-1 text-left text-[11px] transition-colors ${
                      checked
                        ? 'bg-emerald-500/12 text-emerald-800 dark:text-emerald-200'
                        : 'text-slate-600 hover:bg-slate-500/10 dark:text-slate-300'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      {checked ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                      ) : (
                        <Circle className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      )}
                      <span className="truncate font-medium">{nb.title}</span>
                      {nb.id === notebook.id && (
                        <span className="shrink-0 rounded-full bg-indigo-500/15 px-1.5 py-0.2 text-[9px] text-indigo-600 dark:text-indigo-300">
                          当前课
                        </span>
                      )}
                    </div>
                    {srcCnt !== undefined && (
                      <span className="shrink-0 text-[10px] text-slate-400">{srcCnt} 资料</span>
                    )}
                  </button>
                );
              })}
            </div>

            {linkedSources.length > 0 && onOpenSourceInReader && (
              <div className="border-t border-slate-200/50 pt-1.5 dark:border-white/10">
                <div className="mb-1 text-[10px] text-slate-400">已关联资料（点击直达阅读）：</div>
                <div className="flex flex-wrap gap-1">
                  {linkedSources.slice(0, 8).map(({ source }) => (
                    <button
                      key={source.id}
                      type="button"
                      onClick={() => onOpenSourceInReader(source)}
                      className="inline-flex max-w-[160px] items-center gap-1 truncate rounded-full bg-indigo-500/10 px-2 py-0.5 text-[10px] text-indigo-700 hover:bg-indigo-500/20 dark:text-indigo-300"
                      title={source.title}
                    >
                      <BookOpen className="h-2.5 w-2.5 shrink-0" />
                      <span className="truncate">{source.title}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Sub-tabs: 学习顺序 vs 专门教纲 + Action Buttons */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-slate-200/45 px-3 py-2 dark:border-white/[0.06]">
        <div className="recessed-well flex items-center rounded-full p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setSubTab('order')}
            className={`flex items-center gap-1 rounded-full px-2.5 py-0.5 font-medium transition-colors ${
              subTab === 'order' ? 'active-pill-bg text-white' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <ListOrdered className="h-3 w-3" />
            <span>学习顺序 ({steps.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('syllabus')}
            className={`flex items-center gap-1 rounded-full px-2.5 py-0.5 font-medium transition-colors ${
              subTab === 'syllabus'
                ? 'active-pill-bg text-white'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <BookMarked className="h-3 w-3" />
            <span>专门教纲</span>
          </button>
        </div>

        <div className="flex items-center gap-1">
          {subTab === 'syllabus' ? (
            <>
              {syllabusNote && !editingSyllabus && (
                <button
                  type="button"
                  onClick={() => {
                    setSyllabusDraft(syllabusNote.content);
                    setEditingSyllabus(true);
                  }}
                  className="rounded-full p-1 text-slate-500 hover:bg-indigo-500/10 hover:text-indigo-500"
                  title="手动编辑教纲"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                disabled={generatingSyllabus || generatingOrder}
                onClick={() => handleGenerateSyllabus(false)}
                className="gemini-btn flex items-center gap-1 rounded-full px-2.5 py-1 text-[10.5px] font-medium disabled:opacity-50"
              >
                {generatingSyllabus ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Sparkles className="h-3 w-3" />
                )}
                生成教纲
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setAddingStep((v) => !v)}
                className="rounded-full p-1 text-slate-500 hover:bg-indigo-500/10 hover:text-indigo-500"
                title="手动新增学习步骤"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={generatingOrder || generatingSyllabus}
                onClick={() =>
                  syllabusNote
                    ? handleGenerateOrderFromSyllabus()
                    : handleGenerateSyllabus(true)
                }
                className="gemini-btn flex items-center gap-1 rounded-full px-2.5 py-1 text-[10.5px] font-medium disabled:opacity-50"
                title="根据专门教纲自动排定先后学习顺序"
              >
                {generatingOrder || generatingSyllabus ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Sparkles className="h-3 w-3" />
                )}
                {syllabusNote ? '按教纲排顺序' : '生成教纲+顺序'}
              </button>
            </>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="mx-3 mt-2 rounded-xl border border-rose-300/60 bg-rose-50/80 px-2.5 py-1.5 text-[11px] text-rose-700 dark:border-rose-800/50 dark:bg-rose-950/30 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-3">
        {subTab === 'order' ? (
          <div className="space-y-2.5">
            {steps.length > 0 && (
              <div className="rounded-2xl border border-indigo-400/20 bg-indigo-500/[0.06] px-3 py-2">
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-indigo-700 dark:text-indigo-300">
                    按教纲进度：{doneCount} / {steps.length} 步
                  </span>
                  <span className="font-mono text-[10.5px] text-indigo-600 dark:text-indigo-300">
                    {pct}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-300/50 dark:bg-white/10">
                  <div
                    style={{ width: `${pct}%` }}
                    className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-emerald-500 transition-all duration-300"
                  />
                </div>
              </div>
            )}

            {addingStep && (
              <div className="glass-card space-y-2 rounded-2xl p-3">
                <input
                  value={newStepPhase}
                  onChange={(e) => setNewStepPhase(e.target.value)}
                  placeholder="所属阶段（如：阶段一 · 核心基础）"
                  className="w-full rounded-xl border border-slate-300/70 bg-white/70 px-2.5 py-1 text-[11px] outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
                />
                <input
                  value={newStepTitle}
                  onChange={(e) => setNewStepTitle(e.target.value)}
                  placeholder="本步学习标题（如：2.2 麦克斯韦速度分布律推导）"
                  className="w-full rounded-xl border border-slate-300/70 bg-white/70 px-2.5 py-1 text-[11px] outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
                />
                <input
                  value={newStepGoal}
                  onChange={(e) => setNewStepGoal(e.target.value)}
                  placeholder="学习目标 / 参考页码（可选）"
                  className="w-full rounded-xl border border-slate-300/70 bg-white/70 px-2.5 py-1 text-[11px] outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
                />
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAddingStep(false)}
                    className="rounded-full px-2.5 py-1 text-[11px] text-slate-500 hover:bg-slate-500/10"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={handleAddManualStep}
                    className="gemini-btn flex items-center gap-1 rounded-full px-3 py-1 text-[11px]"
                  >
                    <Check className="h-3 w-3" />
                    添加
                  </button>
                </div>
              </div>
            )}

            {steps.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-dashed border-slate-300/80 p-5 text-center text-slate-500 dark:border-white/15">
                <ListOrdered className="h-7 w-7 text-indigo-400/70" />
                <div className="font-serif text-sm font-semibold text-slate-700 dark:text-slate-200">
                  还没有按教纲排定的学习顺序
                </div>
                <p className="text-[11px] leading-relaxed">
                  先在上方勾选作为资料的笔记本，再点击「{syllabusNote ? '按教纲排顺序' : '生成教纲+顺序'}」，AI 会严格按前置依赖为你排好每一步学习路线。
                </p>
                <button
                  type="button"
                  disabled={generatingOrder || generatingSyllabus}
                  onClick={() =>
                    syllabusNote
                      ? handleGenerateOrderFromSyllabus()
                      : handleGenerateSyllabus(true)
                  }
                  className="gemini-btn mt-1 flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-medium disabled:opacity-50"
                >
                  {generatingOrder || generatingSyllabus ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  一键生成专门教纲与学习顺序
                </button>
              </div>
            ) : (
              steps.map((step, idx) => (
                <div
                  key={step.id}
                  className={`glass-card group rounded-2xl border p-2.5 transition-all ${
                    step.done
                      ? 'border-emerald-400/35 bg-emerald-500/[0.04] opacity-80'
                      : 'border-slate-200/60 dark:border-white/10'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <button
                      type="button"
                      onClick={() => toggleStepDone(step.id)}
                      className="mt-0.5 shrink-0 text-slate-400 hover:text-emerald-500"
                      title={step.done ? '标记为未完成' : '打卡完成这一步'}
                    >
                      {step.done ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                      ) : (
                        <Circle className="h-4 w-4" />
                      )}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full bg-indigo-500/15 px-1.5 py-0.2 font-mono text-[9.5px] font-semibold text-indigo-600 dark:text-indigo-300">
                          Step {idx + 1}
                        </span>
                        <span className="rounded-full bg-slate-500/10 px-1.5 py-0.2 text-[9.5px] text-slate-500 dark:text-slate-400">
                          {step.phase}
                        </span>
                        {step.estimatedMinutes && (
                          <span className="text-[9.5px] text-slate-400">
                            ~{step.estimatedMinutes}m
                          </span>
                        )}
                      </div>
                      <div
                        className={`mt-1 font-serif text-[12.5px] font-semibold ${
                          step.done
                            ? 'line-through text-slate-400'
                            : 'text-slate-800 dark:text-slate-100'
                        }`}
                      >
                        {step.title}
                      </div>
                      {step.goal && (
                        <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                          {step.goal}
                        </p>
                      )}
                      {step.sourceHint && (
                        <div className="mt-1 text-[10px] text-cyan-700 dark:text-cyan-300">
                          📖 {step.sourceHint}
                        </div>
                      )}
                      <div className="mt-2 flex items-center justify-between gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            onStartStepInChat(
                              `请按本课专门教纲的学习顺序，带我精讲【Step ${idx + 1}：${step.title}】。\n- 所属阶段：${step.phase}\n- 学习目标：${step.goal}${
                                step.sourceHint ? `\n- 参考资料：${step.sourceHint}` : ''
                              }\n请先给出核心物理/数学图像，再完整推导关键公式，最后留 1 道检验题。`
                            )
                          }
                          className="flex items-center gap-1 rounded-full bg-indigo-500/12 px-2.5 py-0.5 text-[10.5px] font-medium text-indigo-700 hover:bg-indigo-500/20 dark:text-indigo-300"
                        >
                          <MessageSquare className="h-3 w-3" />
                          AI 精讲本步
                        </button>
                        <div className="flex items-center gap-0.5 opacity-60 transition-opacity group-hover:opacity-100">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveStep(idx, -1)}
                            className="rounded-full p-1 text-slate-400 hover:text-indigo-500 disabled:opacity-30"
                            title="上移顺序"
                          >
                            <ArrowUp className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === steps.length - 1}
                            onClick={() => moveStep(idx, 1)}
                            className="rounded-full p-1 text-slate-400 hover:text-indigo-500 disabled:opacity-30"
                            title="下移顺序"
                          >
                            <ArrowDown className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteStep(step.id)}
                            className="rounded-full p-1 text-slate-400 hover:text-rose-500"
                            title="删除此步骤"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        ) : editingSyllabus ? (
          <div className="flex h-full flex-col gap-2">
            <textarea
              value={syllabusDraft}
              onChange={(e) => setSyllabusDraft(e.target.value)}
              className="min-h-[260px] flex-1 resize-none rounded-2xl border border-slate-300/70 bg-white/65 p-3 font-mono text-xs leading-relaxed outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
            />
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setEditingSyllabus(false)}
                className="rounded-full px-3 py-1 text-slate-500 hover:bg-slate-500/10"
              >
                取消
              </button>
              <button
                type="button"
                onClick={async () => {
                  const now = Date.now();
                  await platform.upsertNote({
                    id: syllabusNote?.id || crypto.randomUUID(),
                    notebookId: notebook.id,
                    title: syllabusNote?.title || `专门教纲 · ${notebook.title}`,
                    kind: 'study_guide',
                    content: syllabusDraft,
                    createdAt: syllabusNote?.createdAt || now,
                    updatedAt: now
                  });
                  setEditingSyllabus(false);
                  await onNotesChange();
                }}
                className="gemini-btn flex items-center gap-1 rounded-full px-3.5 py-1 font-medium"
              >
                <Save className="h-3 w-3" />
                保存教纲
              </button>
            </div>
          </div>
        ) : generatingSyllabus && syllabusStream ? (
          <MarkdownView content={syllabusStream} />
        ) : syllabusNote ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 rounded-2xl border border-emerald-400/30 bg-emerald-500/[0.06] px-3 py-2 text-[11px]">
              <span className="font-medium text-emerald-700 dark:text-emerald-300">
                专门教纲已就绪，可一键生成有序学习路线
              </span>
              <button
                type="button"
                disabled={generatingOrder}
                onClick={() => handleGenerateOrderFromSyllabus()}
                className="gemini-btn shrink-0 rounded-full px-2.5 py-0.5 text-[10.5px] font-medium disabled:opacity-50"
              >
                按此教纲排顺序 →
              </button>
            </div>
            <MarkdownView content={syllabusNote.content} />
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-4 text-center text-slate-500">
            <Compass className="h-8 w-8 text-indigo-400/60" />
            <div className="font-serif text-sm font-semibold text-slate-700 dark:text-slate-200">
              还没有本课专门教纲
            </div>
            <p className="text-[11px] leading-relaxed">
              先在上方勾选作为资料的笔记本，点击下方按钮即可基于真实教材目录生成专门教学大纲，并自动排定学习顺序。
            </p>
            <button
              type="button"
              disabled={generatingSyllabus || generatingOrder}
              onClick={() => handleGenerateSyllabus(true)}
              className="gemini-btn flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-medium disabled:opacity-50"
            >
              {generatingSyllabus ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              生成专门教纲 + 学习顺序
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
