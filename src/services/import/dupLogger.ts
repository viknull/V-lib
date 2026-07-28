import { writeFileSync } from 'fs';
import type { ImportedBook } from '../importers/types';
import type { DupMatch } from './fastDedup';
import type { StrongDuplicateReason } from './dedupPolicy';

const REASON_LABELS: Record<StrongDuplicateReason, string> = {
  physical_file_identity: 'Один физический файл в локальном хранилище',
  periodical_issue: 'Одинаковый выпуск периодики',
  inpx_lib_id: 'Одинаковый LibId в INPX',
  filesystem_work_key: 'Одинаковая папка и имя файла без расширения',
  md5: 'Совпадение MD5 хеша файла',
  isbn: 'Совпадение ISBN',
  flib_id: 'Совпадение Flib ID',
  libgen_id: 'Совпадение LibGen ID',
  title_author: 'Совпадение названия и автора',
};

export class DupLogger {
  private count = 0;
  private finished = false;
  private readonly counts = new Map<StrongDuplicateReason, number>();
  private readonly samples: string[] = [];
  private routineInpxSamples = 0;

  private readonly sampleLimit: number;
  private readonly inpxSampleLimit: number;

  constructor(private readonly logPath: string) {
    this.sampleLimit = parseLimit(process.env.BOOKLIB_DUP_LOG_SAMPLES, 1000);
    this.inpxSampleLimit = parseLimit(process.env.BOOKLIB_DUP_LOG_INPX_SAMPLES, 25);
  }

  log(newBook: ImportedBook, match: DupMatch): void {
    this.count++;
    this.counts.set(match.reason, (this.counts.get(match.reason) ?? 0) + 1);

    // Exact INPX identities are routine during a record-hash backfill. Keep a
    // small diagnostic sample instead of producing a 100+ MB line-per-book log.
    if (match.reason === 'inpx_lib_id') {
      if (this.routineInpxSamples >= this.inpxSampleLimit) return;
      this.routineInpxSamples++;
    } else if (this.samples.length >= this.sampleLimit) {
      return;
    }

    const newName = `${newBook.authors?.[0] || '?'} — ${newBook.title}`;
    const oldName = match.title;
    const reason = REASON_LABELS[match.reason] || match.reason;

    let extra = '';
    if (match.reason === 'inpx_lib_id') {
      const meta = newBook.sourceMetadata;
      extra = ` [libId=${meta?.libId}, folder=${meta?.folder}, format=${newBook.format}]`;
    } else if (match.reason === 'filesystem_work_key') {
      const meta = newBook.sourceMetadata;
      extra = ` [workKey=${meta?.filesystemWorkKey}, format=${newBook.format}]`;
    } else if (match.reason === 'physical_file_identity') {
      const physical = newBook.sourceMetadata?.physicalFileIdentity;
      extra = ` [storage=${physical?.storageKey}, path=${physical?.relativePathKey}]`;
    } else if (match.reason === 'periodical_issue') {
      const periodical = newBook.sourceMetadata?.periodicalDetection;
      extra = ` [${periodical?.periodicalCode}/${periodical?.editionKey || 'default'}/${periodical?.issueKey}]`;
    } else if (match.reason === 'md5') {
      extra = ` [md5=${newBook.md5}]`;
    } else if (match.reason === 'isbn') {
      extra = ` [isbn=${newBook.isbn}]`;
    }

    this.samples.push(`${newName}  <-->  ${oldName}  |  ${reason}${extra}`);
  }

  finish(): number {
    if (this.finished) return this.count;
    this.finished = true;
    if (this.count === 0) return 0;

    const summary = [...this.counts.entries()]
      .sort((left, right) => right[1] - left[1])
      .map(([reason, count]) => `#   ${REASON_LABELS[reason]}: ${count.toLocaleString('ru')}`);
    const body = [
      '# Лог дубликатов импорта',
      `# ${new Date().toLocaleString('ru')}`,
      '#',
      `# Итого дубликатов: ${this.count.toLocaleString('ru')}`,
      ...summary,
      `# Подробных примеров: ${this.samples.length.toLocaleString('ru')}`,
      '#',
      '# Формат: НОВЫЙ_ФАЙЛ  <-->  СУЩЕСТВУЮЩИЙ (причина)',
      '#' + '─'.repeat(99),
      '',
      ...this.samples,
      '',
    ].join('\n');
    try {
      writeFileSync(this.logPath, body, 'utf-8');
    } catch (error) {
      console.warn(`[DupLogger] failed to write ${this.logPath}:`, error);
    }
    return this.count;
  }
}

function parseLimit(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : fallback;
}
