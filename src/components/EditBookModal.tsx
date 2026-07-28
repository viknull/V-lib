'use client';

import { useCallback, useState, useEffect } from 'react';
import { Book, BookSection } from '@/types';
import { Category } from '@/types/library';
import { MdClose, MdSave, MdCancel, MdContentCopy } from 'react-icons/md';
import { getGenreName } from '@/utils/genres';
import { useLibrariesStore } from '@/store/librariesStore';
import MaterialsManager from '@/components/MaterialsManager';
import {
  fetchBookCategoryIds,
  fetchBookDetails,
  fetchLibraryCategories,
  fetchLibraryGenreGroups,
} from '@/libs/bookEditApi';

interface EditBookModalProps {
  book: Book | null;
  isOpen: boolean;
  onClose: () => void;
  onSave: (bookId: number, updates: Partial<Book> & { categoryIds?: number[] }) => Promise<void>;
  sections?: BookSection[];
  libraryId?: number;
}

function formatTs(ts?: number | null): string {
  if (!ts) return '—';
  return new Date(ts * 1000).toLocaleString('ru-RU', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' КБ';
  return (bytes / (1024 * 1024)).toFixed(2) + ' МБ';
}

function toStr(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (typeof v === 'object' && 'type' in (v as any) && 'data' in (v as any) && Array.isArray((v as any).data)) {
    return (v as any).data.map((b: number) => b.toString(16).padStart(2, '0')).join('');
  }
  return String(v);
}

function DetailRow({ label, value, mono }: { label: string; value: any; mono?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-base-content/50">{label}:</span>
      <span className={mono ? 'font-mono text-xs' : ''}>{toStr(value) || '—'}</span>
    </div>
  );
}

function CopyableField({ label, value }: { label?: string; value: unknown }) {
  const str = toStr(value);
  const handleCopy = () => navigator.clipboard.writeText(str);
  return (
    <div className="flex items-center gap-2">
      {label && <span className="text-base-content/50">{label}:</span>}
      <span className="font-mono text-xs truncate flex-1" title={str}>{str}</span>
      <button className="btn btn-ghost btn-xs" onClick={handleCopy} title="Скопировать">
        <MdContentCopy size={12} />
      </button>
    </div>
  );
}

export default function EditBookModal({ book, isOpen, onClose, onSave, sections = [], libraryId: initialLibraryId }: EditBookModalProps) {
  const [formData, setFormData] = useState<Partial<Book>>({});
  const [selectedLibraryId, setSelectedLibraryId] = useState<number>(1);
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<number[]>([]);
  const { libraries, fetchLibraries } = useLibrariesStore();
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<'main' | 'genres' | 'categories' | 'advanced' | 'sources' | 'materials'>('main');
  const [newTag, setNewTag] = useState('');
  const [expandedGenres, setExpandedGenres] = useState<Set<string>>(new Set());
  const [expandedCategories, setExpandedCategories] = useState<Set<number>>(new Set());
  const [details, setDetails] = useState<any>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [genreGroups, setGenreGroups] = useState<{ group: string; genres: string[] }[]>([]);

  useEffect(() => {
    fetchLibraries();
  }, [fetchLibraries]);

  const loadCategories = useCallback((libId: number) => {
    fetchLibraryCategories(libId)
      .then(setCategories)
      .catch(() => setCategories([]));
  }, []);

  const loadGenreGroups = useCallback((libId: number) => {
    fetchLibraryGenreGroups(libId)
      .then(setGenreGroups)
      .catch(() => setGenreGroups([]));
  }, []);

  const loadDetails = useCallback((bookId: number) => {
    if (details) return; // already loaded
    setDetailsLoading(true);
    fetchBookDetails(bookId)
      .then(setDetails)
      .catch(() => {})
      .finally(() => setDetailsLoading(false));
  }, [details]);

  // Инициализация формы при открытии
  useEffect(() => {
    if (book && isOpen) {
      const libId = initialLibraryId ?? book.libraryId ?? 1;
      setFormData({
        title: book.title || '',
        author: book.author || '',
        seriesList: book.seriesList && book.seriesList.length > 0
          ? book.seriesList
          : book.series ? [{ name: book.series, index: book.seriesIndex, position: 0 }] : [],
        language: book.language || 'ru',
        description: book.description || '',
        genres: book.genres || [],
        tags: book.tags || [],
        subjects: book.subjects || [],
        year: book.year,
        publisher: book.publisher,
      });
      setSelectedLibraryId(libId);
      setDetails(null);
      setActiveTab('main');

      // Загружаем категории и жанры для текущей библиотеки
      loadCategories(libId);
      loadGenreGroups(libId);

      // Загружаем текущие категории книги
      fetchBookCategoryIds(book.id!)
        .then(setSelectedCategoryIds)
        .catch(() => setSelectedCategoryIds([]));
    }
  }, [book, initialLibraryId, isOpen, loadCategories, loadGenreGroups]);

  // При смене библиотеки перезагружаем категории/жанры и сбрасываем выбранные
  const handleLibraryChange = (libId: number) => {
    setSelectedLibraryId(libId);
    setSelectedCategoryIds([]);
    loadCategories(libId);
    loadGenreGroups(libId);
  };

  if (!isOpen || !book) return null;

  const handleChange = (field: keyof Book, value: any) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  const handleGenreToggle = (genreId: string) => {
    const cur = formData.genres || [];
    handleChange('genres', cur.includes(genreId) ? cur.filter((g) => g !== genreId) : [...cur, genreId]);
  };

  const handleTagAdd = () => {
    if (!newTag.trim()) return;
    const cur = formData.tags || [];
    if (!cur.includes(newTag.trim().toLowerCase())) {
      handleChange('tags', [...cur, newTag.trim().toLowerCase()]);
    }
    setNewTag('');
  };

  const handleTagRemove = (tag: string) => {
    handleChange('tags', (formData.tags || []).filter((t) => t !== tag));
  };

  const toggleCategoryId = (id: number) => {
    setSelectedCategoryIds((prev) =>
      prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id]
    );
  };

  const handleSave = async () => {
    setLoading(true);
    try {
      await onSave(book.id!, {
        ...formData,
        libraryId: selectedLibraryId,
        categoryIds: selectedCategoryIds,
      } as any);
      onClose();
    } catch (error) {
      console.error('Save error:', error);
    } finally {
      setLoading(false);
    }
  };

  const toggleGenreExpand = (id: string) => {
    const s = new Set(expandedGenres);
    if (s.has(id)) s.delete(id);
    else s.add(id);
    setExpandedGenres(s);
  };

  const toggleCategoryExpand = (id: number) => {
    const s = new Set(expandedCategories);
    if (s.has(id)) s.delete(id);
    else s.add(id);
    setExpandedCategories(s);
  };

  // Строим дерево категорий для отображения
  const rootCategories = categories.filter((c) => c.parentId == null);
  const childrenOf = (parentId: number) => categories.filter((c) => c.parentId === parentId);

  const renderCategoryTree = (cats: Category[], depth = 0): React.ReactNode =>
    cats.map((cat) => {
      const children = childrenOf(cat.id);
      const isExpanded = expandedCategories.has(cat.id);
      const isChecked = selectedCategoryIds.includes(cat.id);

      return (
        <div key={cat.id} style={{ paddingLeft: depth * 16 }}>
          <div className="flex items-center gap-2 py-1">
            <label className="flex items-center gap-2 cursor-pointer flex-1">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={isChecked}
                onChange={() => toggleCategoryId(cat.id)}
              />
              <span className="text-sm">{cat.name}</span>
            </label>
            {children.length > 0 && (
              <button className="btn btn-ghost btn-xs px-1" onClick={() => toggleCategoryExpand(cat.id)}>
                {isExpanded ? '▲' : '▼'}
              </button>
            )}
          </div>
          {isExpanded && children.length > 0 && renderCategoryTree(children, depth + 1)}
        </div>
      );
    });

  const tabs = [
    { id: 'main', label: 'Основное' },
    { id: 'genres', label: `Жанры (${formData.genres?.length || 0})` },
    { id: 'categories', label: `Категории (${selectedCategoryIds.length})` },
    { id: 'advanced', label: 'Дополнительно' },
    { id: 'materials', label: 'Материалы' },
    { id: 'sources', label: 'Источники' },
  ] as const;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
      <div className="bg-base-100 rounded-lg shadow-2xl w-full max-w-4xl max-h-[90vh] overflow-hidden flex flex-col">
        {/* Заголовок */}
        <div className="flex shrink-0 items-center justify-between p-4 border-b border-base-200">
          <h2 className="text-xl font-bold">Редактировать книгу</h2>
          <button className="btn btn-ghost btn-sm btn-square" onClick={onClose}>
            <MdClose size={20} />
          </button>
        </div>

        {/* Табы */}
        <div className="flex shrink-0 border-b border-base-200 overflow-x-auto">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              className={`shrink-0 px-4 py-2 text-sm font-medium whitespace-nowrap ${
                activeTab === tab.id ? 'text-primary border-b-2 border-primary' : 'text-base-content/70'
              }`}
              onClick={() => { setActiveTab(tab.id); if (tab.id === 'sources' && book?.id) loadDetails(book.id); }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Контент */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* ── Основное ─────────────────────────────────────── */}
          {activeTab === 'main' && (
            <>
              {/* Библиотека */}
              <div className="flex flex-col gap-1.5">
                <label className="label">
                  <span className="text-sm font-medium">Библиотека *</span>
                </label>
                <select
                  className="select"
                  value={selectedLibraryId}
                  onChange={(e) => handleLibraryChange(Number(e.target.value))}
                >
                  {libraries.map((lib) => (
                    <option key={lib.id} value={lib.id}>
                      {lib.icon} {lib.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="label"><span className="text-sm font-medium">Название *</span></label>
                <input
                  type="text"
                  className="input"
                  value={formData.title ?? ''}
                  onChange={(e) => handleChange('title', e.target.value)}
                  placeholder="Название книги"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="label"><span className="text-sm font-medium">Автор</span></label>
                <input
                  type="text"
                  className="input"
                  value={formData.author ?? ''}
                  onChange={(e) => handleChange('author', e.target.value)}
                  placeholder="Автор книги"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="label">
                  <span className="text-sm font-medium">Серии</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => handleChange('seriesList', [...(formData.seriesList || []), { name: '', index: undefined, position: (formData.seriesList?.length ?? 0) }])}
                  >
                    + Добавить серию
                  </button>
                </label>
                <div className="space-y-2">
                  {(formData.seriesList || []).map((s, i) => (
                    <div key={i} className="grid grid-cols-[1fr_100px_auto] gap-2 items-center">
                      <input
                        type="text"
                        className="input input-sm"
                        value={s.name}
                        onChange={(e) => {
                          const list = [...(formData.seriesList || [])];
                          list[i] = { ...list[i], name: e.target.value };
                          handleChange('seriesList', list);
                        }}
                        placeholder="Название серии"
                      />
                      <input
                        type="number"
                        className="input input-sm"
                        value={s.index ?? ''}
                        onChange={(e) => {
                          const list = [...(formData.seriesList || [])];
                          list[i] = { ...list[i], index: e.target.value ? parseFloat(e.target.value) : undefined };
                          handleChange('seriesList', list);
                        }}
                        placeholder="№"
                        min="0"
                      />
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm text-error px-2"
                        onClick={() => {
                          const list = (formData.seriesList || []).filter((_, j) => j !== i);
                          handleChange('seriesList', list);
                        }}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                  {(!formData.seriesList || formData.seriesList.length === 0) && (
                    <p className="text-sm text-base-content/40 italic">Нет серий</p>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="label"><span className="text-sm font-medium">Язык</span></label>
                <select
                  className="select"
                  value={formData.language || 'ru'}
                  onChange={(e) => handleChange('language', e.target.value)}
                >
                  <option value="ru">Русский</option>
                  <option value="en">English</option>
                  <option value="uk">Українська</option>
                  <option value="be">Беларуская</option>
                  <option value="de">Deutsch</option>
                  <option value="fr">Français</option>
                  <option value="es">Español</option>
                  <option value="it">Italiano</option>
                  <option value="zh">中文</option>
                  <option value="ja">日本語</option>
                  <option value="ko">한국어</option>
                </select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="label"><span className="text-sm font-medium">Описание</span></label>
                <textarea
                  className="textarea h-32"
                  value={formData.description ?? ''}
                  onChange={(e) => handleChange('description', e.target.value)}
                  placeholder="Аннотация книги..."
                />
              </div>
            </>
          )}

          {/* ── Жанры ────────────────────────────────────────── */}
          {activeTab === 'genres' && (
            <div className="space-y-4">
              {formData.genres && formData.genres.length > 0 && (
                <div className="flex flex-wrap gap-2 p-3 bg-base-200 rounded-lg">
                  {formData.genres.map((genre) => (
                    <div key={genre} className="badge badge-primary gap-1 py-3">
                      {getGenreName(genre)}
                      <button onClick={() => handleGenreToggle(genre)} className="hover:text-error">×</button>
                    </div>
                  ))}
                </div>
              )}
              {genreGroups.length === 0 ? (
                <p className="text-sm text-base-content/40 italic py-4 text-center">Жанры не найдены</p>
              ) : (
                <div className="space-y-2">
                  {genreGroups.map((group) => {
                    const isExpanded = expandedGenres.has(group.group);
                    return (
                      <div key={group.group} className="border border-base-200 rounded-lg">
                        <button
                          className="flex items-center justify-between w-full p-3 text-left"
                          onClick={() => toggleGenreExpand(group.group)}
                        >
                          <span className="font-medium">{group.group}</span>
                          <span className="text-base-content/40 text-xs">{isExpanded ? '▲' : '▼'}</span>
                        </button>
                        {isExpanded && (
                          <div className="p-3 pt-0 grid grid-cols-2 md:grid-cols-3 gap-2">
                            {group.genres.map((genreId) => (
                              <label key={genreId} className="flex items-center gap-2 cursor-pointer text-sm">
                                <input
                                  type="checkbox"
                                  className="checkbox checkbox-xs"
                                  checked={formData.genres?.includes(genreId)}
                                  onChange={() => handleGenreToggle(genreId)}
                                />
                                <span>{getGenreName(genreId)}</span>
                              </label>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ── Категории ────────────────────────────────────── */}
          {activeTab === 'categories' && (
            <div className="space-y-3">
              {categories.length === 0 ? (
                <div className="text-center py-12 text-base-content/50">
                  <p className="text-4xl mb-2">📂</p>
                  <p>Нет категорий в библиотеке «{libraries.find((l) => l.id === selectedLibraryId)?.name}»</p>
                  <p className="text-xs mt-1">Создайте категории через API или раздел администрирования</p>
                </div>
              ) : (
                <>
                  {selectedCategoryIds.length > 0 && (
                    <div className="flex flex-wrap gap-2 p-3 bg-base-200 rounded-lg">
                      {selectedCategoryIds.map((id) => {
                        const cat = categories.find((c) => c.id === id);
                        return cat ? (
                          <div key={id} className="badge badge-primary gap-1 py-3">
                            {cat.name}
                            <button onClick={() => toggleCategoryId(id)} className="hover:text-error">×</button>
                          </div>
                        ) : null;
                      })}
                    </div>
                  )}
                  <div className="border border-base-200 rounded-lg p-3">
                    {renderCategoryTree(rootCategories)}
                  </div>
                </>
              )}
            </div>
          )}

          {/* ── Дополнительно ───────────────────────────────── */}
          {activeTab === 'advanced' && (
            <div className="space-y-4">
              <div className="flex flex-col gap-1.5">
                <label className="label"><span className="text-sm font-medium">Теги</span></label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    className="input flex-1"
                    value={newTag}
                    onChange={(e) => setNewTag(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleTagAdd())}
                    placeholder="Добавить тег..."
                  />
                  <button className="btn btn-primary" onClick={handleTagAdd}>+</button>
                </div>
                {formData.tags && formData.tags.length > 0 && (
                  <div className="flex flex-wrap gap-2 mt-2">
                    {formData.tags.map((tag) => (
                      <div key={tag} className="badge badge-ghost gap-1">
                        #{tag}
                        <button onClick={() => handleTagRemove(tag)} className="hover:text-error">×</button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label className="label"><span className="text-sm font-medium">Издатель</span></label>
                  <input
                    type="text"
                    className="input"
                    value={formData.publisher || ''}
                    onChange={(e) => handleChange('publisher', e.target.value)}
                    placeholder="Издательство"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="label"><span className="text-sm font-medium">Год публикации</span></label>
                  <input
                    type="number"
                    className="input"
                    value={formData.year || ''}
                    onChange={(e) => handleChange('year', e.target.value ? parseInt(e.target.value) : undefined)}
                  />
                </div>
              </div>

              {formData.subjects && formData.subjects.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <label className="label"><span className="text-sm font-medium">Subjects (оригинал)</span></label>
                  <div className="text-xs text-base-content/70">{formData.subjects.join(', ')}</div>
                </div>
              )}

              <div className="divider">Информация о файле</div>
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div><span className="text-base-content/70">Формат:</span> <span className="font-medium">{book.primaryFormat}</span></div>
                <div><span className="text-base-content/70">Размер:</span> <span className="font-medium">{book.totalFileSize ? (book.totalFileSize / 1024 / 1024).toFixed(2) + ' MB' : '—'}</span></div>
                <div><span className="text-base-content/70">Страниц:</span> <span className="font-medium">{book.pages || '—'}</span></div>
                <div><span className="text-base-content/70">ID:</span> <span className="font-medium font-mono text-xs">{book.id}</span></div>
              </div>
            </div>
          )}

          {/* ── Материалы ─────────────────────────────────────── */}
          {activeTab === 'materials' && book?.id != null && (
            <div>
              <p className="text-xs text-base-content/40 mb-3">
                Изменения сохраняются мгновенно, без кнопки «Сохранить».
              </p>
              <MaterialsManager bookId={book.id} sections={sections} />
            </div>
          )}

          {/* ── Источники ─────────────────────────────────────── */}
          {activeTab === 'sources' && (
            <div className="space-y-4">
              {detailsLoading && (
                <div className="flex justify-center py-8">
                  <span className="loading loading-spinner loading-md" />
                </div>
              )}
              {details && (
                <>
                  {/* Общая информация */}
                  <div>
                    <h3 className="text-sm font-semibold mb-2 text-base-content/70">Запись в БД</h3>
                    <div className="bg-base-200 rounded-lg p-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                      <DetailRow label="ID" value={book.id} mono />
                      <DetailRow label="Качество данных" value={details.raw?.data_quality != null ? `${details.raw.data_quality}%` : '—'} />
                      <DetailRow label="Создана" value={formatTs(details.raw?.created_at)} />
                      <DetailRow label="Обновлена" value={formatTs(details.raw?.updated_at)} />
                      <DetailRow label="Добавлена" value={formatTs(details.raw?.date_added)} />
                      <DetailRow label="Источник рейтинга" value={details.raw?.rating_origin || '—'} />
                      {details.raw?.rating_source_key && (
                        <DetailRow label="Ключ рейтинга" value={details.raw.rating_source_key} mono />
                      )}
                      {details.raw?.deleted_at && (
                        <DetailRow label="Удалена" value={formatTs(details.raw.deleted_at)} />
                      )}
                    </div>
                  </div>

                  {/* Файлы */}
                  {details.files?.length > 0 && (
                    <div>
                      <h3 className="text-sm font-semibold mb-2 text-base-content/70">
                        Файлы ({details.files.length})
                      </h3>
                      <div className="space-y-2">
                        {details.files.map((f: any) => (
                          <div key={f.id} className="bg-base-200 rounded-lg p-3 text-sm space-y-1">
                            <div className="flex items-center gap-2">
                              <span className={`badge badge-xs ${f.is_primary ? 'badge-primary' : 'badge-ghost'}`}>
                                {f.format?.toUpperCase()}
                              </span>
                              {f.is_primary === 1 && <span className="text-xs text-primary">основной</span>}
                              <span className="text-xs text-base-content/50">
                                {f.file_size ? formatFileSize(f.file_size) : '—'}
                              </span>
                              <span className="text-xs text-base-content/40 ml-auto">
                                Источник: {f.source_name || `#${f.source_id}`} ({f.source_type})
                              </span>
                            </div>
                            <CopyableField value={f.file_path} />
                            {f.md5 && <CopyableField label="MD5" value={f.md5} />}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Источники */}
                  {details.sources?.length > 0 && (
                    <div>
                      <h3 className="text-sm font-semibold mb-2 text-base-content/70">
                        Источники ({details.sources.length})
                      </h3>
                      <div className="space-y-2">
                        {details.sources.map((s: any) => (
                          <div key={s.id} className="bg-base-200 rounded-lg p-3 text-sm">
                            <div className="flex items-center gap-2 mb-1">
                              <span className="badge badge-xs badge-outline">{s.type}</span>
                              <span className="font-medium">{s.name}</span>
                              <span className={`badge badge-xs ${s.status === 'active' ? 'badge-success' : 'badge-warning'}`}>
                                {s.status}
                              </span>
                            </div>
                            <div className="text-xs text-base-content/50">
                              Книг: {s.total_books?.toLocaleString() || '—'}
                              {s.last_sync_at && <> · Синхр.: {formatTs(s.last_sync_at)}</>}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* INPX ссылки */}
                  {(details.inpxRecords?.length > 0 || details.inpx?.length > 0) && (
                    <div>
                      <h3 className="text-sm font-semibold mb-2 text-base-content/70">
                        INPX ({(details.inpxRecords?.length || details.inpx?.length) ?? 0})
                      </h3>
                      {(details.inpxRecords?.length ? details.inpxRecords : details.inpx).map((r: any, i: number) => (
                        <div key={i} className="bg-base-200 rounded-lg p-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                          <DetailRow label="Lib ID" value={r.lib_id} mono />
                          <DetailRow label="Папка" value={r.folder} mono />
                          <DetailRow label="Файл" value={r.filename} mono />
                          {r.inside_no != null && <DetailRow label="Inside #" value={r.inside_no} />}
                          {r.rate != null && <DetailRow label="Рейтинг" value={r.rate} />}
                        </div>
                      ))}
                    </div>
                  )}

                  {details.externalRatings?.length > 0 && (
                    <div>
                      <h3 className="text-sm font-semibold mb-2 text-base-content/70">
                        Дополнительные рейтинги ({details.externalRatings.length})
                      </h3>
                      {details.externalRatings.map((r: any, i: number) => (
                        <div key={i} className="bg-base-200 rounded-lg p-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                          <DetailRow label="Рейтинг" value={r.rating} />
                          <DetailRow label="Голосов" value={r.rating_count} />
                          <DetailRow label="Сумма" value={r.rating_sum} />
                          <DetailRow label="Файл" value={`${r.folder}/${r.filename}`} mono />
                        </div>
                      ))}
                    </div>
                  )}

                  {details.reviews?.length > 0 && (
                    <div>
                      <h3 className="text-sm font-semibold mb-2 text-base-content/70">
                        Отзывы ({details.reviews.length}{details.reviews.length === 100 ? '+' : ''})
                      </h3>
                      <div className="space-y-2">
                        {details.reviews.slice(0, 10).map((review: any) => (
                          <div key={review.id} className="bg-base-200 rounded-lg p-3 text-sm">
                            <div className="mb-1 text-xs text-base-content/50">
                              {review.reviewer || 'Аноним'}{review.reviewed_at ? ` · ${review.reviewed_at}` : ''}
                            </div>
                            <p className="whitespace-pre-wrap break-words">{review.review_text}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {details.compilations?.length > 0 && (
                    <div>
                      <h3 className="text-sm font-semibold mb-2 text-base-content/70">
                        Сборники ({details.compilations.length})
                      </h3>
                      {details.compilations.map((item: any) => (
                        <div key={item.id} className="bg-base-200 rounded-lg p-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                          <DetailRow label="Роль" value={item.relationship === 'output' ? 'Сборник' : 'Элемент'} />
                          <DetailRow label="Файл" value={`${item.folder}/${item.filename}`} mono />
                        </div>
                      ))}
                    </div>
                  )}

                  {(details.authorProfiles?.length > 0 || details.authorAssets?.length > 0) && (
                    <div>
                      <h3 className="text-sm font-semibold mb-2 text-base-content/70">Дополнительные данные авторов</h3>
                      <div className="bg-base-200 rounded-lg p-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                        <DetailRow label="Профилей" value={details.authorProfiles?.length || 0} />
                        <DetailRow label="Изображений" value={details.authorAssets?.length || 0} />
                        {details.authorProfiles?.[0]?.author_name && (
                          <DetailRow label="Автор" value={details.authorProfiles[0].author_name} />
                        )}
                      </div>
                    </div>
                  )}

                  {/* Flib ссылки */}
                  {details.flib?.length > 0 && (
                    <div>
                      <h3 className="text-sm font-semibold mb-2 text-base-content/70">Flibusta</h3>
                      {details.flib.map((r: any, i: number) => (
                        <div key={i} className="bg-base-200 rounded-lg p-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                          <DetailRow label="Flib ID" value={r.flib_id} mono />
                          {r.avg_rate != null && <DetailRow label="Ср. рейтинг" value={r.avg_rate.toFixed(2)} />}
                          {r.rate_count != null && <DetailRow label="Голосов" value={r.rate_count} />}
                          <DetailRow label="Аннотация" value={r.has_annotation ? 'Да' : 'Нет'} />
                        </div>
                      ))}
                    </div>
                  )}

                  {/* LibGen ссылки */}
                  {details.libgen?.length > 0 && (
                    <div>
                      <h3 className="text-sm font-semibold mb-2 text-base-content/70">LibGen</h3>
                      {details.libgen.map((r: any, i: number) => (
                        <div key={i} className="bg-base-200 rounded-lg p-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                          <DetailRow label="LibGen ID" value={r.libgen_id} mono />
                          {r.libgen_md5 && <CopyableField label="MD5" value={r.libgen_md5} />}
                          {r.topic_id != null && <DetailRow label="Topic" value={r.topic_id} />}
                          {r.dpi != null && <DetailRow label="DPI" value={r.dpi} />}
                          <DetailRow label="Цветной" value={r.color ? 'Да' : 'Нет'} />
                          <DetailRow label="Поиск по тексту" value={r.searchable ? 'Да' : 'Нет'} />
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Catalog ссылки */}
                  {details.catalog?.length > 0 && (
                    <div>
                      <h3 className="text-sm font-semibold mb-2 text-base-content/70">Catalog DB</h3>
                      {details.catalog.map((r: any, i: number) => (
                        <div key={i} className="bg-base-200 rounded-lg p-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                          <DetailRow label="Catalog ID" value={r.catalog_id} mono />
                          {r.match_score != null && <DetailRow label="Match score" value={r.match_score.toFixed(3)} />}
                          {r.match_method && <DetailRow label="Match method" value={r.match_method} />}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Нет источников */}
                  {!details.files?.length && !details.sources?.length && !details.inpx?.length &&
                   !details.flib?.length && !details.libgen?.length && !details.catalog?.length && (
                    <div className="text-center py-8 text-base-content/40">
                      Нет данных об источниках
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* Футер */}
        <div className="flex shrink-0 justify-end gap-2 p-4 border-t border-base-200">
          <button className="btn btn-ghost" onClick={onClose}>
            <MdCancel className="mr-2" /> Отмена
          </button>
          <button className="btn btn-primary" onClick={handleSave} disabled={loading}>
            {loading ? <span className="loading loading-spinner" /> : <MdSave className="mr-2" />}
            Сохранить
          </button>
        </div>
      </div>
    </div>
  );
}
