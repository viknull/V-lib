import type {
  FilesystemMetadataResult,
  FilesystemMetadataTask,
  FilesystemMetadataWorkerResponse,
} from './filesystemMetadataWorkerTypes';

interface PendingTask {
  id: number;
  task: FilesystemMetadataTask;
  resolve: (result: FilesystemMetadataResult) => void;
  reject: (error: Error) => void;
}

interface WorkerSlot {
  worker: any;
  current: PendingTask | null;
  failed: boolean;
}

/** A small persistent pool; SQLite remains exclusively in the parent process. */
export class FilesystemMetadataWorkerPool {
  private readonly slots: WorkerSlot[] = [];
  private readonly queue: PendingTask[] = [];
  private nextId = 1;
  private closing = false;
  private lastWorkerError: Error | null = null;
  private readonly maxSpawnAttempts: number;
  private spawnAttempts = 0;
  private completedTasks = 0;
  private failedWorkers = 0;

  constructor(size: number) {
    const normalizedSize = Math.max(1, Math.min(8, Math.floor(size)));
    // Initial workers plus at most two complete pool recoveries. Persistent
    // startup/runtime failures then fall back to in-process extraction.
    this.maxSpawnAttempts = normalizedSize * 3;
    for (let index = 0; index < normalizedSize; index++) this.spawnWorker();
  }

  getStats(): { spawnedWorkers: number; completedTasks: number; failedWorkers: number } {
    return {
      spawnedWorkers: this.spawnAttempts,
      completedTasks: this.completedTasks,
      failedWorkers: this.failedWorkers,
    };
  }

  run(task: FilesystemMetadataTask): Promise<FilesystemMetadataResult> {
    if (this.closing) return Promise.reject(new Error('Filesystem metadata worker pool is closed'));
    return new Promise((resolve, reject) => {
      this.queue.push({ id: this.nextId++, task, resolve, reject });
      this.dispatch();
    });
  }

  async close(): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    const error = new Error('Filesystem metadata worker pool closed before task completion');
    for (const pending of this.queue.splice(0)) pending.reject(error);
    await Promise.all(this.slots.splice(0).map(async (slot) => {
      if (slot.current) slot.current.reject(error);
      slot.current = null;
      try { await slot.worker.terminate(); } catch { /* best effort */ }
    }));
  }

  private spawnWorker(): void {
    if (this.closing || this.spawnAttempts >= this.maxSpawnAttempts) return;
    this.spawnAttempts++;
    try {
      // Indirect require keeps Turbopack from treating the runtime worker path
      // as a route dependency. The production project ships tsx as a runtime
      // dependency, matching the existing import worker process.
      const workerThreads = eval('require')('node:worker_threads');
      const path = eval('require')('node:path');
      const workerPath = path.resolve(
        path.join(process.cwd(), 'src', 'services', 'importers', 'filesystemMetadataWorker.ts'),
      );
      const bootstrap = `require('tsx/cjs'); require(${JSON.stringify(workerPath)});`;
      const worker = new workerThreads.Worker(bootstrap, {
        eval: true,
        env: process.env,
      });
      const slot: WorkerSlot = { worker, current: null, failed: false };
      this.slots.push(slot);
      worker.on('online', () => {
        if (process.env.FILESYSTEM_METADATA_WORKER_DEBUG === '1') {
          console.log(`[FilesystemMetadataPool] worker ${worker.threadId} online`);
        }
      });
      worker.on('message', (message: FilesystemMetadataWorkerResponse) => {
        const pending = slot.current;
        if (!pending || message.id !== pending.id) {
          this.failSlot(slot, new Error('Filesystem metadata worker returned an unexpected task id'));
          return;
        }
        slot.current = null;
        if (message.result) {
          this.completedTasks++;
          pending.resolve(message.result);
        }
        else pending.reject(new Error(message.error || 'Filesystem metadata worker failed'));
        this.dispatch();
      });
      worker.on('error', (error: Error) => this.failSlot(slot, error));
      worker.on('exit', (code: number) => {
        if (!this.closing) {
          this.failSlot(slot, new Error(`Filesystem metadata worker exited with code ${code}`));
        }
      });
    } catch (error) {
      this.lastWorkerError = error instanceof Error ? error : new Error(String(error));
    }
  }

  private failSlot(slot: WorkerSlot, error: Error): void {
    if (slot.failed) return;
    slot.failed = true;
    this.failedWorkers++;
    this.lastWorkerError = error;
    const index = this.slots.indexOf(slot);
    if (index >= 0) this.slots.splice(index, 1);
    if (slot.current) slot.current.reject(error);
    slot.current = null;
    try { slot.worker.terminate(); } catch { /* best effort */ }
    if (!this.closing) this.spawnWorker();
    this.dispatch();
  }

  private dispatch(): void {
    if (this.closing || this.queue.length === 0) return;
    if (this.slots.length === 0) {
      const error = this.lastWorkerError || new Error('No filesystem metadata workers are available');
      for (const pending of this.queue.splice(0)) pending.reject(error);
      return;
    }
    for (const slot of this.slots) {
      if (slot.current || slot.failed) continue;
      const pending = this.queue.shift();
      if (!pending) break;
      slot.current = pending;
      try {
        slot.worker.postMessage({ id: pending.id, ...pending.task });
      } catch (error) {
        this.failSlot(slot, error instanceof Error ? error : new Error(String(error)));
      }
    }
  }
}
