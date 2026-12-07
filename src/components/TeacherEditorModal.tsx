import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Check, GraduationCap, Sparkles, Trash2, X } from 'lucide-react';
import { MODAL_BLOOM } from '../core/motion';
import { TEACHER_ACCENT_PRESETS, TEACHER_ROLE_TEMPLATES } from '../core/teachers';
import { TeacherProfile } from '../core/types';

interface TeacherEditorModalProps {
  initial?: TeacherProfile | null;
  onClose: () => void;
  onSave: (teacher: TeacherProfile, activateAfterSave: boolean) => Promise<void> | void;
  onDelete?: (teacherId: string) => Promise<void> | void;
}

export const TeacherEditorModal: React.FC<TeacherEditorModalProps> = ({
  initial,
  onClose,
  onSave,
  onDelete
}) => {
  const isEditingExistingCustom = Boolean(initial?.isCustom && initial?.id);

  const [name, setName] = useState(initial?.name || '');
  const [role, setRole] = useState(initial?.role || '');
  const [badge, setBadge] = useState(initial?.badge || '自定义 · 导师');
  const [accent, setAccent] = useState(initial?.accent || TEACHER_ACCENT_PRESETS[0].gradient);
  const [description, setDescription] = useState(initial?.description || '');
  const [systemPrompt, setSystemPrompt] = useState(initial?.systemPrompt || '');
  const [activateAfterSave, setActivateAfterSave] = useState(true);
  const [saving, setSaving] = useState(false);

  const applyTemplate = (tpl: (typeof TEACHER_ROLE_TEMPLATES)[number]) => {
    if (!name.trim()) setName(tpl.label);
    setRole(tpl.role);
    setBadge(tpl.badge);
    setAccent(tpl.accent);
    setDescription(tpl.description);
    setSystemPrompt(tpl.systemPrompt);
  };

  const canSubmit = name.trim().length > 0 && systemPrompt.trim().length > 0 && !saving;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSaving(true);
    try {
      const profile: TeacherProfile = {
        id: isEditingExistingCustom && initial ? initial.id : `custom_${crypto.randomUUID()}`,
        name: name.trim(),
        role: role.trim() || '自定义学科导师',
        badge: badge.trim() || '自定义',
        accent,
        description:
          description.trim() ||
          systemPrompt.trim().slice(0, 72) + (systemPrompt.trim().length > 72 ? '…' : ''),
        systemPrompt: systemPrompt.trim(),
        isCustom: true
      };
      await onSave(profile, activateAfterSave);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!isEditingExistingCustom || !initial || !onDelete) return;
    if (!window.confirm(`确定删除自定义教师卡「${initial.name}」吗？`)) return;
    await onDelete(initial.id);
    onClose();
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
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200/50 px-5 py-3.5 dark:border-white/[0.08]">
          <div className="flex items-center gap-2">
            <GraduationCap className="h-4 w-4 accent-text" />
            <h2 className="font-serif text-base font-semibold">
              {isEditingExistingCustom ? '编辑自定义教师卡' : '制作你的专属 AI 教师卡与角色'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-slate-400 hover:bg-slate-500/10 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Live Card Preview */}
          <div className="glass-card relative overflow-hidden rounded-2xl p-4">
            <div className={`absolute inset-x-0 top-0 h-1.5 bg-gradient-to-r ${accent}`} />
            <div className="flex items-center justify-between gap-2">
              <span className="rounded-full bg-indigo-500/12 px-2.5 py-0.5 text-[11px] font-medium text-indigo-600 dark:text-indigo-300">
                {badge.trim() || '自定义 · 导师'}
              </span>
              <span className="text-[10.5px] text-slate-400">实时卡片预览</span>
            </div>
            <div className="mt-2 font-serif text-base font-semibold">
              {name.trim() || '未命名 AI 教师'}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {role.trim() || '角色定位 / 教学特长'}
            </div>
            <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {description.trim() || '填写简介或教学人设后，将在此处展示该教师的授课风格摘要。'}
            </p>
          </div>

          {/* Quick Role Templates */}
          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-medium text-slate-500 dark:text-slate-400">
              <Sparkles className="h-3.5 w-3.5 accent-text" />
              一键套用角色模板（可在此基础上自由修改）
            </div>
            <div className="flex flex-wrap gap-1.5">
              {TEACHER_ROLE_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  onClick={() => applyTemplate(tpl)}
                  className="glass-card tactile-pill rounded-full px-3 py-1 text-[11.5px] font-medium text-slate-700 hover:border-indigo-400/60 dark:text-slate-200"
                >
                  {tpl.label}
                </button>
              ))}
            </div>
          </div>

          {/* Name & Badge */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                教师 / 角色名称 *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：量子力学陪跑学长、考研高数严师、Nature 审稿人"
                className="w-full rounded-xl border border-slate-300/70 bg-white/60 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                徽章标签
              </label>
              <input
                type="text"
                value={badge}
                onChange={(e) => setBadge(e.target.value)}
                placeholder="例如：物理 · 刷题"
                className="w-full rounded-xl border border-slate-300/70 bg-white/60 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
              />
            </div>
          </div>

          {/* Role & Card Accent Color */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                角色定位 / 头衔
              </label>
              <input
                type="text"
                value={role}
                onChange={(e) => setRole(e.target.value)}
                placeholder="例如：直击考点、错因剖析与直觉启发"
                className="w-full rounded-xl border border-slate-300/70 bg-white/60 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                卡片主题色条
              </label>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {TEACHER_ACCENT_PRESETS.map((p) => {
                  const active = accent === p.gradient;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setAccent(p.gradient)}
                      title={p.label}
                      className={`flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-r ${p.gradient} transition-shadow ${
                        active ? 'ring-2 ring-slate-900 ring-offset-2 dark:ring-white dark:ring-offset-slate-900' : 'opacity-80 hover:opacity-100'
                      }`}
                    >
                      {active && <Check className="h-3.5 w-3.5 text-white" />}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Card Description */}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
              卡片简介（展示在教师卡上）
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="一句话概括这位教师的授课风格与核心优势..."
              className="w-full rounded-xl border border-slate-300/70 bg-white/60 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
            />
          </div>

          {/* System Prompt */}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
              角色人设与教学系统指令（System Prompt） *
            </label>
            <textarea
              required
              rows={5}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              placeholder="详细描述这位教师的身份、语气、讲解结构、推导风格、是否爱用反例或出题检验等。保存后会自动注入「学习对话」与「本地 CLI Agent 协同」上下文..."
              className="w-full rounded-2xl border border-slate-300/70 bg-white/60 p-3 text-sm leading-relaxed outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
            />
          </div>

          {/* Footer Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/50 pt-3.5 dark:border-white/[0.08]">
            <div className="flex items-center gap-3">
              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={activateAfterSave}
                  onChange={(e) => setActivateAfterSave(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                保存后立即设为当前授课教师
              </label>

              {isEditingExistingCustom && onDelete && (
                <button
                  type="button"
                  onClick={handleDelete}
                  className="flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-rose-500 hover:bg-rose-500/10"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  删除此卡
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-full px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-500/10 dark:text-slate-300"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={!canSubmit}
                className="gemini-btn rounded-full px-5 py-2 text-xs font-medium disabled:opacity-45"
              >
                {saving ? '保存中...' : isEditingExistingCustom ? '保存修改' : '创建教师卡'}
              </button>
            </div>
          </div>
        </form>
      </motion.div>
    </div>
  );
};
