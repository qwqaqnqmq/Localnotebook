import React, { useEffect, useId, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import mermaid from 'mermaid';
import { Citation } from '../core/types';

mermaid.initialize({
  startOnLoad: false,
  theme: 'neutral',
  securityLevel: 'loose',
  suppressErrorRendering: true
});

function cleanupMermaidOrphans(renderId: string) {
  try {
    document.getElementById(`d${renderId}`)?.remove();
    document.getElementById(renderId)?.remove();
    document
      .querySelectorAll('body > div[id^="dmmd_"], body > svg[id^="mmd_"], body > #d')
      .forEach((el) => el.remove());
  } catch {
    // ignore
  }
}

function MermaidBlock({ chart }: { chart: string }) {
  const id = useId().replace(/:/g, '_');
  const containerRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const renderId = `mmd_${id}`;
    (async () => {
      try {
        const { svg } = await mermaid.render(renderId, chart.trim());
        if (!cancelled && containerRef.current) {
          containerRef.current.innerHTML = svg;
          setError(null);
        }
      } catch (err) {
        cleanupMermaidOrphans(renderId);
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Mermaid 渲染失败');
        }
      } finally {
        cleanupMermaidOrphans(renderId);
      }
    })();
    return () => {
      cancelled = true;
      cleanupMermaidOrphans(renderId);
    };
  }, [chart, id]);

  if (error) {
    return (
      <div className="my-3 rounded-2xl border border-indigo-300/60 bg-indigo-50/70 p-3 text-xs text-indigo-900 dark:border-indigo-800 dark:bg-indigo-950/30 dark:text-indigo-200">
        <div className="mb-1 font-medium">图表渲染提示：{error}</div>
        <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-[11px]">{chart}</pre>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="my-3 overflow-x-auto rounded-2xl border border-slate-200/80 bg-white/90 p-3.5 dark:border-white/10 dark:bg-slate-900/80"
    />
  );
}

interface MarkdownViewProps {
  content: string;
  citations?: Citation[];
  onCitationClick?: (citation: Citation) => void;
}

function sanitizeLatexBody(body: string): string {
  return body
    .replace(/，/g, ', ')
    .replace(/；/g, '; ')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/：/g, ': ')
    .trim();
}

function normalizeMathMarkdown(raw: string): string {
  // Split out fenced code blocks so we never touch code
  const segments = raw.split(/(```[\s\S]*?```)/g);
  return segments
    .map((seg, i) => {
      if (i % 2 === 1) return seg;
      let s = seg;

      // 1. Fix display math $$...$$ broken across blockquote lines ("> $$\nformula\n$$" or "> $$\n> formula\n> $$")
      s = s.replace(
        /(?:^|\n)[ \t]*>[ \t]*\$\$[ \t]*\n([\s\S]*?)\n[ \t]*(?:>[ \t]*)?\$\$[ \t]*(?=\n|$)/g,
        (_m, body: string) => {
          const cleanedBody = sanitizeLatexBody(
            body
              .split('\n')
              .map((line) => line.replace(/^[ \t]*>[ \t]?/, ''))
              .join('\n')
          );
          return `\n\n$$\n${cleanedBody}\n$$\n\n`;
        }
      );

      // 2. Fix single-line blockquote display math "> $$ ... $$"
      s = s.replace(
        /(?:^|\n)[ \t]*>[ \t]*\$\$([^\n]+?)\$\$[ \t]*(?=\n|$)/g,
        (_m, body: string) => `\n\n$$\n${sanitizeLatexBody(body)}\n$$\n\n`
      );

      // 3. Normalize \[ ... \] and \( ... \) to $$ ... $$ and $ ... $
      s = s.replace(
        /\\\[([\s\S]*?)\\\]/g,
        (_m, body: string) => `\n\n$$\n${sanitizeLatexBody(body)}\n$$\n\n`
      );
      s = s.replace(
        /\\\(([^\n]*?)\\\)/g,
        (_m, body: string) => `$${sanitizeLatexBody(body)}$`
      );

      // 4. Clean display math $$...$$ bodies (Chinese punctuation & surrounding newlines)
      s = s.replace(/\$\$([\s\S]*?)\$\$/g, (_m, body: string) => {
        const cleaned = sanitizeLatexBody(body);
        return cleaned ? `\n\n$$\n${cleaned}\n$$\n\n` : '';
      });

      // 5. Fix inline math "$ formula $" with accidental leading/trailing spaces (remark-math rejects them!)
      s = s.replace(/(?<!\$)\$(?!\$)[ \t]+([^$\n]+?)[ \t]+\$(?!\$)/g, (_m, body: string) => {
        // Avoid touching currency like "$ 100 $"
        if (/^\d+(?:\.\d+)?$/.test(body.trim())) return _m;
        return `$${sanitizeLatexBody(body)}$`;
      });

      return s;
    })
    .join('');
}

