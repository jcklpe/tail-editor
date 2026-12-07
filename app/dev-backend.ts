// Browser-mode backend for development: the same commands the Tauri app exposes, served over HTTP.
// Reads and writes go through the `tailless-cli` binary, so the browser build uses the exact write path the desktop app and agents use.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import type { Plugin } from 'vite';

const repoRoot = path.resolve(import.meta.dirname, '..');
const coreRoot = process.env.TAILLESS_CORE_DIR ? path.resolve(process.env.TAILLESS_CORE_DIR) : path.resolve(repoRoot, '../tailless-core');
const cli = path.join(coreRoot, 'target/debug/tailless-cli');

interface EditorConfig {
  contentDir?: string;
  frontendDir?: string;
  siteThemeDir?: string;
  frontendCmd?: string;
  liveUrl?: string;
  serverUrl?: string;
  editorTheme?: string;
  appearance?: 'system' | 'light' | 'dark';
}

function isSiteThemeDir(dir?: string): dir is string {
  if (!dir || !existsSync(dir) || !statSync(dir).isDirectory()) return false;
  return ['content-types', 'blocks', 'templates'].some((sub) => {
    const p = path.join(dir, sub);
    return existsSync(p) && statSync(p).isDirectory();
  });
}

function resolveSiteThemeDir(explicit?: string, contentDir?: string, cfg?: EditorConfig): string | undefined {
  const baseDir = path.dirname(configPath());
  const direct = resolveFromBase(baseDir, explicit);
  if (isSiteThemeDir(direct)) return direct;
  if (isSiteThemeDir(cfg?.siteThemeDir)) return cfg?.siteThemeDir;
  for (const seed of [contentDir, cfg?.contentDir, cfg?.frontendDir]) {
    if (!seed) continue;
    const parent = path.dirname(seed);
    const preferred = path.join(parent, 'my-website-tailless-site-theme');
    if (isSiteThemeDir(preferred)) return preferred;
    try {
      const sibling = readdirSync(parent)
        .filter((name) => name.endsWith('-site-theme') || name === 'site-theme')
        .sort()
        .map((name) => path.join(parent, name))
        .find((p) => isSiteThemeDir(p));
      if (sibling) return sibling;
    } catch {
      // Ignore unreadable parent folders.
    }
  }
  return undefined;
}

function readJsonDir(dir: string): unknown[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .flatMap((name) => {
      try {
        return [JSON.parse(readFileSync(path.join(dir, name), 'utf8'))];
      } catch {
        return [];
      }
    });
}

function loadSiteThemePayload(dir?: string, contentDir?: string) {
  const cfg = readLocalConfig();
  const resolved = resolveSiteThemeDir(dir, contentDir, cfg);
  if (!resolved) {
    return { contentTypes: [], blocks: [], templates: [] };
  }
  return {
    dir: resolved,
    contentTypes: readJsonDir(path.join(resolved, 'content-types')),
    blocks: readJsonDir(path.join(resolved, 'blocks')),
    templates: readJsonDir(path.join(resolved, 'templates')),
  };
}

interface ManagedFrontend {
  child: ChildProcess;
  dir: string;
  command: string;
  logs: string[];
  exited: boolean;
}

let managedFrontend: ManagedFrontend | null = null;

function appendFrontendLog(logs: string[], chunk: string) {
  for (const line of chunk.split(/\r?\n/)) {
    if (!line.trim()) continue;
    logs.push(line);
    if (logs.length > 80) logs.shift();
  }
}

function configPath(): string {
  return process.env.TAILLESS_CONFIG || path.join(repoRoot, 'tailless.local.toml');
}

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

function resolveFromBase(baseDir: string, rawPath?: string): string | undefined {
  const trimmed = rawPath?.trim();
  if (!trimmed) return undefined;
  return path.isAbsolute(trimmed) ? trimmed : path.resolve(baseDir, trimmed);
}

