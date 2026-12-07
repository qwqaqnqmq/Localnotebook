import { fetchEmbedding, streamChatCompletion, ChatCompletionMessage, StreamUsage } from './aiClient';
import {
  AIProviderProfile,
  AgentDbTraceStep,
  AgentMemoryItem,
  BookChapterEntry,
  ChatMessage,
  MasteryCard,
  ReadingPosition,
  SearchHit,
  Source
} from './types';
import { PlatformAPI } from '../platform/types';

interface AgentToolCall {
  tool: 'get_book_toc' | 'search_book' | 'read_pages' | 'done';
  sourceId?: string;
  query?: string;
  pageStart?: number;
  pageEnd?: number;
  startPage?: number;
  endPage?: number;
  topK?: number;
}

const FOLLOWUP_PATTERN =
  /没看懂|看不懂|不懂|不太懂|再讲|讲细|细一点|具体|为什么|怎么推|怎么来|推导|继续|往下|下一节|下一页|上一页|前面|刚才|上面|这个|那个|这里|举例|例子|证明|展开|然后呢|还有吗|帮我画|总结一下|通俗|大白话|换个说法|再解释|why|how|continue|explain more|detail|example|previous|next/i;

const CURRENT_PAGE_PATTERN =
  /这一页|这页|当前页|本页|正在看|右边|右侧|左边|左侧|此处|当前这页|这上面|屏幕里|this page|current page/i;

const COMPLEX_AGENT_PATTERN =
  /第[一二三四五六七八九十百\d]+[章节篇部讲]|chapter\s*\d+|对比|比较|区别|联系|呼应|综合|全书|整本书|框架|大纲|脉络|梳理|复习|教我|系统讲|从头讲|怎么从.*推|跨章/i;

export function isFollowUpQuestion(question: string): boolean {
  const q = question.trim();
  if (!q) return false;
  // Only treat as follow-up when it genuinely contains referential/follow-up wording,
  // NOT merely because the question is short (e.g. "讲热流" or "什么是熵增" is a NEW topic!)
  if (q.length <= 36 && FOLLOWUP_PATTERN.test(q)) return true;
  return false;
}

export function isCurrentPageQuery(question: string): boolean {
  return CURRENT_PAGE_PATTERN.test(question);
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  let other = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x4e00 && code <= 0x9fff) cjk++;
    else other++;
  }
  return Math.ceil(cjk * 0.65 + other * 0.28);
}

export interface TurnCostEstimate {
  inputTokens: number;
  outputTokens: number;
  plannerTokens: number;
  totalTokens: number;
  costRmb: number;
  costLabel: string;
}

