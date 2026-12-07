import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Brain,
  ChevronDown,
  ChevronRight,
  Coins,
  Database,
  FileCode2,
  GraduationCap,
  Hand,
  Pin,
  Search,
  Sparkles,
  Terminal,
  Wrench
} from 'lucide-react';

interface GuideItem {
  id: string;
  category: 'core' | 'cost' | 'notes' | 'workflow';
  title: string;
  badge: string;
  badgeColor: string;
  icon: React.FC<{ className?: string }>;
  summary: string;
  whenToUse: string;
  details: string[];
  tip?: string;
}

const GUIDE_ITEMS: GuideItem[] = [
  {
    id: 'pin-chapter',
    category: 'cost',
    title: '📌 锁章缓存（Static KV-Cache）',
    badge: '最省钱 · 推荐精读',
    badgeColor: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    icon: Pin,
    summary:
      '把整章完整原文（最高 6.5 万字，约 60–70 页）固定在静态系统前缀中，利用大模型 Prefix KV-Cache，连续追问命中率可达 85%–95%。',
    whenToUse: '精读某一整章教材、连续推导公式、反复追问细节或做章节习题时强烈建议开启。',
    details: [
      '如何开启：点击输入框上方「📌 锁章缓存」，可选择任意章节，或直接点「一键锁定当前阅读页所在章」。',
      '为什么省钱：第 1 轮把整章预热进服务商缓存；从第 2 轮起连续追问，前面整章原文和历史对话一字不变，DeepSeek 等模型缓存命中价可低至原价的 1/10 ~ 1/50。',
      '切换模式不破缓存：锁章期间自由切换「严谨解析 / 苏格拉底 / 考试冲刺」教学模式，不会破坏整章静态缓存。',
      '锁章也能跨章看书：提问里只要提到其他章号（如“第5章”）、页码（如“P.210”）、另一本书名或“对比/跨章”，系统会在末尾自动补充跨章检索片段，且完全不破坏当前章缓存。'
    ],
    tip: '服务商缓存一般有 5–10 分钟保活期，连续提问最划算；读完一章后再切换锁定下一章即可。'
  },
  {
    id: 'agent-db',
    category: 'core',
    title: '🤖 Agent 自主翻书（动态全库检索）',
    badge: '跨书 / 全书搜索',
    badgeColor: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300',
    icon: Database,
    summary:
      '未开启锁章时生效。AI 会先读永久缓存在本地数据库的 0-Token 全书章节目录，自主决定要查哪本书、哪几页，再连续精读原页作答。',
    whenToUse: '需要跨多本教材对比、不知道知识点在哪一章、或者只问零散问题时使用。',
    details: [
      '全书章节索引：每本书首次打开后会自动建立本地章节目录映射（book_chapters），之后查询目录 0 Token。',
      '追问自动续页：上一轮讲到 P.55，下一句直接说「继续」「往下讲」「下一节」，Agent 会自动顺延翻读 P.56–63，不会原地重复。',
      '单轮上下文深度：可在右上角「设置 → 全书深度检索片段数 (Top-K)」调节（默认 16，最高 32）。'
    ],
    tip: '如果你要对着同一章连续问 5–20 个问题，切换到「📌 锁章缓存」比动态翻书更全、更快、更省钱。'
  },
  {
    id: 'real-usage',
    category: 'cost',
    title: '📊 实测 Token 与缓存命中率',
    badge: '费用透明',
    badgeColor: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
    icon: Coins,
    summary:
      '每条 AI 回复左下角直接展示服务商 API 返回的真实 Token 消耗、预估人民币花费与实测缓存命中率。',
    whenToUse: '每次提问后扫一眼左下角标签，即可确认是否成功触发服务商 KV-Cache 折扣。',
    details: [
      '「实测 XX.Xk tok」：通过 stream_options.include_usage 直接读取 DeepSeek / 阿里云百炼 / Gemini / Ollama 的真实计费 Token。',
      '「实测缓存 XX%」：由服务商返回的 cached_tokens / prompt_tokens 计算，锁章第 2 轮起通常会看到 75%–95%。',
      '若模型不支持流式返回 usage，会自动回退显示带「~」前缀的本地估算值。'
    ],
    tip: '日常精读推荐使用 DeepSeek-V4-Flash / DeepSeek-Chat / Gemini Flash 等支持前缀缓存的高性价比模型。'
  },
  {
    id: 'memory',
    category: 'core',
    title: '🧠 长期学习记忆（跨会话持久化）',
    badge: '0 Token 自动记录',
    badgeColor: 'bg-violet-500/15 text-violet-700 dark:text-violet-300',
    icon: Brain,
    summary:
      '自动记住你当前学到哪本书第几页、哪些概念曾表示“没看懂/容易混”，并与「专属精通」里的待攻克考点自动联动。',
    whenToUse: '跨天、跨周复习同一门课时，让 AI 导师始终知道你的进度和薄弱环节。',
    details: [
      '0 Token 自动更新：采用本地确定性规则自动更新学习进度与薄弱点，不额外消耗模型 Token。',
      '手动管理：点击输入框上方「🧠 记忆 (N)」可随时查看、新增偏好（如“推导请补全每步微积分细节”）或删除过期记忆。',
      '不破缓存设计：记忆摘要动态注入在最后一条 user 消息里，不会影响静态前缀缓存。'
    ]
  },
  {
    id: 'pdf-md-convert',
    category: 'notes',
    title: '📖 PDF 联动阅读 & 高效公式转 MD',
    badge: '比 OCR 省 95%',
    badgeColor: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300',
    icon: BookOpen,
    summary:
      '中间 PDF 阅读器实时向对话区同步当前页码（已联动 P.xx）；顶部「分页转 MD」支持 AI 高效公式精修，并自动收纳进左侧「MD 文档」栏。',
    whenToUse: '遇到公式乱码的教材页，或想把教材章节转换成干净 Markdown 供长期查阅和精读时。',
    details: [
      '阅读联动：看到哪一页，直接问「这一页的公式怎么推导的」「解释当前页的例题」，系统会自动读取该页及相邻页。',
      'AI 高效公式精修：在「分页转 MD」弹窗中开启后，直接用纯文本模型把 PDF 提取层里的残缺数学符号重构成标准 LaTeX（费用仅为视觉 OCR 的约 1/20）。',
      '专用 MD 文档栏：转换完成后会自动合并 ALL_COMBINED.md 并加入左侧「MD 文档」分栏，方便与原始 PDF 分开管理。'
    ]
  },
  {
    id: 'md-notes',
    category: 'notes',
    title: '📝 MD 笔记栏与 Studio AI 创作',
    badge: 'AI 笔记专属收纳',
    badgeColor: 'bg-pink-500/15 text-pink-700 dark:text-pink-300',
    icon: FileCode2,
    summary:
      '右侧面板专设「MD 笔记」栏目，集中收纳 Studio 生成的学习指南/公式表/习题/思维导图，以及聊天区点击「存入笔记」保存的 AI 精讲内容。',
    whenToUse: '沉淀每章精华笔记、考前速查公式、导出 Markdown 到 Obsidian / Notion / Typora 时。',
    details: [
      '一键沉淀：在 AI 聊天回答右下角点「存入笔记」，会自动提取标题并归档到「MD 笔记」栏，同时在桌面端自动写入本地 `.md` 文件。',
      '完整渲染与编辑：支持搜索、按类型筛选、KaTeX 公式与 Mermaid 导图实时渲染、二次编辑、一键复制源码或下载 `.md` 文件。',
      '本地目录直达：点击右上角文件夹图标，可直接打开本笔记本对应的本地 Markdown 笔记文件夹。'
    ]
  },
  {
    id: 'teacher-mode',
    category: 'core',
    title: '🎓 教学模式、AI 教师卡与专属精通',
    badge: '个性化导师',
    badgeColor: 'bg-blue-500/15 text-blue-700 dark:text-blue-300',
    icon: GraduationCap,
    summary:
      '支持在严谨解析、苏格拉底启发、考试冲刺等模式间自由切换，并可自定义不同学科的 AI 教师人设；顶部「专属精通」提供间隔重复考点卡片。',
    whenToUse: '初学新章用「严谨解析」，检验理解用「苏格拉底」，考前刷题用「考试冲刺」。',
    details: [
      '教师身份卡：可在对话区左侧功能栏切换内置导师（如朗道理论物理导师、严师等）或新建自定义教师卡。',
      '专属学习设定：点击顶栏「学习设定」可给当前笔记本写专属长期规则（如“所有热力学量请采用刘玉鑫教材记号”）。',
      '专属精通：在 PDF 阅读器中划选重点文字可直接加入精通卡片，并在精通页进行分级掌握打卡。'
    ]
  },
  {
    id: 'latex-check',
    category: 'workflow',
    title: '🔧 LaTeX 公式零红字与按需「校公式」',
    badge: '0 Token 瞬时防错',
    badgeColor: 'bg-teal-500/15 text-teal-700 dark:text-teal-300',
    icon: Wrench,
    summary:
      '回复生成结束时仅执行 0 Token 的本地规则修正与容错渲染，绝不在后台偷偷整篇重写烧 Token；如遇个别复杂公式需修复，可按需点击「校公式」。',
    whenToUse: '日常阅读零干扰；仅当发现某条回复里仍有极少数公式排版不理想时手动点「校公式」。',
    details: [
      '本地自动修复：自动处理引用块内的 `$$...$$`、公式内的中文标点、`\\[...\\]` 转换及多余空格。',
      '按需修复：点击单条消息右下角「校公式」才会发起针对性公式修复，彻底杜绝后台隐形 Token 消耗。'
    ]
  },
  {
    id: 'ux-controls',
    category: 'workflow',
    title: '🖐️ 窗口比例、手拖滚动与本地 Agent',
    badge: '高效交互',
    badgeColor: 'bg-slate-500/15 text-slate-700 dark:text-slate-300',
    icon: Hand,
    summary:
      '提供顶部四区拖拽比例条、对话区右侧快速进度条、抓手滚动模式，以及免代理直连本地 Claude / Codex / AGY CLI 的协同模式。',
    whenToUse: '长对话快速回看上下文、调整四栏视野比例或需要本地代码/脚本协同推理时。',
    details: [
      '四区比例条（顶栏中央）：拖动滑块调整「资料 / 阅读 / 对话 / Studio」宽度；单击任意色块可临时隐藏/恢复该窗口；双击重置默认。',
      '对话快速定位：对话区最右侧有一条竖向拖动条（支持按住上下速滑 + 顶/底部一键直达）；开启输入框上方「手拖」按钮可在对话空白处直接按住上下拖动。',
      '流式不抢滚动：AI 回复生成期间不会强行把你拉回底部，你可以边等边安心回看上面的推导。',
      '本地 CLI Agent：对话区左侧图标可切换调用本机已安装的 Claude Code / Codex / AGY CLI，完全走本地官方客户端。'
    ]
  }
];