function readFrontendToml(frontendDir?: string): { previewUrl?: string; previewListenUrl?: string } {
  if (!frontendDir) return {};
  const tomlPath = path.join(frontendDir, 'content.toml');
  if (!existsSync(tomlPath)) return {};
  try {
    const parsed = parseFlatToml(readFileSync(tomlPath, 'utf8'));
    return {
      previewUrl: parsed.preview_url?.trim() || undefined,
      previewListenUrl: (parsed.preview_listen_url || parsed.server_url)?.trim() || undefined,
    };
  } catch {
    return {};
  }
}

function writeFrontendToml(frontendDir: string | undefined, previewUrl?: string, previewListenUrl?: string) {
  if (!frontendDir || !existsSync(frontendDir)) return;
  const tomlPath = path.join(frontendDir, 'content.toml');
  if (!existsSync(tomlPath)) return;
  try {
    const raw = readFileSync(tomlPath, 'utf8');
    const keptLines: string[] = [];
    for (const rawLine of raw.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      const eq = trimmed.indexOf('=');
      const key = eq > 0 && !trimmed.startsWith('#') ? trimmed.slice(0, eq).trim() : '';
      if (key === 'preview_url' || key === 'preview_listen_url' || key === 'server_url') continue;
      if (rawLine || keptLines.length) keptLines.push(rawLine);
    }
    while (keptLines.length && !keptLines[keptLines.length - 1]) keptLines.pop();
    if (previewUrl?.trim()) keptLines.push(`preview_url = ${JSON.stringify(previewUrl.trim())}`);
    if (previewListenUrl?.trim()) keptLines.push(`preview_listen_url = ${JSON.stringify(previewListenUrl.trim())}`);
    writeFileSync(tomlPath, `${keptLines.join('\n')}\n`, 'utf8');
  } catch {
    // Ignore read-only or invalid frontend content.toml.
  }
}

function readLocalConfig(): EditorConfig {
  const cfgPath = configPath();
  if (!existsSync(cfgPath)) return {};
  try {
    const parsed = parseFlatToml(readFileSync(cfgPath, 'utf8'));
    const baseDir = path.dirname(cfgPath);
    const contentDir = resolveFromBase(baseDir, parsed.content_dir);
    const frontendDir = resolveFromBase(baseDir, parsed.frontend_dir);
    const frontendToml = readFrontendToml(frontendDir);
    const rawConfig: EditorConfig = {
      contentDir,
      frontendDir,
      siteThemeDir: resolveFromBase(baseDir, parsed.site_theme_dir),
      frontendCmd: parsed.frontend_cmd?.trim() || undefined,
      liveUrl: frontendToml.previewUrl || parsed.live_url?.trim() || undefined,
      serverUrl: frontendToml.previewListenUrl || parsed.server_url?.trim() || undefined,
      editorTheme: parsed.editor_theme?.trim() || undefined,
      appearance: (parsed.appearance?.trim() as EditorConfig['appearance']) || undefined,
    };
    if (!rawConfig.siteThemeDir) {
      rawConfig.siteThemeDir = resolveSiteThemeDir(undefined, contentDir, rawConfig);
    }
    return rawConfig;
  } catch {
    return {};
  }
}

