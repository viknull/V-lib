'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { usePageTitle } from '@/hooks/usePageTitle';
import { Category, Library } from '@/types/library';
import type { Source, SourceType, ImportJob } from '@/types/library';
import {
  MdAdd, MdDelete, MdFolder, MdExpandMore, MdExpandLess,
  MdEdit, MdClose, MdSave, MdWarning, MdCheckCircle,
  MdRefresh, MdStorage, MdDeleteSweep,
  MdPlayArrow, MdInfo, MdCloudDownload, MdStop,
} from 'react-icons/md';
import { useLibrariesStore } from '@/store/librariesStore';

// ─── Утилиты ────────────────────────────────────────────────────────────────

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9а-яёА-ЯЁ\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[а-яёА-ЯЁ]/g, (c) => {
      const map: Record<string, string> = {
        а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'yo',ж:'zh',з:'z',и:'i',й:'y',к:'k',л:'l',м:'m',
        н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'h',ц:'ts',ч:'ch',ш:'sh',щ:'shch',
        ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya',
      };
      return map[c.toLowerCase()] ?? c;
    });
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function formatDuration(startSec: number, endSec: number): string {
  const sec = endSec - startSec;
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const s = sec % 60;
  if (min < 60) return `${min}m ${s}s`;
  const h = Math.floor(min / 60);
  return `${h}h ${min % 60}m`;
}

function formatTimestamp(ts: number | null): string {
  if (!ts) return '—';
  return new Date(ts * 1000).toLocaleString('ru');
}

const SOURCE_TYPE_LABELS: Record<SourceType, string> = {
  filesystem: 'Файловая система',
  inpx: 'INPX каталог',
  flib: 'Flib MySQL',
  libgen: 'LibGen MySQL',
  catalog_db: 'Catalog.db SQLite',
};

const SOURCE_TYPE_ICONS: Record<SourceType, string> = {
  filesystem: '📁',
  inpx: '📦',
  flib: '🗃️',
  libgen: '🌐',
  catalog_db: '💾',
};

// ─── Компонент дерева категорий ─────────────────────────────────────────────

