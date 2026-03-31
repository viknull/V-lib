'use client';

import { useState } from 'react';
import { Book, BookSection } from '@/types';

interface ReadingProgressData {
  cfi?: string;         // alias used in ProgressTracker
  locationCfi?: string; // field name from the API
  sectionId?: number;
  sectionIndex?: number;
  sectionHref?: string;
  fraction?: number;
  scrollPosition?: number;
  isCompleted?: boolean;
  startedAt?: string;
  lastReadAt?: string;
}

interface DebugPanelProps {
  book: Book;
  fraction: number;
  locationCfi: string;
  currentSectionIndex: number;
  sections: BookSection[];
  totalSections: number;
  savedProgress: ReadingProgressData | null;
}

export default function DebugPanel({
  book,
  fraction,
  locationCfi,
  currentSectionIndex,
  sections,
  totalSections,
  savedProgress,
}: DebugPanelProps) {
  const [open, setOpen] = useState(false);

  if (process.env.NODE_ENV !== 'development') return null;

  const currentSection = sections[currentSectionIndex];
  const savedSection = savedProgress?.sectionIndex !== undefined
    ? sections[savedProgress.sectionIndex]
    : null;

  return (
    <>
      <button
        className="btn btn-ghost btn-square"
        onClick={() => setOpen(true)}
        title="Debug info"
      >
        🐛
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50"
          onClick={(e) => { if (e.target === e.currentTarget) setOpen(false); }}
        >
          <div className="bg-base-100 rounded-xl shadow-2xl w-[560px] max-h-[85vh] overflow-y-auto flex flex-col">
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-base-300">
              <span className="font-bold text-base flex items-center gap-2">
                🐛 Debug Info
              </span>
              <button className="btn btn-ghost btn-sm btn-square" onClick={() => setOpen(false)}>✕</button>
            </div>

            <div className="p-5 flex flex-col gap-5 text-sm">

              {/* Book Info */}
              <Section title="📚 Книга">
                <Row label="ID" value={book.id} />
                <Row label="ID" value={book.id} mono />
                <Row label="Format" value={book.primaryFormat} />
                <Row label="Title" value={book.title} />
                <Row label="Author" value={book.author || '—'} />
                <Row label="Language" value={book.language || '—'} />
                <Row label="Publisher" value={book.publisher || '—'} />
                <Row label="Year" value={book.year || '—'} />
                <Row label="File size" value={book.totalFileSize ? `${(book.totalFileSize / 1024).toFixed(1)} KB` : '—'} />
                <Row label="Page count" value={book.pages ?? '—'} />
                <Row label="File path" value={book.primaryFilePath} mono small />
                {book.coverPath && <Row label="Cover" value={book.coverPath} mono small />}
                {book.dateAdded && (
                  <Row label="Date added" value={new Date(book.dateAdded).toLocaleString()} />
                )}
              </Section>

              {/* Current Position */}
              <Section title="📍 Текущая позиция">
                <Row label="Section index" value={`${currentSectionIndex} / ${totalSections - 1}`} />
                <Row label="Section title" value={currentSection?.title || '—'} />
                <Row label="Section href" value={currentSection?.href || '—'} mono small />
                <Row label="Fraction" value={`${(fraction * 100).toFixed(2)}%`} />
                <Row label="CFI" value={locationCfi || '—'} mono small />
              </Section>

              {/* Saved Progress */}
              <Section title="💾 Сохранённая позиция">
                {savedProgress ? (
                  <>
                    <Row label="Section index" value={savedProgress.sectionIndex ?? '—'} />
                    <Row label="Section title" value={savedSection?.title || '—'} />
                    <Row label="Fraction" value={savedProgress.fraction !== undefined ? `${(savedProgress.fraction * 100).toFixed(2)}%` : '—'} />
                    <Row label="CFI" value={savedProgress.locationCfi || savedProgress.cfi || '—'} mono small />
                    <Row label="Completed" value={savedProgress.isCompleted ? 'Да' : 'Нет'} />
                    {savedProgress.startedAt && <Row label="Started" value={new Date(savedProgress.startedAt).toLocaleString()} />}
                    {savedProgress.lastReadAt && <Row label="Last read" value={new Date(savedProgress.lastReadAt).toLocaleString()} />}
                  </>
                ) : (
                  <p className="text-base-content/50 italic">Прогресс не сохранён</p>
                )}
              </Section>

              {/* TOC / Sections */}
              <Section title={`📑 Оглавление (${sections.length} / total ${totalSections})`}>
                {sections.length === 0 ? (
                  <p className="text-base-content/50 italic">Разделы не загружены</p>
                ) : (
                  <div className="max-h-48 overflow-y-auto rounded border border-base-300">
                    <table className="table table-xs w-full">
                      <thead className="sticky top-0 bg-base-200">
                        <tr>
                          <th className="w-10">#</th>
                          <th>Title</th>
                          <th className="w-8">Lvl</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sections.map((s) => (
                          <tr
                            key={s.index}
                            className={s.index === currentSectionIndex ? 'bg-primary/10 font-semibold' : ''}
                          >
                            <td className="font-mono text-xs">{s.index}</td>
                            <td
                              className="truncate max-w-[260px]"
                              style={{ paddingLeft: `${(s.level ?? 0) * 12 + 4}px` }}
                              title={s.title}
                            >
                              {s.index === currentSectionIndex && '▶ '}
                              {s.title}
                            </td>
                            <td className="text-base-content/50">{s.level ?? 0}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Section>

            </div>
          </div>
        </div>
      )}
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="font-semibold text-base-content/70 mb-2 text-xs uppercase tracking-wide">{title}</p>
      <div className="bg-base-200 rounded-lg px-4 py-3 flex flex-col gap-1.5">
        {children}
      </div>
    </div>
  );
}

function Row({
  label,
  value,
  mono = false,
  small = false,
}: {
  label: string;
  value: React.ReactNode;
  mono?: boolean;
  small?: boolean;
}) {
  return (
    <div className="flex gap-2 items-start">
      <span className="text-base-content/50 min-w-[110px] flex-shrink-0">{label}:</span>
      <span
        className={[
          'break-all',
          mono ? 'font-mono' : '',
          small ? 'text-xs' : '',
        ].join(' ')}
      >
        {value ?? '—'}
      </span>
    </div>
  );
}