const CATEGORY_TABS: Array<{ id: 'all' | GuideItem['category']; label: string }> = [
  { id: 'all', label: '全部功能' },
  { id: 'cost', label: '省钱与缓存' },
  { id: 'core', label: 'AI 研读' },
  { id: 'notes', label: 'MD 文档与笔记' },
  { id: 'workflow', label: '交互与技巧' }
];

export const UserGuideView: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'all' | GuideItem['category']>('all');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({
    'pin-chapter': true,
    'agent-db': true,
    'md-notes': true
  });

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return GUIDE_ITEMS.filter((item) => {
      if (category !== 'all' && item.category !== category) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.whenToUse.toLowerCase().includes(q) ||
        item.details.some((d) => d.toLowerCase().includes(q))
      );
    });
  }, [query, category]);

  const toggleItem = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="space-y-3">
      {/* Quick Best-Practice Banner */}
      <div className="rounded-2xl border border-emerald-400/35 bg-emerald-500/[0.07] p-3 text-xs">
        <div className="mb-1 flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
          <Sparkles className="h-3.5 w-3.5 shrink-0" />
          <span>三步高效省钱精读流（推荐）</span>
        </div>
        <ol className="list-decimal space-y-1 pl-4 text-[11px] leading-relaxed text-slate-700 dark:text-slate-200">
          <li>
            打开教材某章，点击对话区 <span className="font-semibold">「📌 锁章缓存」</span>{' '}
            一键锁定当前页所在章（第 2 轮起命中 85%–95% KV-Cache）。
          </li>
          <li>
            用 <span className="font-semibold">严谨解析 / 苏格拉底</span> 连续追问推导，重要回复点{' '}
            <span className="font-semibold">「存入笔记」</span> 自动归档到「MD 笔记」栏。
          </li>
          <li>
            跨书查概念时取消锁章，自动切回 <span className="font-semibold">「🤖 Agent 自主翻书」</span>{' '}
            全库检索。
          </li>
        </ol>
      </div>

      {/* Search & Category Filter */}
      <div className="space-y-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索功能说明（如：锁章、缓存、Token、MD、手拖...）"
            className="w-full rounded-xl border border-slate-300/70 bg-white/70 py-1.5 pl-8 pr-3 text-xs outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {CATEGORY_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setCategory(t.id)}
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                category === t.id
                  ? 'bg-indigo-500 text-white'
                  : 'bg-slate-500/10 text-slate-600 hover:bg-indigo-500/15 dark:text-slate-300'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Guide Cards */}
      <div className={compact ? 'space-y-2' : 'grid grid-cols-1 gap-2.5 md:grid-cols-2'}>
        {filtered.map((item) => {
          const Icon = item.icon;
          const isOpen = Boolean(expandedIds[item.id]) || query.trim().length > 0;
          return (
            <div
              key={item.id}
              className="glass-card rounded-2xl border border-slate-200/60 p-3 transition-colors dark:border-white/10"
            >
              <button
                type="button"
                onClick={() => toggleItem(item.id)}
                className="flex w-full items-start justify-between gap-2 text-left"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Icon className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      {item.title}
                    </span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[9.5px] font-medium ${item.badgeColor}`}
                    >
                      {item.badge}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                    {item.summary}
                  </p>
                </div>
                {isOpen ? (
                  <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                ) : (
                  <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                )}
              </button>

              {isOpen && (
                <div className="mt-2.5 space-y-2 border-t border-slate-200/60 pt-2.5 text-[11px] leading-relaxed dark:border-white/10">
                  <div className="rounded-xl bg-indigo-500/[0.06] px-2.5 py-1.5 text-slate-700 dark:text-slate-200">
                    <span className="font-semibold text-indigo-600 dark:text-indigo-300">
                      适用场景：
                    </span>
                    {item.whenToUse}
                  </div>
                  <ul className="list-disc space-y-1 pl-4 text-slate-600 dark:text-slate-300">
                    {item.details.map((d, i) => (
                      <li key={i}>{d}</li>
                    ))}
                  </ul>
                  {item.tip && (
                    <div className="flex items-start gap-1.5 rounded-xl bg-amber-500/10 px-2.5 py-1.5 text-[10.5px] text-amber-800 dark:text-amber-200">
                      <Terminal className="mt-0.5 h-3 w-3 shrink-0" />
                      <span>{item.tip}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {filtered.length === 0 && (
          <div className="col-span-full rounded-2xl border border-dashed border-slate-300/80 p-4 text-center text-xs text-slate-500 dark:border-white/15">
            没有匹配「{query}」的功能说明，换个关键词试试。
          </div>
        )}
      </div>
    </div>
  );
};
