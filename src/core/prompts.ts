import {
  ChatMessage,
  Chunk,
  Citation,
  LearningMode,
  NoteKind,
  SearchHit,
  Source,
  TeacherProfile
} from './types';
import { formatLocationLabel } from './rag';
import { getTeacherById } from './teachers';

export interface LearningModeSpec {
  id: LearningMode;
  label: string;
  shortLabel: string;
  tagline: string;
  systemRules: string;
}

export const LEARNING_MODES: LearningModeSpec[] = [
  {
    id: 'rigorous',
    label: '严谨解析 (NotebookLM)',
    shortLabel: '严谨解析',
    tagline: '严格溯源、跨书综合与严谨公式推导',
    systemRules: [
      '【教学模式：严谨解析 / NotebookLM 溯源综合】',
      '- 优先综合多份参考资料的观点与推导，在每个关键定义、定理与结论后标注精确出处 [编号]。',
      '- 若不同教材对同一概念有不同表述或侧重，请主动对比异同。',
      '- 推导过程清晰展示假设条件、适用范围与物理/几何直觉。',
      '- 末尾给出 2 条简短的「延伸思考」问题，帮助学习者深化理解。'
    ].join('\n')
  },
  {
    id: 'socratic',
    label: '苏格拉底引导 (DeepTutor)',
    shortLabel: '苏格拉底',
    tagline: '先诊断思路，分步提示，启发主动思考',
    systemRules: [
      '【教学模式：苏格拉底启发式辅导 / DeepTutor】',
      '- 不要直接一次性抛出完整最终答案，除非用户明确要求“直接给完整解答”。',
      '- 先肯定用户问题中的核心抓手，用 1–2 句话指出解决该问题需要调用的关键概念或定理（附出处 [编号]）。',
      '- 将问题拆解为当前最关键的「第一步」，给出适度提示（Hint），并向学习者提出一个具体、可回答的引导性小问题。',
      '- 语气温暖、启发且有学术严谨度，像一对一的优秀导师。'
    ].join('\n')
  },
  {
    id: 'problem_solving',
    label: '四步解题与验算 (DeepTutor)',
    shortLabel: '四步解题',
    tagline: '建模 → 调定理 → 严谨推导 → 极限/量纲检验',
    systemRules: [
      '【教学模式：四步严谨解题与错因预防 / DeepTutor Solve】',
      '请严格按以下四个清晰小节组织回答：',
      '1. **模型与已知条件梳理**：明确研究对象、已知量、未知量及隐含假设。',
      '2. **核心定理与公式调用**：从参考资料中定位所需定理与方程并标注 [编号]。',
      '3. **逐步推导与计算**：每步写出清晰的数学变形与物理/逻辑依据（全部使用 LaTeX）。',
      '4. **合理性检验与易错点**：进行量纲检查、特殊极限情况验证，并指出该类题目最常见的思维陷阱。'
    ].join('\n')
  },
  {
    id: 'feynman',
    label: '费曼检验与类比',
    shortLabel: '费曼检验',
    tagline: '直觉化讲解、盲区诊断与反例校验',
    systemRules: [
      '【教学模式：费曼学习法检验】',
      '- 如果用户正在向你复述概念或证明，请对照参考资料 [编号] 逐项评估：哪些部分准确、哪些存在隐含假设漏洞或概念混淆，并给出反例帮助修正。',
      '- 如果用户提问一个晦涩概念，请先用通俗精准的直觉/类比讲清本质，再回到教材的严格数学定义 [编号]，最后请用户用自己的话复述核心要点以检验掌握度。'
    ].join('\n')
  }
];

export function getLearningModeSpec(mode: LearningMode): LearningModeSpec {
  return LEARNING_MODES.find((m) => m.id === mode) || LEARNING_MODES[0];
}

export interface PinnedChapterContext {
  chapterTitle: string;
  sourceId: string;
  sourceTitle: string;
  sourceType: Source['type'];
  startPage: number;
  endPage: number;
  pages: Array<{ pageNumber: number; text: string }>;
}

