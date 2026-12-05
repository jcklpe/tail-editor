// Browser-mode backend for development: the same commands the Tauri app exposes, served over HTTP.
// Reads and writes go through the `tailless` CLI, so the browser build uses the exact write path the desktop app and agents use.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Plugin } from 'vite';

const cli = path.resolve(import.meta.dirname, '../target/debug/tailless');

function run(args: string[], input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!existsSync(cli)) {
      reject(new Error(`The tailless CLI is not built. Run: cargo build -p tailless-cli`));
      return;
    }
    const child = execFile(cli, args, { maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.trim().replace(/^error: /, '') || error.message));
      else resolve(stdout);
    });
    if (input !== undefined) child.stdin?.end(input);
  });
}

async function body(req: NodeJS.ReadableStream): Promise<string> {
  let text = '';
  for await (const chunk of req) text += chunk;
  return text;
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
          if (url.pathname === '/list') {
            const dir = url.searchParams.get('dir') ?? '';
            const files = (await readdir(dir)).filter((name) => name.endsWith('.json')).sort();
            const docs = await Promise.all(
              files.map(async (name) => {
                const file = path.join(dir, name);
                try {
                  const doc = JSON.parse(await readFile(file, 'utf8')).doc;
                  return { path: file, title: doc?.title ?? name, kind: doc?.kind ?? '', slug: doc?.slug ?? '' };
                } catch {
                  return null;
                }
              }),
            );
            send(200, docs.filter(Boolean));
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
