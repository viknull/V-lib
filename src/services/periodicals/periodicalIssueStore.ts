import type { PeriodicalDetection } from './periodicalDetector';
import { isAutomaticPeriodical } from './periodicalDetector';

/**
 * Persists an already parsed issue. Parsing remains pure and cheap; this class
 * is deliberately the only import-side writer for periodical tables.
 */
export class PeriodicalIssueStore {
  private readonly findPeriodical: any;
  private readonly upsertIssue: any;
  private readonly upsertBookIssue: any;

  constructor(db: any) {
    this.findPeriodical = db.prepare(`SELECT id FROM periodicals WHERE code = ? AND is_active = 1`);
    this.upsertIssue = db.prepare(`
      INSERT INTO periodical_issues (
        periodical_id, edition_key, issue_key, issue_year, issue_number, issue_label, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, unixepoch(), unixepoch())
      ON CONFLICT(periodical_id, edition_key, issue_key) DO UPDATE SET
        issue_year = excluded.issue_year,
        issue_number = COALESCE(excluded.issue_number, periodical_issues.issue_number),
        issue_label = COALESCE(excluded.issue_label, periodical_issues.issue_label),
        updated_at = unixepoch()
      RETURNING id
    `);
    this.upsertBookIssue = db.prepare(`
      INSERT INTO book_periodical_issues (
        book_id, issue_id, confidence, status, detection_source, evidence_json, parser_version, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'import', ?, ?, unixepoch(), unixepoch())
      ON CONFLICT(book_id, issue_id) DO UPDATE SET
        confidence = MAX(book_periodical_issues.confidence, excluded.confidence),
        status = CASE
          WHEN book_periodical_issues.status = 'confirmed' THEN 'confirmed'
          WHEN book_periodical_issues.status = 'ignored' THEN 'ignored'
          WHEN excluded.status = 'auto' THEN 'auto'
          ELSE book_periodical_issues.status
        END,
        evidence_json = excluded.evidence_json,
        parser_version = excluded.parser_version,
        updated_at = unixepoch()
    `);
  }

  record(bookId: number, detection: PeriodicalDetection | null | undefined): void {
    if (!detection || detection.confidence < 70) return;
    const periodical = this.findPeriodical.get(detection.periodicalCode) as { id: number } | undefined;
    if (!periodical) return;
    const issue = this.upsertIssue.get(
      periodical.id,
      detection.editionKey,
      detection.issueKey,
      detection.issueYear,
      detection.issueNumber,
      detection.issueLabel,
    ) as { id: number } | undefined;
    if (!issue) return;
    this.upsertBookIssue.run(
      bookId,
      issue.id,
      detection.confidence,
      isAutomaticPeriodical(detection) ? 'auto' : 'review',
      JSON.stringify(detection.evidence),
      detection.parserVersion,
    );
  }
}
