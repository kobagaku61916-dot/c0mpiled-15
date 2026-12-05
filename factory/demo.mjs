import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, sep } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const logs = resolve(root, 'factory', 'logs');
for (const n of [1, 2, 3]) {
  const target = resolve(logs, `run-${n}`);
  if (!target.startsWith(logs + sep)) throw new Error(`Unsafe demo log path: ${target}`);
}

const windowsBash = process.platform === 'win32' ? [
  process.env.KURO_BASH,
  process.env.ProgramFiles && resolve(process.env.ProgramFiles, 'Git', 'bin', 'bash.exe'),
  process.env.LOCALAPPDATA && resolve(process.env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe'),
].find(path => path && existsSync(path)) : null;
const result = spawnSync(windowsBash || 'bash', ['factory/orchestrator.sh'], {
  cwd: root,
  env: { ...process.env, KURO_GEN: 'fallback' },
  stdio: 'inherit',
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
