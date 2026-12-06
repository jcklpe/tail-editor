// Browser-mode backend for development: the same commands the Tauri app exposes, served over HTTP.
// Reads and writes go through `tailless-cli`, so the browser build uses the exact write path the desktop app and agents use.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Plugin } from 'vite';

const cli = path.resolve(import.meta.dirname, '../target/debug/tailless-cli');
const repoRoot = path.resolve(import.meta.dirname, '..');

function parseFlatToml(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('[')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
    out[key] = val;
  }
  return out;
}

function readLocalConfig(): { contentDir?: string; liveUrl?: string } {
  const candidates = [
    process.env.TAILLESS_CONFIG,
    path.join(repoRoot, 'tailless.local.toml'),
  ].filter((p): p is string => Boolean(p));
  for (const cfgPath of candidates) {
    if (!existsSync(cfgPath)) continue;
    try {
      const parsed = parseFlatToml(readFileSync(cfgPath, 'utf8'));
      const baseDir = path.dirname(cfgPath);
      const rawDir = parsed.content_dir?.trim();
      const contentDir = rawDir ? (path.isAbsolute(rawDir) ? rawDir : path.resolve(baseDir, rawDir)) : undefined;
      const liveUrl = parsed.live_url?.trim() || undefined;
      return { contentDir, liveUrl };
    } catch {
      return {};
    }
  }
  return {};
}

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
};

function run(args: string[], input?: string | Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!existsSync(cli)) {
      reject(new Error(`The tailless-cli binary is not built. Run: cargo build -p tailless-cli`));
      return;
    }
    const child = execFile(cli, args, { maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.trim().replace(/^error: /, '') || error.message));
      else resolve(stdout);
    });
    if (input !== undefined) child.stdin?.end(input);
  });
}

async function rawBody(req: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

async function body(req: NodeJS.ReadableStream): Promise<string> {
  return (await rawBody(req)).toString('utf8');
}

export function devBackend(): Plugin {
  return {
    name: 'tailless-dev-backend',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api', async (req, res) => {
        const url = new URL(req.url ?? '/', 'http://local');
        const send = (status: number, value: unknown) => {
          res.statusCode = status;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(value));
        };
        try {
          if (url.pathname === '/config') {
            send(200, readLocalConfig());
          } else if (url.pathname === '/list') {
            send(200, JSON.parse(await run(['list', url.searchParams.get('dir') ?? ''])));
          } else if (url.pathname === '/read') {
            send(200, JSON.parse(await run(['read', url.searchParams.get('path') ?? ''])));
          } else if (url.pathname === '/revision') {
            send(200, { revision: (await run(['revision', url.searchParams.get('path') ?? ''])).trim() });
          } else if (url.pathname === '/apply' && req.method === 'POST') {
            const { path: file, base, ops } = JSON.parse(await body(req));
            await run(['apply', file, '-', '--base', base], JSON.stringify(ops));
            send(200, JSON.parse(await run(['read', file])));
          } else if (url.pathname === '/create' && req.method === 'POST') {
            const { dir, title, kind } = JSON.parse(await body(req));
            send(200, JSON.parse(await run(['new', dir, '--title', title, '--kind', kind])));
          } else if (url.pathname === '/rename' && req.method === 'POST') {
            const { path: file, slug } = JSON.parse(await body(req));
            send(200, JSON.parse(await run(['rename', file, '--slug', slug])));
          } else if (url.pathname === '/duplicate' && req.method === 'POST') {
            const { path: file } = JSON.parse(await body(req));
            send(200, JSON.parse(await run(['duplicate', file])));
          } else if (url.pathname === '/delete' && req.method === 'POST') {
            const { path: file } = JSON.parse(await body(req));
            send(200, JSON.parse(await run(['delete', file])));
          } else if (url.pathname === '/import-media' && req.method === 'POST') {
            const dir = url.searchParams.get('dir') ?? '';
            const name = url.searchParams.get('name') ?? 'upload.bin';
            const bytes = await rawBody(req);
            send(200, JSON.parse(await run(['import-media', dir, '-', '--name', name], bytes)));
          } else if (url.pathname === '/media') {
            const dir = path.resolve(url.searchParams.get('dir') ?? '');
            const src = url.searchParams.get('src') ?? '';
            const target = path.resolve(dir, src);
            if (!target.startsWith(dir + path.sep) || !existsSync(target)) {
              send(404, { error: 'media not found' });
              return;
            }
            res.statusCode = 200;
            res.setHeader('content-type', MIME[path.extname(target).toLowerCase()] ?? 'application/octet-stream');
            res.end(await readFile(target));
          } else {
            send(404, { error: 'not found' });
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          send(message.startsWith('conflict') ? 409 : 422, { error: message });
        }
      });
    },
  };
}
