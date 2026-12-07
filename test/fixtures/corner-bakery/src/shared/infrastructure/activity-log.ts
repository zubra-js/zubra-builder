import { randomUUID } from 'node:crypto';
import type { ActivityLog } from '../application/ports.ts';
import type { Database } from './database.ts';

export function sqliteActivityLog(db: Database): ActivityLog {
  const insert = db.prepare('insert into activity (id, actor_id, action, subject_id, at) values (?, ?, ?, ?, ?)');
  return {
    record({ actorId, action, subjectId }) {
      insert.run(randomUUID(), actorId, action, subjectId ?? null, new Date().toISOString());
    },
  };
}
