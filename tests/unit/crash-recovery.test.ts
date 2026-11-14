import { expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { Store } from '../../server/db.ts';

// These tests document the independent-commit boundary, including its known gap.
// They do not claim that a consumed code and its anonymous answer commit atomically.
it.each([
  ['before-code', 'ok', 0, 'stored', 1],
  ['between-commits', 'used', 0, 'code_used', 0],
  ['after-answer', 'used', 1, 'duplicate', 1],
  ['ordinary-error', 'ok', 0, 'stored', 1],
] as const)('records the recovery contract at %s', (point, status, count, retry, finalCount) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pwa-crash-test-'));
  let store: Store | undefined;
  try {
    store = new Store(root);
    const course = store.createCourse('crash-test', 'Synthetic course', '2026-01-01', null);
    const [code] = store.addCodes('crash-test', course, 1);
    expect(store.checkCode('crash-test', code).status).toBe('ok');
    store.close(); store = undefined;
    const fixture = path.join(root, 'fixture.json');
    fs.writeFileSync(fixture, JSON.stringify({ dir: root, code, point }), { mode: 0o600 });
    const child = spawnSync(process.execPath,
      [fileURLToPath(new URL('../helpers/insert-fault-child.ts', import.meta.url)), fixture],
      { encoding: 'utf8', timeout: 15000 });
    expect(child.error).toBeUndefined();
    if (point === 'ordinary-error') {
      expect(child.status).toBe(0);
      expect(child.stdout).toContain('synthetic answer-write failure');
    } else {
      expect(child.signal).toBe('SIGKILL');
    }
    store = new Store(root);
    expect(store.checkCode('crash-test', code).status).toBe(status);
    expect(store.count('crash-test')).toBe(count);
    expect(store.insert('crash-test', 1, 'fixed-submission', { choice: 'synthetic' },
      { maxResponses: 100, maxBytes: 100000 }, 'required', code)).toBe(retry);
    expect(store.count('crash-test')).toBe(finalCount);
  } finally {
    store?.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
