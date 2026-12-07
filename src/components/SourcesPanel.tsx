import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckSquare,
  ExternalLink,
  FileCode2,
  FileText,
  FolderPlus,
  Globe,
  Link2,
  Loader2,
  Plus,
  Search,
  Square,
  Trash2,
  Video
} from 'lucide-react';
import { formatSeconds } from '../core/courseParser';
import { SearchHit, Source, WebResearchItem } from '../core/types';
import { IndexProgress, platform } from '../platform';

interface SourcesPanelProps {
  notebookId: string;
  sources: Source[];
  selectedSourceId: string | null;
  progressMap: Record<string, IndexProgress>;
  onSelectSource: (source: Source, page?: number, timestampSec?: number) => void;
  onRefresh: () => Promise<void>;
}

export const SourcesPanel: React.FC<SourcesPanelProps> = ({
  notebookId,
  sources,
  selectedSourceId,
  progressMap,
  onSelectSource,
  onRefresh
}) => {
  const [searchMode, setSearchMode] = useState<'local' | 'md' | 'web'>('local');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHits, setSearchHits] = useState<SearchHit[] | null>(null);
  const [webHits, setWebHits] = useState<WebResearchItem[] | null>(null);
  const [importedWebIds, setImportedWebIds] = useState<Record<string, boolean>>({});
  const [searching, setSearching] = useState(false);

  const mdSources = sources.filter((s) => s.type === 'markdown');
  const rawSources = sources.filter((s) => s.type !== 'markdown');
  const displayedSources = searchMode === 'md' ? mdSources : rawSources;

  useEffect(() => {
    const handler = () => {
      onRefresh().catch(() => {});
    };
    window.addEventListener('localnotebook:sources-updated', handler);
    return () => window.removeEventListener('localnotebook:sources-updated', handler);
  }, [onRefresh]);

  const [showUrlModal, setShowUrlModal] = useState(false);
  const [urlTitle, setUrlTitle] = useState('');
  const [urlValue, setUrlValue] = useState('');
  const [urlKind, setUrlKind] = useState<'course' | 'web'>('course');
  const [manualTranscript, setManualTranscript] = useState('');
  const [addingUrl, setAddingUrl] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleAddFiles = async () => {
    if (platform.isDesktop) {
      await platform.pickAndAddFiles(notebookId);
      await onRefresh();
    } else {
      fileInputRef.current?.click();
    }
  };

  const handleMobileFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      await platform.pickAndAddFiles(notebookId, e.target.files);
      e.target.value = '';
      await onRefresh();
    }
  };

  const handleAddFolder = async () => {
    await platform.pickFolderAndImport(notebookId);
    await onRefresh();
  };

  const handleToggleEnabled = async (src: Source) => {
    await platform.upsertSource({ ...src, enabled: !src.enabled, updatedAt: Date.now() });
    await onRefresh();
  };

  const handleDeleteSource = async (id: string) => {
    await platform.deleteSource(id);
    await onRefresh();
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) {
      setSearchHits(null);
      setWebHits(null);
      return;
    }
    setSearching(true);
    try {
      if (searchMode === 'local' || searchMode === 'md') {
        const hits = await platform.searchAll(q, notebookId);
        setSearchHits(hits);
        setWebHits(null);
      } else {
        const items = await platform.webDeepSearch(q);
        setWebHits(items);
        setSearchHits(null);
      }
    } finally {
      setSearching(false);
    }
  };

  const handleImportWebResult = async (item: WebResearchItem) => {
    await platform.addWebOrCourseUrl(notebookId, {
      title: item.title,
      url: item.pdfUrl || item.url,
      manualTranscript: `${item.title}\n来源：${item.sourceName}\n链接：${item.url}\n\n${item.snippet}`,
      kind: item.category === 'course' ? 'course' : 'web'
    });
    setImportedWebIds((prev) => ({ ...prev, [item.id]: true }));
    await onRefresh();
  };

  const handleSubmitUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlValue.trim() && !manualTranscript.trim()) return;
    setAddingUrl(true);
    try {
      await platform.addWebOrCourseUrl(notebookId, {
        title: urlTitle,
        url: urlValue.trim(),
        manualTranscript: manualTranscript.trim() || undefined,
        kind: urlKind
      });
      setShowUrlModal(false);
      setUrlTitle('');
      setUrlValue('');
      setManualTranscript('');
      await onRefresh();
    } finally {
      setAddingUrl(false);
    }
  };

  const enabledCount = sources.filter((s) => s.enabled).length;

  return (
    <div className="flex h-full flex-col bg-transparent">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".pdf,.md,.txt,.srt,.vtt"
        className="hidden"
        onChange={handleMobileFileChange}
      />

      {/* Unified 44px Header */}
      <div className="flex h-[44px] shrink-0 items-center justify-between gap-1.5 border-b border-slate-200/45 px-3 dark:border-white/[0.06]">
        <div className="flex min-w-0 items-center gap-1.5">
          <h2 className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
            知识来源
          </h2>
          <span className="shrink-0 rounded-full bg-slate-500/10 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 dark:text-slate-400">
            {enabledCount}/{sources.length}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={handleAddFiles}
            className="gemini-btn flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium"
            title="添加 PDF / Markdown / 字幕"
          >
            <Plus className="h-3 w-3" />
            添加
          </button>
          {platform.isDesktop && (
            <button
              type="button"
              onClick={handleAddFolder}
              className="rounded-full p-1.5 text-slate-500 transition-colors hover:bg-indigo-500/10 hover:text-indigo-600 dark:text-slate-400"
              title="关联本地文件夹"
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowUrlModal(true)}
            className="rounded-full p-1.5 text-slate-500 transition-colors hover:bg-indigo-500/10 hover:text-indigo-600 dark:text-slate-400"
            title="导入网课链接 / 网页"
          >
            <Link2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 3-Tab Switcher: Raw Sources | Dedicated MD Shelf | Web Search */}
      <div className="px-3 pt-2.5 pb-1">
        <div className="flex items-center gap-1 rounded-full bg-slate-200/55 p-0.5 text-[10.5px] dark:bg-white/[0.06]">
          <button
            type="button"
            onClick={() => {
              setSearchMode('local');
              setWebHits(null);
            }}
            className={`flex-1 rounded-full py-1 font-medium transition-all ${
              searchMode === 'local'
                ? 'gemini-btn'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            原始资料 ({rawSources.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setSearchMode('md');
              setWebHits(null);
              setSearchHits(null);
            }}
            className={`flex-1 rounded-full py-1 font-medium transition-all ${
              searchMode === 'md'
                ? 'gemini-btn'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            MD 文档 ({mdSources.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setSearchMode('web');
              setSearchHits(null);
            }}
            className={`flex-1 rounded-full py-1 font-medium transition-all ${
              searchMode === 'web'
                ? 'gemini-btn'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            联网找资料
          </button>
        </div>

        <form onSubmit={handleSearch} className="relative mt-2">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-indigo-400" />
          <input
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (!e.target.value.trim()) {
                setSearchHits(null);
                setWebHits(null);
              }
            }}
            placeholder={
              searchMode === 'web'
                ? '搜 arXiv / OpenAlex / MIT / B站...'
                : searchMode === 'md'
                  ? '检索已转换的 MD 文档...'
                  : '检索本笔记本原文...'
            }
            className="w-full rounded-full border border-slate-200/80 bg-white/60 py-1.5 pl-8 pr-3 text-xs outline-none transition-colors focus:border-indigo-500 dark:border-white/10 dark:bg-slate-900/50"
          />
        </form>
      </div>

      {/* Body */}
      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        <div className="rounded-xl border border-amber-400/30 bg-amber-500/[0.08] px-2.5 py-1.5 text-[10.5px] leading-relaxed text-amber-700 dark:text-amber-300">
          提示：请少量分批导入书本，不要一次性提交大量资料，可能会导致崩溃。
        </div>

        {searching && (
          <div className="flex items-center justify-center py-6 text-xs text-slate-500">
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin text-indigo-500" />
            正在检索...
          </div>
        )}

        {searchHits !== null && !searching && (
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1 text-[11px] text-slate-500">
              <span>找到 {searchHits.length} 条原文片段</span>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSearchHits(null);
                }}
                className="text-indigo-600 hover:underline dark:text-indigo-400"
              >
                返回列表
              </button>
            </div>
            {searchHits.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">未匹配到相关原文</p>
            ) : (
              searchHits.map((hit) => {
                const src = sources.find((s) => s.id === hit.chunk.sourceId);
                return (
                  <button
                    key={hit.chunk.id}
                    type="button"
                    onClick={() => {
                      if (src) {
                        onSelectSource(src, hit.chunk.pageNumber, hit.chunk.timestampSec);
                      }
                    }}
                    className="glass-card w-full rounded-2xl p-2.5 text-left transition-colors hover:border-indigo-400/60"
                  >
                    <div className="flex items-center justify-between text-[11px] font-medium text-indigo-600 dark:text-indigo-300">
                      <span className="truncate">{hit.sourceTitle}</span>
                      <span className="ml-2 shrink-0">
                        {hit.chunk.pageNumber
                          ? `第 ${hit.chunk.pageNumber} 页`
                          : hit.chunk.timestampSec !== undefined
                            ? formatSeconds(hit.chunk.timestampSec)
                            : ''}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-3 text-xs text-slate-600 dark:text-slate-300">
                      {hit.snippet}
                    </p>
                  </button>
                );
              })
            )}
          </div>
        )}

        {webHits !== null && !searching && (
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1 text-[11px] text-slate-500">
              <span>互联网找到 {webHits.length} 项资料</span>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setWebHits(null);
                }}
                className="text-indigo-600 hover:underline dark:text-indigo-400"
              >
                返回列表
              </button>
            </div>
            {webHits.map((item) => (
              <div key={item.id} className="glass-card rounded-2xl p-2.5 text-xs">
                <div className="flex items-center justify-between text-[10.5px] font-medium text-indigo-600 dark:text-indigo-300">
                  <span>{item.sourceName}</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => platform.openPathInExplorer(item.pdfUrl || item.url)}
                      className="rounded-full p-1 hover:bg-indigo-500/10"
                      title="打开链接"
                    >
                      <ExternalLink className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(importedWebIds[item.id])}
                      onClick={() => handleImportWebResult(item)}
                      className="gemini-btn flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] disabled:opacity-60"
                    >
                      {importedWebIds[item.id] ? (
                        <>
                          <Check className="h-2.5 w-2.5" />
                          已加入
                        </>
                      ) : (
                        <>
                          <Plus className="h-2.5 w-2.5" />
                          加入
                        </>
                      )}
                    </button>
                  </div>
                </div>
                <div className="mt-1 font-medium text-slate-800 dark:text-slate-100 line-clamp-2">
                  {item.title}
                </div>
                {item.snippet && (
                  <p className="mt-1 line-clamp-2 text-[11px] text-slate-500 dark:text-slate-400">
                    {item.snippet}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}

        {searchHits === null && webHits === null && (
          <>
            {displayedSources.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300/80 p-5 text-center text-xs text-slate-500 dark:border-white/15">
                {searchMode === 'md' ? (
                  <div className="space-y-1.5">
                    <FileCode2 className="mx-auto h-6 w-6 text-violet-400/70" />
                    <div>暂无转换后的 MD 文档</div>
                    <div className="text-[10.5px] opacity-80">
                      在右侧阅读器点击「分页转 MD」或「分页 OCR」后，带标准 LaTeX 公式的 MD 文档会自动归集到这里。
                    </div>
                  </div>
                ) : (
                  <>
                    暂无资料。点击上方 <b>+ 添加</b> 零拷贝关联本地 PDF、Markdown 或网课字幕。
                  </>
                )}
              </div>
            ) : (
              displayedSources.map((src) => {
                const prog = progressMap[src.id];
                const isSelected = selectedSourceId === src.id;
                return (
                  <div
                    key={src.id}
                    className={`group flex items-start gap-2 rounded-2xl border p-2.5 transition-all ${
                      isSelected
                        ? 'border-indigo-500/70 bg-indigo-500/10 dark:border-indigo-400/60 dark:bg-indigo-500/15'
                        : 'border-transparent bg-white/50 hover:border-indigo-400/40 hover:bg-white/75 dark:bg-white/[0.04] dark:hover:bg-white/[0.08]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleEnabled(src)}
                      className="mt-0.5 shrink-0 text-slate-400 hover:text-indigo-500"
                      title={src.enabled ? '取消勾选（不参与当前问答）' : '勾选参与问答'}
                    >
                      {src.enabled ? (
                        <CheckSquare className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                      ) : (
                        <Square className="h-4 w-4" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onSelectSource(src)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-1.5">
                        {src.type === 'pdf' ? (
                          <FileText className="h-3.5 w-3.5 shrink-0 text-blue-500 dark:text-blue-400" />
                        ) : src.type === 'course' ? (
                          <Video className="h-3.5 w-3.5 shrink-0 text-violet-500 dark:text-violet-400" />
                        ) : (
                          <Globe className="h-3.5 w-3.5 shrink-0 text-cyan-500 dark:text-cyan-400" />
                        )}
                        <span className="truncate text-xs font-medium text-slate-800 dark:text-slate-100">
                          {src.title}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        {src.status === 'indexing' || prog?.status === 'indexing' ? (
                          <span className="flex items-center gap-1 text-indigo-600 dark:text-indigo-300">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            {prog?.currentPage && prog?.totalPages
                              ? `索引中 ${prog.currentPage}/${prog.totalPages} 页`
                              : '正在建立索引...'}
                          </span>
                        ) : src.status === 'error' ? (
                          <span className="text-rose-500">
                            失败：{src.errorMessage?.slice(0, 30)}
                          </span>
                        ) : (
                          <span>
                            {src.pageCount ? `${src.pageCount} 页 · ` : ''}
                            {src.chunkCount} 片段
                          </span>
                        )}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDeleteSource(src.id)}
                      className="rounded-full p-1 text-slate-400 opacity-0 transition-opacity hover:bg-rose-500/10 hover:text-rose-500 group-hover:opacity-100"
                      title="从笔记本移除（不删除硬盘原文件）"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </>
        )}
      </div>

      {/* Add Course / Web Modal */}
      {showUrlModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleSubmitUrl}
            className="glass-panel w-full max-w-md rounded-[28px] p-6 shadow-2xl"
          >
            <h3 className="text-base font-semibold">导入网课或网页资料</h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              支持 B站 / YouTube / 公开课程网页；也可直接粘贴 `.srt` 字幕或课程讲稿以便精确按时间轴检索。
            </p>

            <div className="mt-4 space-y-3 text-xs">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setUrlKind('course')}
                  className={`flex-1 rounded-full border py-1.5 font-medium transition-all ${
                    urlKind === 'course'
                      ? 'gemini-btn border-transparent'
                      : 'border-slate-300/70 dark:border-white/15'
                  }`}
                >
                  网课 / 视频
                </button>
                <button
                  type="button"
                  onClick={() => setUrlKind('web')}
                  className={`flex-1 rounded-full border py-1.5 font-medium transition-all ${
                    urlKind === 'web'
                      ? 'gemini-btn border-transparent'
                      : 'border-slate-300/70 dark:border-white/15'
                  }`}
                >
                  网页 / 讲义
                </button>
              </div>

              <div>
                <label className="mb-1 block font-medium">标题（可选）</label>
                <input
                  value={urlTitle}
                  onChange={(e) => setUrlTitle(e.target.value)}
                  placeholder="例如：MIT 18.06 线性代数第1讲"
                  className="w-full rounded-2xl border border-slate-300/80 bg-white/60 px-3.5 py-2 outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
                />
              </div>

              <div>
                <label className="mb-1 block font-medium">链接 URL</label>
                <input
                  value={urlValue}
                  onChange={(e) => setUrlValue(e.target.value)}
                  placeholder="https://www.bilibili.com/video/..."
                  className="w-full rounded-2xl border border-slate-300/80 bg-white/60 px-3.5 py-2 outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
                />
              </div>

              <div>
                <label className="mb-1 block font-medium">字幕 / 讲稿内容（可选，支持 SRT）</label>
                <textarea
                  rows={4}
                  value={manualTranscript}
                  onChange={(e) => setManualTranscript(e.target.value)}
                  placeholder="粘贴课程字幕或网页正文，留空则自动尝试抓取网页文本..."
                  className="w-full rounded-2xl border border-slate-300/80 bg-white/60 px-3.5 py-2 outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
                />
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setShowUrlModal(false)}
                className="rounded-full border border-slate-300/80 px-4 py-1.5 dark:border-white/15"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={addingUrl}
                className="gemini-btn rounded-full px-5 py-1.5 font-medium disabled:opacity-50"
              >
                {addingUrl ? '导入中...' : '确认导入'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
