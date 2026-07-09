'use client';

import { MdClear, MdFilterList } from 'react-icons/md';
import type { OfflineCatalogFacets, OfflineCatalogFilters, OfflineProgressFilter } from '@/offline/offlineCatalog';

interface OfflineFilterPanelProps {
  filters: OfflineCatalogFilters;
  facets: OfflineCatalogFacets;
  active: boolean;
  onChange: (filters: OfflineCatalogFilters) => void;
  onReset: () => void;
}

const progressOptions: { value: OfflineProgressFilter; label: string }[] = [
  { value: 'all', label: 'Любой прогресс' },
  { value: 'started', label: 'Начато' },
  { value: 'not_started', label: 'Не начато' },
  { value: 'completed', label: 'Завершено' },
];

function FilterSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <label className="form-control min-w-[180px] flex-1">
      <span className="label py-1">
        <span className="label-text text-xs text-base-content/60">{label}</span>
      </span>
      <select className="select select-bordered select-sm" value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
    </label>
  );
}

export default function OfflineFilterPanel({
  filters,
  facets,
  active,
  onChange,
  onReset,
}: OfflineFilterPanelProps) {
  const update = (patch: Partial<OfflineCatalogFilters>) => onChange({ ...filters, ...patch });

  return (
    <section className="mb-4 rounded-box border border-base-200 bg-base-100 p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 font-semibold">
          <MdFilterList size={20} className="text-primary" />
          Фильтры офлайн-каталога
        </div>
        <button className="btn btn-ghost btn-xs gap-1" disabled={!active} onClick={onReset}>
          <MdClear size={16} />
          Сбросить
        </button>
      </div>

      <div className="flex flex-wrap gap-3">
        <FilterSelect
          label="Формат"
          value={filters.format}
          options={[
            { value: 'all', label: 'Все форматы' },
            ...facets.formats.map((format) => ({ value: format, label: format })),
          ]}
          onChange={(format) => update({ format })}
        />
        <FilterSelect
          label="Жанр"
          value={filters.genre}
          options={[
            { value: 'all', label: 'Все жанры' },
            ...facets.genres.map((genre) => ({ value: genre, label: genre })),
          ]}
          onChange={(genre) => update({ genre })}
        />
        <FilterSelect
          label="Автор"
          value={filters.author}
          options={[
            { value: 'all', label: 'Все авторы' },
            ...facets.authors.map((author) => ({ value: author, label: author })),
          ]}
          onChange={(author) => update({ author })}
        />
        <FilterSelect
          label="Язык"
          value={filters.language}
          options={[
            { value: 'all', label: 'Все языки' },
            ...facets.languages.map((language) => ({ value: language, label: language })),
          ]}
          onChange={(language) => update({ language })}
        />
        <FilterSelect
          label="Прогресс"
          value={filters.progress}
          options={progressOptions}
          onChange={(progress) => update({ progress: progress as OfflineProgressFilter })}
        />
      </div>
    </section>
  );
}
