'use client';

import { useEffect, useState, useRef } from 'react';
import { BookMaterial, BookSection, MaterialType } from '@/types';
import {
  MdAttachFile,
  MdImage,
  MdAudiotrack,
  MdVideocam,
  MdLink,
  MdDelete,
  MdDownload,
  MdAdd,
  MdExpandMore,
  MdExpandLess,
  MdKeyboardArrowUp,
  MdKeyboardArrowDown,
  MdEdit,
  MdCheck,
  MdClose,
} from 'react-icons/md';

interface MaterialsManagerProps {
  bookId: number;
  sections?: BookSection[];
  readOnly?: boolean;
}

const TYPE_ICON: Record<MaterialType, React.ReactNode> = {
  file: <MdAttachFile size={18} />,
  image: <MdImage size={18} />,
  audio: <MdAudiotrack size={18} />,
  video: <MdVideocam size={18} />,
  link: <MdLink size={18} />,
};

const TYPE_LABELS: Record<MaterialType, string> = {
  file: 'Файл',
  image: 'Изображение',
  audio: 'Аудио',
  video: 'Видео',
  link: 'Ссылка',
};

function formatFileSize(bytes?: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
}

interface EditingState {
  title: string;
  description: string;
  url: string;
  sectionIndex: string;
  pageNumber: string;
  progressPercent: string;
  locationCfi: string;
  attachmentMode: 'none' | 'section' | 'progress' | 'page';
}

function getAttachmentMode(m: BookMaterial): 'none' | 'section' | 'progress' | 'page' {
  if (m.sectionIndex != null) return 'section';
  if (m.progressPercent != null) return 'progress';
  if (m.pageNumber != null) return 'page';
  return 'none';
}

function groupMaterials(materials: BookMaterial[], sections: BookSection[]) {
  const bySection: Record<number, BookMaterial[]> = {};
  const byProgress: BookMaterial[] = [];
  const common: BookMaterial[] = [];

  for (const m of materials) {
    if (m.sectionIndex != null) {
      (bySection[m.sectionIndex] ??= []).push(m);
    } else if (m.progressPercent != null) {
      byProgress.push(m);
    } else {
      common.push(m);
    }
  }

  return { bySection, byProgress, common };
}

