import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowUp,
  BookOpen,
  Calculator,
  Check,
  Compass,
  ExternalLink,
  FolderInput,
  Globe,
  GraduationCap,
  HardDrive,
  Library,
  Lightbulb,
  Loader2,
  Map as MapIcon,
  Moon,
  Palette,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Settings2,
  Smartphone,
  Sparkles,
  StickyNote,
  Sun,
  Trash2,
  Type,
  X
} from 'lucide-react';
import { streamChatCompletion } from '../core/aiClient';
import { formatSeconds } from '../core/courseParser';
import { GLIDE_EASE, MODAL_BLOOM, WEIGHTY_SPRING } from '../core/motion';
import { getAllTeachers } from '../core/teachers';
import { AccentColor, AppSettings, Notebook, SearchHit, WebResearchItem } from '../core/types';
import { buildDeepResearchSynthesisPrompt } from '../core/webResearch';
import { platform } from '../platform';
import { AppLogo } from './AppLogo';
import { GeminiSparkle } from './AuroraBackground';
import { MarkdownView } from './MarkdownView';

interface DashboardProps {
  notebooks: Notebook[];
  settings: AppSettings;
  activeTeacherId?: string;
  onChangeTeacher?: (id: string) => void;
  onToggleTheme: () => void;
  onToggleUiStyle?: () => void;
  onToggleFontStyle?: () => void;
  onChangeAccent?: (color: AccentColor) => void;
  onOpenNotebook: (nb: Notebook, jumpSourceId?: string, page?: number, ts?: number) => void;
  onNavigateModule?: (mod: 'planner' | 'mastery' | 'agents') => void;
  onRefresh: () => Promise<void>;
  onOpenSettings: (tab?: 'ai' | 'sync') => void;
}

const RECOMMENDED_PROMPTS = [
  '准静态过程为什么要无限缓慢？',
  '为什么保守力学系统中哈密顿量等于总能量？',
  'Transformer 中 Scaled Dot-Product Attention 为什么要除以 √d_k？',
  '量子力学中厄米算符本征值为什么必然是实数？',
  '泛函分析里完备性（Banach 空间）在偏微分方程弱解中的作用？',
  '拉格朗日乘子法在统计物理正则系综推导中的物理意义？'
];

const COVER_PALETTES = [
  'from-blue-500 to-indigo-500',
  'from-violet-500 to-pink-500',
  'from-cyan-500 to-blue-500',
  'from-amber-400 to-orange-500'
];

