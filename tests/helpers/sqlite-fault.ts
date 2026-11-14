// Test-only fault injection: never imported by the production server.
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export type FaultPoint = 'before-code' | 'between-commits' | 'after-answer' | 'ordinary-error';

export function injectSubmissionFault(point: FaultPoint, surveyId: string, marker?: string): void {
  const prepare = DatabaseSync.prototype.prepare;
  DatabaseSync.prototype.prepare = function (sql: string) {
    const statement = Reflect.apply(prepare, this, [sql]);
    return new Proxy(statement, {
      get(target, property) {
        const value = Reflect.get(target, property);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          const consuming = sql.startsWith('UPDATE access_codes SET used = 1');
          const inserting = sql.startsWith('INSERT INTO responses ');
          const enabled = property === 'run' && args[inserting ? 1 : 0] === surveyId && (!marker || !fs.existsSync(marker));
          const terminate = () => {
            if (marker) fs.writeFileSync(marker, 'injected\n', { mode: 0o600 });
            process.kill(process.pid, 'SIGKILL');
            throw new Error('SIGKILL did not terminate the test child');
          };
          if (enabled && consuming && point === 'before-code') terminate();
          if (enabled && inserting && point === 'ordinary-error') throw new Error('synthetic answer-write failure');
          const result = Reflect.apply(value, target, args);
          if (enabled && ((consuming && point === 'between-commits') || (inserting && point === 'after-answer'))) terminate();
          return result;
        };
      },
    });
  };
}