export default function MaterialsManager({ bookId, sections = [], readOnly = false }: MaterialsManagerProps) {
  const [materials, setMaterials] = useState<BookMaterial[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editState, setEditState] = useState<EditingState | null>(null);

  // New material form state
  const [newType, setNewType] = useState<MaterialType>('file');
  const [newTitle, setNewTitle] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newFile, setNewFile] = useState<File | null>(null);
  const [newAttachMode, setNewAttachMode] = useState<'none' | 'section' | 'progress' | 'page'>('none');
  const [newSectionIndex, setNewSectionIndex] = useState('');
  const [newPageNumber, setNewPageNumber] = useState('');
  const [newProgressPercent, setNewProgressPercent] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetch(`/api/books/${bookId}/materials`)
      .then((r) => r.json())
      .then((d) => setMaterials(d.materials ?? []))
      .finally(() => setLoading(false));
  }, [bookId]);

  const reload = () =>
    fetch(`/api/books/${bookId}/materials`)
      .then((r) => r.json())
      .then((d) => setMaterials(d.materials ?? []));

  const handleDelete = async (id: number) => {
    if (!confirm('Удалить материал?')) return;
    await fetch(`/api/books/${bookId}/materials/${id}`, { method: 'DELETE' });
    setMaterials((prev) => prev.filter((m) => m.id !== id));
  };

  const handleMoveUp = async (idx: number) => {
    if (idx === 0) return;
    const newList = [...materials];
    [newList[idx - 1], newList[idx]] = [newList[idx], newList[idx - 1]];
    setMaterials(newList);
    await fetch(`/api/books/${bookId}/materials/reorder`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: newList.map((m) => m.id) }),
    }).catch(() => {});
  };

  const handleMoveDown = async (idx: number) => {
    if (idx >= materials.length - 1) return;
    const newList = [...materials];
    [newList[idx], newList[idx + 1]] = [newList[idx + 1], newList[idx]];
    setMaterials(newList);
    await fetch(`/api/books/${bookId}/materials/reorder`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: newList.map((m) => m.id) }),
    }).catch(() => {});
  };

  const startEdit = (m: BookMaterial) => {
    setEditingId(m.id);
    setEditState({
      title: m.title,
      description: m.description ?? '',
      url: m.url ?? '',
      sectionIndex: m.sectionIndex != null ? String(m.sectionIndex) : '',
      pageNumber: m.pageNumber != null ? String(m.pageNumber) : '',
      progressPercent: m.progressPercent != null ? String(Math.round(m.progressPercent * 100)) : '',
      locationCfi: m.locationCfi ?? '',
      attachmentMode: getAttachmentMode(m),
    });
  };

  const cancelEdit = () => { setEditingId(null); setEditState(null); };

  const saveEdit = async (m: BookMaterial) => {
    if (!editState) return;
    const payload: Record<string, unknown> = {
      title: editState.title,
      description: editState.description || null,
      url: editState.url || null,
      locationCfi: editState.locationCfi || null,
      sectionIndex: null,
      pageNumber: null,
      progressPercent: null,
    };
    if (editState.attachmentMode === 'section' && editState.sectionIndex !== '') {
      payload.sectionIndex = Number(editState.sectionIndex);
    } else if (editState.attachmentMode === 'progress' && editState.progressPercent !== '') {
      payload.progressPercent = Number(editState.progressPercent) / 100;
    } else if (editState.attachmentMode === 'page' && editState.pageNumber !== '') {
      payload.pageNumber = Number(editState.pageNumber);
    }

    const res = await fetch(`/api/books/${bookId}/materials/${m.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const data = await res.json();
      setMaterials((prev) => prev.map((x) => (x.id === m.id ? data.material : x)));
      setEditingId(null);
      setEditState(null);
    }
  };

  const handleSubmitNew = async () => {
    setSubmitError('');
    if (!newTitle.trim()) { setSubmitError('Введите название'); return; }
    if (newType !== 'link' && !newFile) { setSubmitError('Выберите файл'); return; }
    if (newType === 'link' && !newUrl.trim()) { setSubmitError('Введите URL'); return; }

    setSubmitting(true);
    try {
      let res: Response;

      if (newType === 'link') {
        const payload: Record<string, unknown> = {
          type: newType,
          title: newTitle.trim(),
          description: newDescription.trim() || undefined,
          url: newUrl.trim(),
        };
        if (newAttachMode === 'section' && newSectionIndex) payload.sectionIndex = Number(newSectionIndex);
        else if (newAttachMode === 'progress' && newProgressPercent) payload.progressPercent = Number(newProgressPercent) / 100;
        else if (newAttachMode === 'page' && newPageNumber) payload.pageNumber = Number(newPageNumber);

        res = await fetch(`/api/books/${bookId}/materials`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      } else {
        const fd = new FormData();
        fd.append('type', newType);
        fd.append('title', newTitle.trim());
        if (newDescription.trim()) fd.append('description', newDescription.trim());
        fd.append('file', newFile!);
        if (newAttachMode === 'section' && newSectionIndex) fd.append('sectionIndex', newSectionIndex);
        else if (newAttachMode === 'progress' && newProgressPercent) fd.append('progressPercent', String(Number(newProgressPercent) / 100));
        else if (newAttachMode === 'page' && newPageNumber) fd.append('pageNumber', newPageNumber);

        res = await fetch(`/api/books/${bookId}/materials`, { method: 'POST', body: fd });
      }

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Ошибка' }));
        setSubmitError(err.error ?? 'Ошибка сохранения');
        return;
      }

      const data = await res.json();
      setMaterials((prev) => [...prev, data.material]);
      // Reset form
      setNewTitle(''); setNewDescription(''); setNewUrl(''); setNewFile(null);
      setNewAttachMode('none'); setNewSectionIndex(''); setNewPageNumber(''); setNewProgressPercent('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      setShowForm(false);
    } finally {
      setSubmitting(false);
    }
  };

  const fileUrl = (m: BookMaterial) => `/api/books/${bookId}/materials/${m.id}/file`;

  if (loading) {
    return <div className="flex justify-center py-8"><span className="loading loading-spinner" /></div>;
  }

  const { bySection, byProgress, common } = groupMaterials(materials, sections);

  const renderMaterial = (m: BookMaterial, idx: number) => {
    const isEditing = editingId === m.id;

    return (
      <div key={m.id} className="bg-base-100 rounded-lg border border-base-200 p-3 space-y-2">
        {isEditing && editState ? (
          <div className="space-y-2">
            <input
              className="input input-bordered input-sm w-full"
              value={editState.title}
              onChange={(e) => setEditState({ ...editState, title: e.target.value })}
              placeholder="Название"
            />
            <input
              className="input input-bordered input-sm w-full"
              value={editState.description}
              onChange={(e) => setEditState({ ...editState, description: e.target.value })}
              placeholder="Описание"
            />
            {m.type === 'link' && (
              <input
                className="input input-bordered input-sm w-full"
                value={editState.url}
                onChange={(e) => setEditState({ ...editState, url: e.target.value })}
                placeholder="URL"
              />
            )}
            <div className="flex gap-2 items-center flex-wrap">
              <span className="text-xs text-base-content/50">Привязка:</span>
              {(['none', 'section', 'progress', 'page'] as const).map((mode) => (
                <button
                  key={mode}
                  className={`btn btn-xs ${editState.attachmentMode === mode ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => setEditState({ ...editState, attachmentMode: mode })}
                >
                  {mode === 'none' ? 'Нет' : mode === 'section' ? 'Глава' : mode === 'progress' ? 'Прогресс' : 'Страница'}
                </button>
              ))}
            </div>
            {editState.attachmentMode === 'section' && (
              <select
                className="select select-bordered select-sm w-full"
                value={editState.sectionIndex}
                onChange={(e) => setEditState({ ...editState, sectionIndex: e.target.value })}
              >
                <option value="">— выберите главу —</option>
                {sections.filter((s) => s.isLinear).map((s) => (
                  <option key={s.index} value={s.index}>{s.title || `Глава ${s.index}`}</option>
                ))}
              </select>
            )}
            {editState.attachmentMode === 'progress' && (
              <div className="flex items-center gap-2">
                <input
                  type="range" min="0" max="100"
                  className="range range-sm range-primary flex-1"
                  value={editState.progressPercent}
                  onChange={(e) => setEditState({ ...editState, progressPercent: e.target.value })}
                />
                <span className="text-sm w-10 text-right">{editState.progressPercent}%</span>
              </div>
            )}
            {editState.attachmentMode === 'page' && (
              <input
                type="number" min="1"
                className="input input-bordered input-sm w-32"
                value={editState.pageNumber}
                onChange={(e) => setEditState({ ...editState, pageNumber: e.target.value })}
                placeholder="Страница"
              />
            )}
            <div className="flex gap-2 justify-end">
              <button className="btn btn-xs btn-ghost" onClick={cancelEdit}><MdClose size={14} /> Отмена</button>
              <button className="btn btn-xs btn-primary" onClick={() => saveEdit(m)}><MdCheck size={14} /> Сохранить</button>
            </div>
          </div>
        ) : (
          <div className="flex items-start gap-2">
            <span className="mt-0.5 text-base-content/40">{TYPE_ICON[m.type]}</span>
            <div className="flex-1 min-w-0">
              <div className="font-medium text-sm leading-tight">{m.title}</div>
              {m.description && <div className="text-xs text-base-content/50 mt-0.5">{m.description}</div>}
              {m.fileSize != null && (
                <div className="text-xs text-base-content/40 mt-0.5">{formatFileSize(m.fileSize)}</div>
              )}

              {/* Preview */}
              {m.type === 'image' && m.filePath && (
                <img
                  src={fileUrl(m)}
                  alt={m.title}
                  className="mt-2 max-h-32 rounded object-contain border border-base-200"
                />
              )}
              {m.type === 'audio' && m.filePath && (
                <audio controls src={fileUrl(m)} className="mt-2 w-full h-8" />
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {/* Open/download button */}
              {m.type === 'link' && m.url ? (
                <a
                  href={m.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-xs btn-ghost"
                  title="Открыть ссылку"
                >
                  <MdLink size={14} />
                </a>
              ) : m.filePath ? (
                <a
                  href={fileUrl(m)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-xs btn-ghost"
                  title="Открыть / скачать"
                  download={m.originalFilename}
                >
                  <MdDownload size={14} />
                </a>
              ) : null}

              {!readOnly && (
                <>
                  <button className="btn btn-xs btn-ghost" onClick={() => startEdit(m)} title="Редактировать">
                    <MdEdit size={14} />
                  </button>
                  <button className="btn btn-xs btn-ghost text-error" onClick={() => handleDelete(m.id)} title="Удалить">
                    <MdDelete size={14} />
                  </button>
                  <button className="btn btn-xs btn-ghost" onClick={() => handleMoveUp(idx)} disabled={idx === 0} title="Вверх">
                    <MdKeyboardArrowUp size={14} />
                  </button>
                  <button className="btn btn-xs btn-ghost" onClick={() => handleMoveDown(idx)} disabled={idx === materials.length - 1} title="Вниз">
                    <MdKeyboardArrowDown size={14} />
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Список */}
      {materials.length === 0 ? (
        <p className="text-base-content/40 italic text-sm py-2">Нет материалов</p>
      ) : (
        <div className="space-y-3">
          {/* Общие */}
          {common.length > 0 && (
            <div>
              <div className="text-xs font-semibold text-base-content/40 uppercase tracking-wide mb-1">Общие</div>
              <div className="space-y-2">{common.map((m, i) => renderMaterial(m, materials.indexOf(m)))}</div>
            </div>
          )}

          {/* По главам */}
          {Object.entries(bySection).map(([sIdx, mats]) => {
            const sec = sections.find((s) => s.index === Number(sIdx));
            return (
              <div key={sIdx}>
                <div className="text-xs font-semibold text-base-content/40 uppercase tracking-wide mb-1">
                  Глава: {sec?.title || `#${sIdx}`}
                </div>
                <div className="space-y-2">{mats.map((m) => renderMaterial(m, materials.indexOf(m)))}</div>
              </div>
            );
          })}

          {/* По прогрессу */}
          {byProgress.length > 0 && (
            <div>
              <div className="text-xs font-semibold text-base-content/40 uppercase tracking-wide mb-1">По прогрессу</div>
              <div className="space-y-2">
                {byProgress.map((m) => (
                  <div key={m.id}>
                    <div className="text-xs text-base-content/40 mb-0.5">
                      {m.progressPercent != null ? `${Math.round(m.progressPercent * 100)}%` : ''}
                    </div>
                    {renderMaterial(m, materials.indexOf(m))}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Форма добавления */}
      {!readOnly && (
        <div>
          {!showForm ? (
            <button className="btn btn-sm btn-outline gap-1" onClick={() => setShowForm(true)}>
              <MdAdd size={16} /> Добавить материал
            </button>
          ) : (
            <div className="border border-base-300 rounded-lg p-4 space-y-3 bg-base-100">
              <div className="flex items-center justify-between">
                <span className="font-medium text-sm">Новый материал</span>
                <button className="btn btn-xs btn-ghost" onClick={() => { setShowForm(false); setSubmitError(''); }}>
                  <MdClose size={14} />
                </button>
              </div>

              {/* Тип */}
              <div className="flex flex-wrap gap-1">
                {(Object.keys(TYPE_LABELS) as MaterialType[]).map((t) => (
                  <button
                    key={t}
                    className={`btn btn-xs gap-1 ${newType === t ? 'btn-primary' : 'btn-ghost'}`}
                    onClick={() => { setNewType(t); setNewFile(null); if (fileInputRef.current) fileInputRef.current.value = ''; }}
                  >
                    {TYPE_ICON[t]} {TYPE_LABELS[t]}
                  </button>
                ))}
              </div>

              {/* Файл или URL */}
              {newType !== 'link' ? (
                <div>
                  <label className="label"><span className="label-text text-xs">Файл</span></label>
                  <input
                    ref={fileInputRef}
                    type="file"
                    className="file-input file-input-bordered file-input-sm w-full"
                    onChange={(e) => {
                      const f = e.target.files?.[0] ?? null;
                      setNewFile(f);
                      if (f && !newTitle) setNewTitle(f.name.replace(/\.[^.]+$/, ''));
                    }}
                  />
                </div>
              ) : (
                <div>
                  <label className="label"><span className="label-text text-xs">URL</span></label>
                  <input
                    type="url"
                    className="input input-bordered input-sm w-full"
                    value={newUrl}
                    onChange={(e) => setNewUrl(e.target.value)}
                    placeholder="https://..."
                  />
                </div>
              )}

              {/* Название */}
              <div>
                <label className="label"><span className="label-text text-xs">Название *</span></label>
                <input
                  className="input input-bordered input-sm w-full"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Название материала"
                />
              </div>

              {/* Описание */}
              <div>
                <label className="label"><span className="label-text text-xs">Описание</span></label>
                <input
                  className="input input-bordered input-sm w-full"
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="Опционально"
                />
              </div>

              {/* Привязка */}
              <div>
                <label className="label"><span className="label-text text-xs">Привязка</span></label>
                <div className="flex flex-wrap gap-1 mb-2">
                  {(['none', 'section', 'progress', 'page'] as const).map((mode) => (
                    <button
                      key={mode}
                      className={`btn btn-xs ${newAttachMode === mode ? 'btn-primary' : 'btn-ghost'}`}
                      onClick={() => setNewAttachMode(mode)}
                    >
                      {mode === 'none' ? 'Без привязки' : mode === 'section' ? 'К главе' : mode === 'progress' ? 'К прогрессу' : 'К странице'}
                    </button>
                  ))}
                </div>

                {newAttachMode === 'section' && (
                  <select
                    className="select select-bordered select-sm w-full"
                    value={newSectionIndex}
                    onChange={(e) => setNewSectionIndex(e.target.value)}
                  >
                    <option value="">— выберите главу —</option>
                    {sections.filter((s) => s.isLinear).map((s) => (
                      <option key={s.index} value={s.index}>{s.title || `Глава ${s.index}`}</option>
                    ))}
                  </select>
                )}

                {newAttachMode === 'progress' && (
                  <div className="flex items-center gap-2">
                    <input
                      type="range" min="0" max="100"
                      className="range range-sm range-primary flex-1"
                      value={newProgressPercent || 0}
                      onChange={(e) => setNewProgressPercent(e.target.value)}
                    />
                    <span className="text-sm w-10 text-right">{newProgressPercent || 0}%</span>
                  </div>
                )}

                {newAttachMode === 'page' && (
                  <input
                    type="number" min="1"
                    className="input input-bordered input-sm w-32"
                    value={newPageNumber}
                    onChange={(e) => setNewPageNumber(e.target.value)}
                    placeholder="Страница"
                  />
                )}
              </div>

              {submitError && <p className="text-error text-xs">{submitError}</p>}

              <div className="flex gap-2 justify-end">
                <button className="btn btn-sm btn-ghost" onClick={() => { setShowForm(false); setSubmitError(''); }}>
                  Отмена
                </button>
                <button className="btn btn-sm btn-primary" onClick={handleSubmitNew} disabled={submitting}>
                  {submitting ? <span className="loading loading-spinner loading-xs" /> : <MdAdd size={16} />}
                  Добавить
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
