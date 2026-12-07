import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Copy,
  Download,
  Edit3,
  FileCode2,
  FolderOpen,
  RefreshCw,
  Search,
  Sparkles,
  Trash2
} from 'lucide-react';
import { NoteItem, Notebook } from '../core/types';
import { platform } from '../platform';
import { MarkdownView } from './MarkdownView';

interface MdNotesViewProps {
  notebooks: Notebook[];
  onOpenNotebook: (nb: Notebook) => void;
}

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

export const MdNotesView: React.FC<MdNotesViewProps> = ({ notebooks, onOpenNotebook }) => {
  const [allNotes, setAllNotes] = useState<Array<NoteItem & { notebookTitle: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedNotebookId, setSelectedNotebookId] = useState<string>('all');
  const [kindFilter, setKindFilter] = useState<string>('all');
  const [activeNote, setActiveNote] = useState<(NoteItem & { notebookTitle: string }) | null>(null);
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const notebookMap = useMemo(
    () => new Map(notebooks.map((nb) => [nb.id, nb])),
    [notebooks]
  );

  const loadAllAiNotes = useCallback(async () => {
    setLoading(true);
    try {
      const lists = await Promise.all(
        notebooks.map(async (nb) => {
          const items = await platform.listNotes(nb.id).catch(() => [] as NoteItem[]);
          return items
            .filter(isAiGeneratedMdNote)
            .map((item) => ({ ...item, notebookTitle: nb.title }));
        })
      );
      const merged = lists.flat().sort((a, b) => b.updatedAt - a.updatedAt);
      setAllNotes(merged);
      setActiveNote((prev) => {
        if (prev) {
          const refreshed = merged.find((n) => n.id === prev.id);
          if (refreshed) return refreshed;
        }
        return merged[0] || null;
      });
    } finally {
      setLoading(false);
    }
  }, [notebooks]);

  useEffect(() => {
    loadAllAiNotes();
  }, [loadAllAiNotes]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allNotes.filter((n) => {
      if (selectedNotebookId !== 'all' && n.notebookId !== selectedNotebookId) return false;
      if (kindFilter !== 'all' && n.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) ||
        n.content.toLowerCase().includes(q) ||
        n.notebookTitle.toLowerCase().includes(q)
      );
    });
  }, [allNotes, search, selectedNotebookId, kindFilter]);

  const handleSaveEdit = async () => {
    if (!activeNote) return;
    const updated = await platform.upsertNote({
      id: activeNote.id,
      notebookId: activeNote.notebookId,
      title: editTitle.trim() || '未命名 AI 笔记',
      kind: activeNote.kind,
      content: editContent,
      createdAt: activeNote.createdAt,
      updatedAt: Date.now()
    });
    const enriched = { ...updated, notebookTitle: activeNote.notebookTitle };
    setActiveNote(enriched);
    setEditing(false);
    await loadAllAiNotes();
  };

  const handleDelete = async (note: NoteItem & { notebookTitle: string }) => {
    await platform.deleteNote(note.id);
    if (activeNote?.id === note.id) {
      setActiveNote(null);
      setEditing(false);
    }
    await loadAllAiNotes();
  };

  const handleCopy = async (note: NoteItem) => {
    try {
      await navigator.clipboard.writeText(`# ${note.title}\n\n${note.content}`);
      setCopiedId(note.id);
      setTimeout(() => setCopiedId((prev) => (prev === note.id ? null : prev)), 1500);
    } catch {
      // ignore
    }
  };

  const handleDownload = (note: NoteItem) => {
    const safeName = note.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 64) || 'ai-md-note';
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

  return (
    <div className="mx-auto flex h-full w-full max-w-7xl flex-col px-4 py-5 tablet:px-7">
      {/* Header */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <FileCode2 className="h-5 w-5 text-indigo-500" />
            <h1 className="font-serif text-xl font-bold tracking-tight">AI 生成 MD 笔记库</h1>
            <span className="rounded-full bg-indigo-500/15 px-2.5 py-0.5 text-xs font-semibold text-indigo-600 dark:text-indigo-300">
              {allNotes.length} 篇
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            集中管理全部课程中 AI 生成的 Markdown 笔记（Studio 学习指南 / 公式表 / 习题 / 思维导图，以及对话区「存入笔记」保存的精讲回答）。
          </p>
        </div>
        <button
          type="button"
          onClick={loadAllAiNotes}
          className="glass-card tactile-pill flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          刷新
        </button>
      </div>

      {/* Filters */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1 max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索笔记标题、公式、知识点或课程名..."
            className="w-full rounded-full border border-slate-300/70 bg-white/75 py-1.5 pl-9 pr-3.5 text-xs outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
          />
        </div>
        <select
          value={selectedNotebookId}
          onChange={(e) => setSelectedNotebookId(e.target.value)}
          className="rounded-full border border-slate-300/70 bg-white/75 px-3 py-1.5 text-xs outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
        >
          <option value="all">全部课程 ({notebooks.length})</option>
          {notebooks.map((nb) => (
            <option key={nb.id} value={nb.id}>
              {nb.title}
            </option>
          ))}
        </select>
        <div className="flex flex-wrap gap-1">
          {[
            { id: 'all', label: '全部类型' },
            { id: 'note', label: 'AI 问答' },
            { id: 'study_guide', label: '学习指南' },
            { id: 'concepts', label: '公式概念' },
            { id: 'quiz', label: '习题' },
            { id: 'mindmap', label: '思维导图' }
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setKindFilter(f.id)}
              className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                kindFilter === f.id
                  ? 'bg-indigo-500 text-white'
                  : 'bg-slate-500/10 text-slate-600 hover:bg-indigo-500/15 dark:text-slate-300'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main Split View: Left Note List + Right Full Markdown Preview/Editor */}
      <div className="grid flex-1 min-h-0 grid-cols-1 gap-4 tablet:grid-cols-12">
        {/* Left List */}
        <div className="glass-panel flex min-h-[260px] flex-col overflow-hidden rounded-[24px] p-3 tablet:col-span-4">
          <div className="mb-2 flex items-center justify-between px-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
            <span>匹配笔记 ({filtered.length})</span>
          </div>
          <div className="flex-1 space-y-1.5 overflow-y-auto pr-0.5">
            {filtered.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300/75 p-5 text-center text-xs text-slate-500 dark:border-white/15">
                <Sparkles className="mb-2 h-6 w-6 text-indigo-400 opacity-75" />
                <p className="font-medium text-slate-700 dark:text-slate-200">
                  {allNotes.length === 0 ? '暂无 AI 生成的 MD 笔记' : '没有匹配的笔记'}
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                  进入任意笔记本，在右侧 Studio 生成学习指南/公式表，或在对话区点「存入笔记」，都会自动汇总到这里。
                </p>
              </div>
            ) : (
              filtered.map((n) => {
                const isSelected = activeNote?.id === n.id;
                return (
                  <div
                    key={n.id}
                    onClick={() => {
                      setActiveNote(n);
                      setEditing(false);
                    }}
                    className={`group cursor-pointer rounded-2xl border p-3 transition-all ${
                      isSelected
                        ? 'border-indigo-400/60 bg-indigo-500/10 shadow-sm'
                        : 'border-transparent bg-white/50 hover:border-slate-300/70 hover:bg-white/80 dark:bg-white/[0.03] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between gap-1.5">
                      <span className="gemini-btn rounded-full px-2 py-0.5 text-[9.5px] font-semibold">
                        {KIND_LABELS[n.kind] || 'AI 笔记'}
                      </span>
                      <span className="truncate text-[10px] text-slate-400">
                        {n.notebookTitle}
                      </span>
                    </div>
                    <div className="truncate font-serif text-[13px] font-semibold text-slate-800 dark:text-slate-100">
                      {n.title}
                    </div>
                    <div className="mt-1 line-clamp-2 text-[11px] text-slate-500 dark:text-slate-400">
                      {n.content.replace(/[#*`>$]/g, '').slice(0, 90)}
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-400">
                      <span>{new Date(n.updatedAt).toLocaleString('zh-CN')}</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDelete(n);
                        }}
                        className="rounded-full p-1 text-slate-400 opacity-0 transition-opacity hover:text-rose-500 group-hover:opacity-100"
                        title="删除此笔记"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Reader / Editor */}
        <div className="glass-panel flex min-h-[360px] flex-col overflow-hidden rounded-[24px] p-4 tablet:col-span-8">
          {activeNote ? (
            <>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/60 pb-3 dark:border-white/10">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="gemini-btn rounded-full px-2 py-0.5 text-[10px] font-semibold">
                      {KIND_LABELS[activeNote.kind] || 'AI 笔记'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const nb = notebookMap.get(activeNote.notebookId);
                        if (nb) onOpenNotebook(nb);
                      }}
                      className="inline-flex items-center gap-0.5 text-[11px] font-medium text-indigo-600 hover:underline dark:text-indigo-300"
                      title="跳转到所属笔记本"
                    >
                      <span>{activeNote.notebookTitle}</span>
                      <ArrowUpRight className="h-3 w-3" />
                    </button>
                  </div>
                  <h2 className="mt-1 truncate font-serif text-base font-bold text-slate-900 dark:text-slate-100">
                    {activeNote.title}
                  </h2>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {platform.isDesktop && (
                    <button
                      type="button"
                      onClick={() => platform.openNotesFolder(activeNote.notebookTitle)}
                      className="flex items-center gap-1 rounded-full border border-slate-300/70 px-2.5 py-1 text-[11px] hover:bg-indigo-500/10 dark:border-white/15"
                      title="打开本地 .md 笔记文件夹"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      <span>本地目录</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleCopy(activeNote)}
                    className="flex items-center gap-1 rounded-full border border-slate-300/70 px-2.5 py-1 text-[11px] hover:bg-indigo-500/10 dark:border-white/15"
                  >
                    {copiedId === activeNote.id ? (
                      <Check className="h-3.5 w-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{copiedId === activeNote.id ? '已复制' : '复制 MD'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownload(activeNote)}
                    className="flex items-center gap-1 rounded-full border border-slate-300/70 px-2.5 py-1 text-[11px] hover:bg-indigo-500/10 dark:border-white/15"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>导出 .md</span>
                  </button>
                  {editing ? (
                    <button
                      type="button"
                      onClick={handleSaveEdit}
                      className="gemini-btn flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium"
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
                      <Edit3 className="h-3.5 w-3.5" />
                      编辑
                    </button>
                  )}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto pr-1">
                {editing ? (
                  <div className="space-y-2.5">
                    <input
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="w-full rounded-xl border border-slate-300/80 bg-white/70 px-3 py-2 text-sm font-semibold outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
                    />
                    <textarea
                      rows={20}
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      className="w-full rounded-xl border border-slate-300/80 bg-white/70 p-3 font-mono text-xs leading-relaxed outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
                    />
                  </div>
                ) : (
                  <MarkdownView content={activeNote.content} />
                )}
              </div>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center text-center text-xs text-slate-400">
              <FileCode2 className="mb-2 h-8 w-8 opacity-40" />
              <p>选择左侧任意一篇 AI 生成的 MD 笔记即可在此阅读、编辑或导出。</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
