import { AIProviderProfile } from './types';

export interface ChatCompletionMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface StreamUsage {
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  totalTokens: number;
}

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export async function streamChatCompletion(
  provider: AIProviderProfile,
  messages: ChatCompletionMessage[],
  onDelta: (chunk: string) => void,
  signal?: AbortSignal,
  onUsage?: (usage: StreamUsage) => void
): Promise<string> {
  if (provider.kind === 'gemini') {
    return streamGemini(provider, messages, onDelta, signal, onUsage);
  }
  if (provider.kind === 'ollama') {
    return streamOllama(provider, messages, onDelta, signal, onUsage);
  }
  return streamOpenAICompatible(provider, messages, onDelta, signal, onUsage);
}

function extractOpenAIUsage(rawUsage: Record<string, unknown> | undefined): StreamUsage | null {
  if (!rawUsage || typeof rawUsage !== 'object') return null;
  const promptTokens = Number(rawUsage.prompt_tokens ?? 0) || 0;
  const completionTokens = Number(rawUsage.completion_tokens ?? 0) || 0;
  const details = rawUsage.prompt_tokens_details as Record<string, unknown> | undefined;
  const cachedTokens =
    Number(
      rawUsage.prompt_cache_hit_tokens ??
        details?.cached_tokens ??
        rawUsage.cached_tokens ??
        0
    ) || 0;
  const totalTokens = Number(rawUsage.total_tokens ?? promptTokens + completionTokens) || 0;
  if (promptTokens <= 0 && completionTokens <= 0 && totalTokens <= 0) return null;
  return { promptTokens, completionTokens, cachedTokens, totalTokens };
}

async function streamOpenAICompatible(
  provider: AIProviderProfile,
  messages: ChatCompletionMessage[],
  onDelta: (chunk: string) => void,
  signal?: AbortSignal,
  onUsage?: (usage: StreamUsage) => void
): Promise<string> {
  const base = normalizeBaseUrl(provider.baseUrl || 'https://api.openai.com/v1');
  const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  };
  if (provider.apiKey) {
    headers['Authorization'] = `Bearer ${provider.apiKey}`;
  }

  const sendReq = (includeUsageOption: boolean) =>
    fetch(url, {
      method: 'POST',
      headers,
      signal,
      body: JSON.stringify({
        model: provider.model,
        messages,
        temperature: provider.temperature ?? 0.3,
        stream: true,
        ...(includeUsageOption ? { stream_options: { include_usage: true } } : {})
      })
    });

  let res = await sendReq(true);
  if (!res.ok && res.status === 400) {
    // Fallback for legacy OpenAI-compatible proxies that reject stream_options
    const errPreview = await res.clone().text().catch(() => '');
    if (/stream_options|include_usage|unknown|extra_forbidden/i.test(errPreview)) {
      res = await sendReq(false);
    }
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`API 请求失败 (${res.status}): ${errText.slice(0, 300)}`);
  }

  if (!res.body) {
    const json = await res.json();
    const content = json.choices?.[0]?.message?.content || '';
    const u = extractOpenAIUsage(json.usage);
    if (u && onUsage) onUsage(u);
    if (content) onDelta(content);
    return content;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let fullText = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || !line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') continue;
      try {
        const parsed = JSON.parse(data);
        const delta = parsed.choices?.[0]?.delta?.content;
        if (typeof delta === 'string' && delta.length > 0) {
          fullText += delta;
          onDelta(delta);
        }
        if (parsed.usage && onUsage) {
          const u = extractOpenAIUsage(parsed.usage);
          if (u) onUsage(u);
        }
      } catch {
        // Ignore partial SSE JSON chunks
      }
    }
  }

  return fullText;
}

