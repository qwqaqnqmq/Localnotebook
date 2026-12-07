import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookMarked,
  BookOpenText,
  Check,
  Copy,
  Download,
  Edit3,
  Eye,
  FileCode2,
  FolderOpen,
  GitBranch,
  HelpCircle,
  Loader2,
  Mic,
  Plus,
  Search,
  Sigma,
  Sparkles,
  Trash2
} from 'lucide-react';
import { streamChatCompletion } from '../core/aiClient';
import { buildAdvancedStudioPrompt } from '../core/prompts';
import { AppSettings, NoteItem, NoteKind, Source } from '../core/types';
import { platform } from '../platform';
import { MarkdownView } from './MarkdownView';
import { UserGuideView } from './UserGuideView';

export type StudioPanelTab = 'studio' | 'md_notes' | 'guide';

interface StudioPanelProps {
  notebookId: string;
  notebookTitle: string;
  customInstruction?: string;
  sources: Source[];
  notes: NoteItem[];
  settings: AppSettings;
  onNotesChange: () => Promise<void>;
  externalTabSignal?: { tab: StudioPanelTab; seq: number } | null;
}

const STUDIO_TOOLS: Array<{
  kind: Exclude<NoteKind, 'note'>;
  label: string;
  desc: string;
  titlePrefix: string;
  accent: string;
  icon: React.FC<{ className?: string }>;
}> = [
  {
    kind: 'study_guide',
    label: '学习指南',
    desc: '脉络、推导与重难点',
    titlePrefix: '学习指南',
    accent: 'text-blue-500',
    icon: BookMarked
  },
  {
    kind: 'concepts',
    label: '公式概念表',
    desc: '核心定义与 LaTeX 速查',
    titlePrefix: '核心公式与概念',
    accent: 'text-indigo-500',
    icon: Sigma
  },
  {
    kind: 'quiz',
    label: '习题测验',
    desc: '5 道自测题与解析',
    titlePrefix: '自测习题',
    accent: 'text-violet-500',
    icon: HelpCircle
  },
  {
    kind: 'mindmap',
    label: '思维导图',
    desc: 'Mermaid 知识图谱',
    titlePrefix: '知识思维导图',
    accent: 'text-pink-500',
    icon: GitBranch
  },
  {
    kind: 'podcast_script',
    label: '双人研讨稿',
    desc: 'NotebookLM 播客对话',
    titlePrefix: '双人研讨播客稿',
    accent: 'text-cyan-500',
    icon: Mic
  },
  {
    kind: 'weakness_review',
    label: '误区诊断',
    desc: '高频陷阱与反例校验',
    titlePrefix: '重难点与误区诊断',
    accent: 'text-amber-500',
    icon: AlertTriangle
  }
];

const KIND_LABELS: Record<string, string> = {
  study_guide: '学习指南',
  concepts: '公式概念',
  quiz: '习题测验',
  mindmap: '思维导图',
  podcast_script: '研讨播客',
  weakness_review: '误区诊断',
  note: 'AI 问答'
};

function isAiGeneratedMdNote(note: NoteItem): boolean {
  if (note.kind !== 'note') return true;
  return /^(问答摘录|AI\s*问答|AI\s*笔记)/i.test(note.title.trim());
}

