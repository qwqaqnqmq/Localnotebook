import { WebResearchItem } from './types';

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchWithTimeout(url: string, timeoutMs = 9000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'LocalNotebook/1.0 (Academic Research Client)'
      }
    });
  } finally {
    clearTimeout(timer);
  }
}

async function searchArxiv(query: string, limit = 4): Promise<WebResearchItem[]> {
  try {
    const q = encodeURIComponent(query);
    const url = `https://export.arxiv.org/api/query?search_query=all:${q}&start=0&max_results=${limit}&sortBy=relevance`;
    const res = await fetchWithTimeout(url);
    if (!res.ok) return [];
    const xml = await res.text();
    const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) || [];
    const items: WebResearchItem[] = [];

    for (const entry of entries) {
      const idMatch = entry.match(/<id>([^<]+)<\/id>/);
      const titleMatch = entry.match(/<title>([\s\S]*?)<\/title>/);
      const summaryMatch = entry.match(/<summary>([\s\S]*?)<\/summary>/);
      const publishedMatch = entry.match(/<published>(\d{4})/);
      const authorMatches = Array.from(entry.matchAll(/<name>([^<]+)<\/name>/g)).map((m) => m[1]);

      if (!idMatch || !titleMatch) continue;
      const absUrl = idMatch[1].trim();
      const pdfUrl = absUrl.replace('/abs/', '/pdf/') + '.pdf';

      items.push({
        id: `arxiv_${absUrl}`,
        title: decodeXmlEntities(titleMatch[1]),
        url: absUrl,
        pdfUrl,
        sourceName: 'arXiv',
        category: 'paper',
        snippet: summaryMatch ? decodeXmlEntities(summaryMatch[1]).slice(0, 320) : '',
        authors: authorMatches.slice(0, 3).join(', '),
        year: publishedMatch ? Number(publishedMatch[1]) : undefined
      });
    }
    return items;
  } catch {
    return [];
  }
}

async function searchOpenAlex(query: string, limit = 4): Promise<WebResearchItem[]> {
  try {
    const q = encodeURIComponent(query);
    const url = `https://api.openalex.org/works?search=${q}&per-page=${limit}&select=id,title,publication_year,cited_by_count,primary_location,open_access,authorships`;
    const res = await fetchWithTimeout(url);
    if (!res.ok) return [];
    const json = (await res.json()) as {
      results?: Array<{
        id: string;
        title?: string;
        publication_year?: number;
        cited_by_count?: number;
        open_access?: { oa_url?: string };
        primary_location?: { landing_page_url?: string; pdf_url?: string };
        authorships?: Array<{ author?: { display_name?: string } }>;
      }>;
    };

    const items: WebResearchItem[] = [];
    for (const w of json.results || []) {
      if (!w.title) continue;
      const landingUrl =
        w.primary_location?.landing_page_url || w.open_access?.oa_url || w.id;
      const pdfUrl = w.primary_location?.pdf_url || w.open_access?.oa_url || undefined;
      const authors = (w.authorships || [])
        .map((a) => a.author?.display_name)
        .filter(Boolean)
        .slice(0, 3)
        .join(', ');

      items.push({
        id: `oa_${w.id}`,
        title: w.title,
        url: landingUrl,
        pdfUrl,
        sourceName: 'OpenAlex 学术库',
        category: 'paper',
        snippet: `发表年份：${w.publication_year ?? '未知'} · 被引 ${w.cited_by_count ?? 0} 次${
          pdfUrl ? ' · 提供开放获取 PDF' : ''
        }`,
        authors,
        year: w.publication_year,
        citationsCount: w.cited_by_count
      });
    }
    return items;
  } catch {
    return [];
  }
}

async function searchWikipedia(query: string): Promise<WebResearchItem[]> {
  const hasCjk = /[\u4e00-\u9fff]/.test(query);
  const lang = hasCjk ? 'zh' : 'en';
  try {
    const q = encodeURIComponent(query);
    const url = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${q}&srlimit=2&format=json&origin=*`;
    const res = await fetchWithTimeout(url);
    if (!res.ok) return [];
    const json = (await res.json()) as {
      query?: {
        search?: Array<{ pageid: number; title: string; snippet: string }>;
      };
    };

    return (json.query?.search || []).map((item) => ({
      id: `wiki_${lang}_${item.pageid}`,
      title: item.title,
      url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(item.title)}`,
      sourceName: lang === 'zh' ? '维基百科 (中文)' : 'Wikipedia',
      category: 'encyclopedia',
      snippet: item.snippet.replace(/<[^>]+>/g, '').trim()
    }));
  } catch {
    return [];
  }
}

