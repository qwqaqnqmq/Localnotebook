import React, { useEffect, useMemo, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  CheckCircle2,
  Copy,
  GraduationCap,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Settings2,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  XCircle
} from 'lucide-react';
import {
  AGENT_TASK_PRESETS,
  DEFAULT_AGENT_CONFIGS,
  getEffectiveAgentConfigs
} from '../core/agents';
import { getAllTeachers, getTeacherById } from '../core/teachers';
import {
  AgentConfig,
  AgentInputMode,
  LocalAgentStatus,
  Notebook,
  TeacherProfile
} from '../core/types';
import { platform } from '../platform';
import { MarkdownView } from './MarkdownView';
import { TeacherEditorModal } from './TeacherEditorModal';

interface TeachersAgentsViewProps {
  activeTeacherId: string;
  customTeachers?: TeacherProfile[];
  agentConfigs?: AgentConfig[];
  onSelectTeacher: (teacherId: string) => void;
  onSaveTeacher: (teacher: TeacherProfile, activateAfterSave?: boolean) => Promise<void> | void;
  onDeleteTeacher: (teacherId: string) => Promise<void> | void;
  onSaveAgentConfigs: (configs: AgentConfig[]) => Promise<void> | void;
  notebooks: Notebook[];
}

export const TeachersAgentsView: React.FC<TeachersAgentsViewProps> = ({
  activeTeacherId,
  customTeachers,
  agentConfigs,
  onSelectTeacher,
  onSaveTeacher,
  onDeleteTeacher,
  onSaveAgentConfigs,
  notebooks
}) => {
  const configs = useMemo(() => getEffectiveAgentConfigs(agentConfigs), [agentConfigs]);
  const enabledConfigs = useMemo(() => configs.filter((c) => c.enabled), [configs]);

  const [agentSubTab, setAgentSubTab] = useState<'run' | 'config'>('run');
  const [statuses, setStatuses] = useState<LocalAgentStatus[]>([]);
  const [detecting, setDetecting] = useState(false);

  // Workbench state
  const [selectedAgentId, setSelectedAgentId] = useState<string>(
    enabledConfigs[0]?.id || configs[0]?.id || 'claude'
  );
  const [selectedNbId, setSelectedNbId] = useState<string>(notebooks[0]?.id || '');
  const [includeTeacher, setIncludeTeacher] = useState(true);
  const [includeRag, setIncludeRag] = useState(true);
  const [promptInput, setPromptInput] = useState('');
  const [running, setRunning] = useState(false);
  const [output, setOutput] = useState('');
  const [runMeta, setRunMeta] = useState<{ durationMs?: number; exitCode?: number | null } | null>(
    null
  );
  const [savedToNote, setSavedToNote] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Agent Config Editor state
  const [editingAgentId, setEditingAgentId] = useState<string>(configs[0]?.id || 'claude');
  const [draftAgent, setDraftAgent] = useState<AgentConfig>(configs[0] || DEFAULT_AGENT_CONFIGS[0]);
  const [testingAgent, setTestingAgent] = useState(false);
  const [testFeedback, setTestFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [configSavedToast, setConfigSavedToast] = useState(false);

  // Teacher editor modal
  const [editingTeacher, setEditingTeacher] = useState<TeacherProfile | null | undefined>(undefined);

  const allTeachers = getAllTeachers(customTeachers);

  const runDetect = async (targetConfigs: AgentConfig[] = configs) => {
    if (!platform.isDesktop) return;
    setDetecting(true);
    try {
      const list = await platform.detectLocalAgents(targetConfigs);
      setStatuses(list);
    } finally {
      setDetecting(false);
    }
  };

  useEffect(() => {
    runDetect(configs);
  }, [configs]);

  // Keep draftAgent synced when switching which agent is edited
  useEffect(() => {
    const found = configs.find((c) => c.id === editingAgentId);
    if (found) {
      setDraftAgent({ ...found });
      setTestFeedback(null);
    }
  }, [editingAgentId, configs]);

  const selectedConfig =
    enabledConfigs.find((c) => c.id === selectedAgentId) || enabledConfigs[0] || configs[0];

  const getStatusFor = (id: string) => statuses.find((s) => s.id === id);

  const buildGroundedHandoffPrompt = async () => {
    const teacher = getTeacherById(activeTeacherId, customTeachers);
    const nb = notebooks.find((n) => n.id === selectedNbId);
    let context = '';
    if (includeRag && nb && promptInput.trim()) {
      const hits = await platform.searchAll(promptInput.trim(), nb.id);
      context = hits
        .slice(0, 4)
        .map(
          (h, idx) =>
            `[${idx + 1}] (${h.sourceTitle}${h.chunk.pageNumber ? ` p.${h.chunk.pageNumber}` : ''})\n${h.snippet}`
        )
        .join('\n\n');
    }
    return [
      includeTeacher ? `【角色设定】${teacher.name}：${teacher.systemPrompt}` : '',
      nb ? `【当前课程/笔记本】${nb.title}` : '',
      context ? `【本地教材原文摘录】\n${context}` : '',
      `【协同任务】\n${promptInput.trim() || '请帮我梳理本专题的核心推导与易错点。'}`
    ]
      .filter(Boolean)
      .join('\n\n');
  };

  const handleCopyContext = async () => {
    const full = await buildGroundedHandoffPrompt();
    await navigator.clipboard.writeText(full);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleRunLocalCli = async () => {
    if (!promptInput.trim() || running || !selectedConfig) return;
    setRunning(true);
    setOutput('');
    setRunMeta(null);
    setSavedToNote(false);
    setErrorMsg(null);
    try {
      const fullPrompt = await buildGroundedHandoffPrompt();
      const res = await platform.runLocalAgentOnce(selectedConfig.id, fullPrompt, selectedConfig);
      setRunMeta({ durationMs: res.durationMs, exitCode: res.exitCode });
      if (res.ok) {
        setOutput(res.output);
      } else {
        setErrorMsg(res.error || '本地 CLI 执行失败');
        if (res.output) setOutput(res.output);
      }
    } finally {
      setRunning(false);
    }
  };

  const handleSaveOutputToNote = async () => {
    if (!output.trim() || !selectedNbId) return;
    const now = Date.now();
    await platform.upsertNote({
      id: crypto.randomUUID(),
      notebookId: selectedNbId,
      title: `Agent 协同 · ${selectedConfig?.name || 'CLI'} (${new Date(now).toLocaleTimeString('zh-CN')})`,
      kind: 'note',
      content: `> **任务**：${promptInput.trim()}\n\n${output}`,
      createdAt: now,
      updatedAt: now
    });
    setSavedToNote(true);
    setTimeout(() => setSavedToNote(false), 2400);
  };

  const handleAddCustomAgent = () => {
    const newId = `agent_${crypto.randomUUID().slice(0, 6)}`;
    const created: AgentConfig = {
      id: newId,
      name: '自定义 CLI Agent',
      command: '',
      argsTemplate: '{prompt}',
      inputMode: 'stdin',
      cwd: '',
      timeoutSec: 120,
      enabled: true,
      description: '自定义本地命令行工具或脚本协同',
      isCustom: true
    };
    const next = [...configs, created];
    onSaveAgentConfigs(next);
    setEditingAgentId(newId);
    setDraftAgent(created);
    setTestFeedback(null);
  };

  const handleSaveDraftAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftAgent.name.trim() || !draftAgent.command.trim()) return;
    const cleaned: AgentConfig = {
      ...draftAgent,
      name: draftAgent.name.trim(),
      command: draftAgent.command.trim(),
      argsTemplate: draftAgent.argsTemplate.trim(),
      cwd: draftAgent.cwd?.trim() || '',
      timeoutSec: Math.max(10, Math.min(600, Number(draftAgent.timeoutSec) || 120))
    };
    const exists = configs.some((c) => c.id === cleaned.id);
    const next = exists
      ? configs.map((c) => (c.id === cleaned.id ? cleaned : c))
      : [...configs, cleaned];
    await onSaveAgentConfigs(next);
    await runDetect(next);
    setConfigSavedToast(true);
    setTimeout(() => setConfigSavedToast(false), 2000);
  };

  const handleDeleteCustomAgent = async (id: string) => {
    if (!window.confirm('确定删除这个自定义 Agent 配置吗？')) return;
    const next = configs.filter((c) => c.id !== id);
    await onSaveAgentConfigs(next);
    if (next[0]) setEditingAgentId(next[0].id);
  };

  const handleResetDefaults = async () => {
    if (!window.confirm('将所有内置 Agent 恢复为默认配置？（自定义 Agent 会被清除）')) return;
    await onSaveAgentConfigs(DEFAULT_AGENT_CONFIGS);
    setEditingAgentId(DEFAULT_AGENT_CONFIGS[0].id);
  };

  const handleTestDraftAgent = async () => {
    if (!draftAgent.command.trim() || testingAgent) return;
    setTestingAgent(true);
    setTestFeedback(null);
    try {
      const res = await platform.testLocalAgent(draftAgent);
      setTestFeedback({ ok: res.ok, message: res.message });
    } finally {
      setTestingAgent(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 tablet:p-6">
      {/* AI Teacher Identity Cards */}
      <section className="space-y-3">
        <div className="glass-panel flex flex-wrap items-center justify-between gap-3 rounded-[26px] p-5">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-indigo-600 dark:text-indigo-300">
              <GraduationCap className="h-4 w-4" />
              AI 教师身份卡 · Scholarly Personas
            </div>
            <h1 className="mt-1 font-serif text-2xl font-semibold">选择或自制你的专属学科导师</h1>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              选中的教师身份卡会自动注入「学习页面」对话与本地 Agent 协同上下文，支持自由制作、复制改写与随时切换。
            </p>
          </div>
          <button
            type="button"
            onClick={() => setEditingTeacher(null)}
            className="gemini-btn flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium"
          >
            <Plus className="h-4 w-4" />
            制作自定义教师卡
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3.5 tablet:grid-cols-2">
          {allTeachers.map((t) => {
            const active = t.id === activeTeacherId;
            return (
              <div
                key={t.id}
                onClick={() => onSelectTeacher(t.id)}
                className={`glass-card tactile-card relative cursor-pointer overflow-hidden rounded-[24px] p-5 text-left ${
                  active ? 'ring-2 ring-indigo-500 dark:ring-indigo-400' : ''
                }`}
              >
                <div className={`absolute inset-x-0 top-0 h-1 bg-gradient-to-r ${t.accent}`} />
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="rounded-full bg-indigo-500/12 px-2.5 py-0.5 text-[11px] font-medium text-indigo-600 dark:text-indigo-300">
                      {t.badge}
                    </span>
                    {t.isCustom && (
                      <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-medium text-amber-600 dark:text-amber-300">
                        自制角色
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    {active && (
                      <span className="flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-300">
                        <Check className="h-3 w-3" />
                        当前授课中
                      </span>
                    )}
                    {t.isCustom ? (
                      <>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingTeacher(t);
                          }}
                          className="rounded-full p-1.5 text-slate-400 hover:bg-indigo-500/10 hover:text-indigo-500"
                          title="编辑此教师卡"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (window.confirm(`确定删除自定义教师卡「${t.name}」吗？`)) {
                              onDeleteTeacher(t.id);
                            }
                          }}
                          className="rounded-full p-1.5 text-slate-400 hover:bg-rose-500/10 hover:text-rose-500"
                          title="删除此教师卡"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingTeacher({
                            ...t,
                            id: '',
                            name: `${t.name}（我的改版）`,
                            isCustom: false
                          });
                        }}
                        className="rounded-full p-1.5 text-slate-400 hover:bg-indigo-500/10 hover:text-indigo-500"
                        title="基于此卡复制改写为我的自制角色"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <div className="mt-2.5 font-serif text-lg font-semibold">{t.name}</div>
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.role}</div>
                <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  {t.description}
                </p>
              </div>
            );
          })}
        </div>
      </section>

      {/* REDESIGNED AGENT COLLABORATION + CONFIG CENTER */}
      <section className="glass-panel space-y-4 rounded-[26px] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200/50 pb-4 dark:border-white/[0.08]">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-600 dark:text-emerald-300">
              <ShieldCheck className="h-4 w-4" />
              本地 CLI Agent 协同与配置中心（纯本地子进程 · 零反代）
            </div>
            <h2 className="mt-1 font-serif text-xl font-semibold">
              可配置的本地 Agent 协同工作台
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              支持自由配置命令路径、参数模板、stdin 管道 / 文件传参、工作目录与超时，并可新增任意自定义 CLI Agent（如 `gemini`、`ollama`、Python 脚本）。
            </p>
          </div>

          <div className="recessed-well flex items-center rounded-full p-1 text-xs">
            <button
              type="button"
              onClick={() => setAgentSubTab('run')}
              className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 font-medium transition-colors ${
                agentSubTab === 'run' ? 'gemini-btn' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Terminal className="h-3.5 w-3.5" />
              协同工作台
            </button>
            <button
              type="button"
              onClick={() => setAgentSubTab('config')}
              className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 font-medium transition-colors ${
                agentSubTab === 'config' ? 'gemini-btn' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Settings2 className="h-3.5 w-3.5" />
              Agent 配置中心 ({configs.length})
            </button>
          </div>
        </div>

        {/* TAB 1: COLLABORATION WORKBENCH */}
        {agentSubTab === 'run' && (
          <div className="space-y-4">
            {/* Agent Selector Cards */}
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-600 dark:text-slate-300">
                选择要调度的本地 Agent（已启用 {enabledConfigs.length} 个）
              </span>
              {platform.isDesktop && (
                <button
                  type="button"
                  disabled={detecting}
                  onClick={() => runDetect(configs)}
                  className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] text-slate-500 hover:bg-indigo-500/10 hover:text-indigo-500"
                >
                  <RefreshCw className={`h-3 w-3 ${detecting ? 'animate-spin' : ''}`} />
                  重新检测
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 desktop:grid-cols-4">
              {enabledConfigs.map((cfg) => {
                const st = getStatusFor(cfg.id);
                const selected = selectedConfig?.id === cfg.id;
                return (
                  <div
                    key={cfg.id}
                    onClick={() => setSelectedAgentId(cfg.id)}
                    title={st?.resolvedPath || cfg.command}
                    className={`glass-card tactile-card flex cursor-pointer flex-col justify-between rounded-2xl p-3 text-left ${
                      selected ? 'ring-2 ring-indigo-500' : ''
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-1">
                        <Terminal className="h-4 w-4 text-indigo-500" />
                        <div className="flex items-center gap-1">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                              st?.installed
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                                : 'bg-slate-500/15 text-slate-500'
                            }`}
                          >
                            {st?.installed ? '已就绪' : '未检测到'}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingAgentId(cfg.id);
                              setAgentSubTab('config');
                            }}
                            className="rounded-full p-1 text-slate-400 hover:bg-indigo-500/10 hover:text-indigo-500"
                            title="配置此 Agent"
                          >
                            <Settings2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                      <div className="mt-2 text-xs font-semibold">{cfg.name}</div>
                      <div className="mt-0.5 truncate font-mono text-[10.5px] text-slate-500">
                        {cfg.command} {cfg.argsTemplate}
                      </div>
                    </div>
                    <div className="mt-2 flex items-center justify-between text-[10px] text-slate-400">
                      <span>
                        传参：{cfg.inputMode === 'stdin' ? 'stdin 管道' : cfg.inputMode === 'file' ? '文件' : '参数'}
                      </span>
                      <span>{cfg.timeoutSec}s</span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Context Options & Academic Task Presets */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {notebooks.length > 0 && (
                  <select
                    value={selectedNbId}
                    onChange={(e) => setSelectedNbId(e.target.value)}
                    className="rounded-full border border-slate-300/60 bg-white/50 px-3 py-1.5 outline-none dark:border-white/15 dark:bg-slate-900/55"
                  >
                    {notebooks.map((n) => (
                      <option key={n.id} value={n.id}>
                        关联课程：{n.title}
                      </option>
                    ))}
                  </select>
                )}

                <label className="flex cursor-pointer items-center gap-1.5 rounded-full border border-slate-300/50 px-3 py-1.5 dark:border-white/10">
                  <input
                    type="checkbox"
                    checked={includeTeacher}
                    onChange={(e) => setIncludeTeacher(e.target.checked)}
                  />
                  携带当前教师人设
                </label>

                <label className="flex cursor-pointer items-center gap-1.5 rounded-full border border-slate-300/50 px-3 py-1.5 dark:border-white/10">
                  <input
                    type="checkbox"
                    checked={includeRag}
                    onChange={(e) => setIncludeRag(e.target.checked)}
                  />
                  自动检索教材原文
                </label>
              </div>

              {/* 4 Quick Academic Task Presets */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="flex items-center gap-1 text-[11px] text-slate-500">
                  <Sparkles className="h-3 w-3 accent-text" />
                  快捷任务：
                </span>
                {AGENT_TASK_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setPromptInput(preset.prompt)}
                    className="glass-card tactile-pill rounded-full px-3 py-1 text-[11px] font-medium text-slate-700 hover:border-indigo-400/60 dark:text-slate-200"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <textarea
                rows={3}
                value={promptInput}
                onChange={(e) => setPromptInput(e.target.value)}
                placeholder="输入想让本地 Agent 协同处理的任务，或点击上方快捷学术任务一键填充..."
                className="w-full rounded-2xl border border-slate-300/70 bg-white/55 p-3 text-sm outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/55"
              />

              <div className="flex flex-wrap items-center gap-2">
                {platform.isDesktop && selectedConfig && (
                  <button
                    type="button"
                    disabled={running || !promptInput.trim()}
                    onClick={handleRunLocalCli}
                    className="gemini-btn flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium disabled:opacity-50"
                  >
                    {running ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                    运行 {selectedConfig.name}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCopyContext}
                  className="glass-card flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium hover:border-indigo-400/60"
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copied ? '已复制完整提示词！' : '一键复制带教材上下文的提示词'}
                </button>
              </div>
            </div>

            {errorMsg && (
              <div className="rounded-2xl border border-rose-400/40 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-300">
                {errorMsg}
              </div>
            )}

            {output && (
              <div className="glass-card space-y-3 rounded-2xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/50 pb-2 dark:border-white/10">
                  <div className="flex items-center gap-2 text-xs font-semibold text-indigo-600 dark:text-indigo-300">
                    <Terminal className="h-3.5 w-3.5" />
                    {selectedConfig?.name} 输出结果
                    {runMeta?.durationMs !== undefined && (
                      <span className="rounded-full bg-slate-500/10 px-2 py-0.5 font-mono text-[10.5px] font-normal text-slate-500">
                        耗时 {(runMeta.durationMs / 1000).toFixed(1)}s
                      </span>
                    )}
                  </div>
                  {selectedNbId && (
                    <button
                      type="button"
                      onClick={handleSaveOutputToNote}
                      className="flex items-center gap-1 rounded-full bg-emerald-500/15 px-3 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
                    >
                      {savedToNote ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <BookmarkPlus className="h-3.5 w-3.5" />
                      )}
                      {savedToNote ? '已存入课程笔记 ✓' : '一键存入课程笔记'}
                    </button>
                  )}
                </div>
                <MarkdownView content={output} />
              </div>
            )}
          </div>
        )}

        {/* TAB 2: DEDICATED AGENT CONFIGURATION INTERFACE */}
        {agentSubTab === 'config' && (
          <div className="grid grid-cols-1 gap-4 tablet:grid-cols-12">
            {/* Left Agent List */}
            <div className="space-y-2 tablet:col-span-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  已配置 Agent 列表
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handleAddCustomAgent}
                    className="gemini-btn flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium"
                  >
                    <Plus className="h-3 w-3" />
                    新增
                  </button>
                  <button
                    type="button"
                    onClick={handleResetDefaults}
                    className="rounded-full p-1.5 text-slate-400 hover:bg-slate-500/10 hover:text-slate-700"
                    title="恢复默认配置"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                {configs.map((cfg) => {
                  const st = getStatusFor(cfg.id);
                  const active = editingAgentId === cfg.id;
                  return (
                    <button
                      key={cfg.id}
                      type="button"
                      onClick={() => setEditingAgentId(cfg.id)}
                      className={`glass-card flex w-full items-center justify-between rounded-2xl p-3 text-left transition-colors ${
                        active ? 'ring-2 ring-indigo-500' : 'opacity-85 hover:opacity-100'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              !cfg.enabled
                                ? 'bg-slate-400'
                                : st?.installed
                                  ? 'bg-emerald-500'
                                  : 'bg-amber-400'
                            }`}
                          />
                          <span className="truncate text-xs font-semibold">{cfg.name}</span>
                        </div>
                        <div className="mt-0.5 truncate pl-3.5 font-mono text-[10.5px] text-slate-500">
                          {cfg.command || '（未填命令）'}
                        </div>
                      </div>
                      <span className="shrink-0 rounded-full bg-slate-500/10 px-2 py-0.5 text-[10px] text-slate-500">
                        {cfg.enabled ? '启用' : '停用'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Right Agent Config Form */}
            <form
              onSubmit={handleSaveDraftAgent}
              className="glass-card space-y-3.5 rounded-2xl p-4 text-xs tablet:col-span-8"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/50 pb-2.5 dark:border-white/10">
                <div className="font-serif text-sm font-semibold">
                  配置：{draftAgent.name || '未命名 Agent'}
                </div>
                <label className="flex cursor-pointer items-center gap-1.5 font-medium">
                  <input
                    type="checkbox"
                    checked={draftAgent.enabled}
                    onChange={(e) =>
                      setDraftAgent((prev) => ({ ...prev, enabled: e.target.checked }))
                    }
                  />
                  在工作台与学习页中启用
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
                    显示名称 *
                  </label>
                  <input
                    required
                    value={draftAgent.name}
                    onChange={(e) => setDraftAgent((p) => ({ ...p, name: e.target.value }))}
                    placeholder="例如：Claude Code / Gemini CLI"
                    className="w-full rounded-xl border border-slate-300/70 bg-white/65 px-3 py-2 outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/65"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
                    命令名或可执行文件绝对路径 *
                  </label>
                  <input
                    required
                    value={draftAgent.command}
                    onChange={(e) => setDraftAgent((p) => ({ ...p, command: e.target.value }))}
                    placeholder="如 claude、codex、gemini 或 C:\...\tool.exe"
                    className="w-full rounded-xl border border-slate-300/70 bg-white/65 px-3 py-2 font-mono outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/65"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
                    参数模板（支持 `{'{prompt}'}` / `{'{promptFile}'}`）
                  </label>
                  <input
                    value={draftAgent.argsTemplate}
                    onChange={(e) =>
                      setDraftAgent((p) => ({ ...p, argsTemplate: e.target.value }))
                    }
                    placeholder="例如：-p 或 exec - 或 --model sonnet -p"
                    className="w-full rounded-xl border border-slate-300/70 bg-white/65 px-3 py-2 font-mono outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/65"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
                    提示词传入方式
                  </label>
                  <select
                    value={draftAgent.inputMode}
                    onChange={(e) =>
                      setDraftAgent((p) => ({ ...p, inputMode: e.target.value as AgentInputMode }))
                    }
                    className="w-full rounded-xl border border-slate-300/70 bg-white/75 px-3 py-2 outline-none dark:border-white/15 dark:bg-slate-900/75"
                  >
                    <option value="stdin">stdin 管道（推荐：完美支持多行中文与 LaTeX）</option>
                    <option value="arg">命令行参数（替换 {'{prompt}'}）</option>
                    <option value="file">临时 .md 文件（替换 {'{promptFile}'}）</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
                    默认工作目录（可选，留空为程序目录）
                  </label>
                  <input
                    value={draftAgent.cwd || ''}
                    onChange={(e) => setDraftAgent((p) => ({ ...p, cwd: e.target.value }))}
                    placeholder="例如：D:\StudyLibrary 或 ~/Documents/Study"
                    className="w-full rounded-xl border border-slate-300/70 bg-white/65 px-3 py-2 font-mono outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/65"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
                    超时上限（秒）
                  </label>
                  <input
                    type="number"
                    min={10}
                    max={600}
                    value={draftAgent.timeoutSec}
                    onChange={(e) =>
                      setDraftAgent((p) => ({ ...p, timeoutSec: Number(e.target.value) }))
                    }
                    className="w-full rounded-xl border border-slate-300/70 bg-white/65 px-3 py-2 font-mono outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/65"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
                  用途备注
                </label>
                <input
                  value={draftAgent.description}
                  onChange={(e) => setDraftAgent((p) => ({ ...p, description: e.target.value }))}
                  placeholder="说明该 CLI 擅长的任务场景..."
                  className="w-full rounded-xl border border-slate-300/70 bg-white/65 px-3 py-2 outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/65"
                />
              </div>

              {testFeedback && (
                <div
                  className={`flex items-center gap-2 rounded-xl border p-2.5 text-[11.5px] ${
                    testFeedback.ok
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-rose-400/40 bg-rose-500/10 text-rose-600 dark:text-rose-300'
                  }`}
                >
                  {testFeedback.ok ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                  ) : (
                    <XCircle className="h-4 w-4 shrink-0" />
                  )}
                  <span className="break-all">{testFeedback.message}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/50 pt-3 dark:border-white/10">
                <div className="flex items-center gap-2">
                  {platform.isDesktop && (
                    <button
                      type="button"
                      disabled={testingAgent || !draftAgent.command.trim()}
                      onClick={handleTestDraftAgent}
                      className="flex items-center gap-1.5 rounded-full border border-slate-300/70 px-3.5 py-1.5 font-medium hover:bg-indigo-500/10 disabled:opacity-45 dark:border-white/15"
                    >
                      {testingAgent ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Terminal className="h-3.5 w-3.5" />
                      )}
                      检测并测试命令
                    </button>
                  )}
                  {draftAgent.isCustom && (
                    <button
                      type="button"
                      onClick={() => handleDeleteCustomAgent(draftAgent.id)}
                      className="flex items-center gap-1 rounded-full px-3 py-1.5 text-rose-500 hover:bg-rose-500/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      删除
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {configSavedToast && (
                    <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-300">
                      已保存配置 ✓
                    </span>
                  )}
                  <button
                    type="submit"
                    className="gemini-btn flex items-center gap-1.5 rounded-full px-4 py-1.5 font-medium"
                  >
                    <Save className="h-3.5 w-3.5" />
                    保存 Agent 配置
                  </button>
                </div>
              </div>
            </form>
          </div>
        )}
      </section>

      {editingTeacher !== undefined && (
        <TeacherEditorModal
          initial={editingTeacher}
          onClose={() => setEditingTeacher(undefined)}
          onSave={onSaveTeacher}
          onDelete={onDeleteTeacher}
        />
      )}
    </div>
  );
};