export function estimateTurnCost(
  provider: AIProviderProfile | undefined,
  promptChars: number,
  outputChars: number,
  plannerInputTokens = 0,
  plannerOutputTokens = 0,
  cachedInputRatio = 0,
  realUsage?: StreamUsage | null
): TurnCostEstimate {
  const hasReal = Boolean(realUsage && realUsage.totalTokens > 0);
  const mainIn = hasReal ? realUsage!.promptTokens : Math.ceil(promptChars * 0.52);
  const mainOut = hasReal ? realUsage!.completionTokens : Math.ceil(outputChars * 0.52);
  const inputTokens = mainIn + plannerInputTokens;
  const outputTokens = mainOut + plannerOutputTokens;
  const totalTokens = hasReal
    ? realUsage!.totalTokens + plannerInputTokens + plannerOutputTokens
    : inputTokens + outputTokens;

  if (!provider || provider.kind === 'ollama') {
    return {
      inputTokens,
      outputTokens,
      plannerTokens: plannerInputTokens + plannerOutputTokens,
      totalTokens,
      costRmb: 0,
      costLabel: `${hasReal ? '' : '~'}${(totalTokens / 1000).toFixed(1)}k tok · 本地免费`
    };
  }

  const modelLower = (provider.model || '').toLowerCase();
  // RMB per 1M tokens (missIn / hitIn / out)
  let missInPerM = 2.0;
  let hitInPerM = 0.5;
  let outPerM = 8.0;
  if (modelLower.includes('flash') && modelLower.includes('deepseek')) {
    // DeepSeek-V4-Flash (average off-peak/peak; cache hit is 50x cheaper!)
    missInPerM = 1.5;
    hitInPerM = 0.03;
    outPerM = 6.0;
  } else if (modelLower.includes('reasoner') || modelLower.includes('r1')) {
    missInPerM = 4.0;
    hitInPerM = 1.0;
    outPerM = 16.0;
  } else if (modelLower.includes('gemini') && modelLower.includes('flash')) {
    missInPerM = 1.1;
    hitInPerM = 0.28;
    outPerM = 4.4;
  } else if (modelLower.includes('gpt-4o-mini')) {
    missInPerM = 1.1;
    hitInPerM = 0.55;
    outPerM = 4.4;
  } else if (modelLower.includes('gpt-4o') || modelLower.includes('claude')) {
    missInPerM = 18.0;
    hitInPerM = 4.5;
    outPerM = 72.0;
  }

  const hitTokens = hasReal
    ? Math.min(inputTokens, Math.max(0, realUsage!.cachedTokens))
    : Math.round(inputTokens * Math.max(0, Math.min(0.96, cachedInputRatio)));
  const missTokens = Math.max(0, inputTokens - hitTokens);
  const effectiveRatio = inputTokens > 0 ? hitTokens / inputTokens : 0;
  const costRmb =
    (missTokens / 1_000_000) * missInPerM +
    (hitTokens / 1_000_000) * hitInPerM +
    (outputTokens / 1_000_000) * outPerM;
  const costStr = costRmb < 0.001 ? '<¥0.001' : `¥${costRmb.toFixed(4)}`;
  const cacheNote = hasReal
    ? ` · 实测缓存${Math.round(effectiveRatio * 100)}%`
    : cachedInputRatio >= 0.7
      ? ` · 缓存~${Math.round(cachedInputRatio * 100)}%`
      : '';
  return {
    inputTokens,
    outputTokens,
    plannerTokens: plannerInputTokens + plannerOutputTokens,
    totalTokens,
    costRmb,
    costLabel: `${hasReal ? '实测 ' : '~'}${(totalTokens / 1000).toFixed(1)}k tok · ${costStr}${cacheNote}`
  };
}

function makePageHit(
  source: Source | undefined,
  sourceId: string,
  sourceTitle: string,
  notebookId: string,
  pageNumber: number,
  text: string,
  score: number
): SearchHit {
  return {
    chunk: {
      id: `page-${sourceId}-${pageNumber}`,
      sourceId,
      notebookId,
      chunkIndex: pageNumber * 1000,
      text,
      pageNumber
    },
    sourceTitle: source?.title || sourceTitle || '教材资料',
    sourceType: source?.type || 'pdf',
    notebookId,
    score,
    snippet: text.slice(0, 320)
  };
}

function makeTocHit(
  source: Source | undefined,
  sourceId: string,
  sourceTitle: string,
  notebookId: string,
  tocText: string
): SearchHit {
  return {
    chunk: {
      id: `toc-${sourceId}`,
      sourceId,
      notebookId,
      chunkIndex: -1,
      text: tocText,
      pageNumber: 1,
      heading: '__TOC__'
    },
    sourceTitle: source?.title || sourceTitle || '教材目录',
    sourceType: source?.type || 'pdf',
    notebookId,
    score: 24,
    snippet: tocText.slice(0, 320)
  };
}

function parseAgentPlan(raw: string): AgentToolCall[] {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const tryParse = (str: string): AgentToolCall[] | null => {
    try {
      const parsed = JSON.parse(str);
      if (Array.isArray(parsed)) return parsed.filter((x) => x && typeof x.tool === 'string');
      if (parsed && Array.isArray(parsed.actions)) {
        return parsed.actions.filter((x: AgentToolCall) => x && typeof x.tool === 'string');
      }
      if (parsed && typeof parsed.tool === 'string') return [parsed];
    } catch {
      // ignore
    }
    return null;
  };

  const direct = tryParse(cleaned);
  if (direct) return direct;

  const arrMatch = cleaned.match(/\[[\s\S]*\]/);
  if (arrMatch) {
    const res = tryParse(arrMatch[0]);
    if (res) return res;
  }
  const objMatch = cleaned.match(/\{[\s\S]*\}/);
  if (objMatch) {
    const res = tryParse(objMatch[0]);
    if (res) return res;
  }
  return [];
}

