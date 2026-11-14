// Loaded only by the disposable browser fixture, never by server/main.ts itself.
import { injectSubmissionFault } from '../helpers/sqlite-fault.ts';
const marker = process.env.PWA_TEST_CRASH_MARKER;
if (!marker) throw new Error('The browser fault fixture requires its private marker path');
injectSubmissionFault('between-commits', 'crash-feedback', marker);
