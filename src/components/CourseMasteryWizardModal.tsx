import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  BrainCircuit,
  Check,
  FolderInput,
  FolderPlus,
  Loader2,
  Plus,
  Sparkles,
  X
} from 'lucide-react';
import { streamChatCompletion } from '../core/aiClient';
import { autoFixCommonLatex } from '../core/latexChecker';
import { MODAL_BLOOM } from '../core/motion';
import { getTeacherById } from '../core/teachers';
import { AppSettings, Notebook } from '../core/types';
import { platform } from '../platform';
import { MarkdownView } from './MarkdownView';

interface CourseMasteryWizardModalProps {
  notebooks: Notebook[];
  settings: AppSettings;
  activeTeacherId: string;
  onClose: () => void;
  onCreatedAndOpen: (nb: Notebook) => Promise<void> | void;
}

const GOAL_PRESETS = [
  '零基础系统精通',
  '期末考试高分冲刺',
  '考研 / 竞赛拔高',
  '科研论文与前沿推导'
];

export const CourseMasteryWizardModal: React.FC<CourseMasteryWizardModalProps> = ({
  notebooks,
  settings,
  activeTeacherId,
  onClose,
  onCreatedAndOpen
}) => {
  const [step, setStep] = useState<1 | 2>(1);

  // Step 1: Course Info & AI-Designed Study Plan
  const [courseTitle, setCourseTitle] = useState('');
  const [goal, setGoal] = useState(GOAL_PRESETS[0]);
  const [scheduleHint, setScheduleHint] = useState('每天 1.5 小时，共 4 周');
  const [extraReq, setExtraReq] = useState('');
  const [planMarkdown, setPlanMarkdown] = useState('');
  const [generatingPlan, setGeneratingPlan] = useState(false);
  const [previewPlan, setPreviewPlan] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Step 2: Source Binding (Existing Notebook vs New + Local Files vs Skip for now)
  const [sourceMode, setSourceMode] = useState<'new_skip' | 'new_files' | 'existing'>(
    notebooks.length > 0 ? 'existing' : 'new_skip'
  );
  const [selectedExistingNbId, setSelectedExistingNbId] = useState<string>(notebooks[0]?.id || '');
  const [importMode, setImportMode] = useState<'files' | 'folder'>('files');
  const [autoSeedCards, setAutoSeedCards] = useState(true);
  const [finalizing, setFinalizing] = useState(false);

  const activeProvider = useMemo(
    () => settings.providers.find((p) => p.id === settings.activeProviderId) || settings.providers[0],
    [settings]
  );
  const currentTeacher = useMemo(
    () => getTeacherById(activeTeacherId, settings.customTeachers),
    [activeTeacherId, settings.customTeachers]
  );

  const handleGeneratePlan = async () => {
    if (!courseTitle.trim()) {
      setErrorMsg('请先输入你想精通的课程名称');
      return;
    }
    if (!activeProvider || (activeProvider.kind !== 'ollama' && !activeProvider.apiKey)) {
      setErrorMsg('请先在设置中配置 AI 模型 API Key 或本地 Ollama（也可手动填写学习方案后继续）');
      return;
    }

    setGeneratingPlan(true);
    setErrorMsg(null);
    setPlanMarkdown('');
    setPreviewPlan(false);

    try {
      let acc = '';
      await streamChatCompletion(
        activeProvider,
        [
          {
            role: 'system',
            content: [
              `你是 LocalNotebook 课程精通规划专家，当前授课导师身份：${currentTeacher.name}。`,
              currentTeacher.systemPrompt,
              '请为学习者设计一份高可执行性的「课程精通学习方案」（Markdown 格式，公式用 $...$ 或 $$...$$），包含：',
              '1. **课程核心主线与知识地图**：用简明结构说明整门课的底层逻辑。',
              '2. **分阶段精通路线（3~4 个阶段）**：每阶段给出核心章节、关键定理/技能、验收标准与建议耗时。',
              '3. **首批核心精通考点清单（4~6 条）**：以 `- **考点名**：核心自测问题` 列出，便于后续直接导入考点路线图。',
              '4. **防踩坑与学习方法建议**。'
            ].join('\n')
          },
          {
            role: 'user',
            content: [
              `课程名称：《${courseTitle.trim()}》`,
              `学习目标：${goal}`,
              `时间与节奏：${scheduleHint.trim() || '灵活安排'}`,
              extraReq.trim() ? `补充要求：${extraReq.trim()}` : ''
            ]
              .filter(Boolean)
              .join('\n')
          }
        ],
        (delta) => {
          acc += delta;
          setPlanMarkdown(acc);
        }
      );
      setPlanMarkdown(autoFixCommonLatex(acc));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setGeneratingPlan(false);
    }
  };

  /** Extract bullet checkpoints from the AI plan if user checked autoSeedCards */
  const seedInitialMasteryCardsFromPlan = async (notebookId: string, md: string) => {
    const lines = md.split(/\r?\n/);
    const extracted: Array<{ concept: string; question: string }> = [];
    for (const line of lines) {
      const m = line.match(/^[-*]\s+\*\*(.+?)\*\*[：:]\s*(.+)$/);
      if (m && m[1] && m[2]) {
        extracted.push({ concept: m[1].trim(), question: m[2].trim() });
      }
    }
    const now = Date.now();
    for (const item of extracted.slice(0, 6)) {
      await platform.upsertMasteryCard({
        id: crypto.randomUUID(),
        notebookId,
        concept: item.concept,
        summary: `来自《${courseTitle.trim() || '课程'}》学习方案的核心考点`,
        question: item.question,
        answer: '请在右侧向 AI 导师发起精讲，或结合教材原文补充标准推导解析。',
        level: 0,
        reviewCount: 0,
        updatedAt: now
      });
    }
  };

  const handleFinish = async () => {
    if (finalizing) return;
    setFinalizing(true);
    setErrorMsg(null);
    try {
      const now = Date.now();
      let targetNb: Notebook;

      if (sourceMode === 'existing' && selectedExistingNbId) {
        const found = notebooks.find((n) => n.id === selectedExistingNbId);
        if (!found) throw new Error('未找到所选笔记本');
        targetNb = await platform.upsertNotebook({
          ...found,
          description: found.description || `${goal} · ${scheduleHint}`,
          customInstruction: [
            found.customInstruction || '',
            `【课程精通目标】${goal}（${scheduleHint}）`
          ]
            .filter(Boolean)
            .join('\n'),
          updatedAt: now
        });
      } else {
        const title = courseTitle.trim() || `新精通课程 ${notebooks.length + 1}`;
        targetNb = await platform.upsertNotebook({
          id: crypto.randomUUID(),
          title,
          description: `${goal} · ${scheduleHint}`,
          customInstruction: `【课程精通目标】${goal}（${scheduleHint}）${extraReq.trim() ? `\n【补充要求】${extraReq.trim()}` : ''}`,
          createdAt: now,
          updatedAt: now
        });

        // If user chose to import local files/folder right away on desktop
        if (sourceMode === 'new_files' && platform.isDesktop) {
          if (importMode === 'folder') {
            await platform.pickFolderAndImport(targetNb.id);
          } else {
            await platform.pickAndAddFiles(targetNb.id);
          }
        }
      }

      // Persist the AI-designed Course Study Plan as a dedicated study_guide note inside this course
      if (planMarkdown.trim()) {
        await platform.upsertNote({
          id: crypto.randomUUID(),
          notebookId: targetNb.id,
          title: `课程学习方案 · ${courseTitle.trim() || targetNb.title}`,
          kind: 'study_guide',
          content: planMarkdown.trim(),
          createdAt: now,
          updatedAt: now
        });

        if (autoSeedCards) {
          await seedInitialMasteryCardsFromPlan(targetNb.id, planMarkdown);
        }
      }

      await onCreatedAndOpen(targetNb);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setFinalizing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-3 backdrop-blur-md">
      <motion.div
        initial={MODAL_BLOOM.initial}
        animate={MODAL_BLOOM.animate}
        exit={MODAL_BLOOM.exit}
        transition={MODAL_BLOOM.transition}
        className="glass-panel flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-[28px] shadow-2xl"
      >
        {/* Header + 2-Step Indicator */}
        <div className="flex items-center justify-between border-b border-slate-200/50 px-5 py-3.5 dark:border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <BrainCircuit className="h-4 w-4 accent-text" />
            <div>
              <h2 className="font-serif text-base font-semibold">建立一门精通课程</h2>
              <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span className={step === 1 ? 'font-semibold accent-text' : ''}>
                  ① 配合 AI 设计学习方案
                </span>
                <span>→</span>
                <span className={step === 2 ? 'font-semibold accent-text' : ''}>
                  ② 关联本地资料或笔记本
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            disabled={finalizing}
            onClick={onClose}
            className="rounded-full p-1.5 text-slate-400 hover:bg-slate-500/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {errorMsg && (
            <div className="rounded-2xl border border-rose-400/40 bg-rose-500/10 p-3 text-rose-600 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
                    课程名称 *
                  </label>
                  <input
                    value={courseTitle}
                    onChange={(e) => setCourseTitle(e.target.value)}
                    placeholder="例如：量子力学、泛函分析、现代操作系统"
                    className="w-full rounded-xl border border-slate-300/70 bg-white/65 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/65"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
                    投入节奏与周期
                  </label>
                  <input
                    value={scheduleHint}
                    onChange={(e) => setScheduleHint(e.target.value)}
                    placeholder="例如：每天 1.5 小时，共 6 周"
                    className="w-full rounded-xl border border-slate-300/70 bg-white/65 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/65"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block font-medium text-slate-600 dark:text-slate-300">
                  精通目标定位
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {GOAL_PRESETS.map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setGoal(g)}
                      className={`rounded-full px-3 py-1 font-medium transition-colors ${
                        goal === g
                          ? 'gemini-btn'
                          : 'bg-slate-200/60 text-slate-600 hover:bg-indigo-500/10 dark:bg-white/[0.06] dark:text-slate-300'
                      }`}
                    >
                      {g}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
                  当前基础 / 重点偏好（可选）
                </label>
                <input
                  value={extraReq}
                  onChange={(e) => setExtraReq(e.target.value)}
                  placeholder="例如：已学完线性代数与微积分，希望重点突破微扰论与散射理论..."
                  className="w-full rounded-xl border border-slate-300/70 bg-white/65 px-3 py-2 outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/65"
                />
              </div>

              {/* AI Study Plan Designer Box */}
              <div className="glass-card space-y-2.5 rounded-2xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-slate-700 dark:text-slate-200">
                    课程学习方案（由 {currentTeacher.name} 协同设计）
                  </div>
                  <div className="flex items-center gap-1.5">
                    {planMarkdown.trim() && (
                      <button
                        type="button"
                        onClick={() => setPreviewPlan((v) => !v)}
                        className="rounded-full border border-slate-300/60 px-2.5 py-1 text-[11px] hover:bg-indigo-500/10 dark:border-white/15"
                      >
                        {previewPlan ? '编辑方案' : '排版预览'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={generatingPlan}
                      onClick={handleGeneratePlan}
                      className="gemini-btn flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[11.5px] font-medium disabled:opacity-50"
                    >
                      {generatingPlan ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      {planMarkdown ? '重新让 AI 设计方案' : '让 AI 生成学习方案'}
                    </button>
                  </div>
                </div>

                {previewPlan && planMarkdown.trim() ? (
                  <div className="max-h-60 overflow-y-auto rounded-xl border border-slate-200/50 bg-white/45 p-3 dark:border-white/10 dark:bg-slate-950/35">
                    <MarkdownView content={planMarkdown} />
                  </div>
                ) : (
                  <textarea
                    rows={7}
                    value={planMarkdown}
                    onChange={(e) => setPlanMarkdown(e.target.value)}
                    placeholder="点击右上角「让 AI 生成学习方案」，或直接在这里写下你的分阶段学习计划（也可留空跳过，进入学习页后随时再生成）..."
                    className="w-full rounded-xl border border-slate-300/70 bg-white/60 p-3 font-sans text-xs leading-relaxed outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
                  />
                )}

                {planMarkdown.trim() && (
                  <label className="flex cursor-pointer items-center gap-1.5 text-[11.5px] text-slate-600 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={autoSeedCards}
                      onChange={(e) => setAutoSeedCards(e.target.checked)}
                    />
                    自动将方案中的「核心考点清单」写入本课程考点路线图
                  </label>
                )}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-3.5">
              <p className="text-slate-600 dark:text-slate-300">
                为《<strong>{courseTitle.trim() || '新精通课程'}</strong>》关联教材与讲义资料（也可以先跳过，进入专属精通学习页后再随时导入）：
              </p>

              {/* Option 1: Link Existing Notebook */}
              {notebooks.length > 0 && (
                <div
                  onClick={() => setSourceMode('existing')}
                  className={`glass-card cursor-pointer rounded-2xl p-4 transition-colors ${
                    sourceMode === 'existing' ? 'ring-2 ring-indigo-500' : ''
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 font-semibold">
                      <BookOpen className="h-4 w-4 text-indigo-500" />
                      选择已有笔记本作为课程资料库
                    </div>
                    {sourceMode === 'existing' && <Check className="h-4 w-4 text-indigo-500" />}
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    直接复用该笔记本内所有已索引的 PDF、Markdown 与笔记，并将刚才设计的学习方案保存进去。
                  </p>
                  {sourceMode === 'existing' && (
                    <select
                      value={selectedExistingNbId}
                      onChange={(e) => setSelectedExistingNbId(e.target.value)}
                      onClick={(e) => e.stopPropagation()}
                      className="mt-2.5 w-full rounded-xl border border-slate-300/70 bg-white/75 px-3 py-2 outline-none dark:border-white/15 dark:bg-slate-900/75"
                    >
                      {notebooks.map((nb) => (
                        <option key={nb.id} value={nb.id}>
                          {nb.title}（{nb.sourceCount ?? 0} 份资料）
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}

              {/* Option 2: New Course + Pick Local Files/Folder */}
              {platform.isDesktop && (
                <div
                  onClick={() => setSourceMode('new_files')}
                  className={`glass-card cursor-pointer rounded-2xl p-4 transition-colors ${
                    sourceMode === 'new_files' ? 'ring-2 ring-indigo-500' : ''
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 font-semibold">
                      <FolderInput className="h-4 w-4 text-violet-500" />
                      新建课程并立即选择本地文件 / 文件夹
                    </div>
                    {sourceMode === 'new_files' && <Check className="h-4 w-4 text-indigo-500" />}
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    零拷贝挂载本地 PDF 教材、Markdown 笔记或整套课程文件夹，完成时弹出文件选择器。
                  </p>
                  <p className="mt-1 text-[10.5px] text-amber-600 dark:text-amber-300">
                    提示：建议每次选择少量核心教材，不要一次性提交大量资料，可能会导致崩溃。
                  </p>
                  {sourceMode === 'new_files' && (
                    <div
                      className="mt-2.5 flex items-center gap-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => setImportMode('files')}
                        className={`flex items-center gap-1 rounded-full px-3 py-1 font-medium ${
                          importMode === 'files'
                            ? 'gemini-btn'
                            : 'bg-slate-200/60 text-slate-600 dark:bg-white/[0.06] dark:text-slate-300'
                        }`}
                      >
                        <Plus className="h-3 w-3" />
                        选择单个/多个文件
                      </button>
                      <button
                        type="button"
                        onClick={() => setImportMode('folder')}
                        className={`flex items-center gap-1 rounded-full px-3 py-1 font-medium ${
                          importMode === 'folder'
                            ? 'gemini-btn'
                            : 'bg-slate-200/60 text-slate-600 dark:bg-white/[0.06] dark:text-slate-300'
                        }`}
                      >
                        <FolderPlus className="h-3 w-3" />
                        导入整个课程文件夹
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Option 3: Skip for now */}
              <div
                onClick={() => setSourceMode('new_skip')}
                className={`glass-card cursor-pointer rounded-2xl p-4 transition-colors ${
                  sourceMode === 'new_skip' ? 'ring-2 ring-indigo-500' : ''
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 font-semibold">
                    <Sparkles className="h-4 w-4 text-amber-500" />
                    暂不导入资料，先进入专属精通学习页（后续随时补充）
                  </div>
                  {sourceMode === 'new_skip' && <Check className="h-4 w-4 text-indigo-500" />}
                </div>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  先基于学习方案与 AI 导师开始学习，随时可在学习页左侧「课程资料」栏补充 PDF 或网课链接。
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-slate-200/50 px-5 py-3.5 dark:border-white/[0.08]">
          {step === 2 ? (
            <button
              type="button"
              disabled={finalizing}
              onClick={() => setStep(1)}
              className="flex items-center gap-1 rounded-full px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-500/10 dark:text-slate-300"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              返回修改方案
            </button>
          ) : (
            <span className="text-[11px] text-slate-400">
              第一步完成后，可自由选择本地资料或后续补充
            </span>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={finalizing}
              onClick={onClose}
              className="rounded-full px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-500/10 dark:text-slate-300"
            >
              取消
            </button>
            {step === 1 ? (
              <button
                type="button"
                onClick={() => {
                  if (!courseTitle.trim() && notebooks.length === 0) {
                    setErrorMsg('请先填写课程名称');
                    return;
                  }
                  setErrorMsg(null);
                  setStep(2);
                }}
                className="gemini-btn flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-medium"
              >
                下一步：选择资料
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                type="button"
                disabled={finalizing}
                onClick={handleFinish}
                className="gemini-btn flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-medium disabled:opacity-50"
              >
                {finalizing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <BrainCircuit className="h-3.5 w-3.5" />
                )}
                {finalizing ? '正在创建课程...' : '完成并进入专属精通学习页'}
              </button>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
};
