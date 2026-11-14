import { it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { seedBackup, verifyBackup } from '../helpers/backup-fixture.ts';

it('restores a complete closed deployment at a new filesystem location', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pwa-backup-test-'));
  try {
    const source = path.join(root, 'source');
    const expected = await seedBackup(source); // closes all SQLite handles before copying
    const restored = path.join(root, 'restored');
    fs.cpSync(source, restored, { recursive: true, preserveTimestamps: true });
    fs.rmSync(source, { recursive: true }); // the restored deployment must be self-contained
    await verifyBackup(restored, expected);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
