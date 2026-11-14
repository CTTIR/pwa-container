// Run the production entry point with disposable fixtures, never a deployment's data/config.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { hashPassword } from '../../server/auth.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pwa-container-browser-'));
const surveys = path.join(root, 'surveys');
for (const id of ['offline-feedback', 'coded-feedback', 'gated-feedback', 'other-feedback', 'export-feedback', 'crash-feedback']) {
  const definition = {
    id, version: 1, locale: 'en', title: `Browser fixture ${id}`,
    intro: { heading: 'Synthetic feedback', paragraphs: ['Disposable browser test data only.'] },
    privacy: { heading: 'Privacy', paragraphs: ['No real participant data.'] },
    thanks: { heading: 'Feedback received', paragraphs: ['Submission complete.'] },
    scales: {},
    sections: [{ id: 'feedback', title: 'Your feedback', items: [
      { id: 'comment', type: 'text', text: 'Your comment', required: true, maxLength: 100 },
      { id: 'photo', type: 'photo', text: 'Optional photo', max: 1 },
    ] }],
    ...(['coded-feedback', 'gated-feedback', 'crash-feedback'].includes(id) ? { accessCodes: 'required' } : {}),
    ...(id === 'gated-feedback' ? { gated: true } : {}),
  };
  fs.mkdirSync(path.join(surveys, id), { recursive: true });
  fs.writeFileSync(path.join(surveys, id, 'survey.json'), JSON.stringify(definition));
}
const credentials = path.join(root, 'admins.json');
fs.writeFileSync(credentials, JSON.stringify({
  global: [{ user: 'browser-admin', hash: hashPassword('synthetic administrator password') }],
  surveys: { 'export-feedback': [{ user: 'browser-lead', hash: hashPassword('synthetic organiser password') }] },
}));
const marker = path.join(root, 'crash-injected');
let stopping = false;
let restarted = false;
function startServer() {
  const child = spawn(process.execPath, ['--import', './tests/browser/crash-hook.ts', 'server/main.ts'], {
    stdio: 'inherit',
    // Deliberately whitelist settings: inherited deployment paths/routing cannot be used.
    env: {
      PATH: process.env.PATH, PWA_TEST_CRASH_MARKER: marker,
      HOST: '127.0.0.1', PORT: '4187', PUBLIC_SCHEME: 'http',
      DATA_DIR: path.join(root, 'data'), SURVEYS_DIR: surveys,
      THEMES_DIR: path.join(root, 'themes'), DIST_DIR: path.resolve('dist'),
      ADMIN_CREDENTIALS_FILE: credentials,
      PASSWORD_OVERRIDES_FILE: path.join(root, 'passwords.json'),
    },
  });
  child.on('exit', (code, signal) => {
    if (!stopping && !restarted && signal === 'SIGKILL' && fs.existsSync(marker)) {
      restarted = true;
      current = startServer();
      return;
    }
    fs.rmSync(root, { recursive: true, force: true });
    process.exit(code ?? (stopping ? 0 : 1));
  });
  child.on('error', (error) => {
    console.error(error);
    fs.rmSync(root, { recursive: true, force: true });
    process.exit(1);
  });
  return child;
}
let current = startServer();
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => { stopping = true; current.kill('SIGTERM'); });
}