export function buildCuratedCourseLinks(query: string): WebResearchItem[] {
  const q = encodeURIComponent(query);
  return [
    {
      id: `course_mit_${q}`,
      title: `MIT OpenCourseWare — ${query}`,
      url: `https://ocw.mit.edu/search/?q=${q}`,
      sourceName: 'MIT OCW 公开课',
      category: 'course',
      snippet: '麻省理工学院开放课程：含完整英文讲义 PDF、习题集与课程视频。'
    },
    {
      id: `course_bili_${q}`,
      title: `Bilibili 名校公开课 — ${query}`,
      url: `https://search.bilibili.com/all?keyword=${encodeURIComponent(query + ' 公开课 教程')}`,
      sourceName: 'Bilibili 公开课',
      category: 'course',
      snippet: '检索北大、清华、中科大及 MIT/Stanford 中文字幕公开课与推导精讲。'
    },
    {
      id: `course_yt_${q}`,
      title: `YouTube University Lectures — ${query}`,
      url: `https://www.youtube.com/results?search_query=${encodeURIComponent(query + ' lecture course')}`,
      sourceName: 'YouTube 公开课',
      category: 'course',
      snippet: '检索 Stanford / MIT / 3Blue1Brown / Leonard Susskind 等高质量国际公开课。'
    },
    {
      id: `course_mooc_${q}`,
      title: `中国大学 MOOC — ${query}`,
      url: `https://www.icourse163.org/search.htm?search=${q}`,
      sourceName: '中国大学 MOOC',
      category: 'course',
      snippet: '国内双一流高校系统化慕课课程与配套课件。'
    },
    {
      id: `textbook_libre_${q}`,
      title: `LibreTexts 开源教材 — ${query}`,
      url: `https://chem.libretexts.org/Special:Search?qid=&fpid=230&fpth=&query=${q}&type=wiki`,
      sourceName: 'LibreTexts 教材库',
      category: 'textbook',
      snippet: '覆盖物理、数学、工程与计算机的免费开放大学教材与例题库。'
    }
  ];
}

export async function runInternetDeepSearch(query: string): Promise<WebResearchItem[]> {
  const clean = query.trim();
  if (!clean) return [];

  const [arxiv, openAlex, wiki] = await Promise.all([
    searchArxiv(clean, 4),
    searchOpenAlex(clean, 4),
    searchWikipedia(clean)
  ]);

  const courses = buildCuratedCourseLinks(clean);
  return [...wiki, ...arxiv, ...openAlex, ...courses];
}

export function buildDeepResearchSynthesisPrompt(
  query: string,
  items: WebResearchItem[]
): Array<{ role: 'system' | 'user'; content: string }> {
  const academicItems = items.filter((i) => i.category !== 'course' && i.category !== 'textbook');
  const courseItems = items.filter((i) => i.category === 'course' || i.category === 'textbook');

  const sourceList = [...academicItems, ...courseItems]
    .map(
      (item, idx) =>
        `[${idx + 1}] (${item.sourceName}) ${item.title}\n链接：${item.url}\n摘要：${item.snippet}`
    )
    .join('\n\n');

  return [
    {
      role: 'system',
      content: [
        '你是 LocalNotebook 互联网 AI 深度研究助手。',
        '请基于下方实时检索到的学术文献、百科与公开课资源，撰写一份结构清晰、学术严谨的《深度研究简报》：',
        '1. **核心概念与研究脉络**（公式使用标准 LaTeX `$...$` / `$$...$$`）；',
        '2. **关键文献与前沿发现**（引用下方来源编号 [1]、[2]）；',
        '3. **推荐学习路径与公开课/教材搭配建议**（结合检索到的 MIT OCW / B站 / arXiv 论文）。',
        '语言默认简体中文，保留关键英文专业术语。'
      ].join('\n')
    },
    {
      role: 'user',
      content: `研究主题：${query}\n\n【实时互联网学术与课程检索结果】\n${sourceList}`
    }
  ];
}
