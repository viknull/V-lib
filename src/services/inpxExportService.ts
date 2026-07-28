import { InpxExporter } from '@/services/exporters/inpxExporter';
import { adminJobService } from '@/services/adminJobService';
import type { AdminJob } from '@/types/admin';
import type { InpxExportJobPayload, InpxExportJobResult } from '@/types/admin';

function formatDurationShort(totalSec: number): string {
  const sec = Math.max(0, Math.round(totalSec));
  if (sec < 60) return `${sec} с`;
  const min = Math.floor(sec / 60);
  if (min < 60) {
    const rem = sec % 60;
    return rem > 0 ? `${min} мин ${rem} с` : `${min} мин`;
  }
  const hours = Math.floor(min / 60);
  const remMin = min % 60;
  return remMin > 0 ? `${hours} ч ${remMin} мин` : `${hours} ч`;
}

function formatProgressStage(stage: string, done: number, total: number, startedAt: number): string {
  const elapsedSec = Math.max(0, Date.now() / 1000 - startedAt);
  if (elapsedSec < 2 || done <= 0) return stage;

  const speed = done / elapsedSec;
  const parts = [stage, `${Math.round(speed).toLocaleString('ru-RU')} кн/с`, `прошло ${formatDurationShort(elapsedSec)}`];

  if (total > 0 && done < total && speed > 0) {
    const etaSec = (total - done) / speed;
    parts.push(`осталось ${formatDurationShort(etaSec)}`);
  }

  return parts.join(' · ');
}

function spawnInpxExportWorker(jobId: number) {
  const cp = eval('require')('child_process') as typeof import('child_process');
  const p = eval('require')('path') as typeof import('path');
  const workerPath = p.resolve(p.join(process.cwd(), 'src', 'services', 'inpxExportWorker.ts'));
  return cp.fork(workerPath, [], {
    execArgv: ['--import', 'tsx'],
    env: { ...process.env, INPX_EXPORT_WORKER_DATA: JSON.stringify({ jobId }) },
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  });
}

export const inpxExportService = {
  startExport(payload: InpxExportJobPayload): AdminJob<InpxExportJobPayload, InpxExportJobResult> {
    const existing = adminJobService.findLatestRunning('inpx_export');
    if (existing) return existing as AdminJob<InpxExportJobPayload, InpxExportJobResult>;

    let job: AdminJob<InpxExportJobPayload, InpxExportJobResult>;
    try {
      job = adminJobService.createJob('inpx_export', payload) as AdminJob<InpxExportJobPayload, InpxExportJobResult>;
    } catch (error) {
      // Migration v13 enforces one active INPX export. If a second request won
      // the race, return its job rather than creating a competing worker.
      const running = adminJobService.findLatestRunning('inpx_export');
      if (running) return running as AdminJob<InpxExportJobPayload, InpxExportJobResult>;
      throw error;
    }

    try {
      const child = spawnInpxExportWorker(job.id);
      console.log(`[INPX Export] worker process spawned (pid ${child.pid}, job ${job.id})`);

      child.on('exit', (code: number | null, signal: string | null) => {
        if (code !== 0) {
          try {
            const current = adminJobService.getJob(job.id);
            if (current && (current.status === 'pending' || current.status === 'running')) {
              adminJobService.updateJob(job.id, {
                status: 'failed',
                errorLog: `Worker process crashed (exit code ${code}${signal ? `, signal ${signal}` : ''})`,
                completedAt: Math.floor(Date.now() / 1000),
              });
            }
          } catch {}
        }
      });

      child.on('error', (err: Error) => {
        console.error(`[INPX Export] worker spawn error for job ${job.id}:`, err.message);
        try {
          const current = adminJobService.getJob(job.id);
          if (current && (current.status === 'pending' || current.status === 'running')) {
            adminJobService.updateJob(job.id, {
              status: 'failed',
              errorLog: `Worker process failed to start: ${err.message}`,
              completedAt: Math.floor(Date.now() / 1000),
            });
          }
        } catch {}
      });

      child.unref();
    } catch (err: any) {
      console.error(`[INPX Export] worker spawn failed for job ${job.id}:`, err.message);
      adminJobService.updateJob(job.id, {
        status: 'failed',
        currentStage: 'Ошибка запуска worker',
        errorLog: `Worker process failed to start: ${err.message}`,
        completedAt: Math.floor(Date.now() / 1000),
      });
    }

    return adminJobService.getJob(job.id)! as AdminJob<InpxExportJobPayload, InpxExportJobResult>;
  },

  cancelExport(jobId: number): boolean {
    return adminJobService.cancelJob(jobId);
  },

  async _executeExport(jobId: number): Promise<AdminJob<InpxExportJobPayload, InpxExportJobResult>> {
    const job = adminJobService.getJob(jobId) as AdminJob<InpxExportJobPayload, InpxExportJobResult> | undefined;
    if (!job) throw new Error(`Admin job not found: ${jobId}`);
    const payload = job.payload;
    if (!payload) throw new Error(`Admin job ${jobId} has no payload`);

    const startedAt = Math.floor(Date.now() / 1000);

    if (!adminJobService.claimPendingJob(jobId, startedAt)) {
      const current = adminJobService.getJob(jobId) as AdminJob<InpxExportJobPayload, InpxExportJobResult> | undefined;
      if (current?.status === 'cancelling') {
        adminJobService.updateJob(jobId, {
          status: 'cancelled',
          currentStage: 'Остановлено',
          completedAt: startedAt,
          errorLog: 'Экспорт остановлен пользователем',
        });
      }
      return adminJobService.getJob(jobId)! as AdminJob<InpxExportJobPayload, InpxExportJobResult>;
    }

    const exporter = new InpxExporter();

    const isCancelled = () => {
      const current = adminJobService.getJob(jobId);
      return current?.status !== 'running';
    };

    adminJobService.updateJob(jobId, {
      currentStage: 'Подготовка...',
      errorLog: null,
      result: null,
    });

    try {
      const result = await exporter.export({
        ...payload,
        onProgress(done, total, stage) {
          adminJobService.updateJob(jobId, {
            processedItems: done,
            totalItems: total,
            currentStage: formatProgressStage(stage, done, total, startedAt),
          });
        },
        shouldCancel: isCancelled,
      });

      const cancelled = isCancelled();
      adminJobService.updateJob(jobId, {
        status: cancelled ? 'cancelled' : 'completed',
        processedItems: result.totalBooks + result.skippedFiles,
        totalItems: Math.max(job.totalItems, result.totalBooks + result.skippedFiles),
        currentStage: cancelled ? 'Остановлено' : 'Завершено',
        result,
        completedAt: Math.floor(Date.now() / 1000),
        errorLog: cancelled ? 'Экспорт остановлен пользователем' : null,
      });
    } catch (err: any) {
      const cancelled = isCancelled();
      adminJobService.updateJob(jobId, {
        status: cancelled ? 'cancelled' : 'failed',
        currentStage: cancelled ? 'Остановлено' : 'Ошибка',
        errorLog: cancelled ? 'Экспорт остановлен пользователем' : `Fatal: ${err.message}`,
        completedAt: Math.floor(Date.now() / 1000),
      });
    }

    return adminJobService.getJob(jobId)! as AdminJob<InpxExportJobPayload, InpxExportJobResult>;
  },
};
