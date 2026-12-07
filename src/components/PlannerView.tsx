import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  CalendarCheck2,
  CheckCircle2,
  Circle,
  Loader2,
  Plus,
  Sparkles,
  Trash2
} from 'lucide-react';
import { streamChatCompletion } from '../core/aiClient';
import { AppSettings, Notebook, StudyTask } from '../core/types';
import { platform } from '../platform';

interface PlannerViewProps {
  notebooks: Notebook[];
  settings: AppSettings;
  onOpenNotebook: (nb: Notebook) => void;
}

export const PlannerView: React.FC<PlannerViewProps> = ({
  notebooks,
  settings,
  onOpenNotebook
}) => {
  const [tasks, setTasks] = useState<StudyTask[]>([]);
  const [title, setTitle] = useState('');
  const [phase, setPhase] = useState('今日目标');
  const [priority, setPriority] = useState<StudyTask['priority']>('medium');
  const [selectedNbId, setSelectedNbId] = useState<string>(notebooks[0]?.id || '');
  const [generating, setGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadTasks = async () => {
    setTasks(await platform.listTasks());
  };

  useEffect(() => {
    loadTasks();
  }, []);

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const now = Date.now();
    await platform.upsertTask({
      id: crypto.randomUUID(),
      notebookId: selectedNbId || undefined,
      title: title.trim(),
      phase,
      priority,
      completed: false,
      createdAt: now,
      updatedAt: now
    });
    setTitle('');
    await loadTasks();
  };

  const handleAiPlan = async () => {
    const nb = notebooks.find((n) => n.id === selectedNbId) || notebooks[0];
    if (!nb) {
      setErrorMsg('请先创建或导入至少一个笔记本，AI 才能基于教材内容规划任务');
      return;
    }
    const provider =
      settings.providers.find((p) => p.id === settings.activeProviderId) || settings.providers[0];
    if (!provider || (provider.kind !== 'ollama' && !provider.apiKey)) {
      setErrorMsg('请先在设置中配置 AI 模型 API Key 或本地 Ollama');
      return;
    }

    setGenerating(true);
    setErrorMsg(null);
    try {
      const sources = await platform.listSources(nb.id);
      const sourceNames = sources.map((s) => s.title).join('、') || nb.title;
      let raw = '';
      await streamChatCompletion(
        provider,
        [
          {
            role: 'system',
            content:
              '你是学术学习规划师。请输出严格 JSON 数组（不要包裹 markdown 代码块），包含 5 个循序渐进的学习任务，每项格式：{"title":"具体可执行的任务","phase":"第一阶段|第二阶段|第三阶段","priority":"high|medium|low"}。'
          },
          {
            role: 'user',
            content: `请为笔记本《${nb.title}》（包含资料：${sourceNames}）制定 5 步深度学习任务计划。`
          }
        ],
        (d) => {
          raw += d;
        }
      );

      const match = raw.match(/\[[\s\S]*\]/);
      if (!match) throw new Error('模型未返回有效 JSON 任务列表，请重试');
      const parsed = JSON.parse(match[0]) as Array<{
        title: string;
        phase?: string;
        priority?: StudyTask['priority'];
      }>;
      const now = Date.now();
      for (const item of parsed.slice(0, 8)) {
        if (!item.title) continue;
        await platform.upsertTask({
          id: crypto.randomUUID(),
          notebookId: nb.id,
          title: item.title,
          phase: item.phase || 'AI 规划',
          priority: item.priority || 'medium',
          completed: false,
          createdAt: now,
          updatedAt: now
        });
      }
      await loadTasks();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  };

  const doneCount = tasks.filter((t) => t.completed).length;
  const pct = tasks.length ? Math.round((doneCount / tasks.length) * 100) : 0;

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 tablet:p-6">
      {/* Header Card */}
      <div className="glass-panel flex flex-wrap items-center justify-between gap-4 rounded-[26px] p-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium text-indigo-600 dark:text-indigo-300">
            <CalendarCheck2 className="h-4 w-4" />
            学习任务规划 · Study Planner
          </div>
          <h1 className="mt-1 font-serif text-2xl font-semibold">结构化推进你的学术目标</h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            已完成 {doneCount} / {tasks.length} 项任务（进度 {pct}%）
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {notebooks.length > 0 && (
            <select
              value={selectedNbId}
              onChange={(e) => setSelectedNbId(e.target.value)}
              className="rounded-full border border-slate-300/60 bg-white/40 px-3.5 py-2 text-xs outline-none dark:border-white/15 dark:bg-slate-900/50"
            >
              {notebooks.map((n) => (
                <option key={n.id} value={n.id}>
                  关联：{n.title}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            disabled={generating}
            onClick={handleAiPlan}
            className="gemini-btn flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium disabled:opacity-50"
          >
            {generating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            AI 按教材拆解计划
          </button>
        </div>
      </div>

      {/* Progress Bar */}
      <div className="h-2 overflow-hidden rounded-full bg-slate-300/35 dark:bg-white/[0.08]">
        <motion.div
          initial={{ width: 0 }}
          animate={{ width: `${pct}%` }}
          className="h-full rounded-full bg-gradient-to-r from-blue-500 via-violet-500 to-pink-500"
        />
      </div>

      {errorMsg && (
        <div className="rounded-2xl border border-rose-400/40 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Add Task Composer */}
      <form
        onSubmit={handleAddTask}
        className="glass-panel flex flex-wrap items-center gap-2 rounded-[24px] p-3"
      >
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="输入新学习任务，例如：推导朗道力学第2章拉格朗日方程..."
          className="min-w-[200px] flex-1 bg-transparent px-3 py-1.5 text-sm outline-none"
        />
        <select
          value={phase}
          onChange={(e) => setPhase(e.target.value)}
          className="rounded-full border border-slate-300/60 bg-white/40 px-3 py-1.5 text-xs outline-none dark:border-white/15 dark:bg-slate-900/50"
        >
          <option value="今日目标">今日目标</option>
          <option value="本周突破">本周突破</option>
          <option value="长期专题">长期专题</option>
        </select>
        <select
          value={priority}
          onChange={(e) => setPriority(e.target.value as StudyTask['priority'])}
          className="rounded-full border border-slate-300/60 bg-white/40 px-3 py-1.5 text-xs outline-none dark:border-white/15 dark:bg-slate-900/50"
        >
          <option value="high">高优先</option>
          <option value="medium">中优先</option>
          <option value="low">低优先</option>
        </select>
        <button
          type="submit"
          className="gemini-btn flex items-center gap-1 rounded-full px-4 py-1.5 text-xs font-medium"
        >
          <Plus className="h-3.5 w-3.5" />
          添加
        </button>
      </form>

      {/* Task List */}
      <div className="space-y-2.5">
        {tasks.length === 0 ? (
          <div className="glass-panel rounded-[24px] p-10 text-center text-xs text-slate-500">
            暂无学习任务。点击上方「AI 按教材拆解计划」或手动添加今日目标。
          </div>
        ) : (
          tasks.map((task) => {
            const linkedNb = notebooks.find((n) => n.id === task.notebookId);
            return (
              <motion.div
                key={task.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                className={`glass-card flex items-center justify-between gap-3 rounded-2xl p-3.5 transition-opacity ${
                  task.completed ? 'opacity-60' : ''
                }`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <button
                    type="button"
                    onClick={async () => {
                      await platform.upsertTask({
                        ...task,
                        completed: !task.completed,
                        updatedAt: Date.now()
                      });
                      await loadTasks();
                    }}
                    className="shrink-0 text-indigo-500"
                  >
                    {task.completed ? (
                      <CheckCircle2 className="h-5 w-5 text-emerald-500" />
                    ) : (
                      <Circle className="h-5 w-5" />
                    )}
                  </button>
                  <div className="min-w-0">
                    <div
                      className={`font-serif text-[15px] font-medium ${
                        task.completed ? 'line-through text-slate-400' : ''
                      }`}
                    >
                      {task.title}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                      <span className="rounded-full bg-indigo-500/12 px-2 py-0.5 text-indigo-600 dark:text-indigo-300">
                        {task.phase}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 ${
                          task.priority === 'high'
                            ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                            : task.priority === 'medium'
                              ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                              : 'bg-slate-500/15 text-slate-500'
                        }`}
                      >
                        {task.priority === 'high' ? '高优先' : task.priority === 'medium' ? '中优先' : '低优先'}
                      </span>
                      {linkedNb && (
                        <button
                          type="button"
                          onClick={() => onOpenNotebook(linkedNb)}
                          className="text-violet-600 hover:underline dark:text-violet-300"
                        >
                          → 去研读《{linkedNb.title}》
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await platform.deleteTask(task.id);
                    await loadTasks();
                  }}
                  className="rounded-full p-1.5 text-slate-400 hover:bg-rose-500/10 hover:text-rose-500"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </motion.div>
            );
          })
        )}
      </div>
    </div>
  );
};
