import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  BrainCircuit,
  FileText,
  Plus,
  Sparkles
} from 'lucide-react';
import { AppSettings, MasteryCard, Notebook } from '../core/types';
import { platform } from '../platform';
import { CourseMasteryWizardModal } from './CourseMasteryWizardModal';

interface MasteryViewProps {
  notebooks: Notebook[];
  settings: AppSettings;
  activeTeacherId: string;
  onOpenCourseMastery: (nb: Notebook) => void;
  onOpenRegularWorkspace: (nb: Notebook) => void;
  onCourseCreatedAndOpen: (nb: Notebook) => Promise<void> | void;
}

const CARD_ACCENTS = [
  'from-violet-500 to-indigo-600',
  'from-blue-500 to-cyan-500',
  'from-pink-500 to-rose-500',
  'from-amber-400 to-orange-500',
  'from-emerald-400 to-teal-500'
];

export const MasteryView: React.FC<MasteryViewProps> = ({
  notebooks,
  settings,
  activeTeacherId,
  onOpenCourseMastery,
  onOpenRegularWorkspace,
  onCourseCreatedAndOpen
}) => {
  const [allCards, setAllCards] = useState<MasteryCard[]>([]);
  const [showWizard, setShowWizard] = useState(false);

  const loadAllCards = useCallback(async () => {
    setAllCards(await platform.listMasteryCards());
  }, []);

  useEffect(() => {
    loadAllCards();
  }, [loadAllCards, notebooks.length]);

  const totalMastered = allCards.filter((c) => c.level === 2).length;
  const totalPct = allCards.length ? Math.round((totalMastered / allCards.length) * 100) : 0;

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 tablet:p-6">
      {/* Header */}
      <div className="glass-panel flex flex-wrap items-center justify-between gap-4 rounded-[26px] p-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium text-violet-600 dark:text-violet-300">
            <BrainCircuit className="h-4 w-4" />
            课程精通中心 · Course Mastery
          </div>
          <h1 className="mt-1 font-serif text-2xl font-semibold">选择一门课程，进入专属精通学习页</h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            共 {notebooks.length} 门课程 · 累计已精通 {totalMastered} / {allCards.length} 个核心考点（总精通率 {totalPct}%）
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowWizard(true)}
          className="gemini-btn flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium"
        >
          <Plus className="h-3.5 w-3.5" />
          新建精通课程（AI 规划）
        </button>
      </div>

      {/* Course Mastery Cards Grid */}
      {notebooks.length === 0 ? (
        <div className="glass-panel space-y-3 rounded-[26px] p-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-violet-500/12 text-violet-500">
            <Sparkles className="h-6 w-6" />
          </div>
          <div className="font-serif text-lg font-semibold">还没有课程笔记本</div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            先在主页导入你的教材书库，或点击上方「新建精通课程」，即可开启专属课程精通学习页。
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 tablet:grid-cols-2">
          {notebooks.map((nb, idx) => {
            const nbCards = allCards.filter((c) => c.notebookId === nb.id);
            const mastered = nbCards.filter((c) => c.level === 2).length;
            const fuzzy = nbCards.filter((c) => c.level === 1).length;
            const todo = nbCards.filter((c) => c.level === 0).length;
            const pct = nbCards.length ? Math.round((mastered / nbCards.length) * 100) : 0;
            const accent = CARD_ACCENTS[idx % CARD_ACCENTS.length];

            return (
              <div
                key={nb.id}
                onClick={() => onOpenCourseMastery(nb)}
                className="glass-card tactile-card group relative flex cursor-pointer flex-col justify-between overflow-hidden rounded-[24px] p-5"
              >
                <div className={`absolute inset-x-0 top-0 h-1 bg-gradient-to-r ${accent}`} />

                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="truncate font-serif text-lg font-semibold group-hover:text-indigo-600 dark:group-hover:text-indigo-300">
                        {nb.title}
                      </h2>
                      <p className="mt-0.5 line-clamp-2 text-xs text-slate-500 dark:text-slate-400">
                        {nb.description || '本地课程书库与专属精通训练空间'}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-full bg-violet-500/12 px-2.5 py-0.5 text-[11px] font-semibold text-violet-600 dark:text-violet-300">
                      {pct}%
                    </span>
                  </div>

                  {/* Course Progress Bar */}
                  <div className="mt-4 space-y-1.5">
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200/70 dark:bg-white/10">
                      <div
                        style={{ width: `${pct}%` }}
                        className={`h-full rounded-full bg-gradient-to-r ${accent} transition-all duration-500`}
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <div className="flex items-center gap-2.5">
                        <span className="flex items-center gap-1">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                          已精通 {mastered}
                        </span>
                        <span className="flex items-center gap-1">
                          <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                          模糊 {fuzzy}
                        </span>
                        <span className="flex items-center gap-1">
                          <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                          待攻克 {todo}
                        </span>
                      </div>
                      <span className="flex items-center gap-1">
                        <FileText className="h-3 w-3" />
                        {nb.sourceCount ?? 0} 份资料
                      </span>
                    </div>
                  </div>
                </div>

                {/* Action Footer */}
                <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-200/50 pt-3.5 dark:border-white/[0.08]">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenRegularWorkspace(nb);
                    }}
                    className="flex items-center gap-1 rounded-full px-3 py-1.5 text-[11.5px] font-medium text-slate-500 hover:bg-slate-500/10 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100"
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    四栏阅读
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenCourseMastery(nb);
                    }}
                    className="gemini-btn flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-medium"
                  >
                    <span>进入专属精通学习页</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {showWizard && (
        <CourseMasteryWizardModal
          notebooks={notebooks}
          settings={settings}
          activeTeacherId={activeTeacherId}
          onClose={() => setShowWizard(false)}
          onCreatedAndOpen={onCourseCreatedAndOpen}
        />
      )}
    </div>
  );
};
