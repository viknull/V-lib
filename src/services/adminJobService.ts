import { getDb } from '@/libs/database';
import type { AdminJob, AdminJobKind, AdminJobStatus } from '@/types/admin';

function safeParseJson<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function mapAdminJob(row: any): AdminJob {
  if (!row) return undefined as any;
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    payload: safeParseJson(row.payload_json),
    result: safeParseJson(row.result_json),
    totalItems: row.total_items,
    processedItems: row.processed_items,
    errorLog: row.error_log,
    currentStage: row.current_stage || undefined,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    createdAt: row.created_at,
  };
}

type AdminJobUpdates = Partial<Omit<AdminJob, 'id' | 'kind' | 'payload' | 'result' | 'createdAt'>> & {
  payload?: unknown;
  result?: unknown;
};

export const adminJobService = {
  createJob(kind: AdminJobKind, payload?: unknown): AdminJob {
    const db = getDb();
    const result = db.prepare(`
      INSERT INTO admin_jobs (kind, payload_json, status, created_at)
      VALUES (?, ?, 'pending', unixepoch())
    `).run(kind, payload == null ? null : JSON.stringify(payload));
    return this.getJob(result.lastInsertRowid as number)!;
  },

  getJob(jobId: number): AdminJob | undefined {
    const db = getDb();
    return mapAdminJob(db.prepare(`SELECT * FROM admin_jobs WHERE id = ?`).get(jobId));
  },

  listJobs(kind?: AdminJobKind, limit = 20): AdminJob[] {
    const db = getDb();
    if (kind) {
      return db.prepare(`
        SELECT * FROM admin_jobs
        WHERE kind = ?
        ORDER BY created_at DESC, id DESC
        LIMIT ?
      `).all(kind, limit).map(mapAdminJob);
    }
    return db.prepare(`
      SELECT * FROM admin_jobs
      ORDER BY created_at DESC, id DESC
      LIMIT ?
    `).all(limit).map(mapAdminJob);
  },

  findLatestRunning(kind: AdminJobKind): AdminJob | undefined {
    const db = getDb();
    return mapAdminJob(db.prepare(`
      SELECT * FROM admin_jobs
      WHERE kind = ? AND status IN ('pending', 'running', 'cancelling')
      ORDER BY created_at DESC, id DESC
      LIMIT 1
    `).get(kind));
  },

  updateJob(jobId: number, updates: AdminJobUpdates): void {
    const db = getDb();
    const fields: string[] = [];
    const values: any[] = [];

    if (updates.status != null) { fields.push('status = ?'); values.push(updates.status); }
    if (updates.totalItems != null) { fields.push('total_items = ?'); values.push(updates.totalItems); }
    if (updates.processedItems != null) { fields.push('processed_items = ?'); values.push(updates.processedItems); }
    if ('errorLog' in updates) { fields.push('error_log = ?'); values.push(updates.errorLog ?? null); }
    if ('currentStage' in updates) { fields.push('current_stage = ?'); values.push(updates.currentStage ?? null); }
    if ('payload' in updates) { fields.push('payload_json = ?'); values.push(updates.payload == null ? null : JSON.stringify(updates.payload)); }
    if ('result' in updates) { fields.push('result_json = ?'); values.push(updates.result == null ? null : JSON.stringify(updates.result)); }
    if (updates.startedAt != null) { fields.push('started_at = ?'); values.push(updates.startedAt); }
    if (updates.completedAt != null) { fields.push('completed_at = ?'); values.push(updates.completedAt); }

    if (fields.length === 0) return;
    values.push(jobId);
    db.prepare(`UPDATE admin_jobs SET ${fields.join(', ')} WHERE id = ?`).run(...values);
  },

  /** Claim a queued job without resurrecting one cancelled before worker startup. */
  claimPendingJob(jobId: number, startedAt = Math.floor(Date.now() / 1000)): boolean {
    const db = getDb();
    return db.prepare(`
      UPDATE admin_jobs
      SET status = 'running', started_at = ?
      WHERE id = ? AND status = 'pending'
    `).run(startedAt, jobId).changes > 0;
  },

  cancelJob(jobId: number): boolean {
    const db = getDb();
    const row = db.prepare(`
      SELECT status FROM admin_jobs WHERE id = ?
    `).get(jobId) as { status: AdminJobStatus } | undefined;
    if (!row) return false;
    if (row.status !== 'pending' && row.status !== 'running') return false;
    db.prepare(`UPDATE admin_jobs SET status = 'cancelling' WHERE id = ?`).run(jobId);
    return true;
  },
};
