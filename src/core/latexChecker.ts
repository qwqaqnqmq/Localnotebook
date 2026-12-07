import katex from 'katex';
import { AIProviderProfile } from './types';
import { streamChatCompletion } from './aiClient';

export interface LatexErrorItem {
  expression: string;
  displayMode: boolean;
  error: string;
}

export interface LatexAuditResult {
  valid: boolean;
  totalExpressions: number;
  errors: LatexErrorItem[];
}

/**
 * Deterministic pre-pass fixing the most common LLM LaTeX syntax defects.
 */
export function autoFixCommonLatex(markdown: string): string {
  let out = markdown;

  // 1. Normalize \[ ... \] to $$ ... $$ and \( ... \) to $ ... $
  out = out.replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner: string) => `\n$$\n${inner.trim()}\n$$\n`);
  out = out.replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner: string) => `$${inner.trim()}$`);

  // 2. Wrap bare \begin{align*}...\end{align*} or \begin{equation}...\end{equation} not inside $$
  out = out.replace(
    /(?<!\$\$\s*)(\\begin\{(align\*?|equation\*?|gather\*?|cases)\}[\s\S]*?\\end\{\2\})(?!\s*\$\$)/g,
    (_m, block: string) => `\n$$\n${block}\n$$\n`
  );

  // 3. Replace full-width Chinese punctuation mistakenly placed inside $...$ / $$...$$
  const fixInnerMath = (expr: string) =>
    expr
      .replace(/，/g, ', ')
      .replace(/（/g, '(')
      .replace(/）/g, ')')
      .replace(/：/g, ':')
      .replace(/；/g, ';')
      .replace(/−/g, '-');

  out = out.replace(/\$\$([\s\S]*?)\$\$/g, (_m, inner: string) => `$$\n${fixInnerMath(inner.trim())}\n$$`);
  out = out.replace(/(?<!\$)\$(?!\$)([^$\n]+?)(?<!\$)\$(?!\$)/g, (_m, inner: string) => `$${fixInnerMath(inner)}$`);

  return out;
}

/**
 * Extracts all inline and display LaTeX expressions (ignoring fenced code blocks)
 * and validates each with KaTeX's parser.
 */
export function auditLatexInMarkdown(markdown: string): LatexAuditResult {
  // Strip fenced code blocks so shell $VAR or code doesn't trigger false positives
  const withoutCode = markdown
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`\n]+`/g, '');

  const errors: LatexErrorItem[] = [];
  let totalExpressions = 0;

  // Check display math $$...$$
  const displayRegex = /\$\$([\s\S]*?)\$\$/g;
  let match: RegExpExecArray | null;
  const withoutDisplay = withoutCode.replace(displayRegex, (_full, expr: string) => {
    totalExpressions++;
    try {
      katex.renderToString(expr.trim(), { displayMode: true, throwOnError: true, strict: false });
    } catch (err) {
      errors.push({
        expression: expr.trim().slice(0, 140),
        displayMode: true,
        error: err instanceof Error ? err.message : String(err)
      });
    }
    return '';
  });

  // Check inline math $...$
  const inlineRegex = /(?<!\\)\$([^$\n]+?)(?<!\\)\$/g;
  while ((match = inlineRegex.exec(withoutDisplay)) !== null) {
    const expr = match[1].trim();
    if (!expr || /^\d+(\.\d+)?$/.test(expr)) continue;
    totalExpressions++;
    try {
      katex.renderToString(expr, { displayMode: false, throwOnError: true, strict: false });
    } catch (err) {
      errors.push({
        expression: expr.slice(0, 140),
        displayMode: false,
        error: err instanceof Error ? err.message : String(err)
      });
    }
  }

  return {
    valid: errors.length === 0,
    totalExpressions,
    errors
  };
}

/**
 * Iterative LaTeX verification & LLM self-correction loop (up to maxRounds).
 */
export async function verifyAndRepairLatex(
  content: string,
  provider?: AIProviderProfile,
  maxRounds = 2
): Promise<{
  content: string;
  fixedCount: number;
  audit: LatexAuditResult;
}> {
  let current = autoFixCommonLatex(content);
  let audit = auditLatexInMarkdown(current);
  let fixedCount = current !== content ? 1 : 0;

  if (audit.valid || !provider || (provider.kind !== 'ollama' && !provider.apiKey)) {
    return { content: current, fixedCount, audit };
  }

  for (let round = 0; round < maxRounds && !audit.valid; round++) {
    const errorReport = audit.errors
      .slice(0, 8)
      .map(
        (e, i) =>
          `${i + 1}. (${e.displayMode ? '独立公式' : '行内公式'}) \`${e.expression}\` -> 报错：${e.error}`
      )
      .join('\n');

    const repairMessages: Array<{ role: 'system' | 'user'; content: string }> = [
      {
        role: 'system',
        content:
          '你是专业 LaTeX / KaTeX 排版校对工具。请仅修正下文中的 LaTeX 公式语法错误（如缺少花括号、非法宏、未闭合环境、中文字符直接写在数学环境内需用 \\text{} 包裹等），严禁改动原文语义与引用编号 [1]。直接输出修正后的完整 Markdown，不要添加任何解释前言或代码围栏。'
      },
      {
        role: 'user',
        content: `【KaTeX 检测到以下公式报错】\n${errorReport}\n\n【待修正的 Markdown 原文】\n${current}`
      }
    ];

    try {
      let repaired = '';
      await streamChatCompletion(provider, repairMessages, (delta) => {
        repaired += delta;
      });
      if (repaired.trim().length > 20) {
        current = autoFixCommonLatex(repaired.trim());
        fixedCount += audit.errors.length;
        audit = auditLatexInMarkdown(current);
      } else {
        break;
      }
    } catch {
      break;
    }
  }

  return { content: current, fixedCount, audit };
}