function writeLocalConfig(next: EditorConfig): EditorConfig {
  const cfgPath = configPath();
  const baseDir = path.dirname(cfgPath);
  const existing = readLocalConfig();
  const merged: EditorConfig = {
    contentDir: next.contentDir !== undefined ? next.contentDir.trim() || undefined : existing.contentDir,
    frontendDir: next.frontendDir !== undefined ? next.frontendDir.trim() || undefined : existing.frontendDir,
    siteThemeDir: next.siteThemeDir !== undefined ? next.siteThemeDir.trim() || undefined : existing.siteThemeDir,
    frontendCmd: next.frontendCmd !== undefined ? next.frontendCmd.trim() || undefined : existing.frontendCmd,
    liveUrl: next.liveUrl !== undefined ? next.liveUrl.trim() || undefined : existing.liveUrl,
    serverUrl: next.serverUrl !== undefined ? next.serverUrl.trim() || undefined : existing.serverUrl,
    editorTheme: next.editorTheme !== undefined ? next.editorTheme.trim() || undefined : existing.editorTheme,
    appearance: next.appearance ?? existing.appearance,
  };
  const resolvedFrontend = resolveFromBase(baseDir, merged.frontendDir);
  writeFrontendToml(resolvedFrontend, merged.liveUrl, merged.serverUrl);
  const toTomlPath = (p?: string) => {
    if (!p) return '';
    const rel = path.relative(baseDir, p);
    return rel && !rel.startsWith('..' + path.sep + '..' + path.sep + '..') ? rel : p;
  };
  const lines = ['# Local editor overrides (gitignored).'];
  const entries: [string, string | undefined][] = [
    ['content_dir', merged.contentDir ? toTomlPath(merged.contentDir) : undefined],
    ['frontend_dir', merged.frontendDir ? toTomlPath(merged.frontendDir) : undefined],
    ['site_theme_dir', merged.siteThemeDir ? toTomlPath(merged.siteThemeDir) : undefined],
    ['frontend_cmd', merged.frontendCmd],
    ['live_url', merged.liveUrl],
    ['server_url', merged.serverUrl],
    ['editor_theme', merged.editorTheme],
    ['appearance', merged.appearance],
  ];
  for (const [k, v] of entries) {
    if (v) lines.push(`${k} = ${JSON.stringify(v)}`);
  }
  writeFileSync(cfgPath, `${lines.join('\n')}\n`, 'utf8');
  return readLocalConfig();
}

function probeReachable(rawUrl?: string): Promise<boolean> {
  if (!rawUrl) return Promise.resolve(false);
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return Promise.resolve(false);
  }
  const host = parsed.hostname;
  const port = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80));
  if (!host || !Number.isFinite(port)) return Promise.resolve(false);
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    socket.setTimeout(350);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => {
      socket.destroy();
      resolve(false);
    });
  });
}

async function currentFrontendStatus(url?: string, serverUrl?: string) {
  const cfg = readLocalConfig();
  const liveUrl = url?.trim() || cfg.liveUrl || 'http://my-website.localhost';
  const resolvedServerUrl = serverUrl?.trim() || cfg.serverUrl || 'http://127.0.0.1:3001';
  const reachable = await probeReachable(resolvedServerUrl || liveUrl);
  const alive = Boolean(
    managedFrontend &&
      !managedFrontend.exited &&
      managedFrontend.child.exitCode === null &&
      managedFrontend.child.signalCode === null &&
      !managedFrontend.child.killed,
  );
  return {
    reachable,
    managedRunning: alive,
    pid: alive ? managedFrontend?.child.pid : undefined,
    dir: managedFrontend?.dir ?? cfg.frontendDir,
    command: managedFrontend?.command ?? cfg.frontendCmd ?? 'corepack pnpm start:frontend',
    liveUrl,
    serverUrl: resolvedServerUrl,
    logs: managedFrontend?.logs.slice(-60) ?? [],
  };
}