export const StudioPanel: React.FC<StudioPanelProps> = ({
  notebookId,
  notebookTitle,
  customInstruction,
  sources,
  notes,
  settings,
  onNotesChange,
  externalTabSignal
}) => {
  const [activeTab, setActiveTab] = useState<StudioPanelTab>('studio');
  const [generatingKind, setGeneratingKind] = useState<string | null>(null);
  const [streamPreview, setStreamPreview] = useState('');
  const [activeNote, setActiveNote] = useState<NoteItem | null>(null);
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [mdSearch, setMdSearch] = useState('');
  const [mdKindFilter, setMdKindFilter] = useState<string>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (externalTabSignal) {
      setActiveTab(externalTabSignal.tab);
      setActiveNote(null);
      setEditing(false);
    }
  }, [externalTabSignal]);

  const activeProvider =
    settings.providers.find((p) => p.id === settings.activeProviderId) || settings.providers[0];

  const aiMdNotes = useMemo(() => notes.filter(isAiGeneratedMdNote), [notes]);
  const personalNotes = useMemo(() => notes.filter((n) => !isAiGeneratedMdNote(n)), [notes]);

  const filteredAiMdNotes = useMemo(() => {
    const q = mdSearch.trim().toLowerCase();
    return aiMdNotes.filter((n) => {
      if (mdKindFilter !== 'all' && n.kind !== mdKindFilter) return false;
      if (!q) return true;
      return n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q);
    });
  }, [aiMdNotes, mdSearch, mdKindFilter]);

  const handleGenerateStudio = async (tool: (typeof STUDIO_TOOLS)[number]) => {
    if (generatingKind) return;
    if (!activeProvider || (activeProvider.kind !== 'ollama' && !activeProvider.apiKey)) {
      setErrorMsg('请先在设置中填写当前 AI 模型的 API Key');
      return;
    }
    setErrorMsg(null);
    setGeneratingKind(tool.kind);
    setStreamPreview('');

    try {
      const chunks = await platform.listChunks(notebookId);
      const sourcesById = new Map(sources.map((s) => [s.id, s]));
      const messages = buildAdvancedStudioPrompt(
        tool.kind,
        notebookTitle,
        chunks,
        sourcesById,
        customInstruction
      );

      let out = '';
      await streamChatCompletion(activeProvider, messages, (delta) => {
        out += delta;
        setStreamPreview(out);
      });

      const now = Date.now();
      const note: NoteItem = {
        id: crypto.randomUUID(),
        notebookId,
        title: `${tool.titlePrefix} · ${new Date(now).toLocaleDateString('zh-CN')}`,
        kind: tool.kind,
        content: out,
        createdAt: now,
        updatedAt: now
      };
      const saved = await platform.upsertNote(note);
      await onNotesChange();
      setActiveTab('md_notes');
      setActiveNote(saved);
      setEditing(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setGeneratingKind(null);
      setStreamPreview('');
    }
  };

  const handleCreateBlankNote = async () => {
    const now = Date.now();
    const note: NoteItem = {
      id: crypto.randomUUID(),
      notebookId,
      title: `学习笔记 ${notes.length + 1}`,
      kind: 'note',
      content: '在此记录笔记，支持 **Markdown** 与 LaTeX 公式 `$E = mc^2$`。\n',
      createdAt: now,
      updatedAt: now
    };
    const saved = await platform.upsertNote(note);
    await onNotesChange();
    setActiveTab('studio');
    setActiveNote(saved);
    setEditTitle(saved.title);
    setEditContent(saved.content);
    setEditing(true);
  };

  const handleSaveEdit = async () => {
    if (!activeNote) return;
    const updated = await platform.upsertNote({
      ...activeNote,
      title: editTitle.trim() || '未命名笔记',
      content: editContent,
      updatedAt: Date.now()
    });
    await onNotesChange();
    setActiveNote(updated);
    setEditing(false);
  };

  const handleCopyMarkdown = async (note: NoteItem) => {
    try {
      await navigator.clipboard.writeText(`# ${note.title}\n\n${note.content}`);
      setCopiedId(note.id);
      setTimeout(() => setCopiedId((prev) => (prev === note.id ? null : prev)), 1500);
    } catch {
      // ignore
    }
  };

  const handleDownloadMarkdown = (note: NoteItem) => {
    const safeName = note.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) || 'ai-note';
    const blob = new Blob([`# ${note.title}\n\n${note.content}`], {
      type: 'text/markdown;charset=utf-8'
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeName}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const renderNoteViewer = () => {
    if (!activeNote) return null;
    return (
      <div className="glass-card rounded-2xl p-3.5">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/60 pb-2 dark:border-white/10">
          <button
            type="button"
            onClick={() => {
              setActiveNote(null);
              setEditing(false);
            }}
            className="text-xs text-indigo-600 hover:underline dark:text-indigo-300"
          >
            ← 返回列表
          </button>
          <div className="flex items-center gap-1">
            {!editing && (
              <>
                <button
                  type="button"
                  onClick={() => handleCopyMarkdown(activeNote)}
                  className="flex items-center gap-1 rounded-full border border-slate-300/70 px-2 py-1 text-[11px] hover:bg-indigo-500/10 dark:border-white/15"
                  title="复制 Markdown 原文"
                >
                  {copiedId === activeNote.id ? (
                    <Check className="h-3 w-3 text-emerald-500" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  <span>{copiedId === activeNote.id ? '已复制' : '复制'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadMarkdown(activeNote)}
                  className="flex items-center gap-1 rounded-full border border-slate-300/70 px-2 py-1 text-[11px] hover:bg-indigo-500/10 dark:border-white/15"
                  title="导出为 .md 文件"
                >
                  <Download className="h-3 w-3" />
                  <span>导出 .md</span>
                </button>
              </>
            )}
            {editing ? (
              <button
                type="button"
                onClick={handleSaveEdit}
                className="gemini-btn flex items-center gap-1 rounded-full px-3 py-1 text-xs"
              >
                <Check className="h-3.5 w-3.5" />
                保存
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setEditTitle(activeNote.title);
                  setEditContent(activeNote.content);
                  setEditing(true);
                }}
                className="flex items-center gap-1 rounded-full border border-slate-300/70 px-2.5 py-1 text-[11px] hover:bg-indigo-500/10 dark:border-white/15"
              >
                <Edit3 className="h-3 w-3" />
                编辑
              </button>
            )}
          </div>
        </div>

        {editing ? (
          <div className="space-y-2">
            <input
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              className="w-full rounded-xl border border-slate-300/80 bg-white/60 px-3 py-1.5 text-sm font-semibold outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
            />
            <textarea
              rows={14}
              value={editContent}
              onChange={(e) => setEditContent(e.target.value)}
              className="w-full rounded-xl border border-slate-300/80 bg-white/60 p-2.5 font-mono text-xs outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
            />
          </div>
        ) : (
          <div>
            <h3 className="mb-2 text-sm font-bold text-slate-900 dark:text-slate-100">
              {activeNote.title}
            </h3>
            <MarkdownView content={activeNote.content} />
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex h-full flex-col bg-transparent">
      {/* Unified 44px Header */}
      <div className="flex h-[44px] shrink-0 items-center justify-between gap-1.5 border-b border-slate-200/45 px-3 dark:border-white/[0.06]">
        <div className="flex min-w-0 items-center gap-1.5">
          <h2 className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
            Studio · 笔记 · 指南
          </h2>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {platform.isDesktop && (
            <button
              type="button"
              onClick={() => platform.openNotesFolder(notebookTitle)}
              className="rounded-full p-1.5 text-slate-500 transition-colors hover:bg-indigo-500/10 hover:text-indigo-600 dark:text-slate-400"
              title="打开本地 Markdown 笔记目录"
            >
              <FolderOpen className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={handleCreateBlankNote}
            className="gemini-btn flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium"
          >
            <Plus className="h-3 w-3" />
            新笔记
          </button>
        </div>
      </div>

      {/* 3-Tab Switcher: AI Studio / MD 笔记 / 使用指南 */}
      <div className="shrink-0 px-3 pt-2.5 pb-1">
        <div className="recessed-well grid grid-cols-3 gap-1 rounded-full p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => {
              setActiveTab('studio');
              setActiveNote(null);
              setEditing(false);
            }}
            className={`flex items-center justify-center gap-1 rounded-full py-1 font-medium transition-colors ${
              activeTab === 'studio'
                ? 'active-pill-bg text-white shadow-sm'
                : 'text-slate-600 hover:text-indigo-600 dark:text-slate-300'
            }`}
          >
            <Sparkles className="h-3 w-3 shrink-0" />
            <span className="truncate">AI 创作</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('md_notes');
              setActiveNote(null);
              setEditing(false);
            }}
            className={`flex items-center justify-center gap-1 rounded-full py-1 font-medium transition-colors ${
              activeTab === 'md_notes'
                ? 'active-pill-bg text-white shadow-sm'
                : 'text-slate-600 hover:text-indigo-600 dark:text-slate-300'
            }`}
          >
            <FileCode2 className="h-3 w-3 shrink-0" />
            <span className="truncate">MD 笔记</span>
            {aiMdNotes.length > 0 && (
              <span
                className={`rounded-full px-1 text-[9.5px] ${
                  activeTab === 'md_notes'
                    ? 'bg-white/20 text-white'
                    : 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                }`}
              >
                {aiMdNotes.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('guide');
              setActiveNote(null);
              setEditing(false);
            }}
            className={`flex items-center justify-center gap-1 rounded-full py-1 font-medium transition-colors ${
              activeTab === 'guide'
                ? 'active-pill-bg text-white shadow-sm'
                : 'text-slate-600 hover:text-indigo-600 dark:text-slate-300'
            }`}
          >
            <BookOpenText className="h-3 w-3 shrink-0" />
            <span className="truncate">使用指南</span>
          </button>
        </div>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-3">
        {/* TAB 1: AI 创作 + 个人手写笔记 */}
        {activeTab === 'studio' && (
          <>
            <div className="grid grid-cols-2 gap-2">
              {STUDIO_TOOLS.map((tool) => {
                const Icon = tool.icon;
                const isRunning = generatingKind === tool.kind;
                return (
                  <button
                    key={tool.kind}
                    type="button"
                    disabled={Boolean(generatingKind)}
                    onClick={() => handleGenerateStudio(tool)}
                    className="glass-card tactile-card flex flex-col items-start rounded-2xl p-3 text-left disabled:opacity-60"
                  >
                    <div className="flex w-full items-center justify-between">
                      <Icon className={`h-4 w-4 ${tool.accent}`} />
                      {isRunning && <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500" />}
                    </div>
                    <div className="mt-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
                      {tool.label}
                    </div>
                    <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                      {tool.desc}
                    </div>
                  </button>
                );
              })}
            </div>

            {errorMsg && (
              <div className="rounded-2xl border border-rose-300/60 bg-rose-50/80 p-2.5 text-xs text-rose-700 dark:border-rose-800/50 dark:bg-rose-950/30 dark:text-rose-300">
                {errorMsg}
              </div>
            )}

            {generatingKind && streamPreview && (
              <div className="glass-card rounded-2xl border-indigo-400/50 p-3">
                <div className="mb-1 text-[11px] font-medium text-indigo-600 dark:text-indigo-300">
                  正在生成 AI Markdown 笔记（完成后自动存入「MD 笔记」栏）...
                </div>
                <MarkdownView content={streamPreview} />
              </div>
            )}

            {activeNote ? (
              renderNoteViewer()
            ) : (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between px-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <span>个人手写笔记 ({personalNotes.length})</span>
                  {aiMdNotes.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('md_notes')}
                      className="text-[10.5px] text-indigo-600 hover:underline dark:text-indigo-300"
                    >
                      查看 AI 生成的 MD 笔记 ({aiMdNotes.length}) →
                    </button>
                  )}
                </div>
                {personalNotes.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-300/80 p-4 text-center text-xs text-slate-500 dark:border-white/15">
                    点右上角「新笔记」手写记录；上方 6 张卡片与聊天「存入笔记」生成的 Markdown
                    会自动归档到「MD 笔记」栏。
                  </div>
                ) : (
                  personalNotes.map((n) => (
                    <div
                      key={n.id}
                      className="glass-card tactile-card group flex flex-col gap-1.5 rounded-2xl p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="rounded-full bg-slate-500/15 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                          个人笔记
                        </span>
                        <div className="flex items-center gap-1">
                          <span className="text-[10px] text-slate-400">
                            {new Date(n.updatedAt).toLocaleDateString('zh-CN')}
                          </span>
                          <button
                            type="button"
                            onClick={() => setActiveNote(n)}
                            className="rounded-full p-1 text-slate-400 hover:text-indigo-500"
                            title="查看"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await platform.deleteNote(n.id);
                              await onNotesChange();
                            }}
                            className="rounded-full p-1 text-slate-400 opacity-0 transition-opacity hover:text-rose-500 group-hover:opacity-100"
                            title="删除"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveNote(n);
                          setEditing(false);
                        }}
                        className="w-full text-left"
                      >
                        <div className="accent-text truncate font-serif text-[13.5px] font-semibold">
                          {n.title}
                        </div>
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}
          </>
        )}

        {/* TAB 2: MD 笔记（专门存放 AI 生成的 Markdown 笔记） */}
        {activeTab === 'md_notes' && (
          <>
            {activeNote ? (
              renderNoteViewer()
            ) : (
              <div className="space-y-2.5">
                <div className="rounded-2xl border border-indigo-400/25 bg-indigo-500/[0.06] px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300">
                  集中收纳 AI 生成的所有 Markdown 笔记（Studio 创作 + 对话区「存入笔记」），桌面端同步写入本地{' '}
                  <span className="font-mono font-medium">.md</span> 文件。
                </div>

                {/* Search + Filter */}
                <div className="space-y-1.5">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      value={mdSearch}
                      onChange={(e) => setMdSearch(e.target.value)}
                      placeholder="搜索 AI 生成的 MD 笔记标题或内容..."
                      className="w-full rounded-xl border border-slate-300/70 bg-white/70 py-1.5 pl-8 pr-3 text-xs outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {[
                      { id: 'all', label: `全部 (${aiMdNotes.length})` },
                      { id: 'note', label: 'AI 问答' },
                      { id: 'study_guide', label: '学习指南' },
                      { id: 'concepts', label: '公式概念' },
                      { id: 'quiz', label: '习题' },
                      { id: 'mindmap', label: '导图' }
                    ].map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setMdKindFilter(f.id)}
                        className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                          mdKindFilter === f.id
                            ? 'bg-indigo-500 text-white'
                            : 'bg-slate-500/10 text-slate-600 hover:bg-indigo-500/15 dark:text-slate-300'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredAiMdNotes.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-300/80 p-5 text-center text-xs text-slate-500 dark:border-white/15">
                    {aiMdNotes.length === 0
                      ? '还没有 AI 生成的 MD 笔记。去「AI 创作」生成学习指南/公式表，或在对话区点击回答右下角「存入笔记」即可自动收录到这里。'
                      : '没有匹配的 MD 笔记，试试清空筛选条件。'}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {filteredAiMdNotes.map((n) => (
                      <div
                        key={n.id}
                        className="glass-card tactile-card group flex flex-col gap-1.5 rounded-2xl p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="gemini-btn rounded-full px-2 py-0.5 text-[10px] font-semibold">
                            {KIND_LABELS[n.kind] || 'AI 笔记'}
                          </span>
                          <div className="flex items-center gap-0.5">
                            <span className="mr-1 text-[10px] text-slate-400">
                              {new Date(n.updatedAt).toLocaleDateString('zh-CN')}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleDownloadMarkdown(n)}
                              className="rounded-full p-1 text-slate-400 hover:text-indigo-500"
                              title="导出 .md 文件"
                            >
                              <Download className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setActiveNote(n);
                                setEditing(false);
                              }}
                              className="rounded-full p-1 text-slate-400 hover:text-indigo-500"
                              title="查看渲染预览"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await platform.deleteNote(n.id);
                                await onNotesChange();
                              }}
                              className="rounded-full p-1 text-slate-400 opacity-0 transition-opacity hover:text-rose-500 group-hover:opacity-100"
                              title="删除"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveNote(n);
                            setEditing(false);
                          }}
                          className="w-full text-left"
                        >
                          <div className="accent-text truncate font-serif text-[13.5px] font-semibold">
                            {n.title}
                          </div>
                          <div className="mt-0.5 line-clamp-2 text-[11px] text-slate-500 dark:text-slate-400">
                            {n.content.replace(/[#*`>$]/g, '').slice(0, 90)}
                          </div>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {/* TAB 3: 使用指南 */}
        {activeTab === 'guide' && <UserGuideView compact />}
      </div>
    </div>
  );
};
