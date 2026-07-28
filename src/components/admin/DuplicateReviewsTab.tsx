'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  MdAutoFixHigh,
  MdBlock,
  MdCheckCircle,
  MdErrorOutline,
  MdMergeType,
  MdRefresh,
  MdReportProblem,
} from 'react-icons/md';
import type {
  DuplicateReviewCandidate,
  DuplicateReviewKind,
  DuplicateReviewStatus,
} from '@/types/duplicateReview';

type FilterStatus = 'open' | 'all' | DuplicateReviewStatus;

const STATUS_LABELS: Record<DuplicateReviewStatus, string> = {
  auto_ready: 'Можно объединить автоматически',
  review: 'Нужно решение',
  blocked: 'Есть блокирующие признаки',
  rejected: 'Оставлены раздельно',
  applied: 'Объединено',
  stale: 'Устарело',
};

function statusClass(status: DuplicateReviewStatus): string {
  if (status === 'auto_ready') return 'badge-success';
  if (status === 'review') return 'badge-warning';
  if (status === 'blocked') return 'badge-error';
  if (status === 'applied') return 'badge-info';
  return 'badge-ghost';
}

function kindLabel(kind: DuplicateReviewKind): string {
  if (kind === 'exact_identity_conflict') return 'точное совпадение';
  if (kind === 'mixed_identity_conflict') return 'точное + путь';
  if (kind === 'bibliographic_match') return 'название + автор';
  return 'совпадение пути';
}

