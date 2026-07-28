import { adminJobService } from '@/services/adminJobService';
import { duplicateReviewService } from '@/services/duplicateReviewService';
import type {
  AdminJob,
  DuplicateReviewAutoApplyScope,
  DuplicateReviewAutoApplyJobPayload,
  DuplicateReviewAutoApplyJobResult,
} from '@/types/admin';

const JOB_KIND = 'duplicate_review_auto_apply' as const;

function spawnDuplicateReviewWorker(jobId: number) {
  // Keep the worker entry point out of the route bundle.
  const cp = eval('require')('node:child_process') as typeof import('node:child_process');
  const path = eval('require')('node:path') as typeof import('node:path');
  const workerPath = path.resolve(path.join(process.cwd(), 'src', 'services', 'duplicateReviewAutoApplyWorker.ts'));
  return cp.fork(workerPath, [], {
    execArgv: ['--import', 'tsx'],
    env: { ...process.env, DUPLICATE_REVIEW_WORKER_DATA: JSON.stringify({ jobId }) },
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  });
}

function activeJob(): AdminJob<DuplicateReviewAutoApplyJobPayload, DuplicateReviewAutoApplyJobResult> | undefined {
  return adminJobService.findLatestRunning(JOB_KIND) as AdminJob<
    DuplicateReviewAutoApplyJobPayload,
    DuplicateReviewAutoApplyJobResult
  > | undefined;
}

export const duplicateReviewAutoApplyJobService = {
  start(
    actorId: number,
    limit?: number,
    scope: DuplicateReviewAutoApplyScope = 'safe',
  ): AdminJob<DuplicateReviewAutoApplyJobPayload, DuplicateReviewAutoApplyJobResult> {
    const existing = activeJob();
    if (existing) return existing;

    let job: AdminJob<DuplicateReviewAutoApplyJobPayload, DuplicateReviewAutoApplyJobResult>;
    try {
      job = adminJobService.createJob(JOB_KIND, { actorId, limit, scope }) as AdminJob<
        DuplicateReviewAutoApplyJobPayload,
        DuplicateReviewAutoApplyJobResult
      >;
    } catch (error) {
      const concurrent = activeJob();
      if (concurrent) return concurrent;
      throw error;
    }

    try {
      const child = spawnDuplicateReviewWorker(job.id);
      console.log(`[duplicate-review] worker process spawned (pid ${child.pid}, job ${job.id})`);
      const markWorkerFailure = (reason: string) => {
        try {
          const current = activeJob();
          if (current?.id === job.id) {
            adminJobService.updateJob(job.id, {
              status: 'failed',
              currentStage: 'Ошибка worker',
              errorLog: reason,
              completedAt: Math.floor(Date.now() / 1000),
            });
          }
        } catch { /* best effort after a worker crash */ }
      };
      child.on('exit', (code: number | null, signal: string | null) => {
        if (code !== 0) {
          markWorkerFailure(`Worker process crashed (exit code ${code}${signal ? `, signal ${signal}` : ''})`);
        }
      });
      child.on('error', (error: Error) => markWorkerFailure(`Worker process failed to start: ${error.message}`));
      child.unref();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      adminJobService.updateJob(job.id, {
        status: 'failed',
        currentStage: 'Ошибка запуска worker',
        errorLog: `Worker process failed to start: ${message}`,
        completedAt: Math.floor(Date.now() / 1000),
      });
    }

    return adminJobService.getJob(job.id)! as AdminJob<DuplicateReviewAutoApplyJobPayload, DuplicateReviewAutoApplyJobResult>;
  },

  async execute(jobId: number): Promise<AdminJob<DuplicateReviewAutoApplyJobPayload, DuplicateReviewAutoApplyJobResult>> {
    const job = adminJobService.getJob(jobId) as AdminJob<DuplicateReviewAutoApplyJobPayload, DuplicateReviewAutoApplyJobResult> | undefined;
    if (!job) throw new Error(`Admin job not found: ${jobId}`);
    if (job.kind !== JOB_KIND || !job.payload) throw new Error(`Invalid duplicate-review job: ${jobId}`);

    const startedAt = Math.floor(Date.now() / 1000);
    if (!adminJobService.claimPendingJob(jobId, startedAt)) {
      const current = adminJobService.getJob(jobId) as AdminJob<DuplicateReviewAutoApplyJobPayload, DuplicateReviewAutoApplyJobResult> | undefined;
      if (current?.status === 'cancelling') {
        adminJobService.updateJob(jobId, {
          status: 'cancelled',
          currentStage: 'Остановлено',
          errorLog: 'Объединение остановлено пользователем',
          completedAt: startedAt,
        });
      }
      return adminJobService.getJob(jobId)! as AdminJob<DuplicateReviewAutoApplyJobPayload, DuplicateReviewAutoApplyJobResult>;
    }

    const payload = job.payload;
    const scope: DuplicateReviewAutoApplyScope = payload.scope === 'confident' ? 'confident' : 'safe';
    const scopeLabel = scope === 'confident' ? 'кластеров с уверенностью выше 90%' : 'безопасных кластеров';
    const isCancelled = () => adminJobService.getJob(jobId)?.status !== 'running';
    adminJobService.updateJob(jobId, {
      currentStage: `Подготовка ${scopeLabel}…`,
      errorLog: null,
      result: { applied: 0, failed: 0 },
    });

    try {
      let lastProgressWriteAt = 0;
      let latestProgress = { total: 0, completed: 0, applied: 0, failed: 0 };
      const result = await duplicateReviewService.applyAutoReadyWithProgress(
        payload.actorId,
        payload.limit,
        ({ total, completed, applied, failed }) => {
          latestProgress = { total, completed, applied, failed };
          const nowMs = Date.now();
          const isTerminalProgress = completed === 0 || completed === total;
          if (!isTerminalProgress && nowMs - lastProgressWriteAt < 250) return;
          lastProgressWriteAt = nowMs;
          adminJobService.updateJob(jobId, {
            totalItems: total,
            processedItems: completed,
            currentStage: total > 0
              ? `Объединение ${scopeLabel}: ${completed} из ${total}`
              : `${scope === 'confident' ? 'Кластеры с уверенностью выше 90%' : 'Безопасные кластеры'} не найдены`,
            result: { applied, failed },
          });
        },
        isCancelled,
        scope,
      );
      const cancelled = result.cancelled || isCancelled();
      adminJobService.updateJob(jobId, {
        status: cancelled ? 'cancelled' : 'completed',
        currentStage: cancelled ? 'Остановлено' : 'Готово',
        totalItems: latestProgress.total,
        processedItems: latestProgress.completed,
        result: { applied: result.applied, failed: result.failed },
        errorLog: cancelled ? 'Объединение остановлено пользователем' : null,
        completedAt: Math.floor(Date.now() / 1000),
      });
    } catch (error) {
      const cancelled = isCancelled();
      const message = error instanceof Error ? error.message : String(error);
      adminJobService.updateJob(jobId, {
        status: cancelled ? 'cancelled' : 'failed',
        currentStage: cancelled ? 'Остановлено' : 'Ошибка',
        errorLog: cancelled ? 'Объединение остановлено пользователем' : `Fatal: ${message}`,
        completedAt: Math.floor(Date.now() / 1000),
      });
    }

    return adminJobService.getJob(jobId)! as AdminJob<DuplicateReviewAutoApplyJobPayload, DuplicateReviewAutoApplyJobResult>;
  },
};