function CategoryNode({
  cat, allCats, selectedId, onSelect, onDelete, onAddChild,
}: {
  cat: Category; allCats: Category[]; selectedId: number | null;
  onSelect: (id: number) => void; onDelete: (id: number) => void;
  onAddChild: (parentId: number) => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const children = allCats.filter((c) => c.parentId === cat.id);
  const isSelected = selectedId === cat.id;
  return (
    <div className="pl-4 border-l border-base-200">
      <div
        className={`flex items-center gap-2 py-1 group cursor-pointer rounded px-1 ${isSelected ? 'bg-primary/10 ring-1 ring-primary/30' : 'hover:bg-base-200'}`}
        onClick={() => onSelect(cat.id)}
      >
        <button className="btn btn-ghost btn-xs p-0 w-5"
          onClick={(e) => { e.stopPropagation(); setExpanded(!expanded); }}>
          {children.length > 0 ? (expanded ? <MdExpandLess size={16}/> : <MdExpandMore size={16}/>) : <span className="w-4"/>}
        </button>
        <MdFolder size={16} className={`shrink-0 ${isSelected ? 'text-primary' : 'text-primary/60'}`}/>
        <span className={`text-sm flex-1 ${isSelected ? 'font-semibold' : ''}`}>{cat.name}</span>
        <span className="text-xs text-base-content/40 font-mono">{cat.slug}</span>
        <div className="opacity-0 group-hover:opacity-100 flex gap-1">
          <button className="btn btn-ghost btn-xs" title="Добавить подкатегорию"
            onClick={(e) => { e.stopPropagation(); onAddChild(cat.id); }}>
            <MdAdd size={14}/>
          </button>
          <button className="btn btn-ghost btn-xs text-error" title="Удалить"
            onClick={(e) => { e.stopPropagation(); onDelete(cat.id); }}>
            <MdDelete size={14}/>
          </button>
        </div>
      </div>
      {expanded && children.length > 0 && (
        <div>
          {children.map((child) => (
            <CategoryNode key={child.id} cat={child} allCats={allCats}
              selectedId={selectedId} onSelect={onSelect}
              onDelete={onDelete} onAddChild={onAddChild}/>
          ))}
        </div>
      )}
    </div>
  );
}

function getDepth(cat: Category, all: Category[], depth = 0): number {
  if (!cat.parentId) return depth;
  const parent = all.find((c) => c.id === cat.parentId);
  return parent ? getDepth(parent, all, depth + 1) : depth;
}

// ─── Elapsed time component ──────────────────────────────────────────────────

function ElapsedTime({ sinceSec }: { sinceSec: number }) {
  const [text, setText] = useState('');
  useEffect(() => {
    const update = () => {
      const sec = Math.round(Date.now() / 1000 - sinceSec);
      if (sec < 60) setText(`${sec}s`);
      else {
        const min = Math.floor(sec / 60);
        const s = sec % 60;
        if (min < 60) setText(`${min}m ${s}s`);
        else setText(`${Math.floor(min / 60)}h ${min % 60}m`);
      }
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [sinceSec]);
  return <>{text}</>;
}

// ─── Source config forms ─────────────────────────────────────────────────────

function SourceConfigForm({
  type, config, onChange,
}: {
  type: SourceType;
  config: Record<string, any>;
  onChange: (config: Record<string, any>) => void;
}) {
  const set = (key: string, val: any) => onChange({ ...config, [key]: val });

  switch (type) {
    case 'filesystem':
      return (
        <>
          <div className="form-control">
            <label className="label py-1"><span className="label-text text-sm">Корневая папка *</span></label>
            <input type="text" className="input input-bordered input-sm font-mono"
              placeholder="/data/books/technical"
              value={config.root_path || ''}
              onChange={(e) => set('root_path', e.target.value)}/>
          </div>
          <div className="form-control">
            <label className="label py-1"><span className="label-text text-sm">Папка обложек</span></label>
            <input type="text" className="input input-bordered input-sm font-mono"
              placeholder="/data/covers"
              value={config.covers_path || ''}
              onChange={(e) => set('covers_path', e.target.value)}/>
          </div>
          <label className="label cursor-pointer justify-start gap-2">
            <input type="checkbox" className="checkbox checkbox-sm"
              checked={config.recursive !== false}
              onChange={(e) => set('recursive', e.target.checked)}/>
            <span className="label-text text-sm">Рекурсивный обход</span>
          </label>
        </>
      );

    case 'inpx':
      return (
        <>
          <div className="form-control">
            <label className="label py-1"><span className="label-text text-sm">Путь к .inpx файлу *</span></label>
            <input type="text" className="input input-bordered input-sm font-mono"
              placeholder="/data/catalogs/flibusta.inpx"
              value={config.inpx_file || ''}
              onChange={(e) => set('inpx_file', e.target.value)}/>
          </div>
          <div className="form-control">
            <label className="label py-1"><span className="label-text text-sm">Путь к архивам книг *</span></label>
            <input type="text" className="input input-bordered input-sm font-mono"
              placeholder="/data/archives/flibusta"
              value={config.archives_path || ''}
              onChange={(e) => set('archives_path', e.target.value)}/>
          </div>
        </>
      );

    case 'flib':
    case 'libgen':
      return (
        <>
          <div className="grid grid-cols-2 gap-3">
            <div className="form-control">
              <label className="label py-1"><span className="label-text text-sm">Хост *</span></label>
              <input type="text" className="input input-bordered input-sm font-mono"
                placeholder="localhost"
                value={config.host || ''}
                onChange={(e) => set('host', e.target.value)}/>
            </div>
            <div className="form-control">
              <label className="label py-1"><span className="label-text text-sm">Порт</span></label>
              <input type="number" className="input input-bordered input-sm w-full"
                placeholder="3306"
                value={config.port || 3306}
                onChange={(e) => set('port', Number(e.target.value))}/>
            </div>
          </div>
          <div className="form-control">
            <label className="label py-1"><span className="label-text text-sm">База данных *</span></label>
            <input type="text" className="input input-bordered input-sm font-mono"
              placeholder={type === 'flib' ? 'flibusta' : 'libgen'}
              value={config.database || ''}
              onChange={(e) => set('database', e.target.value)}/>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="form-control">
              <label className="label py-1"><span className="label-text text-sm">Пользователь *</span></label>
              <input type="text" className="input input-bordered input-sm"
                placeholder="root"
                value={config.user || ''}
                onChange={(e) => set('user', e.target.value)}/>
            </div>
            <div className="form-control">
              <label className="label py-1"><span className="label-text text-sm">Пароль</span></label>
              <input type="password" className="input input-bordered input-sm"
                value={config.password || ''}
                onChange={(e) => set('password', e.target.value)}/>
            </div>
          </div>
          <div className="form-control">
            <label className="label py-1"><span className="label-text text-sm">Путь к файлам книг *</span></label>
            <input type="text" className="input input-bordered input-sm font-mono"
              placeholder="/data/books"
              value={config.books_path || ''}
              onChange={(e) => set('books_path', e.target.value)}/>
          </div>
        </>
      );

    case 'catalog_db':
      return (
        <>
          <div className="form-control">
            <label className="label py-1"><span className="label-text text-sm">Путь к catalog.db *</span></label>
            <input type="text" className="input input-bordered input-sm font-mono"
              placeholder="/data/catalog.db"
              value={config.db_path || ''}
              onChange={(e) => set('db_path', e.target.value)}/>
          </div>
          <div className="form-control">
            <label className="label py-1"><span className="label-text text-sm">Путь к файлам книг *</span></label>
            <input type="text" className="input input-bordered input-sm font-mono"
              placeholder="/data/books"
              value={config.books_path || ''}
              onChange={(e) => set('books_path', e.target.value)}/>
          </div>
          <div className="form-control">
            <label className="label py-1"><span className="label-text text-sm">Путь к обложкам</span></label>
            <input type="text" className="input input-bordered input-sm font-mono"
              placeholder="/data/covers"
              value={config.covers_path || ''}
              onChange={(e) => set('covers_path', e.target.value)}/>
          </div>
        </>
      );
  }
}

// ─── Import job progress component ──────────────────────────────────────────

function ImportSpeed({ job }: { job: ImportJob }) {
  const [info, setInfo] = useState({ speed: 0, eta: '' });
  const prevRef = useRef<{ t: number; n: number } | null>(null);

  useEffect(() => {
    if (job.status !== 'running' || !job.startedAt) return;

    const update = () => {
      const now = Date.now() / 1000;
      const elapsed = now - job.startedAt!;
      if (elapsed < 1) return;

      // Use moving average: compare with previous sample (2s ago)
      const prev = prevRef.current;
      let speed: number;
      if (prev && now - prev.t >= 1.5 && job.processedItems > prev.n) {
        speed = (job.processedItems - prev.n) / (now - prev.t);
      } else {
        speed = job.processedItems / elapsed;
      }
      prevRef.current = { t: now, n: job.processedItems };

      // ETA: use totalItems if known, otherwise just show speed
      let eta = '';
      if (job.totalItems > 0 && speed > 0) {
        const remaining = job.totalItems - job.processedItems;
        const etaSec = Math.round(remaining / speed);
        eta = formatSec(etaSec);
      }

      setInfo({ speed: Math.round(speed), eta });
    };

    update();
    const id = setInterval(update, 2000);
    return () => clearInterval(id);
  }, [job.status, job.startedAt, job.processedItems, job.totalItems]);

  if (info.speed === 0) return null;

  return (
    <span className="text-base-content/50">
      {info.speed.toLocaleString()} кн/с
      {info.eta && <span className="ml-1">~ {info.eta}</span>}
    </span>
  );
}

function formatSec(sec: number): string {
  if (sec < 60) return `${sec} с`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m < 60) return s > 0 ? `${m} мин ${s} с` : `${m} мин`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm > 0 ? `${h} ч ${rm} мин` : `${h} ч`;
}

function ImportJobProgress({ job, onStop }: { job: ImportJob; onStop?: () => void }) {
  const isRunning = job.status === 'running' || job.status === 'cancelling';
  const isCancelling = job.status === 'cancelling';
  const isCompleted = job.status === 'completed';
  const isFailed = job.status === 'failed';
  const isCancelled = job.status === 'cancelled';

  return (
    <div className="bg-base-200 rounded-lg p-3 space-y-2">
      {/* Header row */}
      <div className="flex items-center justify-between text-sm">
        <span className="font-medium flex items-center gap-2">
          {isRunning && <span className="loading loading-spinner loading-xs"/>}
          {isCancelling ? 'Останавливается...' : job.status === 'running' ? 'Импорт...' : isCompleted ? 'Завершён' : isFailed ? 'Ошибка' : isCancelled ? 'Остановлен' : job.status}
        </span>
        <div className="flex items-center gap-2">
          {job.status === 'running' && onStop && (
            <button
              className="btn btn-ghost btn-xs text-error hover:bg-error/10 gap-1"
              onClick={onStop}
              title="Остановить импорт"
            >
              <MdStop size={14}/>
              Стоп
            </button>
          )}
          {job.startedAt && (
            <span className="text-base-content/50 text-xs">
              {isRunning
                ? <ElapsedTime sinceSec={job.startedAt}/>
                : job.completedAt && formatDuration(job.startedAt, job.completedAt)}
            </span>
          )}
        </div>
      </div>

      {/* Running stats */}
      {isRunning && (
        <div className="flex items-center gap-3 text-xs flex-wrap">
          <span className="font-mono">{job.processedItems.toLocaleString()}</span>
          {job.added > 0 && <span className="text-success">+{job.added.toLocaleString()} новых</span>}
          {job.duplicates > 0 && <span className="text-warning">{job.duplicates.toLocaleString()} дубл.</span>}
          {job.errors > 0 && <span className="text-error">{job.errors} ош.</span>}
          <span className="ml-auto"><ImportSpeed job={job}/></span>
        </div>
      )}

      {/* Progress bar */}
      {job.totalItems > 0 && isRunning && (
        <progress
          className="progress progress-primary w-full"
          value={job.processedItems}
          max={job.totalItems}
        />
      )}

      {/* Completion stats */}
      {(isCompleted || isFailed || isCancelled) && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm pt-1">
          <div className="text-center">
            <div className="font-semibold text-success">{job.added.toLocaleString()}</div>
            <div className="text-xs text-base-content/50">добавлено</div>
          </div>
          <div className="text-center">
            <div className="font-semibold text-info">{job.updated.toLocaleString()}</div>
            <div className="text-xs text-base-content/50">обновлено</div>
          </div>
          <div className="text-center">
            <div className="font-semibold text-warning">{job.duplicates.toLocaleString()}</div>
            <div className="text-xs text-base-content/50">дубликатов</div>
          </div>
          <div className="text-center">
            <div className={`font-semibold ${job.errors > 0 ? 'text-error' : 'text-base-content/40'}`}>{job.errors.toLocaleString()}</div>
            <div className="text-xs text-base-content/50">ошибок</div>
          </div>
        </div>
      )}

      {job.errors > 0 && job.errorLog && (
        <details className="text-xs">
          <summary className="cursor-pointer text-error">Показать ошибки ({job.errors})</summary>
          <div className="mt-1 bg-base-300 rounded p-2 font-mono max-h-40 overflow-y-auto space-y-1">
            {job.errorLog.split('\n').filter(Boolean).map((e, i) => (
              <div key={i} className="text-error/80">{e}</div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

// ─── Вкладка «Источники» ────────────────────────────────────────────────────

function SourcesTab() {
  const [sources, setSources] = useState<Source[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingSourceId, setEditingSourceId] = useState<number | null>(null);
  const [detailSourceId, setDetailSourceId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  // Add/edit form
  const [formType, setFormType] = useState<SourceType>('filesystem');
  const [formName, setFormName] = useState('');
  const [formConfig, setFormConfig] = useState<Record<string, any>>({});
  const [formError, setFormError] = useState('');
  const [formSaving, setFormSaving] = useState(false);

  // Import
  const [importingId, setImportingId] = useState<number | null>(null);
  const [activeJobs, setActiveJobs] = useState<Record<number, ImportJob>>({});
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Filter
  const [filterType, setFilterType] = useState<SourceType | ''>('');

  const fetchSources = useCallback(async () => {
    setLoading(true);
    try {
      const url = filterType ? `/api/sources?type=${filterType}` : '/api/sources';
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        setSources(data.sources || []);
      }
    } catch { /* ignore */ }
    finally { setLoading(false); }
  }, [filterType]);

  useEffect(() => { fetchSources(); }, [fetchSources]);

  // Poll active jobs
  const startPolling = useCallback((sourceId: number) => {
    // Don't create duplicate intervals
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(async () => {
      try {
        const res = await fetch(`/api/sources/${sourceId}/jobs?limit=1`);
        if (!res.ok) return;
        const data = await res.json();
        const jobs: ImportJob[] = data.jobs || [];
        const latest = jobs[0];
        if (latest) {
          setActiveJobs(prev => ({ ...prev, [sourceId]: latest }));
          if (latest.status !== 'running' && latest.status !== 'cancelling') {
            clearInterval(pollRef.current!);
            pollRef.current = null;
            setImportingId(null);
            fetchSources();
          }
        }
      } catch { /* keep polling */ }
    }, 2000);
  }, [fetchSources]);

  useEffect(() => () => { if (pollRef.current) clearInterval(pollRef.current); }, []);

  // Check for running jobs on mount
  useEffect(() => {
    sources.forEach(s => {
      if (s.status === 'syncing') {
        fetch(`/api/sources/${s.id}/jobs?limit=1`)
          .then(r => r.json())
          .then(d => {
            const j = d.jobs?.[0];
            if (j && j.status === 'running') {
              setActiveJobs(prev => ({ ...prev, [s.id]: j }));
              setImportingId(s.id);
              startPolling(s.id);
            }
          })
          .catch(() => {});
      }
    });
  }, [sources.length]); // only on initial load

  const resetForm = () => {
    setFormType('filesystem');
    setFormName('');
    setFormConfig({});
    setFormError('');
  };

  const handleAdd = async () => {
    if (!formName.trim()) return;
    setFormSaving(true);
    setFormError('');
    try {
      const res = await fetch('/api/sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: formType, name: formName.trim(), config: formConfig }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Ошибка');
      setShowAddForm(false);
      resetForm();
      fetchSources();
    } catch (e: any) { setFormError(e.message); }
    finally { setFormSaving(false); }
  };

  const handleUpdate = async () => {
    if (!formName.trim() || !editingSourceId) return;
    setFormSaving(true);
    setFormError('');
    try {
      const res = await fetch(`/api/sources/${editingSourceId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: formName.trim(), config: formConfig }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Ошибка');
      setEditingSourceId(null);
      resetForm();
      fetchSources();
    } catch (e: any) { setFormError(e.message); }
    finally { setFormSaving(false); }
  };

  const handleDelete = async (source: Source) => {
    if (!confirm(`Удалить источник «${source.name}»?\n\nВсе связанные данные будут потеряны.`)) return;
    setDeletingId(source.id);
    try {
      const res = await fetch(`/api/sources/${source.id}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = await res.json();
        alert(`Ошибка: ${data.error}`);
        return;
      }
      fetchSources();
    } finally { setDeletingId(null); }
  };

  const handleStopImport = async (source: Source) => {
    try {
      await fetch(`/api/sources/${source.id}/import`, { method: 'DELETE' });
    } catch { /* best effort */ }
  };

  const handleStartImport = async (source: Source, force = false) => {
    setImportingId(source.id);
    try {
      const res = await fetch(`/api/sources/${source.id}/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force }),
      });
      const data = await res.json();
      if (res.status === 409) {
        setActiveJobs(prev => ({ ...prev, [source.id]: data.job }));
        startPolling(source.id);
        return;
      }
      if (!res.ok) {
        alert(`Ошибка: ${data.error}`);
        setImportingId(null);
        return;
      }
      setActiveJobs(prev => ({ ...prev, [source.id]: data.job }));
      startPolling(source.id);
    } catch {
      setImportingId(null);
    }
  };

  const startEdit = (source: Source) => {
    setEditingSourceId(source.id);
    setShowAddForm(false);
    setFormType(source.type);
    setFormName(source.name);
    setFormConfig(source.config as Record<string, any>);
    setFormError('');
  };

  const cancelEdit = () => {
    setEditingSourceId(null);
    setShowAddForm(false);
    resetForm();
  };

  const sourceTypes: SourceType[] = ['filesystem', 'inpx', 'flib', 'libgen', 'catalog_db'];

  return (
    <div className="space-y-6">
      {/* Header card */}
      <div className="card bg-base-100 shadow">
        <div className="card-body">
          <div className="flex items-center justify-between mb-3">
            <h2 className="card-title text-lg gap-2">
              <MdStorage size={20} className="text-primary"/>
              Источники данных
            </h2>
            <div className="flex gap-2">
              <button className="btn btn-ghost btn-sm" onClick={fetchSources} title="Обновить">
                <MdRefresh size={16}/>
              </button>
              <button
                className="btn btn-primary btn-sm gap-1"
                onClick={() => { setShowAddForm(!showAddForm); setEditingSourceId(null); resetForm(); }}
              >
                <MdAdd size={16}/> Добавить источник
              </button>
            </div>
          </div>

          <p className="text-sm text-base-content/60 mb-4">
            Управление подключёнными источниками книг. Источники не привязаны к библиотекам —
            книги распределяются по библиотекам автоматически на основе жанров и категорий.
          </p>

          {/* Type filter */}
          <div className="flex gap-2 flex-wrap">
            <button
              className={`btn btn-xs ${!filterType ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => setFilterType('')}
            >
              Все
            </button>
            {sourceTypes.map(t => (
              <button
                key={t}
                className={`btn btn-xs gap-1 ${filterType === t ? 'btn-primary' : 'btn-outline'}`}
                onClick={() => setFilterType(t)}
              >
                {SOURCE_TYPE_ICONS[t]} {SOURCE_TYPE_LABELS[t]}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Add source form */}
      {showAddForm && (
        <div className="card bg-base-100 shadow">
          <div className="card-body">
            <h3 className="font-semibold text-base mb-3">Новый источник</h3>
            <div className="space-y-3">
              <div className="form-control">
                <label className="label py-1"><span className="label-text text-sm">Тип источника *</span></label>
                <select
                  className="select select-bordered select-sm"
                  value={formType}
                  onChange={(e) => { setFormType(e.target.value as SourceType); setFormConfig({}); }}
                >
                  {sourceTypes.map(t => (
                    <option key={t} value={t}>{SOURCE_TYPE_ICONS[t]} {SOURCE_TYPE_LABELS[t]}</option>
                  ))}
                </select>
              </div>
              <div className="form-control">
                <label className="label py-1"><span className="label-text text-sm">Название *</span></label>
                <input type="text" className="input input-bordered input-sm"
                  placeholder="Флибуста 2024"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}/>
              </div>
              <SourceConfigForm type={formType} config={formConfig} onChange={setFormConfig}/>
              {formError && <p className="text-error text-sm">{formError}</p>}
              <div className="flex gap-2 justify-end">
                <button className="btn btn-ghost btn-sm" onClick={() => { setShowAddForm(false); resetForm(); }}>
                  Отмена
                </button>
                <button
                  className="btn btn-primary btn-sm gap-1"
                  disabled={formSaving || !formName.trim()}
                  onClick={handleAdd}
                >
                  {formSaving ? <span className="loading loading-spinner loading-xs"/> : <MdSave size={16}/>}
                  Добавить
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Loading */}
      {loading && (
        <div className="flex justify-center py-8">
          <span className="loading loading-spinner loading-md"/>
        </div>
      )}

      {/* Empty state */}
      {!loading && sources.length === 0 && (
        <div className="card bg-base-100 shadow">
          <div className="card-body items-center py-12">
            <MdCloudDownload size={48} className="text-base-content/20 mb-3"/>
            <p className="text-base-content/50 mb-1">Нет подключённых источников</p>
            <p className="text-sm text-base-content/40">
              Добавьте источник данных для импорта книг
            </p>
          </div>
        </div>
      )}

      {/* Sources list */}
      {!loading && sources.map(source => {
        const isEditing = editingSourceId === source.id;
        const isDeleting = deletingId === source.id;
        const isImporting = importingId === source.id;
        const isDetail = detailSourceId === source.id;
        const activeJob = activeJobs[source.id];
        const cfg = source.config as Record<string, any>;

        return (
          <div key={source.id} className="card bg-base-100 shadow">
            <div className="card-body">
              {isEditing ? (
                /* Edit form */
                <div className="space-y-3">
                  <h3 className="font-semibold text-base">Редактировать источник</h3>
                  <div className="form-control">
                    <label className="label py-1"><span className="label-text text-sm">Название *</span></label>
                    <input type="text" className="input input-bordered input-sm"
                      value={formName}
                      onChange={(e) => setFormName(e.target.value)}/>
                  </div>
                  <SourceConfigForm type={formType} config={formConfig} onChange={setFormConfig}/>
                  {formError && <p className="text-error text-sm">{formError}</p>}
                  <div className="flex gap-2 justify-end">
                    <button className="btn btn-ghost btn-sm" onClick={cancelEdit}>Отмена</button>
                    <button
                      className="btn btn-primary btn-sm gap-1"
                      disabled={formSaving || !formName.trim()}
                      onClick={handleUpdate}
                    >
                      {formSaving ? <span className="loading loading-spinner loading-xs"/> : <MdSave size={16}/>}
                      Сохранить
                    </button>
                  </div>
                </div>
              ) : (
                /* View mode */
                <>
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="text-lg">{SOURCE_TYPE_ICONS[source.type]}</span>
                        <h3 className="font-semibold text-base truncate">{source.name}</h3>
                        <span className="badge badge-sm badge-ghost">{SOURCE_TYPE_LABELS[source.type]}</span>
                        {source.totalBooks > 0 && (
                          <span className="badge badge-sm badge-outline">
                            {source.totalBooks.toLocaleString()} книг
                          </span>
                        )}
                        <span className={`badge badge-sm ${
                          source.status === 'active' ? 'badge-success' :
                          source.status === 'syncing' ? 'badge-warning' :
                          source.status === 'error' ? 'badge-error' :
                          'badge-ghost'
                        }`}>
                          {source.status === 'active' ? 'Активен' :
                           source.status === 'syncing' ? 'Синхронизация' :
                           source.status === 'error' ? 'Ошибка' : 'Выключен'}
                        </span>
                      </div>

                      {/* Config summary */}
                      <div className="text-xs text-base-content/50 space-y-0.5">
                        {source.type === 'filesystem' && cfg.root_path && (
                          <div><span className="font-medium w-16 inline-block">Путь:</span> <code>{cfg.root_path}</code></div>
                        )}
                        {source.type === 'inpx' && (
                          <>
                            <div><span className="font-medium w-16 inline-block">INPX:</span> <code className="truncate">{cfg.inpx_file}</code></div>
                            <div><span className="font-medium w-16 inline-block">Архивы:</span> <code className="truncate">{cfg.archives_path}</code></div>
                          </>
                        )}
                        {(source.type === 'flib' || source.type === 'libgen') && (
                          <div><span className="font-medium w-16 inline-block">БД:</span> <code>{cfg.user}@{cfg.host}:{cfg.port || 3306}/{cfg.database}</code></div>
                        )}
                        {source.type === 'catalog_db' && (
                          <div><span className="font-medium w-16 inline-block">Файл:</span> <code>{cfg.db_path}</code></div>
                        )}
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        className="btn btn-ghost btn-sm btn-square"
                        title="Подробности"
                        onClick={() => setDetailSourceId(isDetail ? null : source.id)}
                      >
                        <MdInfo size={18} className={isDetail ? 'text-primary' : ''}/>
                      </button>
                      <button
                        className="btn btn-ghost btn-sm btn-square"
                        title="Редактировать"
                        onClick={() => startEdit(source)}
                      >
                        <MdEdit size={16}/>
                      </button>
                      <button
                        className="btn btn-primary btn-sm gap-1"
                        disabled={isImporting || isDeleting}
                        onClick={() => handleStartImport(source)}
                        title="Импортировать"
                      >
                        {isImporting
                          ? <span className="loading loading-spinner loading-xs"/>
                          : <MdPlayArrow size={16}/>}
                        Импорт
                      </button>
                      <div className="dropdown dropdown-end">
                        <label tabIndex={0} className="btn btn-ghost btn-sm btn-square">
                          <MdExpandMore size={18}/>
                        </label>
                        <ul tabIndex={0} className="dropdown-content z-[1] menu p-1 shadow-lg bg-base-100 rounded-box w-52">
                          <li>
                            <button onClick={() => handleStartImport(source, true)} disabled={isImporting}>
                              <MdRefresh size={16}/> Полный импорт
                            </button>
                          </li>
                          <li>
                            <button
                              className="text-error"
                              onClick={() => handleDelete(source)}
                              disabled={isDeleting}
                            >
                              {isDeleting
                                ? <span className="loading loading-spinner loading-xs"/>
                                : <MdDelete size={16}/>}
                              Удалить источник
                            </button>
                          </li>
                        </ul>
                      </div>
                    </div>
                  </div>

                  {/* Last sync info */}
                  {source.lastSyncAt && (
                    <div className="text-xs text-base-content/50 mt-1">
                      Последняя синхронизация: <span className="text-base-content/70">{formatTimestamp(source.lastSyncAt)}</span>
                    </div>
                  )}

                  {/* Error info */}
                  {source.status === 'error' && source.lastError && (
                    <div className="text-xs text-error mt-1 flex items-center gap-1">
                      <MdWarning size={14}/> {source.lastError}
                    </div>
                  )}

                  {/* Detail panel */}
                  {isDetail && (
                    <SourceDetailPanel source={source}/>
                  )}

                  {/* Active import job */}
                  {activeJob && (
                    <div className="mt-3">
                      <ImportJobProgress job={activeJob} onStop={() => handleStopImport(source)}/>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        );
      })}

      {/* Summary stats */}
      {!loading && sources.length > 0 && (
        <div className="card bg-base-100 shadow">
          <div className="card-body">
            <h3 className="font-semibold text-base mb-3">Сводная статистика</h3>
            <div className="stats stats-horizontal shadow w-full">
              <div className="stat">
                <div className="stat-title">Источников</div>
                <div className="stat-value text-2xl">{sources.length}</div>
              </div>
              <div className="stat">
                <div className="stat-title">Всего книг</div>
                <div className="stat-value text-2xl">
                  {sources.reduce((s, src) => s + src.totalBooks, 0).toLocaleString()}
                </div>
              </div>
              <div className="stat">
                <div className="stat-title">По типам</div>
                <div className="stat-desc text-sm mt-1">
                  {sourceTypes.map(t => {
                    const count = sources.filter(s => s.type === t).length;
                    if (count === 0) return null;
                    return <span key={t} className="mr-2">{SOURCE_TYPE_ICONS[t]} {count}</span>;
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Source detail panel ─────────────────────────────────────────────────────

function SourceDetailPanel({ source }: { source: Source }) {
  const [jobs, setJobs] = useState<ImportJob[]>([]);
  const [loadingJobs, setLoadingJobs] = useState(true);

  useEffect(() => {
    fetch(`/api/sources/${source.id}/jobs?limit=5`)
      .then(r => r.json())
      .then(d => setJobs(d.jobs || []))
      .catch(() => {})
      .finally(() => setLoadingJobs(false));
  }, [source.id]);

  return (
    <div className="mt-3 bg-base-200 rounded-lg p-3 space-y-3">
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
        <div>
          <span className="text-base-content/50">ID:</span>{' '}
          <span className="font-mono">{source.id}</span>
        </div>
        <div>
          <span className="text-base-content/50">Создан:</span>{' '}
          {formatTimestamp(source.createdAt)}
        </div>
        <div>
          <span className="text-base-content/50">Тип:</span>{' '}
          {SOURCE_TYPE_LABELS[source.type]}
        </div>
        <div>
          <span className="text-base-content/50">Статус:</span>{' '}
          {source.status}
        </div>
      </div>

      {/* Import history */}
      <div>
        <h4 className="text-sm font-medium mb-2">История импорта</h4>
        {loadingJobs ? (
          <span className="loading loading-spinner loading-xs"/>
        ) : jobs.length === 0 ? (
          <p className="text-xs text-base-content/50">Импорт ещё не выполнялся</p>
        ) : (
          <div className="space-y-1">
            {jobs.map(job => (
              <div key={job.id} className="flex items-center gap-3 text-xs py-1 border-b border-base-300 last:border-0">
                <span className={`badge badge-xs ${
                  job.status === 'completed' ? 'badge-success' :
                  job.status === 'failed' ? 'badge-error' :
                  job.status === 'running' ? 'badge-warning' : 'badge-ghost'
                }`}>
                  {job.status}
                </span>
                <span className="text-base-content/60">
                  {formatTimestamp(job.startedAt || job.createdAt)}
                </span>
                {job.status === 'completed' && (
                  <span>
                    +{job.added} / ≈{job.duplicates} / err:{job.errors}
                    {job.startedAt && job.completedAt && (
                      <span className="text-base-content/40 ml-1">
                        ({formatDuration(job.startedAt, job.completedAt)})
                      </span>
                    )}
                  </span>
                )}
                {job.status === 'failed' && (
                  <span className="text-error truncate max-w-xs">
                    {job.errorLog?.split('\n')[0] || 'Unknown error'}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Главная страница ────────────────────────────────────────────────────────

type Tab = 'libraries' | 'categories' | 'sources';

export default function AdminPage() {
  usePageTitle('Администрирование');
  const router = useRouter();
  const { libraries, fetchLibraries, invalidate } = useLibrariesStore();
  const [activeTab, setActiveTab] = useState<Tab>('libraries');
  const [activeLibId, setActiveLibId] = useState<number | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedCatId, setSelectedCatId] = useState<number | null>(null);

  // Cat form
  const [catFormName, setCatFormName] = useState('');
  const [catFormParentId, setCatFormParentId] = useState<number | null>(null);
  const [catFormSlug, setCatFormSlug] = useState('');
  const [catFormSortOrder, setCatFormSortOrder] = useState(0);
  const [catSaving, setCatSaving] = useState(false);
  const [catError, setCatError] = useState('');

  // Lib form
  const [editingLibSlug, setEditingLibSlug] = useState<string | null>(null);
  const [libFormName, setLibFormName] = useState('');
  const [libFormSlug, setLibFormSlug] = useState('');
  const [libFormIcon, setLibFormIcon] = useState('');
  const [libFormSortOrder, setLibFormSortOrder] = useState(0);
  const [libSaving, setLibSaving] = useState(false);
  const [libError, setLibError] = useState('');
  const [addingLib, setAddingLib] = useState(false);

  const isEditingCat = selectedCatId !== null;
  const selectedCat = categories.find((c) => c.id === selectedCatId);

  useEffect(() => {
    fetch('/api/auth/me')
      .then((r) => r.json())
      .then((d) => { if (!d.user || d.user.username !== 'admin') router.replace('/library'); })
      .catch(() => router.replace('/library'));

    fetchLibraries().then((libs) => {
      if (libs.length > 0) setActiveLibId(libs[0].id);
      setLoading(false);
    });
  }, []);

  useEffect(() => {
    if (!activeLibId) return;
    setSelectedCatId(null);
    resetCatForm();
    fetch(`/api/categories?libraryId=${activeLibId}&tree=false`)
      .then((r) => r.json())
      .then((d) => setCategories(d.categories || []))
      .catch(() => setCategories([]));
  }, [activeLibId]);

  useEffect(() => {
    if (selectedCat) {
      setCatFormName(selectedCat.name);
      setCatFormSlug(selectedCat.slug);
      setCatFormParentId(selectedCat.parentId);
      setCatFormSortOrder(selectedCat.sortOrder);
      setCatError('');
    }
  }, [selectedCatId]);

  const resetCatForm = () => {
    setCatFormName(''); setCatFormSlug('');
    setCatFormParentId(null); setCatFormSortOrder(0); setCatError('');
  };

  const refreshCategories = () => {
    if (!activeLibId) return;
    fetch(`/api/categories?libraryId=${activeLibId}&tree=false`)
      .then((r) => r.json())
      .then((d) => setCategories(d.categories || []));
  };

  const handleDeselectCat = () => { setSelectedCatId(null); resetCatForm(); };

  const handleAddCategory = async () => {
    if (!catFormName.trim() || !activeLibId) return;
    setCatSaving(true); setCatError('');
    try {
      const slug = catFormSlug.trim() || slugify(catFormName);
      const res = await fetch('/api/categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ libraryId: activeLibId, parentId: catFormParentId, name: catFormName.trim(), slug, sortOrder: catFormSortOrder }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Ошибка создания');
      resetCatForm(); refreshCategories();
    } catch (e: any) { setCatError(e.message); }
    finally { setCatSaving(false); }
  };

  const handleUpdateCategory = async () => {
    if (!catFormName.trim() || !selectedCatId) return;
    setCatSaving(true); setCatError('');
    try {
      const slug = catFormSlug.trim() || slugify(catFormName);
      const res = await fetch(`/api/categories/${selectedCatId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: catFormName.trim(), slug, parentId: catFormParentId, sortOrder: catFormSortOrder }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Ошибка обновления');
      refreshCategories();
    } catch (e: any) { setCatError(e.message); }
    finally { setCatSaving(false); }
  };

  const handleDeleteCategory = async (id: number) => {
    if (!confirm('Удалить категорию? Все вложенные категории тоже будут удалены.')) return;
    await fetch(`/api/categories/${id}`, { method: 'DELETE' });
    if (selectedCatId === id) handleDeselectCat();
    refreshCategories();
  };

  const handleSetAddChild = (parentId: number) => {
    setSelectedCatId(null); resetCatForm(); setCatFormParentId(parentId);
    const parent = categories.find((c) => c.id === parentId);
    if (parent) setCatFormSlug(parent.slug + '-');
  };

  const resetLibForm = () => {
    setLibFormName(''); setLibFormSlug(''); setLibFormIcon('');
    setLibFormSortOrder(0); setLibError('');
  };

  const startEditLib = (lib: Library) => {
    setEditingLibSlug(lib.slug); setLibFormName(lib.name);
    setLibFormSlug(lib.slug); setLibFormIcon(lib.icon || '');
    setLibFormSortOrder(lib.sortOrder); setLibError(''); setAddingLib(false);
  };

  const startAddLib = () => { setEditingLibSlug(null); setAddingLib(true); resetLibForm(); };
  const cancelLibEdit = () => { setEditingLibSlug(null); setAddingLib(false); resetLibForm(); };

  const handleSaveLib = async () => {
    if (!libFormName.trim() || !libFormSlug.trim()) return;
    setLibSaving(true); setLibError('');
    try {
      if (addingLib) {
        const res = await fetch('/api/libraries', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: libFormName.trim(), slug: libFormSlug.trim(), icon: libFormIcon.trim() || null, sortOrder: libFormSortOrder }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Ошибка создания');
      } else if (editingLibSlug) {
        const res = await fetch(`/api/libraries/${editingLibSlug}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: libFormName.trim(), slug: libFormSlug.trim(), icon: libFormIcon.trim() || null, sortOrder: libFormSortOrder }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Ошибка обновления');
      }
      cancelLibEdit(); invalidate(); await fetchLibraries();
    } catch (e: any) { setLibError(e.message); }
    finally { setLibSaving(false); }
  };

  const handleDeleteLib = async (lib: Library) => {
    if (!confirm(`Удалить библиотеку «${lib.name}»? Все категории этой библиотеки тоже будут удалены.`)) return;
    await fetch(`/api/libraries/${lib.slug}`, { method: 'DELETE' });
    invalidate();
    const libs = await fetchLibraries();
    if (activeLibId === lib.id) setActiveLibId(libs.length > 0 ? libs[0].id : null);
  };

  const rootCats = categories.filter((c) => c.parentId == null);

  if (loading) return (
    <div className="flex justify-center items-center h-64">
      <span className="loading loading-spinner loading-lg"/>
    </div>
  );

  return (
    <div className="min-h-screen bg-base-200 p-6">
      <div className="max-w-5xl mx-auto space-y-6">

        {/* Header */}
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold">Администрирование</h1>
          <button className="btn btn-ghost btn-sm" onClick={() => router.push('/library')}>
            &larr; Назад в библиотеку
          </button>
        </div>

        {/* Tabs */}
        <div className="tabs tabs-boxed bg-base-100 shadow p-1 w-fit">
          {([
            ['libraries', 'Библиотеки'],
            ['categories', 'Категории'],
            ['sources', 'Источники'],
          ] as [Tab, string][]).map(([id, label]) => (
            <button
              key={id}
              className={`tab ${activeTab === id ? 'tab-active' : ''}`}
              onClick={() => setActiveTab(id)}>
              {label}
            </button>
          ))}
        </div>

        {/* ── Вкладка: Библиотеки ── */}
        {activeTab === 'libraries' && (
          <div className="card bg-base-100 shadow">
            <div className="card-body">
              <div className="flex items-center justify-between">
                <h2 className="card-title text-lg">Библиотеки</h2>
                {!addingLib && !editingLibSlug && (
                  <button className="btn btn-primary btn-sm" onClick={startAddLib}>
                    <MdAdd size={16}/> Добавить
                  </button>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="table table-sm">
                  <thead>
                    <tr><th>#</th><th>Иконка</th><th>Название</th><th>Slug</th><th>Порядок</th><th></th></tr>
                  </thead>
                  <tbody>
                    {libraries.map((lib) =>
                      editingLibSlug === lib.slug ? (
                        <tr key={lib.id} className="bg-primary/5">
                          <td className="text-base-content/50">{lib.id}</td>
                          <td><input type="text" className="input input-bordered input-xs w-16" value={libFormIcon} onChange={(e) => setLibFormIcon(e.target.value)} placeholder="📚"/></td>
                          <td><input type="text" className="input input-bordered input-xs w-full" value={libFormName} onChange={(e) => setLibFormName(e.target.value)}/></td>
                          <td><input type="text" className="input input-bordered input-xs font-mono w-full" value={libFormSlug} onChange={(e) => setLibFormSlug(e.target.value)}/></td>
                          <td><input type="number" className="input input-bordered input-xs w-16" value={libFormSortOrder} onChange={(e) => setLibFormSortOrder(Number(e.target.value))}/></td>
                          <td>
                            <div className="flex gap-1">
                              <button className="btn btn-success btn-xs" onClick={handleSaveLib} disabled={libSaving}>
                                {libSaving ? <span className="loading loading-spinner loading-xs"/> : <MdSave size={14}/>}
                              </button>
                              <button className="btn btn-ghost btn-xs" onClick={cancelLibEdit}><MdClose size={14}/></button>
                            </div>
                          </td>
                        </tr>
                      ) : (
                        <tr key={lib.id}>
                          <td className="text-base-content/50">{lib.id}</td>
                          <td>{lib.icon}</td>
                          <td className="font-medium">{lib.name}</td>
                          <td className="font-mono text-sm text-base-content/60">{lib.slug}</td>
                          <td>{lib.sortOrder}</td>
                          <td>
                            <div className="flex gap-1">
                              <button className="btn btn-ghost btn-xs" onClick={() => startEditLib(lib)} title="Редактировать"><MdEdit size={14}/></button>
                              <button className="btn btn-ghost btn-xs text-error" onClick={() => handleDeleteLib(lib)} title="Удалить"><MdDelete size={14}/></button>
                            </div>
                          </td>
                        </tr>
                      )
                    )}
                    {addingLib && (
                      <tr className="bg-success/5">
                        <td className="text-base-content/30">—</td>
                        <td><input type="text" className="input input-bordered input-xs w-16" value={libFormIcon} onChange={(e) => setLibFormIcon(e.target.value)} placeholder="📚"/></td>
                        <td><input type="text" className="input input-bordered input-xs w-full" value={libFormName} onChange={(e) => { setLibFormName(e.target.value); setLibFormSlug(slugify(e.target.value)); }} placeholder="Название"/></td>
                        <td><input type="text" className="input input-bordered input-xs font-mono w-full" value={libFormSlug} onChange={(e) => setLibFormSlug(e.target.value)} placeholder="slug"/></td>
                        <td><input type="number" className="input input-bordered input-xs w-16" value={libFormSortOrder} onChange={(e) => setLibFormSortOrder(Number(e.target.value))}/></td>
                        <td>
                          <div className="flex gap-1">
                            <button className="btn btn-success btn-xs" onClick={handleSaveLib} disabled={libSaving || !libFormName.trim()}>
                              {libSaving ? <span className="loading loading-spinner loading-xs"/> : <MdSave size={14}/>}
                            </button>
                            <button className="btn btn-ghost btn-xs" onClick={cancelLibEdit}><MdClose size={14}/></button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {libError && <p className="text-error text-sm mt-2">{libError}</p>}
            </div>
          </div>
        )}

        {/* ── Вкладка: Категории ── */}
        {activeTab === 'categories' && (
          <div className="card bg-base-100 shadow">
            <div className="card-body">
              <h2 className="card-title text-lg">Категории</h2>
              <div className="flex gap-2 flex-wrap mb-4">
                {libraries.map((lib) => (
                  <button key={lib.id}
                    className={`btn btn-sm ${activeLibId === lib.id ? 'btn-primary' : 'btn-outline'}`}
                    onClick={() => setActiveLibId(lib.id)}>
                    {lib.icon} {lib.name}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div>
                  <h3 className="font-semibold mb-2 text-sm text-base-content/70">Дерево категорий ({categories.length})</h3>
                  {categories.length === 0 ? (
                    <div className="text-center py-8 border-2 border-dashed border-base-300 rounded-lg">
                      <MdFolder size={32} className="mx-auto text-base-content/20 mb-2"/>
                      <p className="text-sm text-base-content/50">Нет категорий</p>
                    </div>
                  ) : (
                    <div className="border border-base-200 rounded-lg p-2 max-h-96 overflow-y-auto">
                      {rootCats.map((cat) => (
                        <CategoryNode key={cat.id} cat={cat} allCats={categories}
                          selectedId={selectedCatId} onSelect={setSelectedCatId}
                          onDelete={handleDeleteCategory} onAddChild={handleSetAddChild}/>
                      ))}
                    </div>
                  )}
                </div>
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="font-semibold text-sm text-base-content/70">
                      {isEditingCat ? 'Редактировать категорию' : 'Добавить категорию'}
                    </h3>
                    {isEditingCat && (
                      <button className="btn btn-ghost btn-xs" onClick={handleDeselectCat} title="Отменить редактирование">
                        <MdClose size={14}/> Новая
                      </button>
                    )}
                  </div>
                  <div className="space-y-3">
                    <div className="form-control">
                      <label className="label py-1"><span className="label-text">Название *</span></label>
                      <input type="text" className="input input-bordered input-sm" placeholder="Например: Фантастика" value={catFormName}
                        onChange={(e) => {
                          setCatFormName(e.target.value);
                          if (!isEditingCat && (!catFormSlug || catFormSlug === slugify(catFormName.slice(0, -1))))
                            setCatFormSlug(slugify(e.target.value));
                        }}/>
                    </div>
                    <div className="form-control">
                      <label className="label py-1"><span className="label-text">Slug</span></label>
                      <input type="text" className="input input-bordered input-sm font-mono" placeholder="fantastika" value={catFormSlug} onChange={(e) => setCatFormSlug(e.target.value)}/>
                    </div>
                    <div className="form-control">
                      <label className="label py-1"><span className="label-text">Родительская категория</span></label>
                      <select className="select select-bordered select-sm" value={catFormParentId ?? ''}
                        onChange={(e) => setCatFormParentId(e.target.value ? Number(e.target.value) : null)}>
                        <option value="">— Корневая —</option>
                        {categories.filter((c) => c.id !== selectedCatId).map((cat) => (
                          <option key={cat.id} value={cat.id}>
                            {'  '.repeat(getDepth(cat, categories))}{cat.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="form-control">
                      <label className="label py-1"><span className="label-text">Порядок сортировки</span></label>
                      <input type="number" className="input input-bordered input-sm w-24" value={catFormSortOrder} onChange={(e) => setCatFormSortOrder(Number(e.target.value))}/>
                    </div>
                    {catError && <p className="text-error text-sm">{catError}</p>}
                    {isEditingCat ? (
                      <button className="btn btn-primary btn-sm w-full" onClick={handleUpdateCategory} disabled={catSaving || !catFormName.trim()}>
                        {catSaving ? <span className="loading loading-spinner loading-xs"/> : <MdSave size={16}/>} Сохранить изменения
                      </button>
                    ) : (
                      <button className="btn btn-primary btn-sm w-full" onClick={handleAddCategory} disabled={catSaving || !catFormName.trim()}>
                        {catSaving ? <span className="loading loading-spinner loading-xs"/> : <MdAdd size={16}/>} Создать категорию
                      </button>
                    )}
                    {!isEditingCat && catFormParentId && (
                      <p className="text-xs text-base-content/50">
                        Подкатегория для: <strong>{categories.find((c) => c.id === catFormParentId)?.name}</strong>
                        <button className="ml-2 text-primary underline" onClick={() => { setCatFormParentId(null); setCatFormSlug(''); }}>сбросить</button>
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ── Вкладка: Источники ── */}
        {activeTab === 'sources' && <SourcesTab/>}

      </div>
    </div>
  );
}
