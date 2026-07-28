import type { ImportedBook } from '@/services/importers/types';
import {
  BUILTIN_PERIODICALS,
  normalizePeriodicalAlias,
  type PeriodicalDefinition,
  type PeriodicalTopic,
} from './periodicalDefinitions';

/** No automatic library move or identity merge below this confidence. */
export const PERIODICAL_AUTO_CLASSIFICATION_CONFIDENCE = 90;
export const PERIODICAL_PARSER_VERSION = 'test14-v1';

export interface PeriodicalDetection {
  periodicalCode: string;
  periodicalName: string;
  topic: PeriodicalTopic;
  editionKey: string;
  issueKey: string;
  issueYear: number;
  issueNumber: number | null;
  issueLabel: string | null;
  confidence: number;
  evidence: string[];
  parserVersion: string;
}

interface TextEvidence {
  value: string;
  source: 'title' | 'filename' | 'series' | 'path';
}

interface ParsedIssue {
  year: number;
  number: number | null;
  label: string | null;
  score: number;
  reason: string;
}

const MONTH_TOKEN = '(?:январ[ьяе]?|феврал[ьяе]?|март[ае]?|апрел[ьяе]?|ма[йя]|июн[ьяе]?|июл[ьяе]?|август[ае]?|сентябр[ьяе]?|октябр[ьяе]?|ноябр[ьяе]?|декабр[ьяе]?|yanvar|fevral|mart|aprel|may|iyun|iyul|avgust|sentyabr|oktyabr|noyabr|dekabr|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

function normalizedText(value: string): string {
  return normalizePeriodicalAlias(value)
    .replace(/\bномер\b/g, ' no ')
    .replace(/\bвыпуск\b/g, ' no ')
    .replace(/\b(?:no|n)(?=\d)/g, 'no ')
    .replace(/№/g, ' no ')
    .replace(/\s+/g, ' ')
    .trim();
}