function stopManagedFrontend(): Promise<void> {
  const entry = managedFrontend;
  if (!entry) return Promise.resolve();
  const child = entry.child;
  if (entry.exited || child.exitCode !== null || child.signalCode !== null) {
    entry.exited = true;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const finish = () => {
      entry.exited = true;
      clearTimeout(hardTimer);
      clearTimeout(giveUpTimer);
      resolve();
    };
    child.once('exit', finish);
    const sendSignal = (sig: NodeJS.Signals) => {
      if (child.pid) {
        try {
          process.kill(-child.pid, sig);
          return;
        } catch {
          // Process group may have already gone away.
        }
      }
      try {
        child.kill(sig);
      } catch {
        // Ignore already-exited child.
      }
    };
    sendSignal('SIGTERM');
    const hardTimer = setTimeout(() => sendSignal('SIGKILL'), 1500);
    const giveUpTimer = setTimeout(finish, 2500);
  });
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
      reject(new Error(`The tailless-cli binary is not built. Run: cargo build --manifest-path ${path.join(coreRoot, 'Cargo.toml')} -p tailless-cli`));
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
      server.httpServer?.once('close', () => stopManagedFrontend());
      server.middlewares.use('/api', async (req, res) => {
        const url = new URL(req.url ?? '/', 'http://local');
        const send = (status: number, value: unknown) => {
          res.statusCode = status;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(value));
        };
        try {
          if (url.pathname === '/config' && req.method === 'GET') {
            send(200, readLocalConfig());
          } else if (url.pathname === '/config' && req.method === 'POST') {
            const payload = JSON.parse(await body(req)) as EditorConfig;
            send(200, writeLocalConfig(payload));
          } else if (url.pathname === '/frontend/status') {
            send(
              200,
              await currentFrontendStatus(
                url.searchParams.get('url') ?? undefined,
                url.searchParams.get('serverUrl') ?? undefined,
              ),
            );
          } else if (url.pathname === '/frontend/start' && req.method === 'POST') {
            const payload = JSON.parse(await body(req)) as { dir?: string; command?: string; url?: string; serverUrl?: string };
            const cfg = readLocalConfig();
            const dir = resolveFromBase(path.dirname(configPath()), payload.dir) ?? cfg.frontendDir;
            const command = payload.command?.trim() || cfg.frontendCmd || 'corepack pnpm start:frontend';
            const liveUrl = payload.url?.trim() || cfg.liveUrl || 'http://my-website.localhost';
            const serverUrl = payload.serverUrl?.trim() || cfg.serverUrl || 'http://127.0.0.1:3001';
            if (!dir || !existsSync(dir) || !statSync(dir).isDirectory()) {
              send(422, { error: `Frontend folder not found: ${dir || '(unset)'}` });
              return;
            }
            const status = await currentFrontendStatus(liveUrl, serverUrl);
            if (!status.managedRunning && !status.reachable) {
              const logs: string[] = [`$ ${command}  (in ${dir})`];
              const child = spawn('sh', ['-lc', command], {
                cwd: dir,
                detached: true,
                stdio: ['ignore', 'pipe', 'pipe'],
              });
              const entry: ManagedFrontend = { child, dir, command, logs, exited: false };
              child.stdout?.on('data', (d) => appendFrontendLog(logs, String(d)));
              child.stderr?.on('data', (d) => appendFrontendLog(logs, String(d)));
              child.once('error', (err) => {
                entry.exited = true;
                appendFrontendLog(logs, `Error: ${err.message}`);
              });
              child.once('exit', (code, signal) => {
                entry.exited = true;
                appendFrontendLog(logs, `Exited (code=${code ?? 'null'}, signal=${signal ?? 'none'})`);
              });
              managedFrontend = entry;
            }
            send(200, await currentFrontendStatus(liveUrl, serverUrl));
          } else if (url.pathname === '/frontend/stop' && req.method === 'POST') {
            const payload = JSON.parse(await body(req).catch(() => '{}')) as { url?: string; serverUrl?: string };
            await stopManagedFrontend();
            send(200, await currentFrontendStatus(payload.url, payload.serverUrl));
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
          } else if (url.pathname === '/site-theme' && req.method === 'GET') {
            send(
              200,
              loadSiteThemePayload(
                url.searchParams.get('dir') ?? undefined,
                url.searchParams.get('contentDir') ?? undefined,
              ),
            );
          } else if (url.pathname === '/site-theme/block' && req.method === 'POST') {
            const { dir, contentDir, contract } = JSON.parse(await body(req)) as {
              dir?: string;
              contentDir?: string;
              contract: Record<string, unknown>;
            };
            const cfg = readLocalConfig();
            const resolved = resolveSiteThemeDir(dir, contentDir, cfg) ?? resolveFromBase(path.dirname(configPath()), dir);
            if (!resolved) {
              send(422, { error: 'Site theme folder is not configured' });
              return;
            }
            const rawName = String(contract?.name ?? '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
            if (!rawName) {
              send(422, { error: 'Block contract name is required' });
              return;
            }
            const blocksDir = path.join(resolved, 'blocks');
            mkdirSync(blocksDir, { recursive: true });
            const normalized = { schema: 'site-theme/0.1', type: 'block', ...contract, name: rawName };
            writeFileSync(path.join(blocksDir, `${rawName}.json`), `${JSON.stringify(normalized, null, 2)}\n`, 'utf8');
            send(200, loadSiteThemePayload(resolved, contentDir));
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
