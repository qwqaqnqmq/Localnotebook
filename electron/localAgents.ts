import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_AGENT_CONFIGS } from '../src/core/agents';
import { AgentConfig, LocalAgentStatus } from '../src/core/types';

function resolveBinary(cmd: string): Promise<string | undefined> {
  const trimmed = cmd.trim();
  if (!trimmed) return Promise.resolve(undefined);

  // If user configured an explicit absolute/relative file path
  if (trimmed.includes('\\') || trimmed.includes('/')) {
    if (fs.existsSync(trimmed)) {
      return Promise.resolve(path.resolve(trimmed));
    }
    return Promise.resolve(undefined);
  }

  return new Promise((resolve) => {
    const checker = process.platform === 'win32' ? 'where.exe' : 'which';
    execFile(checker, [trimmed], { timeout: 3000 }, (err, stdout) => {
      if (err || !stdout) {
        resolve(undefined);
        return;
      }
      const lines = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      // On Windows prefer .cmd/.exe over extensionless shims when available
      const preferred =
        lines.find((l) => /\.(exe|cmd|bat)$/i.test(l)) || lines[0];
      resolve(preferred);
    });
  });
}

function splitArgsTemplate(tpl: string): string[] {
  const out: string[] = [];
  const regex = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(tpl)) !== null) {
    out.push(m[1] ?? m[2] ?? m[3]);
  }
  return out;
}

export async function detectLocalAgents(configs?: AgentConfig[]): Promise<LocalAgentStatus[]> {
  const list = configs && configs.length > 0 ? configs : DEFAULT_AGENT_CONFIGS;
  return Promise.all(
    list.map(async (cfg) => {
      const resolvedPath = await resolveBinary(cfg.command);
      return {
        id: cfg.id,
        name: cfg.name,
        command: cfg.command,
        installed: Boolean(resolvedPath),
        resolvedPath,
        description: cfg.description
      };
    })
  );
}

export async function testLocalAgent(
  config: AgentConfig
): Promise<{ ok: boolean; resolvedPath?: string; version?: string; message: string }> {
  const resolvedPath = await resolveBinary(config.command);
  if (!resolvedPath) {
    return {
      ok: false,
      message: `未在系统 PATH 或指定路径找到命令「${config.command}」，请检查是否已安装或填写绝对路径。`
    };
  }

  return new Promise((resolve) => {
    const child = spawn(config.command, ['--version'], {
      cwd: config.cwd && fs.existsSync(config.cwd) ? config.cwd : process.cwd(),
      shell: process.platform === 'win32',
      windowsHide: true
    });

    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      resolve({
        ok: true,
        resolvedPath,
        message: `已检测到可执行文件：${resolvedPath}（--version 响应超时，但二进制存在）`
      });
    }, 5000);

    child.stdout?.on('data', (d) => {
      stdout += d.toString('utf-8');
    });
    child.stderr?.on('data', (d) => {
      stderr += d.toString('utf-8');
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({
        ok: false,
        resolvedPath,
        message: `启动失败：${err.message}`
      });
    });
    child.on('close', () => {
      clearTimeout(timer);
      const ver = (stdout.trim() || stderr.trim()).split(/\r?\n/)[0] || '';
      resolve({
        ok: true,
        resolvedPath,
        version: ver,
        message: ver
          ? `连接正常：${ver}（${resolvedPath}）`
          : `已检测到可执行文件：${resolvedPath}`
      });
    });
  });
}

/**
 * Safely invokes a user-configured official local CLI in one-shot mode (NO reverse proxy,
 * NO credential extraction, NO spoofed HTTP server — strictly runs the user's own local binary).
 */
export async function runLocalAgentConfigured(
  config: AgentConfig,
  prompt: string
): Promise<{
  ok: boolean;
  output: string;
  error?: string;
  durationMs?: number;
  exitCode?: number | null;
}> {
  const resolvedPath = await resolveBinary(config.command);
  if (!resolvedPath) {
    return {
      ok: false,
      output: '',
      error: `本机未检测到「${config.name}」(${config.command})，请在「Agent 配置中心」检查命令路径或改用“一键复制上下文”。`
    };
  }

  const startedAt = Date.now();
  let tempPromptFile: string | null = null;
  let args = splitArgsTemplate(config.argsTemplate || '');

  if (config.inputMode === 'file') {
    tempPromptFile = path.join(os.tmpdir(), `localnotebook_prompt_${Date.now()}.md`);
    fs.writeFileSync(tempPromptFile, prompt, 'utf-8');
    if (args.some((a) => a.includes('{promptFile}'))) {
      args = args.map((a) => a.replace(/\{promptFile\}/g, tempPromptFile!));
    } else {
      args.push(tempPromptFile);
    }
  } else if (config.inputMode === 'arg') {
    if (args.some((a) => a.includes('{prompt}'))) {
      args = args.map((a) => a.replace(/\{prompt\}/g, prompt));
    } else {
      args.push(prompt);
    }
  } else {
    // stdin mode: remove any stray {prompt} placeholder
    args = args.filter((a) => a !== '{prompt}');
  }

  const workingDir =
    config.cwd && fs.existsSync(config.cwd) ? config.cwd : process.cwd();
  const timeoutMs = Math.max(10, Math.min(600, config.timeoutSec || 120)) * 1000;

  return new Promise((resolve) => {
    const child = spawn(config.command, args, {
      cwd: workingDir,
      shell: process.platform === 'win32',
      windowsHide: true
    });

    if (config.inputMode === 'stdin' && child.stdin) {
      child.stdin.write(prompt, 'utf-8');
      child.stdin.end();
    }

    let stdout = '';
    let stderr = '';
    const cleanup = () => {
      if (tempPromptFile && fs.existsSync(tempPromptFile)) {
        try {
          fs.unlinkSync(tempPromptFile);
        } catch {
          // ignore
        }
      }
    };

    const timer = setTimeout(() => {
      child.kill();
      cleanup();
      resolve({
        ok: false,
        output: stdout.trim(),
        error: `本地 CLI 执行超时（${Math.round(timeoutMs / 1000)} 秒），已安全终止。可在「Agent 配置中心」调大超时时间。`,
        durationMs: Date.now() - startedAt
      });
    }, timeoutMs);

    child.stdout?.on('data', (d) => {
      stdout += d.toString('utf-8');
    });
    child.stderr?.on('data', (d) => {
      stderr += d.toString('utf-8');
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      cleanup();
      resolve({
        ok: false,
        output: '',
        error: err.message,
        durationMs: Date.now() - startedAt
      });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      cleanup();
      const durationMs = Date.now() - startedAt;
      if (code === 0) {
        resolve({
          ok: true,
          output: stdout.trim() || '（CLI 已完成执行，无标准输出）',
          durationMs,
          exitCode: code
        });
      } else {
        resolve({
          ok: false,
          output: stdout.trim(),
          error: stderr.trim() || `CLI 退出码 ${code}`,
          durationMs,
          exitCode: code
        });
      }
    });
  });
}

export async function runLocalAgentOnce(
  agentId: string,
  prompt: string,
  customConfig?: AgentConfig
): Promise<{
  ok: boolean;
  output: string;
  error?: string;
  durationMs?: number;
  exitCode?: number | null;
}> {
  const cfg =
    customConfig ||
    DEFAULT_AGENT_CONFIGS.find((c) => c.id === agentId) ||
    DEFAULT_AGENT_CONFIGS[0];
  return runLocalAgentConfigured(cfg, prompt);
}
