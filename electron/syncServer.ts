import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { NoteItem, SyncServerStatus } from '../src/core/types';
import { LocalDatabase } from './db';
import { NotesFileMirror } from './notesFs';

const VIRTUAL_IFACE_PATTERN =
  /vethernet|wsl|hyper-v|vmware|virtualbox|vbox|radmin|zerotier|tailscale|clash|mihomo|sing-box|utun|tun|tap|docker|loopback|teredo|isatap/i;

function scoreInterface(name: string, ip: string): number {
  let score = 0;
  if (VIRTUAL_IFACE_PATTERN.test(name)) score -= 100;
  if (/^(wlan|wi-fi|wifi|ethernet|以太网|en0|eth0)/i.test(name)) score += 60;
  if (ip.startsWith('192.168.')) score += 40;
  else if (ip.startsWith('10.')) score += 30;
  else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) score += 10;
  if (ip.startsWith('169.254.') || ip.startsWith('198.18.')) score -= 120;
  return score;
}

export function getLanUrls(port: number): string[] {
  const interfaces = os.networkInterfaces();
  const candidates: Array<{ url: string; score: number }> = [];
  for (const [name, list] of Object.entries(interfaces)) {
    if (!list) continue;
    for (const iface of list) {
      if (iface.family === 'IPv4' && !iface.internal) {
        candidates.push({
          url: `http://${iface.address}:${port}`,
          score: scoreInterface(name, iface.address)
        });
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const urls = candidates.map((c) => c.url);
  if (urls.length === 0) {
    urls.push(`http://127.0.0.1:${port}`);
  }
  return urls;
}

export class LanSyncServer {
  private server: http.Server | null = null;
  private port = 18765;
  private token = '';

  constructor(
    private db: LocalDatabase,
    private notesMirror: NotesFileMirror
  ) {}

  getStatus(): SyncServerStatus {
    return {
      running: Boolean(this.server),
      port: this.port,
      token: this.token,
      urls: getLanUrls(this.port)
    };
  }

  async start(port: number, token: string): Promise<SyncServerStatus> {
    await this.stop();
    this.port = port;
    this.token = token;

    this.server = http.createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Private-Network', 'true');

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      const authHeader = req.headers.authorization || '';
      const urlObj = new URL(req.url || '/', `http://127.0.0.1:${this.port}`);
      const queryToken = urlObj.searchParams.get('token');
      const authorized =
        authHeader === `Bearer ${this.token}` || (queryToken !== null && queryToken === this.token);

      if (!authorized) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Unauthorized: invalid sync token' }));
        return;
      }

      const pathname = urlObj.pathname;

      if (req.method === 'GET' && pathname === '/api/ping') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, name: 'LocalNotebook Desktop' }));
        return;
      }

      if (req.method === 'GET' && pathname === '/api/notebooks') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ notebooks: this.db.listNotebooks() }));
        return;
      }

      const bundleMatch = pathname.match(/^\/api\/notebooks\/([^/]+)\/bundle$/);
      if (req.method === 'GET' && bundleMatch) {
        const bundle = this.db.getNotebookBundle(decodeURIComponent(bundleMatch[1]));
        if (!bundle) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Notebook not found' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(bundle));
        return;
      }

      const fileMatch = pathname.match(/^\/api\/sources\/([^/]+)\/file$/);
      if (req.method === 'GET' && fileMatch) {
        const src = this.db.getSource(decodeURIComponent(fileMatch[1]));
        if (!src || !src.filePath || !fs.existsSync(src.filePath)) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Source file not found' }));
          return;
        }
        const stat = fs.statSync(src.filePath);
        const ext = path.extname(src.filePath).toLowerCase();
        const mime =
          ext === '.pdf'
            ? 'application/pdf'
            : ext === '.md'
              ? 'text/markdown; charset=utf-8'
              : 'text/plain; charset=utf-8';

        res.writeHead(200, {
          'Content-Type': mime,
          'Content-Length': stat.size
        });
        fs.createReadStream(src.filePath).pipe(res);
        return;
      }

      const notesMatch = pathname.match(/^\/api\/notebooks\/([^/]+)\/notes$/);
      if (req.method === 'POST' && notesMatch) {
        const nbId = decodeURIComponent(notesMatch[1]);
        const nb = this.db.getNotebook(nbId);
        if (!nb) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Notebook not found' }));
          return;
        }
        let raw = '';
        req.on('data', (chunk) => {
          raw += chunk;
        });
        req.on('end', () => {
          try {
            const note = JSON.parse(raw) as NoteItem;
            note.notebookId = nbId;
            note.filePath = this.notesMirror.writeNoteMarkdown(nb.title, note);
            this.db.upsertNote(note);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, note }));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: String(err) }));
          }
        });
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(this.port, '0.0.0.0', () => resolve());
    });

    return this.getStatus();
  }

  async stop(): Promise<SyncServerStatus> {
    if (this.server) {
      await new Promise<void>((resolve) => {
        this.server!.close(() => resolve());
      });
      this.server = null;
    }
    return this.getStatus();
  }
}