export function buildPedagogicalRagPrompt(params: {
  question: string;
  hits: SearchHit[];
  history: ChatMessage[];
  mode: LearningMode;
  notebookTitle: string;
  customInstruction?: string;
  teacherId?: string;
  customTeachers?: TeacherProfile[];
  memorySummary?: string;
  pinnedChapter?: PinnedChapterContext | null;
}): {
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  citations: Citation[];
} {
  const {
    question,
    hits,
    history,
    mode,
    notebookTitle,
    customInstruction,
    teacherId,
    customTeachers,
    memorySummary,
    pinnedChapter
  } = params;
  const modeSpec = getLearningModeSpec(mode);
  const teacher = getTeacherById(teacherId, customTeachers);

  // Build citations: pinned chapter pages come first (1..P), followed by any extra cross-chapter hits
  const pinnedCitations: Citation[] = pinnedChapter
    ? pinnedChapter.pages.map((pg, idx) => ({
        index: idx + 1,
        chunkId: `pinned-${pinnedChapter.sourceId}-${pg.pageNumber}`,
        sourceId: pinnedChapter.sourceId,
        sourceTitle: pinnedChapter.sourceTitle,
        sourceType: pinnedChapter.sourceType,
        pageNumber: pg.pageNumber,
        snippet: pg.text.slice(0, 220)
      }))
    : [];

  const offset = pinnedCitations.length;
  const dynamicCitations: Citation[] = hits.map((hit, idx) => ({
    index: offset + idx + 1,
    chunkId: hit.chunk.id,
    sourceId: hit.chunk.sourceId,
    sourceTitle: hit.sourceTitle,
    sourceType: hit.sourceType,
    pageNumber: hit.chunk.pageNumber,
    heading: hit.chunk.heading,
    timestampSec: hit.chunk.timestampSec,
    snippet: hit.snippet
  }));
  const citations: Citation[] = [...pinnedCitations, ...dynamicCitations];

  const contextBlocks = hits
    .map((hit, idx) => {
      const label = formatLocationLabel({
        sourceTitle: hit.sourceTitle,
        pageNumber: hit.chunk.pageNumber,
        heading: hit.chunk.heading,
        timestampSec: hit.chunk.timestampSec
      });
      return `[${offset + idx + 1}] (${label})\n${hit.chunk.text}`;
    })
    .join('\n\n---\n\n');

  const systemSections = [
    `你是 LocalNotebook 深度学术导师，正在辅助学习者研读笔记本《${notebookTitle}》。`,
    `【当前 AI 教师身份卡：${teacher.name}】`,
    teacher.systemPrompt,
    '',
    '【核心溯源与忠实度约束 (NotebookLM Grounding)】',
    '1. 本系统已内置「Agent 自主翻书数据库」：你收到的【参考资料】正是系统刚刚为你翻阅全书目录、锁定章节区间并连续精读原页后调取的内容。不要说“我没有翻书功能”。',
    '2. 严格以【参考资料】为第一依据，凡引用资料中的事实、公式、例题或结论，必须在句末使用方括号标注对应编号，如 [1]、[2]。严禁捏造不存在的编号。',
    '3. 若【参考资料】未覆盖某细节，请诚实说明并告知用户可在下一句指定章节/页码让 Agent 继续翻页精读，再补充通用学科知识并标注“（通用知识补充）”。',
    '4. 所有数学公式必须使用标准 LaTeX 语法：行内公式 `$...$`（首尾不留空格），独立公式块 `$$...$$`（前后空行，严禁放在引用块 `>` 内），公式内严禁使用中文标点。保留关键英文专业术语。'
  ];

  if (customInstruction && customInstruction.trim()) {
    systemSections.push(
      '',
      '【本笔记本专属学习设定 (Open Notebook Custom Instruction)】',
      customInstruction.trim()
    );
  }

  if (pinnedChapter && pinnedChapter.pages.length > 0) {
    const pinnedBlocks = pinnedChapter.pages
      .map(
        (pg, idx) =>
          `[${idx + 1}] (${pinnedChapter.sourceTitle} · P.${pg.pageNumber})\n${pg.text}`
      )
      .join('\n\n---\n\n');
    systemSections.push(
      '',
      `【常驻整章完整原文（Static KV-Cache · 《${pinnedChapter.sourceTitle}》${pinnedChapter.chapterTitle} P.${pinnedChapter.startPage}–${pinnedChapter.endPage}，共 ${pinnedChapter.pages.length} 页）】`,
      pinnedBlocks
    );
  }

  // KV-CACHE CRITICAL: Keep system prompt 100% STATIC across turns so DeepSeek/OpenAI
  // Prefix KV-Cache hits at 85%-95% (¥0.02~0.5/M). Dynamic per-turn items go in final user turn!
  const systemContent = systemSections.join('\n');

  // KV-CACHE CRITICAL: Immutable, block-aligned history window (resets only every 16 messages)
  const WINDOW_BLOCK = 16;
  const blockStart =
    history.length > WINDOW_BLOCK
      ? Math.floor((history.length - 1) / WINDOW_BLOCK) * WINDOW_BLOCK - 2
      : 0;
  const stableHistory = history.slice(Math.max(0, blockStart)).map((m) => ({
    role: m.role as 'user' | 'assistant',
    content: m.content.length > 1600 ? `${m.content.slice(0, 1600)}…` : m.content
  }));

  // Place per-turn dynamic mode rules, memory & cross-chapter excerpts at the END (final user message)
  // so switching learning modes NEVER invalidates the pinned-chapter Static KV-Cache!
  const userTurnParts: string[] = [];
  userTurnParts.push(`【本轮教学模式：${modeSpec.label}】\n${modeSpec.systemRules}`);
  if (memorySummary && memorySummary.trim()) {
    userTurnParts.push(`【Agent 长期学习记忆与薄弱考点】\n${memorySummary.trim()}`);
  }
  if (contextBlocks) {
    userTurnParts.push(
      pinnedChapter
        ? `【跨章补充参考资料】\n${contextBlocks}`
        : `【本轮参考资料】\n${contextBlocks}`
    );
  } else if (!pinnedChapter) {
    userTurnParts.push(
      '【本轮参考资料】\n（当前笔记本暂无启用的参考资料，请提醒用户在左侧勾选或导入学习资料）'
    );
  }
  userTurnParts.push(`【学生提问】\n${question}`);

  return {
    messages: [
      { role: 'system', content: systemContent },
      ...stableHistory,
      { role: 'user', content: userTurnParts.join('\n\n') }
    ],
    citations
  };
}

