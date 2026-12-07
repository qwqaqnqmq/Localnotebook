import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import QRCode from 'qrcode';
import { CheckCircle2, Loader2, RefreshCw, Server, Smartphone, X, XCircle } from 'lucide-react';
import { testProviderConnection } from '../core/aiClient';
import { MODAL_BLOOM } from '../core/motion';
import { AIProviderProfile, AppSettings, FontStyle, SyncServerStatus, UIStyle } from '../core/types';
import { platform } from '../platform';

interface SettingsModalProps {
  settings: AppSettings;
  initialTab?: 'ai' | 'sync';
  onClose: () => void;
  onSave: (settings: AppSettings) => Promise<void>;
  onSyncedFromDesktop?: () => Promise<void>;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  initialTab = 'ai',
  onClose,
  onSave,
  onSyncedFromDesktop
}) => {
  const [tab, setTab] = useState<'ai' | 'sync'>(initialTab);
  const [draft, setDraft] = useState<AppSettings>(() => JSON.parse(JSON.stringify(settings)));
  const [editingId, setEditingId] = useState<string>(
    settings.activeProviderId || settings.providers[0]?.id || ''
  );
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const [syncStatus, setSyncStatus] = useState<SyncServerStatus | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [syncingMobile, setSyncingMobile] = useState(false);
  const [mobileSyncMsg, setMobileSyncMsg] = useState<string>('');

  const selectedProvider = draft.providers.find((p) => p.id === editingId) || draft.providers[0];

  useEffect(() => {
    if (platform.isDesktop) {
      platform.getSyncStatus().then(setSyncStatus).catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (syncStatus?.running && syncStatus.urls[0]) {
      const payload = JSON.stringify({
        url: syncStatus.urls[0],
        token: syncStatus.token
      });
      QRCode.toDataURL(payload, { width: 180, margin: 1 })
        .then(setQrDataUrl)
        .catch(() => {});
    } else {
      setQrDataUrl('');
    }
  }, [syncStatus]);

  const updateProvider = (patch: Partial<AIProviderProfile>) => {
    if (!selectedProvider) return;
    setDraft((prev) => ({
      ...prev,
      providers: prev.providers.map((p) =>
        p.id === selectedProvider.id ? { ...p, ...patch } : p
      )
    }));
  };

  const handleTest = async () => {
    if (!selectedProvider) return;
    setTesting(true);
    setTestResult(null);
    const res = await testProviderConnection(selectedProvider);
    setTestResult(res);
    setTesting(false);
  };

  const handleSave = async () => {
    await onSave(draft);
    onClose();
  };

  const handleToggleServer = async () => {
    if (syncStatus?.running) {
      const st = await platform.stopSyncServer();
      setSyncStatus(st);
    } else {
      const st = await platform.startSyncServer(
        draft.syncPort || 18765,
        draft.syncToken || 'LN2026'
      );
      setSyncStatus(st);
    }
  };

  const handleMobileSync = async () => {
    if (!draft.mobileSyncUrl || !draft.mobileSyncToken) {
      setMobileSyncMsg('请先填写电脑端局域网地址与配对口令');
      return;
    }
    setSyncingMobile(true);
    setMobileSyncMsg('正在连接电脑端...');
    try {
      await onSave(draft);
      const res = await platform.syncFromDesktop(
        draft.mobileSyncUrl,
        draft.mobileSyncToken,
        (msg) => setMobileSyncMsg(msg)
      );
      setMobileSyncMsg(
        `同步完成：已同步 ${res.notebooksSynced} 个笔记本，下载 ${res.filesDownloaded} 份离线资料！`
      );
      await onSyncedFromDesktop?.();
    } catch (err) {
      setMobileSyncMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncingMobile(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 p-3 backdrop-blur-sm tablet:items-center tablet:p-4"
    >
      <motion.div
        initial={MODAL_BLOOM.initial}
        animate={MODAL_BLOOM.animate}
        exit={MODAL_BLOOM.exit}
        transition={MODAL_BLOOM.transition}
        className="glass-panel flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-[28px] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200/60 px-5 py-3.5 dark:border-white/10">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setTab('ai')}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-all ${
                tab === 'ai'
                  ? 'gemini-btn'
                  : 'text-slate-600 hover:bg-indigo-500/10 dark:text-slate-300'
              }`}
            >
              AI 模型与外观
            </button>
            <button
              type="button"
              onClick={() => setTab('sync')}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-all ${
                tab === 'sync'
                  ? 'gemini-btn'
                  : 'text-slate-600 hover:bg-indigo-500/10 dark:text-slate-300'
              }`}
            >
              桌面 ↔ 手机局域网同步
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-slate-500 hover:bg-slate-500/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 text-xs">
          {tab === 'ai' && selectedProvider && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                {draft.providers.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setEditingId(p.id);
                      setDraft((prev) => ({ ...prev, activeProviderId: p.id }));
                      setTestResult(null);
                    }}
                    className={`rounded-2xl border px-3.5 py-2 text-left transition-all ${
                      p.id === selectedProvider.id
                        ? 'border-indigo-500 bg-indigo-500/12 text-indigo-900 dark:border-indigo-400 dark:text-indigo-100'
                        : 'border-slate-200/80 hover:border-indigo-400/50 dark:border-white/10'
                    }`}
                  >
                    <div className="font-semibold">{p.name}</div>
                    <div className="text-[10.5px] text-slate-500 dark:text-slate-400">{p.model}</div>
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200/70 bg-white/40 p-4 sm:grid-cols-2 dark:border-white/10 dark:bg-white/[0.03]">
                <div>
                  <label className="mb-1 block font-medium">配置名称</label>
                  <input
                    value={selectedProvider.name}
                    onChange={(e) => updateProvider({ name: e.target.value })}
                    className="w-full rounded-xl border border-slate-300/80 bg-white/70 px-3 py-2 outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium">协议类型</label>
                  <select
                    value={selectedProvider.kind}
                    onChange={(e) =>
                      updateProvider({ kind: e.target.value as AIProviderProfile['kind'] })
                    }
                    className="w-full rounded-xl border border-slate-300/80 bg-white/80 px-3 py-2 outline-none dark:border-white/15 dark:bg-slate-900/80"
                  >
                    <option value="openai-compatible">OpenAI 兼容 (DeepSeek / OpenAI / 中转)</option>
                    <option value="gemini">Google Gemini 原生</option>
                    <option value="ollama">本地 Ollama</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block font-medium">API Base URL</label>
                  <input
                    value={selectedProvider.baseUrl}
                    onChange={(e) => updateProvider({ baseUrl: e.target.value })}
                    className="w-full rounded-xl border border-slate-300/80 bg-white/70 px-3 py-2 font-mono outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block font-medium">
                    API Key {selectedProvider.kind === 'ollama' && '(本地 Ollama 可留空)'}
                  </label>
                  <input
                    type="password"
                    value={selectedProvider.apiKey}
                    onChange={(e) => updateProvider({ apiKey: e.target.value })}
                    placeholder="sk-..."
                    className="w-full rounded-xl border border-slate-300/80 bg-white/70 px-3 py-2 font-mono outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium">对话模型名称</label>
                  <input
                    value={selectedProvider.model}
                    onChange={(e) => updateProvider({ model: e.target.value })}
                    className="w-full rounded-xl border border-slate-300/80 bg-white/70 px-3 py-2 font-mono outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium">向量 Embedding 模型（可选）</label>
                  <input
                    value={selectedProvider.embeddingModel || ''}
                    onChange={(e) => updateProvider({ embeddingModel: e.target.value })}
                    placeholder="留空则纯用本地 BM25 检索"
                    className="w-full rounded-xl border border-slate-300/80 bg-white/70 px-3 py-2 font-mono outline-none focus:border-indigo-500 dark:border-white/15 dark:bg-slate-900/60"
                  />
                </div>

                <div className="flex items-center justify-between pt-1 sm:col-span-2">
                  <button
                    type="button"
                    onClick={handleTest}
                    disabled={testing}
                    className="flex items-center gap-1.5 rounded-full border border-slate-300/80 px-4 py-1.5 font-medium hover:bg-indigo-500/10 dark:border-white/15"
                  >
                    {testing && <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500" />}
                    测试连接
                  </button>
                  {testResult && (
                    <span
                      className={`flex items-center gap-1 ${
                        testResult.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                      }`}
                    >
                      {testResult.ok ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5" />
                      )}
                      {testResult.message}
                    </span>
                  )}
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200/70 bg-white/40 p-3.5 dark:border-white/10 dark:bg-white/[0.03]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold">全书深度检索片段数 (Top-K)</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      每次提问从整本书动态抽取的参考片段上限；遇到总结全书类问题会自动跨全书均匀采样
                    </div>
                  </div>
                  <div className="recessed-well flex items-center gap-1.5 rounded-full px-2.5 py-1">
                    {([8, 12, 16, 24, 32] as const).map((k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setDraft((prev) => ({ ...prev, topK: k }))}
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-all ${
                          (draft.topK || 16) === k
                            ? 'bg-white text-slate-900 shadow dark:bg-slate-800 dark:text-white'
                            : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                        }`}
                      >
                        {k}
                        {k === 16 ? ' 推荐' : ''}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200/70 bg-white/40 p-3.5 dark:border-white/10 dark:bg-white/[0.03]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold">彩色字体与全色弧形框主题</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      控制标题彩字、用户提问全色弧形框与重点高亮色
                    </div>
                  </div>
                  <div className="recessed-well flex items-center gap-2 rounded-full px-3 py-1.5">
                    {(
                      [
                        { id: 'blue', label: '蓝', bg: 'bg-blue-500' },
                        { id: 'orange', label: '橙', bg: 'bg-orange-500' },
                        { id: 'pink', label: '粉', bg: 'bg-pink-500' },
                        { id: 'purple', label: '紫', bg: 'bg-purple-500' },
                        { id: 'cyan', label: '青', bg: 'bg-cyan-400' }
                      ] as const
                    ).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setDraft((prev) => ({ ...prev, accentColor: c.id }))}
                        className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition-all ${
                          (draft.accentColor || 'purple') === c.id
                            ? 'bg-white text-slate-900 shadow dark:bg-slate-800 dark:text-white'
                            : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                        }`}
                      >
                        <span className={`h-2.5 w-2.5 rounded-full ${c.bg}`} />
                        {c.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200/70 bg-white/40 p-3.5 dark:border-white/10 dark:bg-white/[0.03]">
                  <div>
                    <div className="font-semibold">视觉风格</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Gemini / Claude / 极简
                    </div>
                  </div>
                  <select
                    value={draft.uiStyle || 'minimal'}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        uiStyle: e.target.value as UIStyle
                      }))
                    }
                    className="rounded-full border border-slate-300/80 bg-white/80 px-2.5 py-1.5 dark:border-white/15 dark:bg-slate-900/80"
                  >
                    <option value="gemini">Gemini 流光</option>
                    <option value="claude">Claude 暖纸</option>
                    <option value="minimal">极简专注</option>
                  </select>
                </div>

                <div className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200/70 bg-white/40 p-3.5 dark:border-white/10 dark:bg-white/[0.03]">
                  <div>
                    <div className="font-semibold">界面字体</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      LaTeX 科学修长衬线 / 普通无衬线
                    </div>
                  </div>
                  <select
                    value={draft.fontStyle || 'claude'}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        fontStyle: e.target.value as FontStyle
                      }))
                    }
                    className="rounded-full border border-slate-300/80 bg-white/80 px-2.5 py-1.5 dark:border-white/15 dark:bg-slate-900/80"
                  >
                    <option value="claude">LaTeX 科学衬线</option>
                    <option value="standard">普通无衬线</option>
                  </select>
                </div>

                <div className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200/70 bg-white/40 p-3.5 dark:border-white/10 dark:bg-white/[0.03]">
                  <div>
                    <div className="font-semibold">明暗模式</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      深色 / 浅色
                    </div>
                  </div>
                  <select
                    value={draft.theme}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        theme: e.target.value as AppSettings['theme']
                      }))
                    }
                    className="rounded-full border border-slate-300/80 bg-white/80 px-2.5 py-1.5 dark:border-white/15 dark:bg-slate-900/80"
                  >
                    <option value="dark">深色模式</option>
                    <option value="light">浅色模式</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {tab === 'sync' && (
            <div className="space-y-4">
              {platform.isDesktop ? (
                <div className="rounded-2xl border border-slate-200/70 bg-white/40 p-4 dark:border-white/10 dark:bg-white/[0.03]">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <Server className="h-4 w-4 text-indigo-500" />
                      <div>
                        <div className="font-semibold">电脑端局域网同步服务</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          手机 App 连接同一 Wi-Fi 后，可直接拉取全部笔记本、索引与 PDF 原书。
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleToggleServer}
                      className={`rounded-full px-4 py-1.5 font-medium text-white ${
                        syncStatus?.running
                          ? 'bg-rose-500 hover:bg-rose-600'
                          : 'gemini-btn'
                      }`}
                    >
                      {syncStatus?.running ? '停止服务' : '启动同步服务'}
                    </button>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block font-medium">端口</label>
                      <input
                        type="number"
                        value={draft.syncPort}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            syncPort: Number(e.target.value) || 18765
                          }))
                        }
                        className="w-full rounded-xl border border-slate-300/80 bg-white/70 px-3 py-1.5 font-mono dark:border-white/15 dark:bg-slate-900/60"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-medium">配对口令 (Token)</label>
                      <input
                        value={draft.syncToken}
                        onChange={(e) =>
                          setDraft((prev) => ({ ...prev, syncToken: e.target.value }))
                        }
                        className="w-full rounded-xl border border-slate-300/80 bg-white/70 px-3 py-1.5 font-mono dark:border-white/15 dark:bg-slate-900/60"
                      />
                    </div>
                  </div>

                  {syncStatus?.running && (
                    <div className="mt-4 flex flex-col items-center gap-4 rounded-2xl bg-indigo-500/10 p-3.5 sm:flex-row">
                      {qrDataUrl && (
                        <img
                          src={qrDataUrl}
                          alt="Sync QR"
                          className="h-36 w-36 rounded-2xl border border-white/60 bg-white p-1.5 shadow"
                        />
                      )}
                      <div className="space-y-1.5 text-xs">
                        <div className="font-semibold text-indigo-700 dark:text-indigo-300">
                          服务运行中 — 请在手机端填入以下信息：
                        </div>
                        {syncStatus.urls.map((u, idx) => (
                          <div key={u} className="font-mono">
                            {idx === 0 ? '推荐地址：' : '备用地址：'}
                            <b>{u}</b>
                          </div>
                        ))}
                        <div className="font-mono">
                          口令：<b>{syncStatus.token}</b>
                        </div>
                        <div className="pt-1 text-[10.5px] text-amber-700 dark:text-amber-300">
                          若手机仍连不上，请确认两者在同一 Wi-Fi 且 Windows 防火墙已放行 TCP {syncStatus.port} 端口。
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3 rounded-2xl border border-slate-200/70 bg-white/40 p-4 dark:border-white/10 dark:bg-white/[0.03]">
                  <div className="flex items-center gap-2">
                    <Smartphone className="h-4 w-4 text-indigo-500" />
                    <div>
                      <div className="font-semibold">从电脑端同步书库与笔记</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        在电脑端打开“同步服务”，填入下方地址与口令即可离线缓存到手机。
                      </div>
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block font-medium">电脑端局域网地址</label>
                    <input
                      value={draft.mobileSyncUrl}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, mobileSyncUrl: e.target.value }))
                      }
                      placeholder="例如：http://192.168.1.105:18765"
                      className="w-full rounded-xl border border-slate-300/80 bg-white/70 px-3 py-2 font-mono dark:border-white/15 dark:bg-slate-900/60"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium">配对口令 (Token)</label>
                    <input
                      value={draft.mobileSyncToken}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, mobileSyncToken: e.target.value }))
                      }
                      placeholder="输入电脑端显示的口令"
                      className="w-full rounded-xl border border-slate-300/80 bg-white/70 px-3 py-2 font-mono dark:border-white/15 dark:bg-slate-900/60"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={syncingMobile}
                    onClick={handleMobileSync}
                    className="gemini-btn flex items-center gap-1.5 rounded-full px-5 py-2 font-medium disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${syncingMobile ? 'animate-spin' : ''}`} />
                    立即从电脑同步
                  </button>
                  {mobileSyncMsg && (
                    <div className="rounded-xl bg-indigo-500/10 p-2.5 text-xs">{mobileSyncMsg}</div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-2 border-t border-slate-200/60 px-5 py-3 text-xs dark:border-white/10">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-slate-300/80 px-4 py-1.5 hover:bg-slate-500/10 dark:border-white/15"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="gemini-btn rounded-full px-5 py-1.5 font-medium"
          >
            保存设置
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
};
