const CATALOG_WRITE_RESOURCE = 'catalog-write';

// Import setup can spend noticeable time preloading deduplication data before
// the first progress update. Keep the lease comfortably above that interval;
// the parent process releases it immediately when a worker exits unexpectedly.
const LEASE_SECONDS = 15 * 60;

export interface CatalogWriteLease {
  owner: string;
  jobId?: number;
  expiresAt: number;
}

export type AcquireCatalogWriteLeaseResult =
  | { acquired: true; lease: CatalogWriteLease }
  | { acquired: false; holderOwner: string | null; holderJobId: number | null };

export type CatalogWriteLeaseOwner = number | `import:${number}` | `scan:${number}`;

function normalizeOwner(owner: CatalogWriteLeaseOwner): string {
  const value = typeof owner === 'number' ? `import:${owner}` : owner;
  if (!/^(?:import|scan):[1-9]\d*$/.test(value)) throw new Error('Invalid catalog write lease owner');
  return value;
}

function importJobId(owner: string | null | undefined): number | null {
  const match = owner?.match(/^import:(\d+)$/);
  return match ? Number.parseInt(match[1], 10) : null;
}

/**
 * Claims the single SQLite write-heavy maintenance slot.
 *
 * The unique resource key makes this safe across Next.js processes. An expired
 * lock can be stolen so a hard-killed worker cannot block imports forever.
 */
export function acquireCatalogWriteLease(
  db: any,
  leaseOwner: CatalogWriteLeaseOwner,
): AcquireCatalogWriteLeaseResult {
  const owner = normalizeOwner(leaseOwner);
  const result = db.prepare(`
    INSERT INTO background_locks (
      resource, owner, acquired_at, heartbeat_at, expires_at
    ) VALUES (?, ?, unixepoch(), unixepoch(), unixepoch() + ?)
    ON CONFLICT(resource) DO UPDATE SET
      owner = excluded.owner,
      acquired_at = excluded.acquired_at,
      heartbeat_at = excluded.heartbeat_at,
      expires_at = excluded.expires_at
    WHERE background_locks.expires_at < unixepoch()
  `).run(CATALOG_WRITE_RESOURCE, owner, LEASE_SECONDS);

  if (result.changes > 0) {
    return {
      acquired: true,
      lease: {
        owner,
        jobId: importJobId(owner) ?? undefined,
        expiresAt: Math.floor(Date.now() / 1000) + LEASE_SECONDS,
      },
    };
  }

  const current = db.prepare(`
    SELECT owner
    FROM background_locks
    WHERE resource = ?
  `).get(CATALOG_WRITE_RESOURCE) as { owner: string } | undefined;

  return {
    acquired: false,
    holderOwner: current?.owner ?? null,
    holderJobId: importJobId(current?.owner),
  };
}

/** Extend a lease only when it still belongs to this job. */
export function heartbeatCatalogWriteLease(db: any, leaseOwner: CatalogWriteLeaseOwner): boolean {
  const owner = normalizeOwner(leaseOwner);
  return db.prepare(`
    UPDATE background_locks
    SET heartbeat_at = unixepoch(), expires_at = unixepoch() + ?
    WHERE resource = ? AND owner = ?
  `).run(LEASE_SECONDS, CATALOG_WRITE_RESOURCE, owner).changes > 0;
}

/** Releasing is idempotent and cannot remove a newer job's lease. */
export function releaseCatalogWriteLease(db: any, leaseOwner: CatalogWriteLeaseOwner): void {
  const owner = normalizeOwner(leaseOwner);
  db.prepare(`
    DELETE FROM background_locks
    WHERE resource = ? AND owner = ?
  `).run(CATALOG_WRITE_RESOURCE, owner);
}

export function hasCatalogWriteLease(db: any, leaseOwner: CatalogWriteLeaseOwner): boolean {
  const owner = normalizeOwner(leaseOwner);
  return db.prepare(`
    SELECT 1
    FROM background_locks
    WHERE resource = ? AND owner = ? AND expires_at >= unixepoch()
  `).get(CATALOG_WRITE_RESOURCE, owner) != null;
}

export function filesystemScanLeaseOwner(jobId: number): `scan:${number}` {
  if (!Number.isSafeInteger(jobId) || jobId <= 0) throw new Error('Invalid filesystem scan job id');
  return `scan:${jobId}`;
}