export const Dashboard: React.FC<DashboardProps> = ({
  notebooks,
  settings,
  activeTeacherId = 'landau',
  onChangeTeacher,
  onToggleTheme,
  onToggleUiStyle,
  onToggleFontStyle,
  onChangeAccent,
  onOpenNotebook,
  onNavigateModule,
  onRefresh,
  onOpenSettings
}) => {
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [importing, setImporting] = useState(false);
  const [importToast, setImportToast] = useState<string | null>(null);

  // DeepTutor-style Rotating Recommendation
  const [recIdx, setRecIdx] = useState(0);

  // Dual Search Omnibox State: 'local' vs 'web_deep'
  const [searchMode, setSearchMode] = useState<'local' | 'web_deep'>('local');
  const [query, setQuery] = useState('');
  const [showSearchSheet, setShowSearchSheet] = useState(false);
  const [searching, setSearching] = useState(false);
  const [localHits, setLocalHits] = useState<SearchHit[]>([]);
  const [webItems, setWebItems] = useState<WebResearchItem[]>([]);

  // Deep Research AI Synthesis State
  const [synthesizing, setSynthesizing] = useState(false);
  const [synthesisReport, setSynthesisReport] = useState('');
  const [synthesisError, setSynthesisError] = useState<string | null>(null);
  const [importedIds, setImportedIds] = useState<Record<string, boolean>>({});
  const [targetNotebookId, setTargetNotebookId] = useState<string>('');

  const activeProvider = useMemo(
    () => settings.providers.find((p) => p.id === settings.activeProviderId) || settings.providers[0],
    [settings]
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    const now = Date.now();
    const nb: Notebook = {
      id: crypto.randomUUID(),
      title: newTitle.trim(),
      description: newDesc.trim(),
      createdAt: now,
      updatedAt: now
    };
    await platform.upsertNotebook(nb);
    setCreating(false);
    setNewTitle('');
    setNewDesc('');
    await onRefresh();
    onOpenNotebook(nb);
  };

  const handleImportDefault = async () => {
    setImporting(true);
    setImportToast('正在扫描本地学习资料目录并建立全文索引，请稍候...');
    try {
      const res = await platform.importDefaultLibrary();
      setImportToast(
        `导入完成：新建 ${res.notebooksCreated} 个笔记本，已索引 ${res.filesIndexed} 份本地资料（零拷贝关联）。`
      );
      await onRefresh();
    } catch (err) {
      setImportToast(err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
    }
  };

  const handleImportFolder = async () => {
    setImporting(true);
    try {
      const res = await platform.pickFolderAndImport();
      if (res.filesIndexed > 0 || res.notebooksCreated > 0) {
        setImportToast(
          `导入完成：新建 ${res.notebooksCreated} 个笔记本，已索引 ${res.filesIndexed} 份资料。`
        );
        await onRefresh();
      }
    } finally {
      setImporting(false);
    }
  };

  const handleRunSearch = async (e?: React.FormEvent, overrideQuery?: string, overrideMode?: 'local' | 'web_deep') => {
    e?.preventDefault();
    const q = (overrideQuery ?? query).trim();
    const mode = overrideMode ?? searchMode;
    if (!q) return;

    setShowSearchSheet(true);
    setSearching(true);
    setSynthesisReport('');
    setSynthesisError(null);
    if (!targetNotebookId && notebooks.length > 0) {
      setTargetNotebookId(notebooks[0].id);
    }

    try {
      if (mode === 'local') {
        const hits = await platform.searchAll(q);
        setLocalHits(hits);
      } else {
        const items = await platform.webDeepSearch(q);
        setWebItems(items);
      }
    } finally {
      setSearching(false);
    }
  };

  const handleSynthesizeWebResearch = async () => {
    if (synthesizing || webItems.length === 0) return;
    if (!activeProvider || (activeProvider.kind !== 'ollama' && !activeProvider.apiKey)) {
      setSynthesisError('请先点击右上角「模型设置」填写 API Key 或启用本地 Ollama。');
      return;
    }
    setSynthesizing(true);
    setSynthesisReport('');
    setSynthesisError(null);

    try {
      const msgs = buildDeepResearchSynthesisPrompt(query.trim(), webItems);
      let acc = '';
      await streamChatCompletion(activeProvider, msgs, (delta) => {
        acc += delta;
        setSynthesisReport(acc);
      });
    } catch (err) {
      setSynthesisError(err instanceof Error ? err.message : String(err));
    } finally {
      setSynthesizing(false);
    }
  };

  const handleImportWebItem = async (item: WebResearchItem) => {
    let nbId = targetNotebookId || notebooks[0]?.id;
    if (!nbId) {
      const now = Date.now();
      const created = await platform.upsertNotebook({
        id: crypto.randomUUID(),
        title: `深度研究 · ${query.trim().slice(0, 18)}`,
        description: '互联网深度研究自动归档',
        createdAt: now,
        updatedAt: now
      });
      nbId = created.id;
      setTargetNotebookId(nbId);
      await onRefresh();
    }

    await platform.addWebOrCourseUrl(nbId, {
      title: item.title,
      url: item.pdfUrl || item.url,
      manualTranscript: `${item.title}\n来源：${item.sourceName}\n${item.authors ? `作者：${item.authors}\n` : ''}链接：${item.url}\n\n${item.snippet}`,
      kind: item.category === 'course' ? 'course' : 'web'
    });
    setImportedIds((prev) => ({ ...prev, [item.id]: true }));
    await onRefresh();
  };

  const academicItems = webItems.filter(
    (i) => i.category === 'paper' || i.category === 'encyclopedia'
  );
  const courseItems = webItems.filter(
    (i) => i.category === 'course' || i.category === 'textbook'
  );

  return (
    <div className="flex h-full flex-col overflow-y-auto text-slate-900 dark:text-slate-100">
      {/* Open DeepTutor-style Thin Breadcrumb Top Bar */}
      <header className="safe-pt sticky top-0 z-20 px-4 py-2.5 tablet:px-7">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span className="glass-panel flex items-center gap-1.5 rounded-full px-3 py-1 font-medium text-slate-700 dark:text-slate-200">
              <Compass className="h-3.5 w-3.5 accent-text" />
              主页
            </span>
            <span>/</span>
            <span className="font-serif text-slate-600 dark:text-slate-300">本地深度学习空间</span>
          </div>

          <div className="glass-panel flex items-center gap-1 rounded-full p-1">
            {onChangeAccent && (
              <div
                className="recessed-well hidden sm:flex items-center gap-1 rounded-full px-2 py-1"
                title="选择彩色字体与主题色"
              >
                {(
                  [
                    { id: 'blue', bg: 'bg-blue-500', title: '流光蓝' },
                    { id: 'orange', bg: 'bg-orange-500', title: '暖阳橙' },
                    { id: 'pink', bg: 'bg-pink-500', title: '樱花粉' },
                    { id: 'purple', bg: 'bg-purple-500', title: '星云紫' },
                    { id: 'cyan', bg: 'bg-cyan-400', title: '极光青' }
                  ] as const
                ).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onChangeAccent(c.id)}
                    title={c.title}
                    className={`h-3.5 w-3.5 rounded-full transition-transform ${c.bg} ${
                      (settings.accentColor || 'purple') === c.id
                        ? 'scale-125 ring-2 ring-white/90 shadow'
                        : 'opacity-70 hover:opacity-100 hover:scale-110'
                    }`}
                  />
                ))}
              </div>
            )}
            {onToggleUiStyle && (
              <button
                type="button"
                onClick={onToggleUiStyle}
                className="tactile-pill flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-slate-700 hover:bg-indigo-500/12 dark:text-slate-200"
                title="点击切换 Gemini 流光 / Claude 暖纸 / 极简专注风格"
              >
                <Palette className="h-3.5 w-3.5 text-pink-500" />
                <span className="hidden sm:inline">
                  {(settings.uiStyle || 'minimal') === 'claude'
                    ? 'Claude'
                    : (settings.uiStyle || 'minimal') === 'gemini'
                      ? 'Gemini'
                      : '极简'}
                </span>
              </button>
            )}
            {onToggleFontStyle && (
              <button
                type="button"
                onClick={onToggleFontStyle}
                className="tactile-pill flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-slate-700 hover:bg-indigo-500/12 dark:text-slate-200"
                title="一键切换 Claude 官方字体 / 普通系统字体"
              >
                <Type className="h-3.5 w-3.5 accent-text" />
                <span className="hidden sm:inline">
                  {settings.fontStyle === 'standard' ? '普通字体' : 'Claude 字体'}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={onToggleTheme}
              className="flex h-8 w-8 items-center justify-center rounded-full text-slate-600 hover:bg-indigo-500/12 dark:text-slate-300"
              title="切换深浅模式"
            >
              {settings.theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() => onOpenSettings('sync')}
              className="flex h-8 w-8 items-center justify-center rounded-full text-slate-600 hover:bg-indigo-500/12 dark:text-slate-300"
              title="手机同步"
            >
              <Smartphone className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onOpenSettings('ai')}
              className="flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-slate-700 hover:bg-indigo-500/12 dark:text-slate-200"
              title="模型设置"
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span className="hidden desktop:inline">{activeProvider?.model}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="safe-pb mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 tablet:px-8">
        {/* Open DeepTutor Iconic Centered Entry Focal Area */}
        <motion.section
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.62, ease: GLIDE_EASE }}
          className="mx-auto flex w-full max-w-3xl flex-col items-center pb-10 pt-10 tablet:pt-16"
        >
          {/* Logo + Claude Serif Headline */}
          <div className="mb-7 flex items-center gap-3.5">
            <AppLogo className="h-10 w-10 drop-shadow-md" />
            <h1 className="font-serif text-3xl font-medium tracking-tight tablet:text-[40px]">
              <span className="gemini-gradient-text">你想学点什么？</span>
            </h1>
          </div>

          {/* DeepTutor Sculpted Composer + Attached Bottom Micro-Toolbar */}
          <form onSubmit={handleRunSearch} className="w-full">
            <div className="gemini-composer overflow-hidden rounded-[26px]">
              <div className="px-5 pt-4 pb-2">
                <textarea
                  rows={2}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleRunSearch();
                    }
                  }}
                  placeholder={
                    searchMode === 'local'
                      ? '今天我能帮你学点什么？（在本地书库中精准溯源）'
                      : '输入课题，联网深度检索 arXiv、OpenAlex 论文与 MIT/B站公开课...'
                  }
                  className="w-full resize-none bg-transparent text-[15px] leading-relaxed outline-none placeholder:text-slate-400"
                />

                {/* Middle Row: Quick Add on left, Submit Circle on right */}
                <div className="mt-2 flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCreating(true)}
                      className="tactile-pill flex h-8 w-8 items-center justify-center rounded-full text-slate-500 hover:bg-indigo-500/10 hover:text-indigo-600 dark:text-slate-400"
                      title="新建笔记本"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                    {platform.isDesktop && (
                      <>
                        <button
                          type="button"
                          disabled={importing}
                          onClick={handleImportDefault}
                          className="tactile-pill flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] text-slate-500 hover:bg-indigo-500/10 hover:text-indigo-600 dark:text-slate-400"
                          title="导入本地书库目录（提示：请勿一次性提交大量资料，建议分批导入）"
                        >
                          {importing ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Library className="h-3.5 w-3.5" />
                          )}
                          <span>导入书库</span>
                        </button>
                        <button
                          type="button"
                          disabled={importing}
                          onClick={handleImportFolder}
                          className="tactile-pill flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] text-slate-500 hover:bg-indigo-500/10 hover:text-indigo-600 dark:text-slate-400"
                          title="关联本地文件夹（建议少量分批导入，不要一次性提交大量资料）"
                        >
                          <FolderInput className="h-3.5 w-3.5" />
                          <span className="hidden sm:inline">文件夹</span>
                        </button>
                      </>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={!query.trim()}
                    className="gemini-btn flex h-9 w-9 items-center justify-center rounded-full disabled:opacity-40"
                    title="开始搜索 / 研究"
                  >
                    <ArrowUp className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Attached Bottom Micro-Bar (Exact DeepTutor Design Rhythm) */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/50 bg-slate-500/[0.04] px-4 py-2 text-[11.5px] text-slate-600 dark:border-white/[0.07] dark:text-slate-300">
                <div className="recessed-well flex items-center rounded-full p-0.5">
                  {[
                    { id: 'local' as const, label: '本地书库', icon: HardDrive },
                    { id: 'web_deep' as const, label: '互联网深度研究', icon: Globe }
                  ].map((opt) => {
                    const Icon = opt.icon;
                    const active = searchMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setSearchMode(opt.id)}
                        className={`relative flex items-center gap-1 rounded-full px-3 py-1 font-medium transition-colors ${
                          active ? 'text-white' : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="composerModePill"
                            transition={WEIGHTY_SPRING}
                            className="active-pill-bg absolute inset-0 rounded-full"
                          />
                        )}
                        <Icon className="relative z-10 h-3 w-3" />
                        <span className="relative z-10">{opt.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-3">
                  {onChangeTeacher && (
                    <label className="flex items-center gap-1">
                      <GraduationCap className="h-3.5 w-3.5 accent-text" />
                      <select
                        value={activeTeacherId}
                        onChange={(e) => onChangeTeacher(e.target.value)}
                        className="bg-transparent text-xs outline-none"
                        title="切换 AI 教师身份卡"
                      >
                        {getAllTeachers(settings.customTeachers).map((t) => (
                          <option key={t.id} value={t.id} className="bg-slate-900 text-white">
                            {t.isCustom ? `★ ${t.name}` : t.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
              </div>
            </div>
          </form>

          {/* Gentle Batch Import Notice */}
          {platform.isDesktop && (
            <div className="mt-2.5 text-center text-[11px] text-amber-600/90 dark:text-amber-300/85">
              提示：导入书本时建议按课程少量分批添加，不要一次性提交大量资料，可能会导致崩溃。
            </div>
          )}

          {/* DeepTutor 5 Horizontal Mode Shortcut Pills */}
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <button
              type="button"
              onClick={() => {
                if (notebooks[0]) onOpenNotebook(notebooks[0]);
                else setCreating(true);
              }}
              className="tactile-pill flex items-center gap-1.5 rounded-full px-3.5 py-1.5 hover:bg-indigo-500/10"
            >
              <Lightbulb className="h-3.5 w-3.5 text-amber-500" />
              讲解
            </button>
            <button
              type="button"
              onClick={() => {
                if (notebooks[0]) onOpenNotebook(notebooks[0]);
                else setCreating(true);
              }}
              className="tactile-pill flex items-center gap-1.5 rounded-full px-3.5 py-1.5 hover:bg-indigo-500/10"
            >
              <Calculator className="h-3.5 w-3.5 text-blue-500" />
              解题
            </button>
            <button
              type="button"
              onClick={() => onNavigateModule?.('mastery')}
              className="tactile-pill flex items-center gap-1.5 rounded-full px-3.5 py-1.5 hover:bg-indigo-500/10"
            >
              <Repeat className="h-3.5 w-3.5 text-violet-500" />
              课程精通
            </button>
            <button
              type="button"
              onClick={() => onNavigateModule?.('planner')}
              className="tactile-pill flex items-center gap-1.5 rounded-full px-3.5 py-1.5 hover:bg-indigo-500/10"
            >
              <MapIcon className="h-3.5 w-3.5 text-emerald-500" />
              任务规划
            </button>
            <button
              type="button"
              onClick={() => {
                setSearchMode('web_deep');
                if (query.trim()) handleRunSearch(undefined, query, 'web_deep');
              }}
              className="tactile-pill flex items-center gap-1.5 rounded-full px-3.5 py-1.5 hover:bg-indigo-500/10"
            >
              <Search className="h-3.5 w-3.5 text-pink-500" />
              深度研究
            </button>
          </div>

          {/* DeepTutor Rotating "为你推荐" Line */}
          <div className="mt-4 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span className="opacity-80">为你推荐</span>
            <button
              type="button"
              onClick={() => setQuery(RECOMMENDED_PROMPTS[recIdx])}
              className="accent-text font-serif transition-opacity hover:underline"
            >
              {RECOMMENDED_PROMPTS[recIdx]}
            </button>
            <button
              type="button"
              onClick={() => setRecIdx((i) => (i + 1) % RECOMMENDED_PROMPTS.length)}
              className="rounded-full p-1 hover:bg-indigo-500/10"
              title="换一个推荐问题"
            >
              <RefreshCw className="h-3 w-3" />
            </button>
          </div>
        </motion.section>

        <AnimatePresence>
          {importToast && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className="glass-panel mx-auto mb-6 flex max-w-3xl items-center justify-between rounded-2xl px-4 py-3 text-xs text-indigo-900 dark:text-indigo-200"
            >
              <span>{importToast}</span>
              <button
                type="button"
                onClick={() => setImportToast(null)}
                className="rounded-full p-1 hover:bg-indigo-500/10"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Open Notebook Clean Shelf Section */}
        <section className="pb-10 pt-2">
          <div className="mb-4 flex items-center justify-between px-1">
            <h2 className="accent-text font-serif text-base font-semibold">
              我的笔记本库
              <span className="ml-2 font-sans text-xs font-normal text-slate-500">
                {notebooks.length}
              </span>
            </h2>
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="tactile-pill flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium text-slate-600 hover:bg-indigo-500/10 dark:text-slate-300"
            >
              <Plus className="h-3.5 w-3.5" />
              新建
            </button>
          </div>

          {notebooks.length === 0 ? (
            <div className="glass-panel rounded-[26px] p-10 text-center">
              <p className="font-serif text-sm font-medium">还没有本地笔记本</p>
              <p className="mx-auto mt-1.5 max-w-md text-xs text-slate-500 dark:text-slate-400">
                点击输入框下方的「导入文件夹」或「导入书库」即可将本地学习资料零拷贝建库。
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 tablet:grid-cols-2 desktop:grid-cols-3">
              {notebooks.map((nb, idx) => (
                <motion.div
                  key={nb.id}
                  initial={{ opacity: 0, y: 16, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{
                    duration: 0.52,
                    delay: Math.min(idx * 0.045, 0.3),
                    ease: GLIDE_EASE
                  }}
                  className="glass-card tactile-card group relative flex flex-col justify-between overflow-hidden rounded-[22px] p-5"
                >
                  <div
                    className={`absolute inset-y-4 left-0 w-1 rounded-r-full bg-gradient-to-b ${
                      COVER_PALETTES[idx % COVER_PALETTES.length]
                    }`}
                  />

                  <button
                    type="button"
                    onClick={() => onOpenNotebook(nb)}
                    className="relative pl-2.5 text-left"
                  >
                    <div className="accent-text pr-7 font-serif text-[16px] font-semibold leading-snug line-clamp-1">
                      {nb.title}
                    </div>
                    <p className="mt-1.5 min-h-[2.2rem] text-xs leading-relaxed text-slate-500 dark:text-slate-400 line-clamp-2">
                      {nb.description || '本地知识库笔记本'}
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={async (e) => {
                      e.stopPropagation();
                      if (
                        confirm(`确定删除笔记本「${nb.title}」吗？（不会删除硬盘上的原 PDF 文件）`)
                      ) {
                        await platform.deleteNotebook(nb.id);
                        await onRefresh();
                      }
                    }}
                    className="absolute right-3.5 top-3.5 rounded-full p-1.5 text-slate-400 opacity-0 transition-opacity hover:bg-rose-500/10 hover:text-rose-500 group-hover:opacity-100"
                    title="删除笔记本"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>

                  <div className="relative mt-4 flex items-center justify-between border-t border-slate-200/50 pl-2.5 pt-3 text-[11px] text-slate-500 dark:border-white/[0.08] dark:text-slate-400">
                    <div className="flex items-center gap-3">
                      <span className="flex items-center gap-1">
                        <BookOpen className="h-3.5 w-3.5 text-blue-500" />
                        {nb.sourceCount ?? 0} 资料
                      </span>
                      <span className="flex items-center gap-1">
                        <StickyNote className="h-3.5 w-3.5 text-violet-500" />
                        {nb.noteCount ?? 0} 笔记
                      </span>
                    </div>
                    <span>{new Date(nb.updatedAt).toLocaleDateString('zh-CN')}</span>
                  </div>
                </motion.div>
              ))}
            </div>
          )}
        </section>
      </main>

      {/* Create Notebook Modal */}
      <AnimatePresence>
        {creating && (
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
              onSubmit={handleCreate}
              className="glass-panel w-full max-w-md rounded-[28px] p-6 shadow-2xl"
            >
              <div className="flex items-center gap-2">
                <AppLogo className="h-6 w-6" />
                <h3 className="font-serif text-lg font-semibold">新建本地笔记本</h3>
              </div>
              <div className="mt-4 space-y-3.5 text-xs">
                <div>
                  <label className="mb-1.5 block font-medium text-slate-600 dark:text-slate-300">
                    笔记本名称
                  </label>
                  <input
                    autoFocus
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="例如：量子力学专题 / 深度学习论文"
                    className="w-full rounded-2xl border border-slate-300/80 bg-white/50 px-3.5 py-2.5 outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block font-medium text-slate-600 dark:text-slate-300">
                    简介（可选）
                  </label>
                  <input
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                    placeholder="关联教材、网课或研究方向..."
                    className="w-full rounded-2xl border border-slate-300/80 bg-white/50 px-3.5 py-2.5 outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
                  />
                </div>
              </div>
              <div className="mt-5 flex justify-end gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setCreating(false)}
                  className="rounded-full border border-slate-300/80 px-4 py-2 hover:bg-slate-500/10 dark:border-white/15"
                >
                  取消
                </button>
                <button type="submit" className="gemini-btn rounded-full px-5 py-2 font-medium">
                  创建笔记本
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Dual Search & Internet AI Deep Research Results Sheet */}
      <AnimatePresence>
        {showSearchSheet && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 p-2.5 backdrop-blur-sm tablet:items-center tablet:p-4"
          >
            <motion.div
              initial={MODAL_BLOOM.initial}
              animate={MODAL_BLOOM.animate}
              exit={MODAL_BLOOM.exit}
              transition={MODAL_BLOOM.transition}
              className="glass-panel flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-[28px] shadow-2xl"
            >
              <form
                onSubmit={handleRunSearch}
                className="flex flex-wrap items-center gap-2 border-b border-slate-200/60 px-4 py-3 dark:border-white/10"
              >
                <div className="recessed-well flex items-center rounded-full p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setSearchMode('local')}
                    className={`rounded-full px-3 py-1 transition-all ${
                      searchMode === 'local'
                        ? 'gemini-btn font-medium'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    本地资料
                  </button>
                  <button
                    type="button"
                    onClick={() => setSearchMode('web_deep')}
                    className={`rounded-full px-3 py-1 transition-all ${
                      searchMode === 'web_deep'
                        ? 'gemini-btn font-medium'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    互联网深度研究
                  </button>
                </div>

                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="min-w-[160px] flex-1 bg-transparent px-2 text-sm outline-none"
                  placeholder="输入关键词..."
                />

                <button
                  type="submit"
                  className="gemini-btn rounded-full px-4 py-1.5 text-xs font-medium"
                >
                  检索
                </button>
                <button
                  type="button"
                  onClick={() => setShowSearchSheet(false)}
                  className="rounded-full p-1.5 text-slate-400 hover:bg-slate-500/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </form>

              <div className="flex-1 space-y-4 overflow-y-auto p-4">
                {searching && (
                  <div className="flex flex-col items-center justify-center py-12 text-xs text-slate-500">
                    <Loader2 className="mb-2 h-5 w-5 animate-spin text-indigo-500" />
                    {searchMode === 'local'
                      ? '正在检索本地全部书库...'
                      : '正在实时检索 arXiv、OpenAlex、维基百科与名校公开课...'}
                  </div>
                )}

                {!searching && searchMode === 'local' && (
                  <div className="space-y-2.5">
                    {localHits.length === 0 ? (
                      <div className="py-10 text-center text-xs text-slate-500">
                        本地书库未匹配到相关内容，可切换至「互联网深度研究」检索外部学术与网课。
                      </div>
                    ) : (
                      localHits.map((hit) => (
                        <button
                          key={hit.chunk.id}
                          type="button"
                          onClick={() => {
                            const nb = notebooks.find((n) => n.id === hit.notebookId);
                            if (nb) {
                              setShowSearchSheet(false);
                              onOpenNotebook(
                                nb,
                                hit.chunk.sourceId,
                                hit.chunk.pageNumber,
                                hit.chunk.timestampSec
                              );
                            }
                          }}
                          className="glass-card tactile-card w-full rounded-2xl p-3.5 text-left"
                        >
                          <div className="accent-text flex items-center justify-between text-xs font-semibold">
                            <span>
                              {hit.notebookTitle} / {hit.sourceTitle}
                            </span>
                            <span>
                              {hit.chunk.pageNumber
                                ? `第 ${hit.chunk.pageNumber} 页`
                                : hit.chunk.timestampSec !== undefined
                                  ? formatSeconds(hit.chunk.timestampSec)
                                  : ''}
                            </span>
                          </div>
                          <p className="mt-1.5 font-serif text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                            {hit.snippet}
                          </p>
                        </button>
                      ))
                    )}
                  </div>
                )}

                {!searching && searchMode === 'web_deep' && (
                  <div className="space-y-4">
                    <div className="glass-card flex flex-wrap items-center justify-between gap-2.5 rounded-2xl p-3.5">
                      <div className="flex items-center gap-2 text-xs">
                        <Sparkles className="h-4 w-4 text-violet-500" />
                        <span className="font-medium">
                          已聚合 {academicItems.length} 篇学术/百科 · {courseItems.length} 个精选网课源
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {notebooks.length > 0 && (
                          <select
                            value={targetNotebookId}
                            onChange={(e) => setTargetNotebookId(e.target.value)}
                            className="max-w-[160px] rounded-full border border-slate-300/70 bg-white/70 px-3 py-1 text-[11px] outline-none dark:border-white/15 dark:bg-slate-900/70"
                          >
                            {notebooks.map((n) => (
                              <option key={n.id} value={n.id}>
                                归档至：{n.title}
                              </option>
                            ))}
                          </select>
                        )}
                        <button
                          type="button"
                          disabled={synthesizing || webItems.length === 0}
                          onClick={handleSynthesizeWebResearch}
                          className="gemini-btn flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-medium disabled:opacity-50"
                        >
                          {synthesizing ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <GeminiSparkle className="h-3.5 w-3.5" />
                          )}
                          AI 生成深度研究报告
                        </button>
                      </div>
                    </div>

                    {synthesisError && (
                      <div className="rounded-2xl border border-rose-300/60 bg-rose-50/80 p-3 text-xs text-rose-700 dark:border-rose-800/50 dark:bg-rose-950/30 dark:text-rose-300">
                        {synthesisError}
                      </div>
                    )}

                    {synthesisReport && (
                      <div className="glass-card rounded-2xl border-indigo-400/50 p-4">
                        <div className="accent-text mb-2 flex items-center gap-1.5 text-xs font-semibold">
                          <GeminiSparkle className="h-3.5 w-3.5" />
                          互联网 AI 深度研究综合简报
                        </div>
                        <MarkdownView content={synthesisReport} />
                      </div>
                    )}

                    {academicItems.length > 0 && (
                      <div className="space-y-2">
                        <h4 className="px-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
                          学术论文与百科（arXiv · OpenAlex · Wikipedia）
                        </h4>
                        {academicItems.map((item) => (
                          <div key={item.id} className="glass-card rounded-2xl p-3.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <span className="inline-block rounded-full bg-indigo-500/12 px-2 py-0.5 text-[10.5px] font-medium text-indigo-700 dark:text-indigo-300">
                                  {item.sourceName}
                                  {item.year ? ` · ${item.year}` : ''}
                                </span>
                                <div className="mt-1 font-serif text-sm font-semibold">
                                  {item.title}
                                </div>
                                {item.authors && (
                                  <div className="mt-0.5 text-[11px] text-slate-500">
                                    {item.authors}
                                  </div>
                                )}
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => platform.openPathInExplorer(item.pdfUrl || item.url)}
                                  className="flex items-center gap-1 rounded-full border border-slate-300/70 px-2.5 py-1 text-[11px] hover:bg-indigo-500/10 dark:border-white/15"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                  {item.pdfUrl ? 'PDF' : '打开'}
                                </button>
                                <button
                                  type="button"
                                  disabled={Boolean(importedIds[item.id])}
                                  onClick={() => handleImportWebItem(item)}
                                  className="gemini-btn flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] disabled:opacity-60"
                                >
                                  {importedIds[item.id] ? (
                                    <>
                                      <Check className="h-3 w-3" />
                                      已导入
                                    </>
                                  ) : (
                                    <>
                                      <Plus className="h-3 w-3" />
                                      导入
                                    </>
                                  )}
                                </button>
                              </div>
                            </div>
                            {item.snippet && (
                              <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                                {item.snippet}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {courseItems.length > 0 && (
                      <div className="space-y-2">
                        <h4 className="px-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
                          精选网课与开源教材直达（MIT OCW · Bilibili · YouTube · MOOC · LibreTexts）
                        </h4>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {courseItems.map((item) => (
                            <div
                              key={item.id}
                              className="glass-card flex flex-col justify-between rounded-2xl p-3"
                            >
                              <div>
                                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-violet-600 dark:text-violet-300">
                                  <GraduationCap className="h-3.5 w-3.5" />
                                  {item.sourceName}
                                </div>
                                <div className="mt-1 text-xs font-medium line-clamp-1">
                                  {item.title}
                                </div>
                                <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                                  {item.snippet}
                                </p>
                              </div>
                              <div className="mt-2.5 flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => platform.openPathInExplorer(item.url)}
                                  className="flex items-center gap-1 rounded-full border border-slate-300/70 px-2.5 py-1 text-[11px] hover:bg-indigo-500/10 dark:border-white/15"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                  前往课程
                                </button>
                                <button
                                  type="button"
                                  disabled={Boolean(importedIds[item.id])}
                                  onClick={() => handleImportWebItem(item)}
                                  className="gemini-btn flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] disabled:opacity-60"
                                >
                                  {importedIds[item.id] ? '已收藏' : '+ 收藏'}
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
