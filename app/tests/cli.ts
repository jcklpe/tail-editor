// The tailless CLI for tests. `setup` builds it once before any test file runs; test files then call the binary directly, so files running in parallel never contend for a cargo build.
import { execFileSync } from 'node:child_process';
import path from 'node:path';

export const root = path.resolve(import.meta.dirname, '../..');
export const coreRoot = process.env.TAILLESS_CORE_DIR ? path.resolve(process.env.TAILLESS_CORE_DIR) : path.resolve(root, '../tailless-core');
export const fixturesDir = path.join(coreRoot, 'tailless-schema/fixtures');
const binary = path.join(coreRoot, 'target/debug/tailless-cli');

export function setup() {
  execFileSync('cargo', ['build', '-q', '-p', 'tailless-cli'], { cwd: coreRoot, stdio: 'inherit' });
}

export const cli = (args: string[], input?: string) => execFileSync(binary, args, { cwd: root, input, encoding: 'utf8' });
