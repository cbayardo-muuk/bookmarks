#!/usr/bin/env node
// PostToolUse hook: type-check the web workspace after Claude edits a
// .ts/.tsx file under web/src. Reports errors only; never fixes them.
//
// Exit codes:
//   0 - validation passed, or the file is out of scope
//   1 - infrastructure error (npm/tsc could not run, timeout); non-blocking
//   2 - TypeScript errors found; stderr is fed back to Claude

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TAG = '[validate-code]';
// Must stay below the hook timeout in .claude/settings.json (120 s).
const TSC_TIMEOUT_MS = 100_000;

function readStdin() {
  return new Promise((resolve, reject) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => (data += chunk));
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', reject);
  });
}

function projectRoot() {
  if (process.env.CLAUDE_PROJECT_DIR) return path.resolve(process.env.CLAUDE_PROJECT_DIR);
  // Fallback: this file lives in <root>/.claude/hooks/
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
}

function isInScope(root, filePath) {
  const rel = path.relative(root, path.resolve(root, filePath)).split(path.sep).join('/');
  return rel.startsWith('web/src/') && /\.(ts|tsx)$/.test(rel);
}

function runTsc(root) {
  const args = ['exec', '-w', 'web', '--', 'tsc', '--noEmit'];
  const options = {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: TSC_TIMEOUT_MS,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  };
  // On Windows npm is npm.cmd, which needs a shell to run.
  return process.platform === 'win32'
    ? spawnSync(`npm ${args.join(' ')}`, { ...options, shell: true })
    : spawnSync('npm', args, options);
}

async function main() {
  let event;
  try {
    event = JSON.parse(await readStdin());
  } catch {
    // Malformed or empty input is not a TypeScript problem: do not block.
    process.exit(0);
  }

  const filePath = event?.tool_input?.file_path;
  if (typeof filePath !== 'string' || filePath === '') process.exit(0);

  const root = projectRoot();
  if (!isInScope(root, filePath)) process.exit(0);

  const result = runTsc(root);

  if (result.error) {
    const reason =
      result.error.code === 'ETIMEDOUT'
        ? `tsc timed out after ${TSC_TIMEOUT_MS / 1000}s`
        : result.error.message;
    process.stderr.write(`${TAG} INFRA ERROR: could not run TypeScript check: ${reason}\n`);
    process.exit(1);
  }

  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();

  if (result.status === 0) {
    process.stdout.write(`${TAG} PASSED: TypeScript check OK after editing ${filePath}\n`);
    process.exit(0);
  }

  if (/error TS\d+/.test(output)) {
    process.stderr.write(
      `${TAG} FAILED: TypeScript errors in web after editing ${filePath}\n` +
        `Command: npm exec -w web -- tsc --noEmit\n\n${output}\n`,
    );
    process.exit(2);
  }

  // Non-zero exit without TS diagnostics: npm/tsc itself failed.
  process.stderr.write(
    `${TAG} INFRA ERROR: tsc exited with code ${result.status ?? 'null'} without TypeScript diagnostics\n${output}\n`,
  );
  process.exit(1);
}

main().catch((err) => {
  process.stderr.write(`${TAG} INFRA ERROR: ${err?.stack ?? err}\n`);
  process.exit(1);
});
