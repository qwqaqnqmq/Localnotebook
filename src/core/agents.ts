import { AgentConfig } from './types';

export const DEFAULT_AGENT_CONFIGS: AgentConfig[] = [
  {
    id: 'claude',
    name: 'Claude Code CLI',
    command: 'claude',
    argsTemplate: '-p',
    inputMode: 'stdin',
    cwd: '',
    timeoutSec: 120,
    enabled: true,
    description: '调用本机官方 Claude Code CLI，通过 stdin 管道安全传入多行中文与 LaTeX 提示词，适合深度证明与结构化笔记。'
  },
  {
    id: 'codex',
    name: 'OpenAI Codex CLI',
    command: 'codex',
    argsTemplate: 'exec -',
    inputMode: 'stdin',
    cwd: '',
    timeoutSec: 120,
    enabled: true,
    description: '调用本机官方 Codex CLI 辅助 Python 数值仿真、算法验证与代码推导（stdin 管道模式，零反代）。'
  },
  {
    id: 'agy',
    name: 'Antigravity CLI (agy)',
    command: 'agy',
    argsTemplate: '{prompt}',
    inputMode: 'arg',
    cwd: '',
    timeoutSec: 120,
    enabled: true,
    description: '调用本机官方 Antigravity CLI 协同整理资料、多步研究与自动化学习工作流。'
  },
  {
    id: 'dsh',
    name: 'DSH 本地助手',
    command: 'dsh',
    argsTemplate: '{prompt}',
    inputMode: 'arg',
    cwd: '',
    timeoutSec: 90,
    enabled: true,
    description: '调用本机 DSH 命令行工具进行辅助问答与本地脚本协同。'
  }
];

export const AGENT_TASK_PRESETS: Array<{ label: string; prompt: string }> = [
  {
    label: 'Python 数值验证',
    prompt: '请根据以上教材公式，编写一段可直接运行的 Python (NumPy/Matplotlib) 数值验证脚本，验证关键定理或渐近行为并解释结果。'
  },
  {
    label: '公式与假设审计',
    prompt: '请逐行审计以上推导中的隐含假设、边界条件与量纲一致性，指出最容易出错的 3 个关键环节并给出反例。'
  },
  {
    label: '算法与复杂度实现',
    prompt: '请将以上数学/理论方法转化为清晰的伪代码与工程实现方案，并分析时间复杂度、空间复杂度与数值稳定性。'
  },
  {
    label: '跨章节知识图谱',
    prompt: '请将以上资料整理为结构化的复习大纲（含核心定义、定理依赖关系与 Mermaid 思维导图代码）。'
  }
];

export function getEffectiveAgentConfigs(saved?: AgentConfig[]): AgentConfig[] {
  if (!saved || saved.length === 0) return DEFAULT_AGENT_CONFIGS;
  return saved;
}