const MarkdownViewInner: React.FC<MarkdownViewProps> = ({
  content,
  citations,
  onCitationClick
}) => {
  const citationClickRef = useRef(onCitationClick);
  citationClickRef.current = onCitationClick;

  const processed = React.useMemo(() => {
    const normalized = normalizeMathMarkdown(content);
    if (!citations || citations.length === 0) return normalized;
    // Skip replacing [n] inside code or math blocks
    const parts = normalized.split(/(```[\s\S]*?```|\$\$[\s\S]*?\$\$|\$[^$\n]+?\$)/g);
    return parts
      .map((part, idx) => {
        if (idx % 2 === 1) return part;
        return part.replace(/\[(\d+)\](?!\()/g, (full, numStr) => {
          const num = Number(numStr);
          const found = citations.find((c) => c.index === num);
          if (!found) return full;
          return `[${num}](#cite-${num})`;
        });
      })
      .join('');
  }, [content, citations]);

  return (
    <div className="claude-prose prose prose-slate dark:prose-invert max-w-[70ch] text-[15.5px] leading-[1.82] break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { strict: false, throwOnError: false, errorColor: 'inherit' }]]}
        components={{
          a({ href, children, ...props }) {
            if (href && href.startsWith('#cite-') && citations && citationClickRef.current) {
              const num = Number(href.replace('#cite-', ''));
              const cite = citations.find((c) => c.index === num);
              if (cite) {
                return (
                  <button
                    type="button"
                    onClick={() => citationClickRef.current?.(cite)}
                    title={`${cite.sourceTitle}${cite.pageNumber ? ` · 第 ${cite.pageNumber} 页` : ''}`}
                    className="mx-0.5 inline-flex items-center justify-center rounded-full bg-indigo-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-700 transition-colors hover:bg-indigo-500/25 dark:bg-indigo-400/20 dark:text-indigo-200 dark:hover:bg-indigo-400/35 align-baseline"
                  >
                    {children}
                  </button>
                );
              }
            }
            return (
              <a
                href={href}
                target="_blank"
                rel="noreferrer"
                className="text-indigo-600 underline underline-offset-2 dark:text-indigo-400"
                {...props}
              >
                {children}
              </a>
            );
          },
          code({ className, children, ...props }) {
            const match = /language-(\w+)/.exec(className || '');
            const lang = match?.[1];
            const codeText = String(children).replace(/\n$/, '');
            if (lang === 'mermaid') {
              return <MermaidBlock chart={codeText} />;
            }
            if (!className) {
              return (
                <code
                  className="rounded-md bg-indigo-500/10 px-1.5 py-0.5 font-mono text-[12.5px] text-indigo-800 dark:bg-indigo-400/15 dark:text-indigo-200"
                  {...props}
                >
                  {children}
                </code>
              );
            }
            return (
              <pre className="my-2.5 overflow-x-auto rounded-2xl bg-slate-950/90 p-3.5 text-xs text-slate-100">
                <code className={className} {...props}>
                  {children}
                </code>
              </pre>
            );
          },
          table({ children }) {
            return (
              <div className="my-3 overflow-x-auto rounded-2xl border border-slate-200/80 dark:border-white/10">
                <table className="min-w-full divide-y divide-slate-200/80 text-xs dark:divide-white/10">
                  {children}
                </table>
              </div>
            );
          },
          th({ children }) {
            return (
              <th className="bg-indigo-500/10 px-3 py-2 text-left font-semibold dark:bg-indigo-400/10">
                {children}
              </th>
            );
          },
          td({ children }) {
            return (
              <td className="border-t border-slate-200/70 px-3 py-2 dark:border-white/10">
                {children}
              </td>
            );
          }
        }}
      >
        {processed}
      </ReactMarkdown>
    </div>
  );
};

export const MarkdownView = React.memo(
  MarkdownViewInner,
  (prev, next) => prev.content === next.content && prev.citations === next.citations
);
