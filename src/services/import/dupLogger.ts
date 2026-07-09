import { createWriteStream } from 'fs';
import type { ImportedBook } from '../importers/types';
import type { DupMatch } from './fastDedup';

const REASON_LABELS: Record<string, string> = {
  inpx_lib_id: 'Одинаковый LibId в INPX',
  md5: 'Совпадение MD5 хеша файла',
  isbn: 'Совпадение ISBN',
  flib_id: 'Совпадение Flib ID',
  libgen_id: 'Совпадение LibGen ID',
  cover_md5: 'Совпадение MD5 обложки',
  filename: 'Совпадение имени файла',
  title_author: 'Совпадение названия и автора',
  title_year: 'Совпадение названия и года',
};

export class DupLogger {
  private stream: ReturnType<typeof createWriteStream>;
  private count = 0;

  constructor(logPath: string) {
    this.stream = createWriteStream(logPath, { encoding: 'utf-8' });
    this.stream.write('# Лог дубликатов импорта\n');
    this.stream.write(`# ${new Date().toLocaleString('ru')}\n`);
    this.stream.write('#\n');
    this.stream.write('# Формат: НОВЫЙ_ФАЙЛ  <-->  СУЩЕСТВУЮЩИЙ (причина)\n');
    this.stream.write('#' + '─'.repeat(99) + '\n\n');
  }

  log(newBook: ImportedBook, match: DupMatch): void {
    this.count++;
    const newName = `${newBook.authors?.[0] || '?'} — ${newBook.title}`;
    const oldName = match.title;
    const reason = REASON_LABELS[match.reason] || match.reason;

    let extra = '';
    if (match.reason === 'inpx_lib_id') {
      const meta = newBook.sourceMetadata;
      extra = ` [libId=${meta?.libId}, folder=${meta?.folder}, format=${newBook.format}]`;
    } else if (match.reason === 'md5') {
      extra = ` [md5=${newBook.md5}]`;
    } else if (match.reason === 'isbn') {
      extra = ` [isbn=${newBook.isbn}]`;
    } else if (match.reason === 'cover_md5') {
      extra = ` [coverMd5=${newBook.sourceMetadata?.coverMd5}]`;
    }

    this.stream.write(
      `${newName}  <-->  ${oldName}  |  ${reason}${extra}\n`
    );
  }

  finish(): number {
    this.stream.write(`\n# Итого дубликатов: ${this.count}\n`);
    this.stream.end();
    return this.count;
  }
}
