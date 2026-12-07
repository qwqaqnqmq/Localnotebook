import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  BookOpen,
  BookOpenText,
  BrainCircuit,
  CalendarCheck2,
  ChevronsLeft,
  ChevronsRight,
  Compass,
  FileCode2,
  GraduationCap,
  Library,
  Moon,
  Palette,
  Plus,
  Settings2,
  Smartphone,
  Sun
} from 'lucide-react';
import {
  AccentColor,
  AgentConfig,
  AppSettings,
  FontStyle,
  Notebook,
  TeacherProfile,
  UIStyle
} from './core/types';
import {
  GLIDE_EASE,
  MODULE_SLIDE_TRANSITION,
  SILK_EASE,
  WEIGHTY_SPRING,
  WORKSPACE_ZOOM_TRANSITION
} from './core/motion';
import { AppLogo } from './components/AppLogo';
import { AuroraBackground } from './components/AuroraBackground';
import { CourseMasteryWorkspace } from './components/CourseMasteryWorkspace';
import { Dashboard } from './components/Dashboard';
import { MasteryView } from './components/MasteryView';
import { MdNotesView } from './components/MdNotesView';
import { PlannerView } from './components/PlannerView';
import { SettingsModal } from './components/SettingsModal';
import { SplashIntro } from './components/SplashIntro';
import { TeachersAgentsView } from './components/TeachersAgentsView';
import { UserGuideView } from './components/UserGuideView';
import { Workspace } from './components/Workspace';
import { platform } from './platform';