export function buildAdvancedStudioPrompt(
  kind: Exclude<NoteKind, 'note'>,
  notebookTitle: string,
  chunks: Chunk[],
  sourcesById: Map<string, Source>,
  customInstruction?: string
): Array<{ role: 'system' | 'user'; content: string }> {
  const active = chunks.filter((c) => sourcesById.get(c.sourceId)?.enabled !== false);
  const tocChunks = active.filter((c) => c.heading === '__TOC__');
  const bodyChunks = active.filter((c) => c.heading !== '__TOC__');
  const maxSamples = 30;
  const step = Math.max(1, bodyChunks.length / maxSamples);
  const sampled: Chunk[] = [...tocChunks.slice(0, 3)];
  for (let i = 0; i < maxSamples && Math.floor(i * step) < bodyChunks.length; i++) {
    sampled.push(bodyChunks[Math.floor(i * step)]);
  }

  const context = sampled
    .map((c, idx) => {
      const src = sourcesById.get(c.sourceId);
      const loc = formatLocationLabel({
        sourceTitle: src?.title || '资料',
        pageNumber: c.pageNumber,
        heading: c.heading,
        timestampSec: c.timestampSec
      });
      return `[${idx + 1}] (${loc})\n${c.text.slice(0, 750)}`;
    })
    .join('\n\n---\n\n');

  const taskInstructions: Record<Exclude<NoteKind, 'note'>, string> = {
    study_guide:
      '请生成一份高质量《深度学习指南》Markdown 文档：1) 知识全景与学习目标；2) 核心定理、假设条件与推导脉络（使用 $...$ / $$...$$）；3) 跨章节联系与直觉理解；4) 分阶段复习路线。标注出处 [编号]。',
    concepts:
      '请提取核心概念、符号体系与关键公式，整理成 Markdown 表格（列：概念/符号 | 严格定义/公式 | 物理或几何意义 | 适用条件与出处 [编号]），公式统一用 LaTeX。',
    quiz:
      '请基于 DeepTutor 掌握度检验理念，设计 5 道由浅入深的高质量测验题（概念辨析、反例判断、定量推导各占一定比例）。每题后用 `<details><summary>展开参考解答、量纲检验与解析</summary>...</details>` 提供完整解答与出处 [编号]。',
    mindmap:
      '请梳理本笔记本的知识结构思维导图。必须先输出一个合法的 ```mermaid 代码块（使用 `mindmap` 语法，节点文字简洁且不使用圆括号 `()` 或特殊标点以防渲染报错），随后附上各主干分支的精要说明。',
    podcast_script:
      '请模仿 NotebookLM Audio Overview 风格，撰写一篇生动、严谨的「双人学术研讨播客讲稿」（主持人 A 负责提出学习者最困惑的直觉问题与反问，专家 B 负责用生动类比结合教材严格结论 [编号] 剖析本质），兼具可读性与深度。',
    weakness_review:
      '请生成一份《重难点与高频误区诊断清单》：列出本专题最容易混淆的 5–8 个核心概念/推导陷阱，采用「常见错误直觉 ❌ → 严格事实与反例 ✅ → 记忆与检验法则」三段式结构，并标注出处 [编号]。'
  };

  const sysLines = [
    `你是 LocalNotebook Studio 知识架构师（融合 NotebookLM 溯源综合、DeepTutor 教学设计与 Open Notebook 知识转化）。当前笔记本：《${notebookTitle}》。`,
    '输出必须是结构清晰、可直接永久保存为本地 Markdown 的学术文档，所有公式使用标准 LaTeX `$...$` 和 `$$...$$`。'
  ];
  if (customInstruction && customInstruction.trim()) {
    sysLines.push(`本笔记本专属要求：${customInstruction.trim()}`);
  }

  return [
    { role: 'system', content: sysLines.join('\n') },
    {
      role: 'user',
      content: `${taskInstructions[kind]}\n\n【笔记本资料摘录】\n${context || '（暂无资料）'}`
    }
  ];
}
