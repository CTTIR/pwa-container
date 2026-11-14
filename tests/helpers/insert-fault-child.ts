import fs from 'node:fs';
import { Store } from '../../server/db.ts';
import { injectSubmissionFault, type FaultPoint } from './sqlite-fault.ts';
const fixture = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')) as { dir: string; code: string; point: FaultPoint };
injectSubmissionFault(fixture.point, 'crash-test');
const store = new Store(fixture.dir);
try {
  const result = store.insert('crash-test', 1, 'fixed-submission', { choice: 'synthetic' },
    { maxResponses: 100, maxBytes: 100000 }, 'required', fixture.code);
  process.stdout.write(JSON.stringify({ result }) + '\n');
} catch (error) {
  process.stdout.write(JSON.stringify({ caught: (error as Error).message }) + '\n');
} finally {
  store.close();
}