async function streamGemini(
  provider: AIProviderProfile,
  messages: ChatCompletionMessage[],
  onDelta: (chunk: string) => void,
  signal?: AbortSignal,
  onUsage?: (usage: StreamUsage) => void
): Promise<string> {
  const base = normalizeBaseUrl(
    provider.baseUrl || 'https://generativelanguage.googleapis.com/v1beta'
  );
  const model = provider.model || 'gemini-2.5-flash';
  const url = `${base}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(
    provider.apiKey
  )}`;

  const systemParts = messages
    .filter((m) => m.role === 'system')
    .map((m) => ({ text: m.content }));

  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }]
    }));

  const body: Record<string, unknown> = {
    contents,
    generationConfig: {
      temperature: provider.temperature ?? 0.3
    }
  };
  if (systemParts.length > 0) {
    body.systemInstruction = { parts: systemParts };
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify(body)
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`Gemini API 请求失败 (${res.status}): ${errText.slice(0, 300)}`);
  }

  if (!res.body) return '';
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let fullText = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      try {
        const parsed = JSON.parse(data);
        const parts = parsed.candidates?.[0]?.content?.parts;
        if (Array.isArray(parts)) {
          for (const p of parts) {
            if (typeof p.text === 'string' && p.text.length > 0) {
              fullText += p.text;
              onDelta(p.text);
            }
          }
        }
        if (parsed.usageMetadata && onUsage) {
          const u = parsed.usageMetadata;
          const promptTokens = Number(u.promptTokenCount ?? 0) || 0;
          const completionTokens = Number(u.candidatesTokenCount ?? 0) || 0;
          const cachedTokens = Number(u.cachedContentTokenCount ?? 0) || 0;
          const totalTokens = Number(u.totalTokenCount ?? promptTokens + completionTokens) || 0;
          if (totalTokens > 0) {
            onUsage({ promptTokens, completionTokens, cachedTokens, totalTokens });
          }
        }
      } catch {
        // Ignore partial chunk
      }
    }
  }

  return fullText;
}

async function streamOllama(
  provider: AIProviderProfile,
  messages: ChatCompletionMessage[],
  onDelta: (chunk: string) => void,
  signal?: AbortSignal,
  onUsage?: (usage: StreamUsage) => void
): Promise<string> {
  const base = normalizeBaseUrl(provider.baseUrl || 'http://127.0.0.1:11434');
  const url = `${base}/api/chat`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      model: provider.model || 'qwen2.5:7b',
      messages,
      stream: true,
      options: {
        temperature: provider.temperature ?? 0.3
      }
    })
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`Ollama 请求失败 (${res.status}): ${errText.slice(0, 300)}`);
  }

  if (!res.body) return '';
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let fullText = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      try {
        const parsed = JSON.parse(line);
        const delta = parsed.message?.content;
        if (typeof delta === 'string' && delta.length > 0) {
          fullText += delta;
          onDelta(delta);
        }
        if (parsed.done && onUsage) {
          const promptTokens = Number(parsed.prompt_eval_count ?? 0) || 0;
          const completionTokens = Number(parsed.eval_count ?? 0) || 0;
          if (promptTokens + completionTokens > 0) {
            onUsage({
              promptTokens,
              completionTokens,
              cachedTokens: 0,
              totalTokens: promptTokens + completionTokens
            });
          }
        }
      } catch {
        // Ignore partial chunk
      }
    }
  }

  return fullText;
}

export async function fetchEmbedding(
  provider: AIProviderProfile,
  text: string
): Promise<number[] | undefined> {
  if (!provider.embeddingModel) return undefined;
  try {
    if (provider.kind === 'ollama') {
      const base = normalizeBaseUrl(provider.baseUrl || 'http://127.0.0.1:11434');
      const res = await fetch(`${base}/api/embeddings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: provider.embeddingModel, prompt: text })
      });
      if (!res.ok) return undefined;
      const data = await res.json();
      return Array.isArray(data.embedding) ? data.embedding : undefined;
    }

    if (provider.kind === 'openai-compatible') {
      const base = normalizeBaseUrl(provider.baseUrl);
      const res = await fetch(`${base}/embeddings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(provider.apiKey ? { Authorization: `Bearer ${provider.apiKey}` } : {})
        },
        body: JSON.stringify({ model: provider.embeddingModel, input: text })
      });
      if (!res.ok) return undefined;
      const data = await res.json();
      return data.data?.[0]?.embedding;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export async function testProviderConnection(
  provider: AIProviderProfile
): Promise<{ ok: boolean; message: string }> {
  try {
    let reply = '';
    await streamChatCompletion(
      provider,
      [{ role: 'user', content: '请只回复：OK' }],
      (delta) => {
        reply += delta;
      }
    );
    return {
      ok: true,
      message: `连接成功，模型响应：${reply.trim().slice(0, 60) || '(空)'}`
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : String(err)
    };
  }
}