type AppModule = 'home' | 'planner' | 'mastery' | 'md_notes' | 'agents' | 'guide';

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode; onReset: () => void },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode; onReset: () => void }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="flex h-full w-full items-center justify-center p-6">
          <div className="glass-panel max-w-md space-y-3 rounded-[26px] p-6 text-center">
            <h2 className="font-serif text-lg font-semibold">页面切换时遇到异常</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {this.state.error.message}
            </p>
            <button
              type="button"
              onClick={() => {
                this.setState({ error: null });
                this.props.onReset();
              }}
              className="gemini-btn rounded-full px-5 py-2 text-xs font-medium"
            >
              安全返回主页
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function App() {
  const [notebooks, setNotebooks] = useState<Notebook[]>([]);
  const [activeModule, setActiveModule] = useState<AppModule>('home');
  const [activeNotebook, setActiveNotebook] = useState<Notebook | null>(null);
  const [masteryNotebook, setMasteryNotebook] = useState<Notebook | null>(null);
  const [activeTeacherId, setActiveTeacherId] = useState<string>('landau');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [initialJump, setInitialJump] = useState<{
    sourceId?: string;
    page?: number;
    timestampSec?: number;
  }>();
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [settingsTab, setSettingsTab] = useState<'ai' | 'sync' | null>(null);
  const [showSplash, setShowSplash] = useState(true);

  const loadData = useCallback(async () => {
    const [nbs, st] = await Promise.all([platform.listNotebooks(), platform.getSettings()]);
    setNotebooks(nbs);
    setSettings(st);
    if (st.activeTeacherId) {
      setActiveTeacherId(st.activeTeacherId);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!settings) return;
    const isDark =
      settings.theme === 'dark' ||
      (settings.theme === 'system' &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.classList.toggle('dark', isDark);
    document.documentElement.classList.toggle(
      'style-minimal',
      (settings.uiStyle || 'minimal') === 'minimal'
    );
    document.documentElement.classList.toggle('style-claude', settings.uiStyle === 'claude');
    document.documentElement.classList.toggle('font-standard', settings.fontStyle === 'standard');
    document.documentElement.setAttribute('data-accent', settings.accentColor || 'purple');
    platform.setTitleBarTheme(isDark).catch(() => {});
  }, [settings?.theme, settings?.uiStyle, settings?.fontStyle, settings?.accentColor]);

  const handleToggleTheme = async () => {
    if (!settings) return;
    const nextTheme = settings.theme === 'dark' ? 'light' : 'dark';
    const saved = await platform.saveSettings({ ...settings, theme: nextTheme });
    setSettings(saved);
  };

  const handleToggleUiStyle = async () => {
    if (!settings) return;
    const order: UIStyle[] = ['gemini', 'claude', 'minimal'];
    const cur = settings.uiStyle || 'minimal';
    const nextStyle = order[(order.indexOf(cur) + 1) % order.length];
    const saved = await platform.saveSettings({ ...settings, uiStyle: nextStyle });
    setSettings(saved);
  };

  const handleToggleFontStyle = async () => {
    if (!settings) return;
    const nextFont: FontStyle = settings.fontStyle === 'standard' ? 'claude' : 'standard';
    const saved = await platform.saveSettings({ ...settings, fontStyle: nextFont });
    setSettings(saved);
  };

  const handleChangeAccent = async (color: AccentColor) => {
    if (!settings) return;
    const saved = await platform.saveSettings({ ...settings, accentColor: color });
    setSettings(saved);
  };

  const handleChangeTeacher = async (teacherId: string) => {
    setActiveTeacherId(teacherId);
    if (!settings) return;
    const saved = await platform.saveSettings({ ...settings, activeTeacherId: teacherId });
    setSettings(saved);
  };

  const handleSaveTeacher = async (teacher: TeacherProfile, activateAfterSave = true) => {
    if (!settings) return;
    const existing = settings.customTeachers || [];
    const idx = existing.findIndex((t) => t.id === teacher.id);
    const nextCustom =
      idx >= 0
        ? existing.map((t) => (t.id === teacher.id ? teacher : t))
        : [...existing, teacher];
    const nextActiveId = activateAfterSave ? teacher.id : activeTeacherId;
    if (activateAfterSave) setActiveTeacherId(teacher.id);
    const saved = await platform.saveSettings({
      ...settings,
      customTeachers: nextCustom,
      activeTeacherId: nextActiveId
    });
    setSettings(saved);
  };

  const handleDeleteTeacher = async (teacherId: string) => {
    if (!settings) return;
    const nextCustom = (settings.customTeachers || []).filter((t) => t.id !== teacherId);
    const nextActiveId = activeTeacherId === teacherId ? 'landau' : activeTeacherId;
    if (activeTeacherId === teacherId) setActiveTeacherId('landau');
    const saved = await platform.saveSettings({
      ...settings,
      customTeachers: nextCustom,
      activeTeacherId: nextActiveId
    });
    setSettings(saved);
  };

  const handleSaveAgentConfigs = async (agentConfigs: AgentConfig[]) => {
    if (!settings) return;
    const saved = await platform.saveSettings({ ...settings, agentConfigs });
    setSettings(saved);
  };

  const handleQuickCreateNotebook = async () => {
    const now = Date.now();
    const nb = await platform.upsertNotebook({
      id: crypto.randomUUID(),
      title: `新研究笔记本 ${notebooks.length + 1}`,
      description: '本地知识库笔记与资料空间',
      createdAt: now,
      updatedAt: now
    });
    await loadData();
    setActiveNotebook(nb);
  };

  if (!settings) {
    return (
      <div className="relative flex h-full items-center justify-center text-sm text-slate-500">
        <AuroraBackground />
        <div className="glass-panel flex items-center gap-2.5 rounded-full px-5 py-2.5">
          <AppLogo className="h-6 w-6" />
          <span className="font-serif">正在加载 LocalNotebook...</span>
        </div>
      </div>
    );
  }

  const navItems: Array<{
    id: AppModule;
    label: string;
    shortLabel: string;
    icon: React.FC<{ className?: string }>;
  }> = [
    { id: 'home', label: '主页', shortLabel: '主页', icon: Compass },
    { id: 'planner', label: '任务看板', shortLabel: '任务', icon: CalendarCheck2 },
    { id: 'mastery', label: '课程精通', shortLabel: '精通', icon: BrainCircuit },
    { id: 'md_notes', label: 'MD 笔记', shortLabel: '笔记', icon: FileCode2 },
    { id: 'agents', label: '教师与 Agent', shortLabel: '导师', icon: GraduationCap },
    { id: 'guide', label: '使用指南', shortLabel: '指南', icon: BookOpenText }
  ];

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden text-slate-900 dark:text-slate-100">
      <AuroraBackground uiStyle={settings.uiStyle} />

      {/* Seamless Frameless Desktop Drag Bar (Replaces ugly white File/Edit menu bar) */}
      {platform.isDesktop && (
        <div className="app-drag-region flex h-[34px] shrink-0 items-center justify-between px-3.5 text-[11.5px] text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-2">
            <AppLogo className="h-4 w-4" />
            <span className="font-serif font-medium tracking-tight opacity-85">
              LocalNotebook
            </span>
          </div>
          {/* Right ~140px reserved transparently for native Windows minimize/maximize/close overlay */}
          <div className="w-36" />
        </div>
      )}

      <div className="relative flex flex-1 min-h-0 w-full overflow-hidden">
      <AnimatePresence>
        {showSplash && <SplashIntro onDone={() => setShowSplash(false)} />}
      </AnimatePresence>

      <AppErrorBoundary
        onReset={() => {
          setActiveNotebook(null);
          setMasteryNotebook(null);
          setInitialJump(undefined);
          setActiveModule('home');
          loadData();
        }}
      >
        {masteryNotebook ? (
          <motion.div
            key={`mastery-${masteryNotebook.id}`}
            initial={{ opacity: 0, scale: 0.98, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.36, ease: SILK_EASE }}
            className="h-full w-full"
          >
            <CourseMasteryWorkspace
              notebook={masteryNotebook}
              settings={settings}
              activeTeacherId={activeTeacherId}
              onChangeTeacher={handleChangeTeacher}
              onSaveTeacher={handleSaveTeacher}
              onDeleteTeacher={handleDeleteTeacher}
              onBack={() => {
                setMasteryNotebook(null);
                setActiveModule('mastery');
                setTimeout(() => loadData(), 60);
              }}
              onOpenRegularWorkspace={(sourceId, page) => {
                const targetNb = masteryNotebook;
                setMasteryNotebook(null);
                setInitialJump(sourceId ? { sourceId, page } : undefined);
                setActiveNotebook(targetNb);
              }}
              onToggleTheme={handleToggleTheme}
              onToggleUiStyle={handleToggleUiStyle}
              onOpenSettings={() => setSettingsTab('ai')}
              onUpdateActiveProvider={async (providerId) => {
                const updated = await platform.saveSettings({
                  ...settings,
                  activeProviderId: providerId
                });
                setSettings(updated);
              }}
            />
          </motion.div>
        ) : activeNotebook ? (
          <motion.div
            key={`ws-${activeNotebook.id}`}
            initial={{ opacity: 0, scale: 0.98, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.36, ease: SILK_EASE }}
            className="h-full w-full"
          >
            <Workspace
              notebook={activeNotebook}
              settings={settings}
              activeTeacherId={activeTeacherId}
              onChangeTeacher={handleChangeTeacher}
              onSaveTeacher={handleSaveTeacher}
              onDeleteTeacher={handleDeleteTeacher}
              initialJump={initialJump}
              onBack={() => {
                setActiveNotebook(null);
                setInitialJump(undefined);
                setTimeout(() => loadData(), 60);
              }}
              onOpenCourseMastery={() => {
                const targetNb = activeNotebook;
                setActiveNotebook(null);
                setInitialJump(undefined);
                setMasteryNotebook(targetNb);
              }}
              onNotebookUpdated={(nb) => {
                setActiveNotebook(nb);
                loadData();
              }}
              onToggleTheme={handleToggleTheme}
              onToggleUiStyle={handleToggleUiStyle}
              onOpenSettings={() => setSettingsTab('ai')}
              onUpdateActiveProvider={async (providerId) => {
                const updated = await platform.saveSettings({
                  ...settings,
                  activeProviderId: providerId
                });
                setSettings(updated);
              }}
            />
          </motion.div>
        ) : (
          <motion.div
            key="shell"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.34, ease: SILK_EASE }}
            className="flex h-full w-full flex-col tablet:flex-row"
          >
            {/* Open DeepTutor-inspired Collapsible Sidebar (Desktop & Tablet) */}
            <motion.aside
              animate={{ width: sidebarCollapsed ? 72 : 244 }}
              transition={WEIGHTY_SPRING}
              className="safe-pt safe-pb hidden tablet:flex shrink-0 flex-col py-2.5 pl-2.5"
            >
              <div className="glass-panel flex h-full w-full flex-col overflow-hidden rounded-[26px]">
                {/* Sidebar Top Brand + Collapse */}
                <div className="flex items-center justify-between px-3.5 py-3">
                  <button
                    type="button"
                    onClick={() => setActiveModule('home')}
                    className="flex min-w-0 items-center gap-2.5 text-left"
                  >
                    <AppLogo className="h-7 w-7 shrink-0" />
                    {!sidebarCollapsed && (
                      <span className="truncate font-serif text-[15px] font-semibold tracking-tight">
                        欢迎学习
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSidebarCollapsed((c) => !c)}
                    className="rounded-full p-1.5 text-slate-400 transition-colors hover:bg-indigo-500/10 hover:text-indigo-500"
                    title={sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'}
                  >
                    {sidebarCollapsed ? (
                      <ChevronsRight className="h-4 w-4" />
                    ) : (
                      <ChevronsLeft className="h-4 w-4" />
                    )}
                  </button>
                </div>

                {/* Workbench Navigation */}
                <div className="px-2.5">
                  {!sidebarCollapsed && (
                    <div className="mb-1.5 px-2.5 text-[11px] font-medium text-slate-400">
                      学习
                    </div>
                  )}
                  <nav className="space-y-1">
                    {navItems.map((item) => {
                      const Icon = item.icon;
                      const active = activeModule === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setActiveModule(item.id)}
                          title={item.label}
                          className={`tactile-pill relative flex w-full items-center gap-2.5 rounded-2xl px-3 py-2 text-xs font-medium transition-colors ${
                            sidebarCollapsed ? 'justify-center px-0' : ''
                          } ${
                            active
                              ? 'text-white'
                              : 'text-slate-600 hover:bg-indigo-500/10 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                          }`}
                        >
                          {active && (
                            <motion.span
                              layoutId="sidebarNavPill"
                              transition={WEIGHTY_SPRING}
                              className="active-pill-bg absolute inset-0 rounded-2xl"
                            />
                          )}
                          <Icon className="relative z-10 h-4 w-4 shrink-0" />
                          {!sidebarCollapsed && (
                            <span className="relative z-10 truncate">{item.label}</span>
                          )}
                        </button>
                      );
                    })}
                  </nav>
                </div>

                {/* Recent Notebooks List (DeepTutor-style history list) */}
                {!sidebarCollapsed && (
                  <div className="mt-4 flex flex-1 min-h-0 flex-col border-t border-slate-200/50 px-2.5 pt-3 dark:border-white/[0.08]">
                    <div className="mb-2 flex items-center justify-between px-2.5 text-[11px] font-medium text-slate-400">
                      <span className="flex items-center gap-1.5">
                        <Library className="h-3 w-3" />
                        笔记本 ({notebooks.length})
                      </span>
                    </div>
                    <div className="flex-1 space-y-0.5 overflow-y-auto pr-0.5">
                      {notebooks.length === 0 ? (
                        <div className="px-2.5 py-4 text-[11px] text-slate-400">暂无笔记本</div>
                      ) : (
                        notebooks.slice(0, 18).map((nb) => (
                          <button
                            key={nb.id}
                            type="button"
                            onClick={() => setActiveNotebook(nb)}
                            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-slate-600 transition-colors hover:bg-indigo-500/10 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                          >
                            <BookOpen className="h-3.5 w-3.5 shrink-0 opacity-65" />
                            <span className="truncate font-serif">{nb.title}</span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {/* Bottom Actions: Pinned New Notebook Pill + Utility Icons */}
                <div className="mt-auto border-t border-slate-200/50 p-2.5 space-y-2 dark:border-white/[0.08]">
                  <button
                    type="button"
                    onClick={handleQuickCreateNotebook}
                    title="新建笔记本"
                    className={`glass-card tactile-pill flex w-full items-center justify-center gap-1.5 rounded-full py-2 text-xs font-medium ${
                      sidebarCollapsed ? 'px-0' : 'px-3'
                    }`}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {!sidebarCollapsed && <span>新建笔记本</span>}
                  </button>

                  <div
                    className={`flex items-center ${
                      sidebarCollapsed ? 'flex-col gap-1' : 'justify-around'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={handleToggleUiStyle}
                      className="rounded-full p-2 text-slate-500 hover:bg-indigo-500/10 hover:text-indigo-500 dark:text-slate-400"
                      title={`切换视觉风格（当前：${
                        settings.uiStyle === 'claude'
                          ? 'Claude 暖纸'
                          : settings.uiStyle === 'minimal'
                            ? '极简专注'
                            : 'Gemini 流光'
                      }）`}
                    >
                      <Palette className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleTheme}
                      className="rounded-full p-2 text-slate-500 hover:bg-indigo-500/10 hover:text-indigo-500 dark:text-slate-400"
                      title="切换深浅模式"
                    >
                      {settings.theme === 'dark' ? (
                        <Sun className="h-3.5 w-3.5" />
                      ) : (
                        <Moon className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSettingsTab('sync')}
                      className="rounded-full p-2 text-slate-500 hover:bg-indigo-500/10 hover:text-indigo-500 dark:text-slate-400"
                      title="手机同步"
                    >
                      <Smartphone className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setSettingsTab('ai')}
                      className="rounded-full p-2 text-slate-500 hover:bg-indigo-500/10 hover:text-indigo-500 dark:text-slate-400"
                      title="模型与主题设置"
                    >
                      <Settings2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </motion.aside>

            {/* Module Canvas */}
            <div className="flex-1 min-w-0 min-h-0 overflow-hidden">
              <AnimatePresence mode="wait">
                <motion.div
                  key={activeModule}
                  initial={MODULE_SLIDE_TRANSITION.initial}
                  animate={MODULE_SLIDE_TRANSITION.animate}
                  exit={MODULE_SLIDE_TRANSITION.exit}
                  transition={MODULE_SLIDE_TRANSITION.transition}
                  className="h-full w-full overflow-y-auto"
                >
                  {activeModule === 'home' && (
                    <Dashboard
                      notebooks={notebooks}
                      settings={settings}
                      activeTeacherId={activeTeacherId}
                      onChangeTeacher={handleChangeTeacher}
                      onToggleTheme={handleToggleTheme}
                      onToggleUiStyle={handleToggleUiStyle}
                      onToggleFontStyle={handleToggleFontStyle}
                      onChangeAccent={handleChangeAccent}
                      onOpenNotebook={(nb, sourceId, page, timestampSec) => {
                        setInitialJump(sourceId ? { sourceId, page, timestampSec } : undefined);
                        setActiveNotebook(nb);
                      }}
                      onNavigateModule={(mod) => setActiveModule(mod)}
                      onRefresh={loadData}
                      onOpenSettings={(tab = 'ai') => setSettingsTab(tab)}
                    />
                  )}
                  {activeModule === 'planner' && (
                    <PlannerView
                      notebooks={notebooks}
                      settings={settings}
                      onOpenNotebook={(nb) => setActiveNotebook(nb)}
                    />
                  )}
                  {activeModule === 'mastery' && (
                    <MasteryView
                      notebooks={notebooks}
                      settings={settings}
                      activeTeacherId={activeTeacherId}
                      onOpenCourseMastery={(nb) => setMasteryNotebook(nb)}
                      onOpenRegularWorkspace={(nb) => setActiveNotebook(nb)}
                      onCourseCreatedAndOpen={async (nb) => {
                        await loadData();
                        setMasteryNotebook(nb);
                      }}
                    />
                  )}
                  {activeModule === 'md_notes' && (
                    <MdNotesView
                      notebooks={notebooks}
                      onOpenNotebook={(nb) => setActiveNotebook(nb)}
                    />
                  )}
                  {activeModule === 'agents' && (
                    <TeachersAgentsView
                      activeTeacherId={activeTeacherId}
                      customTeachers={settings.customTeachers}
                      agentConfigs={settings.agentConfigs}
                      onSelectTeacher={handleChangeTeacher}
                      onSaveTeacher={handleSaveTeacher}
                      onDeleteTeacher={handleDeleteTeacher}
                      onSaveAgentConfigs={handleSaveAgentConfigs}
                      notebooks={notebooks}
                    />
                  )}
                  {activeModule === 'guide' && (
                    <div className="mx-auto w-full max-w-6xl px-4 py-6 tablet:px-8">
                      <div className="mb-5">
                        <div className="flex items-center gap-2">
                          <BookOpenText className="h-5 w-5 text-emerald-500" />
                          <h1 className="font-serif text-xl font-bold tracking-tight">
                            LocalNotebook 功能使用指南
                          </h1>
                        </div>
                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                          详细讲解锁章静态缓存、Agent 自主翻书、实测 Token 与缓存命中率、长期记忆、高效公式转 MD、MD 笔记库与全部学习功能。
                        </p>
                      </div>
                      <UserGuideView />
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>
            </div>

            {/* Phone Floating Bottom Dock (strictly single-line, zero overlap on 360px+ Android) */}
            <nav className="safe-pb flex tablet:hidden shrink-0 px-2 pt-1.5">
              <div className="glass-panel recessed-well grid w-full grid-cols-6 gap-0.5 rounded-full p-1 text-[10px]">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeModule === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveModule(item.id)}
                      className={`tactile-pill relative flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-full px-0.5 py-1.5 font-medium transition-colors ${
                        active ? 'text-white' : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="phoneDockPill"
                          transition={WEIGHTY_SPRING}
                          className="active-pill-bg absolute inset-0 rounded-full"
                        />
                      )}
                      <Icon className="relative z-10 h-3.5 w-3.5 shrink-0" />
                      <span className="relative z-10 truncate whitespace-nowrap leading-tight">
                        {item.shortLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
            </nav>
          </motion.div>
        )}
      </AppErrorBoundary>

      {settingsTab && (
        <SettingsModal
          settings={settings}
          initialTab={settingsTab}
          onClose={() => setSettingsTab(null)}
          onSave={async (next) => {
            const saved = await platform.saveSettings(next);
            setSettings(saved);
          }}
          onSyncedFromDesktop={loadData}
        />
      )}
      </div>
    </div>
  );
}

export default App;