/**
 * Token Budgeter + Deduplicator:
 * Prevents redundant chunks and keeps total injected context within a strict char budget
 * so we never waste tokens while preserving full coverage.
 */
function budgetAndDedupHits(
  primary: SearchHit[],
  secondary: SearchHit[],
  maxItems: number,
  maxTotalChars: number,
  prevTurnPageKeys: Set<string>,
  isFollowUp: boolean
): SearchHit[] {
  const seen = new Set<string>();
  const out: SearchHit[] = [];
  let totalChars = 0;

  const tryPush = (h: SearchHit, allowTrim: boolean) => {
    if (out.length >= maxItems) return;
    const pageKey =
      h.chunk.pageNumber != null ? `${h.chunk.sourceId}:${h.chunk.pageNumber}` : '';
    const key =
      h.chunk.heading === '__TOC__'
        ? `toc:${h.chunk.sourceId}`
        : h.chunk.id.startsWith('page-') && pageKey
          ? `page:${pageKey}`
          : `chunk:${h.chunk.sourceId}:${h.chunk.chunkIndex}`;
    if (seen.has(key)) return;

    // Anti-repeat token guard: if NOT a follow-up and exact same page was just sent last turn,
    // compress it to a short reminder instead of re-sending 1500 duplicate chars
    let text = h.chunk.text;
    if (!isFollowUp && pageKey && prevTurnPageKeys.has(pageKey) && text.length > 420) {
      text = `${text.slice(0, 360)}…（上轮已精读本页，略去重复段落）`;
    }

    const remaining = maxTotalChars - totalChars;
    if (remaining < 180) return;
    if (text.length > remaining) {
      if (!allowTrim) return;
      text = `${text.slice(0, remaining - 20)}…`;
    }

    seen.add(key);
    totalChars += text.length;
    out.push({
      ...h,
      chunk: { ...h.chunk, text }
    });
  };

  for (const h of primary) tryPush(h, true);
  for (const h of secondary) tryPush(h, true);
  return out;
}

export function buildMemoryPromptSummary(
  memories: AgentMemoryItem[],
  masteryCards: MasteryCard[]
): string {
  const lines: string[] = [];
  const catLabel: Record<AgentMemoryItem['category'], string> = {
    progress: '学习进度',
    weakness: '历史薄弱点',
    mastered: '已掌握',
    preference: '学习偏好',
    note: '备忘'
  };

  for (const m of memories.slice(0, 8)) {
    lines.push(`- [${catLabel[m.category] || '记忆'}] ${m.content}${m.sourceRef ? ` (${m.sourceRef})` : ''}`);
  }

  const weakCards = masteryCards.filter((c) => c.level < 2).slice(0, 6);
  if (weakCards.length > 0) {
    lines.push(
      `- [课程精通·待攻克/模糊考点] ${weakCards
        .map((c) => `${c.concept}(${c.level === 0 ? '待攻克' : '模糊'})`)
        .join('、')}`
    );
  }

  return lines.join('\n').slice(0, 700);
}

/**
 * Zero-Token deterministic learning memory updater:
 * Automatically records reading progress and struggled concepts without burning any extra LLM tokens.
 */
