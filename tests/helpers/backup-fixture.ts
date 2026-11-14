import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../../server/db.ts';
import { AppRegistry } from '../../server/registry.ts';
import { AdminAuth, hashPassword } from '../../server/auth.ts';
import { PhotoStore } from '../../server/photos.ts';

const original = 'synthetic original password';
const replacement = 'synthetic replacement password';
const header = (password: string) => 'Basic ' + Buffer.from(`admin:${password}`).toString('base64');
const limits = { maxResponses: 100, maxBytes: 100000 };
const photoId = 'a'.repeat(32);
// Structural JPEG fixture; image decoding is qualified by the separate photo tests.
const jpeg = Buffer.from([255,216,255,218,0,8,1,1,0,0,63,0,18,52,255,217]);
const definition = (id: string) => ({ id, version: 1, locale: 'en', title: 'Synthetic backup survey',
  intro: { paragraphs: [] }, thanks: { paragraphs: [] }, scales: {},
  sections: [{ id: 'feedback', title: 'Feedback', items: [{ id: 'comment', type: 'text', text: 'Comment', maxLength: 100 }] }] });
function open(root: string) {
  const data = path.join(root, 'data');
  const store = new Store(data);
  const registry = new AppRegistry(store, path.join(root, 'surveys'), data, () => {});
  const auth = new AdminAuth(path.join(root, 'admins.json'), {
    overridesFile: path.join(data, 'admin-passwords.json'), sleep: async () => {},
  });
  return { store, registry, auth, photos: new PhotoStore((id) => store.appFolder(id)) };
}
export async function seedBackup(root: string) {
  fs.mkdirSync(path.join(root, 'surveys', 'provisioned'), { recursive: true });
  fs.mkdirSync(path.join(root, 'themes'), { recursive: true });
  fs.writeFileSync(path.join(root, 'surveys', 'provisioned', 'survey.json'), JSON.stringify(definition('provisioned')));
  fs.writeFileSync(path.join(root, 'themes', 'synthetic.css'), ':root { color: #123456; }');
  fs.writeFileSync(path.join(root, 'admins.json'), JSON.stringify({ global: [{ user: 'admin', hash: hashPassword(original) }] }), { mode: 0o600 });
  const { store, registry, auth, photos } = open(root);
  try {
    assert.equal(registry.installSurvey({ ...definition('uploaded'), accessCodes: 'required' }), null);
    assert.equal(registry.beginStatic('static-demo', 'Synthetic static app'), null);
    assert.equal(registry.putStaticFile('static-demo', 'index.html', Buffer.from('<p>Synthetic restored app</p>')), null);
    assert.equal(registry.publishStatic('static-demo'), null);
    store.setCollectRecords('static-demo', true);
    assert.equal(store.addRecord('static-demo', 'synthetic', JSON.stringify({ value: 7 }), 'record-one', 100, 100000), 'stored');
    const course = store.createCourse('uploaded', 'Synthetic closed course', '2026-01-01', null);
    const codes = store.addCodes('uploaded', course, 7);
    for (let i = 0; i < 5; i++) assert.equal(store.insert('uploaded', 1, `submission-${i}`, { comment: `synthetic ${i}` }, limits, 'required', codes[i]), 'stored');
    assert.equal(store.setCodesRevoked('uploaded', course, [codes[6]], true), 1);
    assert.equal(store.setCourseClosed('uploaded', course, true), 'ok');
    assert.equal(photos.put('uploaded', photoId, jpeg), 'stored');
    assert.equal(await auth.changeOwnPassword(header(original), 'global', original, replacement, replacement), 'changed');
    return { course, codes };
  } finally { store.close(); }
}
export async function verifyBackup(root: string, expected: Awaited<ReturnType<typeof seedBackup>>) {
  // Check each closed SQLite file before opening the application and running migrations.
  const files: string[] = [];
  function visit(dir: string) {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, item.name);
      if (item.isDirectory()) visit(file); else if (file.endsWith('.sqlite')) files.push(file);
    }
  }
  visit(path.join(root, 'data'));
  assert.ok(files.length >= 5);
  for (const file of files) {
    const db = new DatabaseSync(file, { readOnly: true });
    try { assert.deepEqual(db.prepare('PRAGMA integrity_check').all().map((r) => r.integrity_check), ['ok']); }
    finally { db.close(); }
  }
  const { store, registry, auth, photos } = open(root);
  try {
    assert.equal(registry.get('provisioned')?.source, 'provisioned');
    assert.equal(registry.get('uploaded')?.source, 'uploaded');
    assert.equal(registry.get('static-demo')?.type, 'static');
    assert.equal(fs.readFileSync(path.join(root, 'data/apps/static-demo/live/index.html'), 'utf8'), '<p>Synthetic restored app</p>');
    assert.equal(fs.readFileSync(path.join(root, 'themes/synthetic.css'), 'utf8'), ':root { color: #123456; }');
    assert.equal(await auth.authenticate(header(replacement)), 'global');
    assert.equal(await auth.authenticate(header(original)), null);
    assert.equal(store.count('uploaded'), 5);
    assert.equal(store.setCourseClosed('uploaded', expected.course, false), 'released');
    assert.equal(store.checkCode('uploaded', expected.codes[5]).status, 'closed');
    assert.equal(store.checkCode('uploaded', expected.codes[6]).status, 'unknown');
    assert.equal(store.insert('uploaded', 1, 'submission-0', { comment: 'retry' }, limits, 'required', expected.codes[0]), 'duplicate');
    assert.equal(store.insert('uploaded', 1, 'new-submission', { comment: 'late' }, limits, 'required', expected.codes[5]), 'course_closed');
    const exported = store.list('uploaded');
    assert.equal(exported.length, 5);
    for (const row of exported) assert.deepEqual(Object.keys(row).sort(), ['answers', 'course', 'surveyVersion']);
    for (const code of expected.codes) assert.ok(!JSON.stringify(exported).includes(code));
    assert.deepEqual([...store.recordPages('static-demo')].flat(), [{ collection: 'synthetic', data: { value: 7 } }]);
    assert.equal(store.collectsRecords('static-demo'), true);
    assert.equal(store.addRecord('static-demo', 'synthetic', JSON.stringify({ value: 7 }), 'record-one', 100, 100000), 'duplicate');
    assert.deepEqual(photos.read('uploaded', photoId), jpeg);
    return { sqliteFiles: files.length, responses: exported.length, passwordOverride: true, closedCourse: true, anonymousExports: true, uploadedAssets: true, photos: true, records: true };
  } finally { store.close(); }
}