function compactPath(path: string): string {
  return path.replace(/^fs:\/\/\d+\//, '');
}

function bookLabel(candidate: DuplicateReviewCandidate): string {
  const canonical = candidate.books.find(book => book.id === candidate.recommendedKeepId) || candidate.books[0];
  return canonical ? `${canonical.title}${canonical.author ? ` — ${canonical.author}` : ''}` : `Конфликт #${candidate.id}`;
}

async function readJson(response: Response): Promise<any> {
  return response.json().catch(() => ({}));
}

type AutoApplyJob = {
  id: number;
  kind: 'duplicate_review_auto_apply';
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled' | 'cancelling';
  totalItems: number;
  processedItems: number;
  errorLog: string | null;
  currentStage?: string | null;
  payload: { scope?: 'safe' | 'confident' } | null;
  result: { applied: number; failed: number } | null;
};

type AutoApplyScope = 'safe' | 'confident';

function isActiveAutoApplyJob(job: AutoApplyJob): boolean {
  return job.status === 'pending' || job.status === 'running' || job.status === 'cancelling';
}

export function DuplicateReviewsTab() {
  const [status, setStatus] = useState<FilterStatus>('open');
  const [candidates, setCandidates] = useState<DuplicateReviewCandidate[]>([]);
  const [total, setTotal] = useState(0);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [keepBookId, setKeepBookId] = useState<number | null>(null);
  const [autoApplyJob, setAutoApplyJob] = useState<AutoApplyJob | null>(null);

  const selected = useMemo(
    () => candidates.find(candidate => candidate.id === selectedId) || candidates[0] || null,
    [candidates, selectedId],
  );
  const activeAutoApplyJobId = autoApplyJob && isActiveAutoApplyJob(autoApplyJob) ? autoApplyJob.id : null;

  const load = useCallback(async (nextStatus = status) => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch(`/api/admin/duplicate-reviews?status=${encodeURIComponent(nextStatus)}&limit=100`);
      const data = await readJson(response);
      if (!response.ok) throw new Error(data.error || 'Не удалось загрузить очередь');
      const nextCandidates = data.candidates || [];
      setCandidates(nextCandidates);
      setTotal(data.total || 0);
      setSelectedId(current => nextCandidates.some((candidate: DuplicateReviewCandidate) => candidate.id === current)
        ? current
        : nextCandidates[0]?.id ?? null);
    } catch (loadError: any) {
      setError(loadError.message || 'Не удалось загрузить очередь');
      setCandidates([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    setKeepBookId(selected?.recommendedKeepId ?? null);
    setNote('');
  }, [selected?.id, selected?.recommendedKeepId]);

  useEffect(() => {
    let disposed = false;
    const restoreActiveJob = async () => {
      try {
        const response = await fetch('/api/admin/jobs?kind=duplicate_review_auto_apply&limit=1');
        const data = await readJson(response);
        const job = data.jobs?.[0] as AutoApplyJob | undefined;
        if (!disposed && response.ok && job && isActiveAutoApplyJob(job)) {
          setAutoApplyJob(job);
          setWorking(true);
        }
      } catch {
        // The normal operation can still be started even when this optional
        // recovery request fails (for example during a backend restart).
      }
    };
    void restoreActiveJob();
    return () => { disposed = true; };
  }, []);

  useEffect(() => {
    if (!activeAutoApplyJobId) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const poll = async () => {
      try {
        const response = await fetch(`/api/admin/jobs/${activeAutoApplyJobId}`, { cache: 'no-store' });
        const data = await readJson(response);
        if (!response.ok) throw new Error(data.error || 'Не удалось обновить состояние фоновой задачи');
        const nextJob = data.job as AutoApplyJob;
        if (disposed) return;
        setAutoApplyJob(nextJob);
        if (isActiveAutoApplyJob(nextJob)) {
          timer = setTimeout(() => { void poll(); }, 500);
          return;
        }

        setWorking(false);
        setAutoApplyJob(null);
        const modeLabel = nextJob.payload?.scope === 'confident' ? 'с уверенностью выше 90%' : 'безопасно';
        if (nextJob.status === 'completed') {
          setMessage(`Автоматически объединено ${modeLabel}: ${nextJob.result?.applied ?? 0}; пропущено: ${nextJob.result?.failed ?? 0}.`);
        } else if (nextJob.status === 'cancelled') {
          setMessage(`Объединение остановлено. Уже объединено: ${nextJob.result?.applied ?? 0}; пропущено: ${nextJob.result?.failed ?? 0}.`);
        } else {
          setError(nextJob.errorLog || 'Фоновая задача завершилась с ошибкой');
        }
        await load();
      } catch (pollError: any) {
        if (!disposed) {
          setError(`${pollError.message || 'Не удалось обновить состояние фоновой задачи'}. Повторяем…`);
          timer = setTimeout(() => { void poll(); }, 1_000);
        }
      }
    };

    void poll();
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
    };
  }, [activeAutoApplyJobId, load]);

  const refreshQueue = async () => {
    setWorking(true); setError(''); setMessage('');
    try {
      const response = await fetch('/api/admin/duplicate-reviews', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'refresh' }),
      });
      const data = await readJson(response);
      if (!response.ok) throw new Error(data.error || 'Не удалось собрать очередь');
      setMessage(`Очередь пересчитана: найдено ${data.discovered ?? 0} активных кластеров.`);
      await load();
    } catch (refreshError: any) {
      setError(refreshError.message || 'Не удалось собрать очередь');
    } finally { setWorking(false); }
  };

  const applyAutomatic = async (scope: AutoApplyScope) => {
    const isConfident = scope === 'confident';
    const confirmation = isConfident
      ? 'Объединить все кластеры с уверенностью выше 90%, включая «Нужно решение»? Для каждого будет создана запись аудита. Кластеры с блокирующими признаками в пакет не попадут.'
      : 'Объединить все безопасные кластеры? Для каждого будет создана запись аудита, а конфликтующие метаданные не попадут в этот пакет.';
    if (!confirm(confirmation)) return;
    setWorking(true); setError(''); setMessage('');
    try {
      const response = await fetch('/api/admin/duplicate-reviews', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: isConfident ? 'start_confident_job' : 'start_auto_job' }),
      });
      const data = await readJson(response);
      if (!response.ok) throw new Error(data.error || 'Не удалось поставить рекомендации в очередь');
      if (!data.job?.id) throw new Error('Сервер не создал фоновую задачу');
      const job = data.job as AutoApplyJob;
      if (!isActiveAutoApplyJob(job)) {
        throw new Error(job.errorLog || 'Не удалось запустить фоновую задачу');
      }
      setAutoApplyJob(job);
    } catch (applyError: any) {
      setError(applyError.message || 'Не удалось применить рекомендации');
      setWorking(false);
    }
  };

  const cancelAutomatic = async () => {
    if (!autoApplyJob || autoApplyJob.status === 'cancelling') return;
    try {
      const response = await fetch(`/api/admin/jobs/${autoApplyJob.id}`, { method: 'DELETE' });
      const data = await readJson(response);
      if (!response.ok) throw new Error(data.error || 'Не удалось остановить объединение');
      setAutoApplyJob(job => job ? { ...job, status: 'cancelling', currentStage: 'Останавливаем после текущего кластера…' } : job);
    } catch (cancelError: any) {
      setError(cancelError.message || 'Не удалось остановить объединение');
    }
  };

  const decide = async (action: 'merge' | 'keep_separate') => {
    if (!selected) return;
    const blocked = selected.status === 'blocked';
    if (action === 'merge' && !keepBookId) return;
    if (blocked && action === 'merge' && !confirm('У карточек есть несовместимые ISBN или номера томов. Объединить их всё равно?')) return;
    if (action === 'keep_separate' && !confirm('Оставить эти карточки раздельными? Этот кластер не появится снова, пока его данные не изменятся.')) return;
    setWorking(true); setError(''); setMessage('');
    try {
      const response = await fetch(`/api/admin/duplicate-reviews/${selected.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          inputHash: selected.inputHash,
          keepBookId,
          note,
          confirmBlocked: blocked && action === 'merge',
        }),
      });
      const data = await readJson(response);
      if (!response.ok) throw new Error(data.error || 'Не удалось сохранить решение');
      setMessage(action === 'merge'
        ? `Карточки объединены в #${keepBookId}.`
        : 'Карточки оставлены раздельными.');
      await load();
    } catch (decisionError: any) {
      setError(decisionError.message || 'Не удалось сохранить решение');
      await load();
    } finally { setWorking(false); }
  };

  const openCount = candidates.filter(candidate => ['auto_ready', 'review', 'blocked'].includes(candidate.status)).length;

  return (
    <div className="space-y-4">
      <div className="card bg-base-100 shadow">
        <div className="card-body gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="card-title text-lg">Разбор дубликатов</h2>
              <p className="mt-1 max-w-3xl text-sm text-base-content/65">
                Одна строка — связанный кластер карточек, а не отдельная пара. Сначала показываются
                консервативно безопасные рекомендации, затем случаи, где нужно решить: одна это карточка или разные издания.
                «Применить все &gt;90%» включает и такие решения, но никогда не берёт кластеры с блокерами.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-outline btn-sm gap-1" onClick={refreshQueue} disabled={working}>
                {working ? <span className="loading loading-spinner loading-xs"/> : <MdRefresh size={16}/>} Собрать очередь
              </button>
              <button className="btn btn-success btn-sm gap-1" onClick={() => void applyAutomatic('safe')} disabled={working}>
                <MdAutoFixHigh size={16}/> Применить все безопасные
              </button>
              <button className="btn btn-warning btn-sm gap-1" onClick={() => void applyAutomatic('confident')} disabled={working}>
                <MdAutoFixHigh size={16}/> Применить все &gt;90%
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {([
              ['open', 'Открытые'], ['auto_ready', 'Авто'], ['review', 'На проверке'], ['blocked', 'Блокеры'],
              ['rejected', 'Раздельные'], ['applied', 'Объединённые'], ['stale', 'Устаревшие'], ['all', 'Все'],
            ] as [FilterStatus, string][]).map(([value, label]) => (
              <button key={value} className={`btn btn-xs ${status === value ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => { setStatus(value); setSelectedId(null); }} disabled={working}>
                {label}
              </button>
            ))}
            <span className="self-center text-xs text-base-content/55">Показано: {total}</span>
          </div>

          {message && <div className="alert alert-success py-2 text-sm"><MdCheckCircle size={18}/><span>{message}</span></div>}
          {error && <div className="alert alert-error py-2 text-sm"><MdErrorOutline size={18}/><span>{error}</span></div>}
          {autoApplyJob && (
            <div className="alert py-3 text-sm" role="status" aria-live="polite">
              <span className="loading loading-spinner loading-sm shrink-0"/>
              <div className="min-w-0 flex-1">
                <div className="font-medium">{autoApplyJob.currentStage || 'Задача ожидает запуска…'}</div>
                {autoApplyJob.totalItems > 0
                  ? <progress className="progress progress-success mt-2 w-full" value={autoApplyJob.processedItems} max={autoApplyJob.totalItems}/>
                  : <progress className="progress mt-2 w-full"/>}
                <div className="mt-1 text-xs text-base-content/65">
                  Объединено: {autoApplyJob.result?.applied ?? 0}; пропущено: {autoApplyJob.result?.failed ?? 0}. Список и карточки временно заблокированы.
                </div>
              </div>
              <button className="btn btn-ghost btn-sm" onClick={cancelAutomatic} disabled={autoApplyJob.status === 'cancelling'}>
                {autoApplyJob.status === 'cancelling' ? 'Останавливаем…' : 'Остановить'}
              </button>
            </div>
          )}
        </div>
      </div>

      {loading ? (
        <div className="flex h-48 items-center justify-center"><span className="loading loading-spinner loading-lg"/></div>
      ) : candidates.length === 0 ? (
        <div className="card bg-base-100 shadow"><div className="card-body items-center py-12 text-center">
          <MdCheckCircle size={34} className="text-success"/>
          <h3 className="font-semibold">{status === 'open' ? 'Открытых конфликтов нет' : 'В этой группе пока нет записей'}</h3>
          <p className="max-w-lg text-sm text-base-content/60">Нажмите «Собрать очередь», чтобы заново проверить файловые карточки. Пересчёт ничего не объединяет сам по себе.</p>
        </div></div>
      ) : (
        <div className="relative" aria-busy={working} aria-disabled={working}>
          <div className={`grid gap-4 xl:grid-cols-[minmax(19rem,0.85fr)_minmax(0,1.6fr)] ${working ? 'pointer-events-none select-none opacity-55' : ''}`}>
          <div className="card bg-base-100 shadow">
            <div className="card-body p-3">
              <div className="mb-1 px-2 text-xs text-base-content/55">{openCount} кластеров в текущем списке</div>
              <div className="max-h-[72vh] space-y-1 overflow-y-auto">
                {candidates.map(candidate => (
                  <button key={candidate.id}
                    className={`w-full rounded-lg p-3 text-left transition ${selected?.id === candidate.id ? 'bg-primary/12 ring-1 ring-primary/40' : 'hover:bg-base-200'}`}
                    onClick={() => setSelectedId(candidate.id)} disabled={working}>
                    <div className="flex items-start justify-between gap-2">
                      <span className="line-clamp-2 font-medium text-sm">{bookLabel(candidate)}</span>
                      <span className={`badge badge-sm shrink-0 ${statusClass(candidate.status)}`}>{candidate.confidence}%</span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1 text-xs text-base-content/60">
                      <span>#{candidate.recommendedKeepId}</span><span>·</span><span>{candidate.bookIds.length} карточки</span>
                      <span>·</span><span>{kindLabel(candidate.kind)}</span>
                      {candidate.blockers.length > 0 && <><span>·</span><span className="text-error">{candidate.blockers.length} блокер</span></>}
                    </div>
                    <div className="mt-1 text-xs"><span className={`badge badge-outline badge-xs ${statusClass(candidate.status)}`}>{STATUS_LABELS[candidate.status]}</span></div>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {selected && <CandidateDetail candidate={selected} keepBookId={keepBookId} note={note} working={working}
            onKeepBookId={setKeepBookId} onNote={setNote} onDecide={decide}/>}
          </div>
          {working && <div className="absolute inset-0 z-10 cursor-wait" aria-hidden="true"/>}
        </div>
      )}
    </div>
  );
}

function CandidateDetail({
  candidate, keepBookId, note, working, onKeepBookId, onNote, onDecide,
}: {
  candidate: DuplicateReviewCandidate;
  keepBookId: number | null;
  note: string;
  working: boolean;
  onKeepBookId: (id: number) => void;
  onNote: (note: string) => void;
  onDecide: (action: 'merge' | 'keep_separate') => void;
}) {
  const canDecide = ['auto_ready', 'review', 'blocked'].includes(candidate.status);
  const isBlocked = candidate.status === 'blocked';

  return (
    <div className="card bg-base-100 shadow">
      <div className="card-body gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold">Кластер #{candidate.id}</h3>
            <p className="mt-1 text-sm text-base-content/65">
              Рекомендация: оставить #{candidate.recommendedKeepId}; уверенность {candidate.confidence}%.
              {candidate.evidence.automaticReason === 'same_content_hash' && ' У файлов совпадает контрольная сумма MD5.'}
              {candidate.evidence.automaticReason === 'same_physical_file' && ' Карточки ссылаются на один физический файл.'}
              {candidate.evidence.automaticReason === 'same_isbn' && ' У всех карточек совпадает ISBN.'}
              {candidate.evidence.automaticReason === 'same_title_author' && ' У всех карточек совпадают безопасные название и автор.'}
            </p>
          </div>
          <span className={`badge ${statusClass(candidate.status)}`}>{STATUS_LABELS[candidate.status]}</span>
        </div>

        {candidate.blockers.length > 0 && (
          <div className="alert alert-error py-2 text-sm items-start"><MdReportProblem size={19} className="mt-0.5 shrink-0"/>
            <div><strong>Автоматическое объединение запрещено.</strong><ul className="mt-1 list-disc pl-4">{candidate.blockers.map(blocker => <li key={blocker}>{blocker}</li>)}</ul></div>
          </div>
        )}
        {(candidate.evidence.titleMismatch || candidate.evidence.authorMismatch) && (
          <div className="alert py-2 text-sm"><MdReportProblem size={18}/><span>
            {candidate.evidence.titleMismatch && 'Названия отличаются. '}{candidate.evidence.authorMismatch && 'Авторы отличаются. '}
            Сверьте файлы и наблюдения экстракторов перед решением.
          </span></div>
        )}
        {candidate.evidence.identities.length > 0 && (
          <div className="flex flex-wrap gap-2 text-xs text-base-content/65">
            {candidate.evidence.identities.map(identity => (
              <span key={`${identity.type}:${identity.value}`} className="badge badge-outline badge-sm font-mono">
                {identity.type === 'md5'
                  ? `MD5 ${identity.value}`
                  : identity.type === 'isbn'
                    ? `ISBN ${identity.value}`
                    : identity.type === 'title_author'
                      ? 'Одинаковые название и автор'
                    : `Файл ${identity.value}`}
              </span>
            ))}
          </div>
        )}

        <div className="space-y-3">
          {candidate.books.map(book => {
            const selectedKeep = keepBookId === book.id;
            return (
              <div key={book.id} className={`rounded-lg border p-3 ${selectedKeep ? 'border-primary bg-primary/5' : 'border-base-300'}`}>
                <div className="flex flex-wrap items-start gap-2">
                  {canDecide && <input type="radio" className="radio radio-primary radio-sm mt-1" checked={selectedKeep}
                    onChange={() => onKeepBookId(book.id)} disabled={working} aria-label={`Оставить карточку ${book.id}`}/>}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-semibold">#{book.id} {book.title}</span>
                      {book.primaryFormat && <span className="badge badge-outline badge-sm">{book.primaryFormat.toUpperCase()}</span>}
                      {book.id === candidate.recommendedKeepId && <span className="badge badge-primary badge-sm">рекомендована</span>}
                    </div>
                    <div className="mt-1 text-sm text-base-content/70">
                      {book.author || 'Автор не указан'} · {book.year || 'год не указан'} · {book.language || 'язык не указан'} · ISBN: {book.isbn || '—'} · качество: {book.dataQuality ?? 0}%
                    </div>
                  </div>
                </div>

                <details className="mt-3 rounded bg-base-200/60 p-2 text-xs" open={candidate.books.length <= 2}>
                  <summary className="cursor-pointer font-medium">Файлы ({book.files.length}) и наблюдения ({book.observations.length})</summary>
                  {book.files.length > 0 && <div className="mt-2 space-y-1">
                    {book.files.map(file => <div key={file.path} className="break-all font-mono text-base-content/70"><span className="badge badge-xs mr-1">{file.format}</span>{compactPath(file.path)}</div>)}
                  </div>}
                  {book.observations.length > 0 && <div className="mt-3 space-y-2 border-t border-base-300 pt-2">
                    {book.observations.map((observation, index) => (
                      <div key={`${observation.path}:${index}`} className="rounded border border-base-300 p-2 text-base-content/70">
                        <span className="font-medium">{observation.extractor}</span>{' · '}{compactPath(observation.path)}
                        <div className="mt-1">Название: {observation.title || '—'}; авторы: {observation.authors || '—'}; год: {observation.year || '—'}; ISBN: {observation.isbn || '—'}</div>
                        {(observation.language || observation.publisher || observation.technicalDate) && <div>Язык: {observation.language || '—'}; издатель: {observation.publisher || '—'}; тех. дата: {observation.technicalDate || '—'}</div>}
                      </div>
                    ))}
                  </div>}
                </details>
              </div>
            );
          })}
        </div>

        {canDecide && <>
          <textarea className="textarea textarea-bordered textarea-sm w-full" value={note} onChange={event => onNote(event.target.value)} disabled={working}
            maxLength={2000} placeholder="Комментарий к решению (необязательно)"/>
          <div className="flex flex-wrap justify-end gap-2">
            <button className="btn btn-ghost btn-sm" disabled={working} onClick={() => onDecide('keep_separate')}>
              <MdBlock size={16}/> Оставить раздельно
            </button>
            <button className={`btn btn-sm ${isBlocked ? 'btn-error' : 'btn-primary'}`} disabled={working || !keepBookId}
              onClick={() => onDecide('merge')}>
              {working ? <span className="loading loading-spinner loading-xs"/> : <MdMergeType size={17}/>} Объединить в #{keepBookId || '…'}
            </button>
          </div>
        </>}
        {!canDecide && <div className="rounded bg-base-200 p-3 text-sm text-base-content/65">Это решение уже зафиксировано. Для повторной проверки измените исходные данные и пересоберите очередь.</div>}
      </div>
    </div>
  );
}