export async function autoRecordLearningMemory(params: {
  platform: PlatformAPI;
  notebookId: string;
  question: string;
  readingPosition?: ReadingPosition | null;
  citedPages: Array<{ sourceTitle: string; pageNumber?: number }>;
  existingMemories: AgentMemoryItem[];
}): Promise<boolean> {
  const { platform, notebookId, question, readingPosition, citedPages, existingMemories } = params;
  const now = Date.now();
  let changed = false;

  // 1. Update reading progress memory (single upsert slot per notebook)
  const activeBook =
    readingPosition?.sourceTitle || citedPages[0]?.sourceTitle || '';
  const activePage = readingPosition?.pageNumber || citedPages[0]?.pageNumber;
  const chapterMatch = question.match(/第[一二三四五六七八九十百\d]+[章节篇部讲]|Chapter\s*\d+/i);

  if (activeBook && (activePage || chapterMatch)) {
    const progressText = `正在学习《${activeBook.slice(0, 22)}》${
      chapterMatch ? `${chapterMatch[0]} ` : ''
    }${activePage ? `P.${activePage}` : ''}`.trim();
    const existingProg = existingMemories.find((m) => m.category === 'progress');
    if (!existingProg || existingProg.content !== progressText) {
      await platform.upsertAgentMemory({
        id: existingProg?.id || `mem-progress-${notebookId}`,
        notebookId,
        category: 'progress',
        content: progressText,
        sourceRef: activePage ? `P.${activePage}` : undefined,
        createdAt: existingProg?.createdAt || now,
        updatedAt: now
      });
      changed = true;
    }
  }

  // 2. Record weakness if user explicitly expresses confusion about a concept
  if (/没看懂|看不懂|不太懂|卡住了|搞混|容易错|记不住/i.test(question) && question.length >= 6) {
    const cleanQ = question
      .replace(/^(老师|请|帮我|这个|这段|这里|我)?(还是|实在|有点)?/g, '')
      .trim()
      .slice(0, 48);
    const alreadyExists = existingMemories.some(
      (m) => m.category === 'weakness' && m.content.includes(cleanQ.slice(0, 12))
    );
    if (cleanQ.length >= 4 && !alreadyExists) {
      await platform.upsertAgentMemory({
        id: crypto.randomUUID(),
        notebookId,
        category: 'weakness',
        content: cleanQ,
        sourceRef: activePage ? `P.${activePage}` : undefined,
        createdAt: now,
        updatedAt: now
      });
      changed = true;
    }
  }

  return changed;
}

export interface SmartRetrievalParams {
  platform: PlatformAPI;
  provider: AIProviderProfile;
  notebookId: string;
  notebookTitle: string;
  question: string;
  history: ChatMessage[];
  sources: Source[];
  topK: number;
  agentMode: boolean;
  readingPosition?: ReadingPosition | null;
  signal?: AbortSignal;
  onTrace?: (steps: AgentDbTraceStep[]) => void;
}

export interface SmartRetrievalResult {
  hits: SearchHit[];
  trace: AgentDbTraceStep[];
  memorySummary: string;
  plannerInputTokens: number;
  plannerOutputTokens: number;
  inheritedTopic?: string;
}