function filenameFromPath(value: string): string {
  const pathPart = value.replace(/^[a-z_]+:\/\/\d+\//i, '');
  const tail = pathPart.split(/[\\/]/).pop() || pathPart;
  return tail.replace(/\.(?:fb2|fbz|epub|pdf|djvu|mobi|azw3?|cbz|txt|docx?|rtf|html?)$/i, '');
}

function collectEvidence(book: ImportedBook): TextEvidence[] {
  const values: TextEvidence[] = [];
  const add = (value: unknown, source: TextEvidence['source']) => {
    if (typeof value !== 'string' || !value.trim()) return;
    const normalized = normalizedText(value);
    if (normalized && !values.some(item => item.value === normalized && item.source === source)) {
      values.push({ value: normalized, source });
    }
  };
  add(book.title, 'title');
  add(book.sourceMetadata?.originalFilename, 'filename');
  add(filenameFromPath(book.filePath), 'filename');
  add(book.series, 'series');
  add(book.sourceMetadata?.folderPath, 'path');
  return values;
}

function aliasAtBoundary(text: string, alias: string): boolean {
  if (text === alias || text.startsWith(`${alias} `) || text.startsWith(`журнал ${alias} `)) return true;
  // Compact file names such as chip102017 are valid only when the complete
  // suffix is a plausible annual issue + year, never for a normal word match.
  if (text.startsWith(alias) && /^ ?(?:0?[1-9]|1[0-2])(?:19\d{2}|20\d{2})$/.test(text.slice(alias.length))) return true;
  // A few source names lead with a calendar date: "2017 11 01 Computer Arts UK".
  return /^\d{4}(?: \d{1,2}){1,2} /.test(text) && text.includes(` ${alias}`);
}

function parseYear(value: string | undefined): number | null {
  const year = Number(value);
  const nextYear = new Date().getFullYear() + 1;
  return Number.isInteger(year) && year >= 1900 && year <= nextYear ? year : null;
}

function parseIssue(text: string, alias: string): ParsedIssue | null {
  const aliasAt = text.indexOf(alias);
  const after = aliasAt >= 0 ? text.slice(aliasAt + alias.length).trim() : text;
  const compactAlias = alias.replace(/ /g, '');

  // E.g. chip102017, игромания 102017. Restrict to one/two digit annual issue
  // numbers so a book title or an ISBN-like number cannot qualify accidentally.
  const compact = new RegExp(`^${escapeRegExp(compactAlias)} ?(0?[1-9]|1[0-2])(19\\d{2}|20\\d{2})$`).exec(text);
  if (compact) {
    const year = parseYear(compact[2]);
    if (year) return { year, number: Number(compact[1]), label: null, score: 96, reason: 'compact-year-issue' };
  }

  // Linux User & Developer 2017-05-04 178 — date plus continuous issue no.
  const datedContinuous = /\b(19\d{2}|20\d{2}) (\d{1,2}) (\d{1,2}) (\d{1,4})\b/.exec(after);
  if (datedContinuous) {
    const year = parseYear(datedContinuous[1]);
    if (year) return { year, number: Number(datedContinuous[4]), label: null, score: 96, reason: 'dated-continuous-issue' };
  }

  // The most common forms: "2018 03", "no3 март 2018", "7 июль 2017".
  const yearFirst = /\b(19\d{2}|20\d{2}) (?:no )?(\d{1,4})(?:\s+(\d{1,3}))?\b/.exec(after);
  if (yearFirst) {
    const year = parseYear(yearFirst[1]);
    if (year) {
      // Some source file names carry two counters, for example volume 05 and
      // issue 10.  Preserve the second value in the identity so 05-10 cannot
      // be merged with 05-11. Repeated forms such as "01(01)" stay one issue.
      const label = yearFirst[3] && Number(yearFirst[3]) !== Number(yearFirst[2])
        ? `${Number(yearFirst[3])}`
        : null;
      return { year, number: Number(yearFirst[2]), label, score: 96, reason: 'year-issue' };
    }
  }

  const issueFirst = new RegExp(
    `\\b(?:no )?(\\d{1,4})(?:\\s+(\\d{1,4}))?\\s*${MONTH_TOKEN}(?:\\s+${MONTH_TOKEN})?\\s+(19\\d{2}|20\\d{2})\\b`,
    'i',
  ).exec(after);
  if (issueFirst) {
    const year = parseYear(issueFirst[3]);
    if (year) return { year, number: Number(issueFirst[1]), label: issueFirst[2] || null, score: 96, reason: 'issue-month-year' };
  }

  // A known publication with a full calendar date is useful for grouping but
  // deliberately remains below 90 when no issue number can be recovered.
  const dateOnly = /\b(19\d{2}|20\d{2}) (\d{1,2}) (\d{1,2})\b/.exec(after);
  if (dateOnly) {
    const year = parseYear(dateOnly[1]);
    if (year) return { year, number: null, label: `${dateOnly[2].padStart(2, '0')}-${dateOnly[3].padStart(2, '0')}`, score: 86, reason: 'date-only' };
  }
  return null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function issueKey(parsed: ParsedIssue): string {
  return [
    String(parsed.year),
    parsed.number == null ? 'date' : `n${String(parsed.number).padStart(4, '0')}`,
    parsed.label ? `label-${parsed.label}` : '',
  ].filter(Boolean).join(':');
}

function definitionAliases(definition: PeriodicalDefinition): Array<{ alias: string; editionKey: string }> {
  return definition.aliases.map(alias => ({
    alias: normalizedText(alias.value),
    editionKey: alias.editionKey ?? '',
  }));
}

/**
 * Detect a known magazine issue.  A bare magazine title is intentionally not
 * returned: it has too many false positives in regular book collections.
 */
export function detectPeriodical(book: ImportedBook): PeriodicalDetection | null {
  const evidence = collectEvidence(book);
  let best: PeriodicalDetection | null = null;
  let bestAliasLength = 0;

  for (const definition of BUILTIN_PERIODICALS) {
    for (const aliasDef of definitionAliases(definition)) {
      for (const item of evidence) {
        if (!aliasAtBoundary(item.value, aliasDef.alias)) continue;
        const parsed = parseIssue(item.value, aliasDef.alias);
        if (!parsed) continue;
        const detection: PeriodicalDetection = {
          periodicalCode: definition.code,
          periodicalName: definition.name,
          topic: definition.topic,
          editionKey: aliasDef.editionKey,
          issueKey: issueKey(parsed),
          issueYear: parsed.year,
          issueNumber: parsed.number,
          issueLabel: parsed.label,
          confidence: parsed.score,
          evidence: [`${item.source}:${item.value}`, `pattern:${parsed.reason}`],
          parserVersion: PERIODICAL_PARSER_VERSION,
        };
        if (!best || detection.confidence > best.confidence ||
          (detection.confidence === best.confidence && (
            aliasDef.alias.length > bestAliasLength ||
            (aliasDef.alias.length === bestAliasLength && detection.issueNumber != null && best.issueNumber == null)
          ))) {
          best = detection;
          bestAliasLength = aliasDef.alias.length;
        }
      }
    }
  }
  return best;
}

export function ensurePeriodicalDetection(book: ImportedBook): PeriodicalDetection | null {
  const current = book.sourceMetadata?.periodicalDetection as PeriodicalDetection | undefined;
  if (current?.parserVersion === PERIODICAL_PARSER_VERSION) return current;
  const detection = detectPeriodical(book);
  if (detection) {
    book.sourceMetadata = { ...(book.sourceMetadata || {}), periodicalDetection: detection };
  }
  return detection;
}

export function getPeriodicalDetection(book: ImportedBook): PeriodicalDetection | null {
  const detection = book.sourceMetadata?.periodicalDetection as PeriodicalDetection | undefined;
  return detection && detection.parserVersion === PERIODICAL_PARSER_VERSION ? detection : null;
}

export function isAutomaticPeriodical(detection: PeriodicalDetection | null | undefined): detection is PeriodicalDetection {
  return Boolean(detection && detection.confidence >= PERIODICAL_AUTO_CLASSIFICATION_CONFIDENCE);
}

export function periodicalIdentityKey(detection: PeriodicalDetection | null | undefined): string | null {
  if (!isAutomaticPeriodical(detection)) return null;
  return `${detection.periodicalCode}\0${detection.editionKey}\0${detection.issueKey}`;
}

/** The reader-facing collection for all issues of one magazine/edition. */
export function periodicalSeriesName(detection: PeriodicalDetection): string {
  return detection.editionKey === 'special'
    ? `${detection.periodicalName} — спецвыпуски`
    : detection.periodicalName;
}

/** Issue number is useful on cards; the publication year remains in the title. */
export function periodicalSeriesIndex(detection: PeriodicalDetection): number | null {
  return detection.issueNumber;
}
