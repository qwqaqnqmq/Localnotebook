import { ChatMessage, Chunk, Citation, SearchHit, Source } from './types';
import { formatSeconds } from './courseParser';

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'is', 'are', 'was', 'were',
  'for', 'on', 'with', 'as', 'by', 'that', 'this', 'it', 'be', 'from', 'at',
  '的', '了', '和', '是', '在', '我', '有', '就', '不', '人', '都', '一', '一个',
  '上', '也', '很', '到', '说', '要', '去', '你', '会', '着', '没有', '看', '好',
  '请', '帮', '一下', '什么', '怎么', '如何', '为什么', '本书', '这本', '资料'
]);

// High-frequency STEM bilingual dictionary for zh <-> en cross-lingual recall
const BILINGUAL_EXPANSIONS: Array<[RegExp, string]> = [
  [/拉格朗日|lagrang/i, '拉格朗日 lagrange lagrangian euler-lagrange'],
  [/哈密顿|hamilton/i, '哈密顿 hamilton hamiltonian canonical'],
  [/辛流形|辛几何|symplectic/i, '辛流形 辛几何 symplectic manifold form'],
  [/变分|最小作用量|variational/i, '变分 最小作用量 variational action principle'],
  [/特征值|特征向量|eigen/i, '特征值 特征向量 eigenvalue eigenvector diagonalization'],
  [/奇异值|svd/i, '奇异值 svd singular value decomposition'],
  [/正交|内积|orthogonal/i, '正交 内积 orthogonal inner product gram-schmidt'],
  [/行列式|determinant/i, '行列式 determinant'],
  [/线性变换|矩阵|linear transformation/i, '线性变换 矩阵 linear transformation matrix'],
  [/向量空间|子空间|vector space/i, '向量空间 子空间 vector space subspace basis'],
  [/熵|热力学第二定律|entropy/i, '熵 热力学第二定律 entropy thermodynamic reversible'],
  [/卡诺|热机|carnot/i, '卡诺 热机 carnot cycle efficiency'],
  [/麦克斯韦|玻尔兹曼|boltzmann|maxwell/i, '麦克斯韦 玻尔兹曼 maxwell boltzmann distribution'],
  [/正则系综|配分函数|partition/i, '正则系综 配分函数 canonical ensemble partition function'],
  [/相变|临界|phase transition/i, '相变 临界 phase transition critical'],
  [/薛定谔|波函数|schrodinger/i, '薛定谔 波函数 schrodinger wave function'],
  [/厄米|算符|hermitian/i, '厄米 算符 hermitian operator'],
  [/微扰|perturbation/i, '微扰 perturbation'],
  [/傅里叶|fourier/i, '傅里叶 fourier transform series'],
  [/梯度|散度|旋度|nabla/i, '梯度 散度 旋度 gradient divergence curl nabla']
];

const BROAD_OVERVIEW_PATTERN =
  /整本书|全书|这本书|总览|概览|总结|脉络|框架|大纲|目录|主要内容|讲了什么|核心内容|核心框架|知识体系|整体结构|summary|overview|outline|table of contents/i;

export function expandAcademicQuery(query: string): string {
  const extras: string[] = [];
  for (const [re, exp] of BILINGUAL_EXPANSIONS) {
    if (re.test(query)) extras.push(exp);
  }
  return extras.length ? `${query} ${extras.join(' ')}` : query;
}

export function isBroadOverviewQuery(query: string): boolean {
  return BROAD_OVERVIEW_PATTERN.test(query);
}

/** Extract explicit page numbers mentioned in query like "第120页" or "p.120" */
export function extractExplicitPages(query: string): number[] {
  const pages = new Set<number>();
  const re = /(?:第\s*(\d{1,4})\s*页|\bp\.?\s*(\d{1,4})\b)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(query)) !== null) {
    const n = Number(m[1] || m[2]);
    if (Number.isFinite(n) && n >= 1) pages.add(n);
  }
  return Array.from(pages);
}

export function tokenizeText(text: string): string[] {
  const tokens: string[] = [];
  const lower = text.toLowerCase();

  // Extract English words, numbers, and LaTeX command tokens like \nabla, \psi
  const wordMatches = lower.match(/\\[a-z]+|[a-z0-9_]+/g);
  if (wordMatches) {
    for (const w of wordMatches) {
      if (w.length > 1 && !STOP_WORDS.has(w)) {
        tokens.push(w);
      }
    }
  }

  // Extract CJK characters and form both unigrams and bigrams for accurate Chinese retrieval
  const cjkRuns = lower.match(/[\u4e00-\u9fff]+/g);
  if (cjkRuns) {
    for (const run of cjkRuns) {
      for (let i = 0; i < run.length; i++) {
        const ch = run[i];
        if (!STOP_WORDS.has(ch)) {
          tokens.push(ch);
        }
        if (i + 1 < run.length) {
          tokens.push(run.slice(i, i + 2));
        }
      }
    }
  }

  return tokens;
}