export async function runSmartRetrieval(
  params: SmartRetrievalParams
): Promise<SmartRetrievalResult> {
  const {
    platform,
    provider,
    notebookId,
    notebookTitle,
    question,
    history,
    sources,
    topK,
    agentMode,
    readingPosition,
    signal,
    onTrace
  } = params;

  const enabledSources = sources.filter((s) => s.enabled);
  const sourcesById = new Map(sources.map((s) => [s.id, s]));
  const trace: AgentDbTraceStep[] = [];
  const collectedHits: SearchHit[] = [];
  let plannerInputTokens = 0;
  let plannerOutputTokens = 0;

  const emitTrace = () => onTrace?.([...trace]);
  const pushStep = (
    tool: AgentDbTraceStep['tool'],
    label: string,
    detail?: string,
    status: 'running' | 'done' = 'running'
  ): AgentDbTraceStep => {
    const step: AgentDbTraceStep = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      tool,
      label,
      detail,
      status
    };
    trace.push(step);
    emitTrace();
    return step;
  };

  // Load persistent Agent memories + Mastery Cards in parallel (0 LLM tokens, ~1ms)
  const [memories, masteryCards] = await Promise.all([
    platform.listAgentMemories(notebookId).catch(() => [] as AgentMemoryItem[]),
    platform.listMasteryCards(notebookId).catch(() => [] as MasteryCard[])
  ]);
  const memorySummary = buildMemoryPromptSummary(memories, masteryCards);
  if (memorySummary) {
    pushStep(
      'memory',
      '加载长期学习记忆',
      `${memories.length} 条记忆 · ${masteryCards.filter((c) => c.level < 2).length} 个待攻克考点`,
      'done'
    );
  }

  if (enabledSources.length === 0) {
    return { hits: [], trace, memorySummary, plannerInputTokens: 0, plannerOutputTokens: 0 };
  }

  const lastUserMsg = [...history].reverse().find((m) => m.role === 'user');
  const lastAssistantMsg = [...history].reverse().find((m) => m.role === 'assistant');
  const prevTurnPageKeys = new Set<string>(
    (lastAssistantMsg?.citations || [])
      .filter((c) => c.sourceId && c.pageNumber != null)
      .map((c) => `${c.sourceId}:${c.pageNumber}`)
  );

  // -------------------------------------------------------------------------
  // 1. PDF Current-Page Linking (0 planner tokens!)
  // -------------------------------------------------------------------------
  const mentionsCurrentPage = isCurrentPageQuery(question);
  if (readingPosition && readingPosition.pageNumber && mentionsCurrentPage) {
    const p = readingPosition.pageNumber;
    const step = pushStep(
      'reading_pos',
      `联动阅读器当前页 P.${p}`,
      `《${readingPosition.sourceTitle.slice(0, 18)}》P.${Math.max(1, p - 1)}–${p + 1}`
    );
    try {
      const res = await platform.readSourcePages(
        readingPosition.sourceId,
        Math.max(1, p - 1),
        p + 1
      );
      if (res && res.pages.length > 0) {
        const src = sourcesById.get(readingPosition.sourceId);
        for (const pg of res.pages) {
          collectedHits.push(
            makePageHit(
              src,
              res.sourceId,
              res.title,
              notebookId,
              pg.pageNumber,
              pg.text,
              pg.pageNumber === p ? 42 : 30
            )
          );
        }
      }
    } catch {
      // ignore
    }
    step.status = 'done';
    emitTrace();
  }

  // -------------------------------------------------------------------------
  // 2. Follow-up Context Auto-Inheritance (0 planner tokens!)
  // -------------------------------------------------------------------------
  const isFollowUp = isFollowUpQuestion(question);
  let effectiveQuery = question;
  let inheritedTopic: string | undefined;

  if (isFollowUp && (lastUserMsg || lastAssistantMsg?.citations?.length)) {
    const prevTopic = lastUserMsg?.content?.trim().slice(0, 90) || '';
    const prevCitations = (lastAssistantMsg?.citations || []).filter(
      (c) => c.sourceId && c.pageNumber != null
    );

    if (prevTopic) {
      inheritedTopic = prevTopic;
      effectiveQuery = `${question} ${prevTopic}`;
    }

    if (prevCitations.length > 0) {
      const bySource = new Map<string, number[]>();
      for (const c of prevCitations) {
        if (!c.sourceId || !c.pageNumber) continue;
        const arr = bySource.get(c.sourceId) || [];
        if (!arr.includes(c.pageNumber)) arr.push(c.pageNumber);
        bySource.set(c.sourceId, arr);
      }

      const firstEntry = bySource.entries().next().value as [string, number[]] | undefined;
      if (firstEntry) {
        const [srcId, pages] = firstEntry;
        pages.sort((a, b) => a - b);
        const src = sourcesById.get(srcId);
        const isAdvanceForward = /继续|往下|接下来|下一节|下一页|往后|后面|然后呢|下一部分|next/i.test(
          question
        );
        const maxBookPage = src?.pageCount || 9999;
        const anchorStart = isAdvanceForward
          ? Math.min(maxBookPage, pages[pages.length - 1] + 1)
          : pages[0];
        const anchorEnd = isAdvanceForward
          ? Math.min(maxBookPage, anchorStart + 7)
          : Math.min(anchorStart + 3, pages[pages.length - 1]);
        const step = pushStep(
          isAdvanceForward ? 'read_pages' : 'inherit',
          isAdvanceForward
            ? `顺页往后翻阅 P.${anchorStart}–${anchorEnd}`
            : `自动继承上轮上下文`,
          `${src?.title ? `《${src.title.slice(0, 16)}》` : ''}P.${anchorStart}${anchorEnd > anchorStart ? `–${anchorEnd}` : ''}`
        );
        try {
          const res = await platform.readSourcePages(srcId, anchorStart, anchorEnd);
          if (res && res.pages.length > 0) {
            for (const pg of res.pages) {
              collectedHits.push(
                makePageHit(src, res.sourceId, res.title, notebookId, pg.pageNumber, pg.text, 34)
              );
            }
          }
        } catch {
          // ignore
        }
        step.status = 'done';
        emitTrace();
      }
    }
  }

  // -------------------------------------------------------------------------
  // 3. Smart Router: When Agent Mode is ON, ALWAYS run the compact Agent Planner
  //    for study questions (even short ones like "讲热流" or "熵增"!), only skipping
  //    for pure current-page / explicit-page / pure referential follow-ups.
  // -------------------------------------------------------------------------
  const explicitPageOnly = /第\s*\d+\s*页|\bp\.?\s*\d+/i.test(question) && !COMPLEX_AGENT_PATTERN.test(question);
  const pureReferentialFollowUp =
    isFollowUp &&
    /没看懂|看不懂|再讲|讲细|细一点|继续|往下|举个例子|通俗|换个说法|再解释|为什么/i.test(question) &&
    collectedHits.length >= 2;

  const shouldRunAgentPlanner =
    agentMode &&
    !signal?.aborted &&
    !mentionsCurrentPage &&
    !explicitPageOnly &&
    !pureReferentialFollowUp;

  if (shouldRunAgentPlanner) {
    // Load cached structured chapter map (0 tokens to build, <2ms from SQLite!)
    const chStep = pushStep('chapter_map', '读取全书章节索引缓存');
    let chapters: BookChapterEntry[] = [];
    try {
      chapters = await platform.getBookChapterMap(notebookId);
    } catch {
      chapters = [];
    }
    chStep.detail = `${chapters.length} 个章节结构块`;
    chStep.status = 'done';
    emitTrace();

    const compactChapterMap =
      chapters.length > 0
        ? chapters
            .slice(0, 28)
            .map(
              (ch) =>
                `[${ch.sourceId.slice(0, 8)}] ${ch.title} (P.${ch.startPage}–${ch.endPage})${
                  ch.keywords.length > 0 ? ` 关键词:${ch.keywords.slice(0, 5).join('/')}` : ''
                }`
            )
            .join('\n')
        : enabledSources
            .map((s) => `[${s.id.slice(0, 8)}] 《${s.title}》 (${s.pageCount ?? '?'}页)`)
            .join('\n');

    const sourceIdLookup = new Map<string, string>();
    for (const s of enabledSources) {
      sourceIdLookup.set(s.id, s.id);
      sourceIdLookup.set(s.id.slice(0, 8), s.id);
    }
    const resolveSourceId = (rawId?: string): string | undefined => {
      if (!rawId) return undefined;
      const clean = String(rawId).replace(/[\[\]"'\s]/g, '');
      return sourceIdLookup.get(clean) || sourceIdLookup.get(clean.slice(0, 8));
    };

    const readingInfo = readingPosition?.pageNumber
      ? `当前阅读: 《${readingPosition.sourceTitle.slice(0, 18)}》P.${readingPosition.pageNumber}/${readingPosition.totalPages ?? '?'}`
      : '';

    // KV-CACHE CRITICAL: Keep plannerSystem 100% STATIC (no changing readingInfo inside!)
    // so DeepSeek/OpenAI caches the entire book chapter map at 75% discount!
    const plannerSystem = `你是本地数据库翻书 Agent。请根据【全书章节索引缓存】决定要调用的工具，只输出纯 JSON 数组，不要解释。
【章节索引】
${compactChapterMap}
【工具】
1.{"tool":"read_pages","sourceId":"8位ID","startPage":起始页,"endPage":结束页} (若区间<=16页则逐页连续精读；若传入整章大区间如57-127则自动覆盖全章所有小节！)
2.{"tool":"search_book","query":"多组同义专业词，如 热流 热传导 傅里叶定律","sourceId":"可选8位ID","pageStart":可选,"pageEnd":可选,"topK":10} (全书或章节内检索)
3.{"tool":"get_book_toc","sourceId":"可选8位ID"} (查看详细印刷目录以定位精确小节页码)
4.{"tool":"done"} (已读到核心正文页时立即结束)
规则：
- 若用户要学整章（如“讲第二章”），直接把整章的 startPage..endPage 传给 read_pages，系统会自动覆盖全章所有小节！
- 若用户问具体概念（如“热流”“熵增”），先在对应章节区间 search_book 并自动扩展同义专业词，再调 read_pages 精读连续正文页。
- 每次最多3个工具，最多2轮；拿到所需正文原文立刻返回 [{"tool":"done"}]。`;

    const recentDialog = history
      .slice(-4)
      .map((m) => {
        const cites =
          m.citations && m.citations.length > 0
            ? ` [已翻页:${m.citations
                .slice(0, 4)
                .map((c) => `P.${c.pageNumber ?? '?'}`)
                .join(',')}]`
            : '';
        return `${m.role === 'user' ? '问' : '答'}: ${m.content.slice(0, 110)}${cites}`;
      })
      .join('\n');

    const plannerMessages: ChatCompletionMessage[] = [
      { role: 'system', content: plannerSystem },
      {
        role: 'user',
        content: [
          readingInfo ? `【阅读器状态】${readingInfo}` : '',
          recentDialog ? `【最近对话与已翻页码】\n${recentDialog}` : '',
          `【当前提问】\n${question}`
        ]
          .filter(Boolean)
          .join('\n\n')
      }
    ];

    const executedKeys = new Set<string>();
    const MAX_ROUNDS = 2;

    for (let round = 0; round < MAX_ROUNDS; round++) {
      if (signal?.aborted) break;

      plannerInputTokens += estimateTokens(plannerMessages.map((m) => m.content).join('\n'));
      let planText = '';
      try {
        planText = await streamChatCompletion(provider, plannerMessages, () => {}, signal);
      } catch {
        break;
      }
      plannerOutputTokens += estimateTokens(planText);

      const actions = parseAgentPlan(planText).slice(0, 3);
      if (actions.length === 0 || actions.every((a) => a.tool === 'done')) break;

      const observations: string[] = [];
      let executedAny = false;

      for (const act of actions) {
        if (act.tool === 'done') continue;
        const resolvedId = resolveSourceId(act.sourceId);
        const callKey = JSON.stringify([
          act.tool,
          resolvedId || '',
          act.query || '',
          act.pageStart ?? act.startPage ?? '',
          act.pageEnd ?? act.endPage ?? ''
        ]);
        if (executedKeys.has(callKey)) continue;
        executedKeys.add(callKey);
        executedAny = true;

        if (act.tool === 'get_book_toc') {
          const step = pushStep('toc', '查看详细印刷目录');
          try {
            const tocs = await platform.getBookToc(notebookId, resolvedId);
            for (const t of tocs) {
              collectedHits.push(
                makeTocHit(sourcesById.get(t.sourceId), t.sourceId, t.title, notebookId, t.toc)
              );
            }
            observations.push(
              tocs.map((t) => `《${t.title.slice(0, 16)}》目录:\n${t.toc.slice(0, 1100)}`).join('\n')
            );
          } catch {
            observations.push('[目录读取失败]');
          }
          step.status = 'done';
          emitTrace();
        } else if (act.tool === 'search_book' && act.query) {
          const rangeText =
            act.pageStart || act.pageEnd
              ? `P.${act.pageStart ?? 1}–${act.pageEnd ?? '末页'}`
              : '全书';
          const step = pushStep('search', `检索「${act.query.slice(0, 16)}」`, rangeText);
          try {
            const hits = await platform.searchNotebookRange(notebookId, act.query, {
              sourceId: resolvedId,
              pageStart: act.pageStart,
              pageEnd: act.pageEnd,
              topK: Math.min(10, Math.max(4, act.topK ?? 8))
            });
            collectedHits.push(...hits);
            observations.push(
              `search("${act.query}",${rangeText}) 命中${hits.length}段: ` +
                hits
                  .slice(0, 5)
                  .map((h) => `P.${h.chunk.pageNumber ?? '?'}:${h.chunk.text.slice(0, 120)}`)
                  .join(' | ')
            );
          } catch {
            observations.push('[检索失败]');
          }
          step.status = 'done';
          emitTrace();
        } else if (act.tool === 'read_pages') {
          const targetId = resolvedId || readingPosition?.sourceId || enabledSources[0]?.id;
          const sp = Math.max(1, Number(act.startPage ?? act.pageStart ?? 1));
          const ep = Math.max(sp, Math.min(sp + 120, Number(act.endPage ?? act.pageEnd ?? sp + 6)));
          const src = targetId ? sourcesById.get(targetId) : undefined;
          const step = pushStep(
            'read_pages',
            ep - sp >= 16 ? `全章覆盖精读 P.${sp}–${ep}` : `精读 P.${sp}${ep > sp ? `–${ep}` : ''}`,
            src ? `《${src.title.slice(0, 18)}》` : undefined
          );
          try {
            if (targetId) {
              const res = await platform.readSourcePages(targetId, sp, ep);
              if (res && res.pages.length > 0) {
                for (const pg of res.pages) {
                  collectedHits.push(
                    makePageHit(src, res.sourceId, res.title, notebookId, pg.pageNumber, pg.text, 34)
                  );
                }
                observations.push(
                  `read_pages(P.${sp}-${ep}) 读到${res.pages.length}页: ` +
                    res.pages.map((pg) => `P.${pg.pageNumber}:${pg.text.slice(0, 140)}`).join(' | ')
                );
              }
            }
          } catch {
            observations.push('[读页失败]');
          }
          step.status = 'done';
          emitTrace();
        }
      }

      if (!executedAny || collectedHits.length >= Math.min(topK, 24)) break;
      plannerMessages.push({ role: 'assistant', content: planText });
      plannerMessages.push({
        role: 'user',
        content: `${observations.join('\n')}\n资料已够请返回 [{"tool":"done"}]，不够请继续输出 JSON 工具调用。`
      });
    }
  }

  // -------------------------------------------------------------------------
  // 4. Hybrid Retrieval (Fast Route or Supplement)
  // -------------------------------------------------------------------------
  const needSupplement = collectedHits.length < Math.min(6, topK);
  let baseHits: SearchHit[] = [];
  if (needSupplement && !signal?.aborted) {
    const step = shouldRunAgentPlanner
      ? pushStep('fallback', '补充全书混合检索', `Top-${topK}`)
      : null;
    try {
      const queryEmbedding = await fetchEmbedding(provider, effectiveQuery);
      baseHits = await platform.retrieveForChat(
        notebookId,
        effectiveQuery,
        topK,
        queryEmbedding
      );
    } catch {
      baseHits = await platform.retrieveForChat(notebookId, effectiveQuery, topK);
    }
    if (step) {
      step.status = 'done';
      emitTrace();
    }
  }

  // Strict Token Budgeter: honors user's Top-K (16 -> 12.8k chars, 24 -> 22k chars, 32 -> 30k chars)
  const maxTotalChars = Math.max(7000, Math.min(32000, topK * 920));
  const finalHits = budgetAndDedupHits(
    collectedHits,
    baseHits,
    Math.max(topK, 16),
    maxTotalChars,
    prevTurnPageKeys,
    isFollowUp
  );

  return {
    hits: finalHits,
    trace,
    memorySummary,
    plannerInputTokens,
    plannerOutputTokens,
    inheritedTopic
  };
}