export function scoreChunksBM25(
  query: string,
  chunks: Chunk[],
  k1 = 1.5,
  b = 0.75
): Array<{ chunk: Chunk; score: number }> {
  if (chunks.length === 0) return [];
  const expandedQuery = expandAcademicQuery(query);
  const queryTokens = tokenizeText(expandedQuery);
  if (queryTokens.length === 0) return [];

  const docTokensList = chunks.map((c) => tokenizeText(c.text));
  const avgLen =
    docTokensList.reduce((acc, dt) => acc + dt.length, 0) / Math.max(1, chunks.length);

  const uniqueQueryTerms = Array.from(new Set(queryTokens));
  const df = new Map<string, number>();
  for (const term of uniqueQueryTerms) {
    df.set(term, 0);
  }

  const termFreqsPerDoc = docTokensList.map((dt) => {
    const tf = new Map<string, number>();
    for (const t of dt) {
      if (df.has(t)) {
        tf.set(t, (tf.get(t) || 0) + 1);
      }
    }
    for (const term of tf.keys()) {
      df.set(term, (df.get(term) || 0) + 1);
    }
    return { tf, len: dt.length };
  });

  const N = chunks.length;
  const results: Array<{ chunk: Chunk; score: number }> = [];

  for (let i = 0; i < chunks.length; i++) {
    const { tf, len } = termFreqsPerDoc[i];
    let score = 0;

    for (const term of queryTokens) {
      const freq = tf.get(term) || 0;
      if (freq === 0) continue;
      const docFreq = df.get(term) || 0;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const denom = freq + k1 * (1 - b + (b * len) / Math.max(1, avgLen));
      score += idf * ((freq * (k1 + 1)) / denom);
    }

    if (score > 0) {
      const ch = chunks[i];
      const txtHead = ch.text.slice(0, 260);
      const asksExercise = /习题|练习|例题|题解|作业|考题/i.test(query);
      // Downrank front-matter (preface/copyright/printed TOC) so body chapters always win
      if (
        ch.heading !== '__TOC__' &&
        (ch.pageNumber ?? 99) <= 14 &&
        /(前言|序言|目录|出版说明|编者的话|版权|ISBN|Contents)/i.test(txtHead)
      ) {
        score *= 0.4;
      }
      // Downrank pure exercise pages unless user explicitly asked for exercises
      if (!asksExercise && /(?:^|\s)(习题|思考题)\s*\d*/.test(txtHead)) {
        score *= 0.62;
      }
      // Slight boost for core textbook derivation / theorem / law sections
      if (/(定律|定理|方程|公式|证明|推导|§\s*\d+)/.test(txtHead)) {
        score *= 1.15;
      }
      results.push({ chunk: ch, score });
    }
  }

  results.sort((a, b) => b.score - a.score);
  return results;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export function scoreChunksVector(
  queryEmbedding: number[],
  chunks: Chunk[]
): Array<{ chunk: Chunk; score: number }> {
  const results: Array<{ chunk: Chunk; score: number }> = [];
  for (const chunk of chunks) {
    if (!chunk.embedding || chunk.embedding.length === 0) continue;
    const score = cosineSimilarity(queryEmbedding, chunk.embedding);
    if (score > 0) {
      results.push({ chunk, score });
    }
  }
  results.sort((a, b) => b.score - a.score);
  return results;
}

/**
 * Stratified full-book sampling evenly spanning page 1 -> last page of all active sources.
 */
export function sampleFullBookStratified(chunks: Chunk[], count: number): Chunk[] {
  const contentChunks = chunks.filter((c) => c.heading !== '__TOC__');
  if (contentChunks.length <= count) return contentChunks;
  const result: Chunk[] = [];
  const step = contentChunks.length / count;
  for (let i = 0; i < count; i++) {
    const idx = Math.min(contentChunks.length - 1, Math.floor(i * step));
    result.push(contentChunks[idx]);
  }
  return result;
}

export function hybridRetrieve(
  query: string,
  chunks: Chunk[],
  sourcesById: Map<string, Source>,
  topK = 16,
  queryEmbedding?: number[],
  options?: { expandNeighbors?: boolean }
): SearchHit[] {
  const expandNeighbors = options?.expandNeighbors !== false;
  const activeChunks = chunks.filter((c) => {
    const src = sourcesById.get(c.sourceId);
    return src ? src.enabled : true;
  });

  if (activeChunks.length === 0) return [];

  // Separate Book TOC metadata chunks from regular body chunks
  const tocChunks = activeChunks.filter((c) => c.heading === '__TOC__');
  const bodyChunks = activeChunks.filter((c) => c.heading !== '__TOC__');

  // Build quick neighbor lookup map by (sourceId, chunkIndex)
  const chunkLookup = new Map<string, Chunk>();
  for (const c of bodyChunks) {
    chunkLookup.set(`${c.sourceId}::${c.chunkIndex}`, c);
  }

  const selected: Array<{ chunk: Chunk; score: number }> = [];
  const seenIds = new Set<string>();
  const addUnique = (chunk: Chunk, score: number) => {
    if (seenIds.has(chunk.id)) return;
    seenIds.add(chunk.id);
    selected.push({ chunk, score });
  };

  // 1. Explicit page reference match (e.g. "第 290 页" / "p.290")
  const explicitPages = extractExplicitPages(query);
  if (explicitPages.length > 0) {
    for (const p of explicitPages) {
      const pageMatches = bodyChunks.filter(
        (c) => c.pageNumber !== undefined && Math.abs(c.pageNumber - p) <= 1
      );
      for (const m of pageMatches.slice(0, 4)) {
        addUnique(m, 10 - Math.abs((m.pageNumber ?? p) - p));
      }
    }
  }

  // 2. Broad / Overview / Full-book query: inject TOC + stratified full-book coverage!
  const broad = isBroadOverviewQuery(query);
  if (broad) {
    for (const toc of tocChunks.slice(0, 3)) {
      addUnique(toc, 5.0);
    }
    const stratifiedBudget = Math.max(8, Math.floor(topK * 0.65));
    for (const s of sampleFullBookStratified(bodyChunks, stratifiedBudget)) {
      if (selected.length >= topK) break;
      addUnique(s, 0.5);
    }
  }

  // 3. Lexical BM25 + Vector RRF over ALL body chunks (all 600+ pages!)
  const bm25Ranked = scoreChunksBM25(query, bodyChunks).slice(0, Math.max(topK * 4, 48));
  const vectorRanked = queryEmbedding
    ? scoreChunksVector(queryEmbedding, bodyChunks).slice(0, Math.max(topK * 4, 48))
    : [];

  const rrfScores = new Map<string, { chunk: Chunk; score: number }>();
  const K = 60;

  bm25Ranked.forEach((item, idx) => {
    const add = 1 / (K + idx + 1);
    const prev = rrfScores.get(item.chunk.id);
    rrfScores.set(item.chunk.id, {
      chunk: item.chunk,
      score: (prev?.score || 0) + add
    });
  });

  vectorRanked.forEach((item, idx) => {
    const add = 1.15 / (K + idx + 1);
    const prev = rrfScores.get(item.chunk.id);
    rrfScores.set(item.chunk.id, {
      chunk: item.chunk,
      score: (prev?.score || 0) + add
    });
  });

  const merged = Array.from(rrfScores.values()).sort((a, b) => b.score - a.score);

  // Multi-source diversity pass: when multiple sources are enabled, guarantee top hits across books
  const enabledSourceIds = Array.from(new Set(bodyChunks.map((c) => c.sourceId)));
  if (enabledSourceIds.length > 1 && merged.length > 0) {
    const perSourceCap = Math.max(2, Math.ceil((topK * 0.7) / enabledSourceIds.length) + 2);
    const counts = new Map<string, number>();
    for (const item of merged) {
      if (selected.length >= topK) break;
      const c = counts.get(item.chunk.sourceId) || 0;
      if (c < perSourceCap) {
        addUnique(item.chunk, item.score);
        counts.set(item.chunk.sourceId, c + 1);
      }
    }
  }

  // Fill remaining slots with highest RRF scores
  for (const item of merged) {
    if (selected.length >= topK) break;
    addUnique(item.chunk, item.score);
  }

  // If still fewer than topK (e.g. generic prompt with zero lexical overlap), fill with full-book stratified samples + TOC
  if (selected.length === 0) {
    for (const toc of tocChunks.slice(0, 2)) addUnique(toc, 0.2);
    for (const s of sampleFullBookStratified(bodyChunks, topK)) {
      if (selected.length >= topK) break;
      addUnique(s, 0.01);
    }
  } else if (!broad && tocChunks.length > 0 && selected.length < topK) {
    // Include TOC as a lightweight structural anchor if slots allow
    addUnique(tocChunks[0], 0.005);
  }

  // 4. Neighbor Context Expansion: attach adjacent chunk text so cross-page derivations are never cut in half
  const finalHits = selected.slice(0, topK).map(({ chunk, score }) => {
    const src = sourcesById.get(chunk.sourceId);
    let enrichedChunk = chunk;

    if (expandNeighbors && chunk.heading !== '__TOC__') {
      const nextChunk = chunkLookup.get(`${chunk.sourceId}::${chunk.chunkIndex + 1}`);
      if (nextChunk && !seenIds.has(nextChunk.id)) {
        enrichedChunk = {
          ...chunk,
          text: `${chunk.text}\n[续上文${nextChunk.pageNumber && nextChunk.pageNumber !== chunk.pageNumber ? ` · 第 ${nextChunk.pageNumber} 页` : ''}] ${nextChunk.text.slice(0, 480)}`
        };
      }
    }

    return {
      chunk: enrichedChunk,
      sourceTitle: src?.title || '未知资料',
      sourceType: src?.type || 'pdf',
      notebookId: chunk.notebookId,
      score,
      snippet: makeSnippet(chunk.text, query)
    };
  });

  return finalHits;
}

export function makeSnippet(text: string, query: string, maxLen = 240): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const terms = tokenizeText(expandAcademicQuery(query)).filter((t) => t.length >= 2);
  let bestIdx = 0;
  for (const term of terms) {
    const idx = clean.toLowerCase().indexOf(term.toLowerCase());
    if (idx !== -1) {
      bestIdx = Math.max(0, idx - 40);
      break;
    }
  }
  const slice = clean.slice(bestIdx, bestIdx + maxLen);
  return (bestIdx > 0 ? '...' : '') + slice + (bestIdx + maxLen < clean.length ? '...' : '');
}

export function formatLocationLabel(hit: {
  sourceTitle: string;
  pageNumber?: number;
  heading?: string;
  timestampSec?: number;
}): string {
  const parts = [hit.sourceTitle];
  if (hit.heading === '__TOC__') {
    parts.push('全书目录结构');
  } else {
    if (hit.pageNumber) parts.push(`第 ${hit.pageNumber} 页`);
    if (hit.heading) parts.push(hit.heading);
  }
  if (hit.timestampSec !== undefined && hit.timestampSec >= 0) {
    parts.push(formatSeconds(hit.timestampSec));
  }
  return parts.join(' · ');
}

export function buildRagPrompt(
  question: string,
  hits: SearchHit[],
  history: ChatMessage[]
): {
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  citations: Citation[];
} {
  const citations: Citation[] = hits.map((hit, idx) => ({
    index: idx + 1,
    chunkId: hit.chunk.id,
    sourceId: hit.chunk.sourceId,
    sourceTitle: hit.sourceTitle,
    sourceType: hit.sourceType,
    pageNumber: hit.chunk.pageNumber,
    heading: hit.chunk.heading === '__TOC__' ? '全书目录' : hit.chunk.heading,
    timestampSec: hit.chunk.timestampSec,
    snippet: hit.snippet
  }));

  const contextBlocks = hits
    .map((hit, idx) => {
      const label = formatLocationLabel({
        sourceTitle: hit.sourceTitle,
        pageNumber: hit.chunk.pageNumber,
        heading: hit.chunk.heading,
        timestampSec: hit.chunk.timestampSec
      });
      return `[${idx + 1}] (${label})\n${hit.chunk.text}`;
    })
    .join('\n\n---\n\n');

  const systemPrompt = [
    '你是 LocalNotebook 学术研究助手，严格基于用户提供的本地学习资料回答问题。',
    '核心规则：',
    '1. 优先依据下方带编号的【参考资料】作答，并在对应论断末尾使用方括号编号引用，例如 [1]、[2]。不要编造不存在的引用编号。',
    '2. 若参考资料未覆盖问题或证据不足，请明确指出资料中的空白，再结合通用学科知识补充并注明“（通用知识补充）”。',
    '3. 所有数学公式请使用标准 LaTeX 语法渲染：行内公式用 $...$，独立公式块用 $$...$$。',
    '4. 回答语言与用户提问保持一致（默认简体中文），条理清晰、推导严谨。',
    '',
    '【参考资料】',
    contextBlocks || '（当前笔记本暂无启用的参考资料）'
  ].join('\n');

  const recentHistory = history.slice(-6).map((m) => ({
    role: m.role as 'user' | 'assistant',
    content: m.content
  }));

  return {
    messages: [
      { role: 'system', content: systemPrompt },
      ...recentHistory,
      { role: 'user', content: question }
    ],
    citations
  };
}
