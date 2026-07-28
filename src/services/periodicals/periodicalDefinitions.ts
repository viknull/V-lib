/**
 * Curated periodical templates.  The aliases are deliberately narrow: a name
 * is not enough to classify an ordinary book.  The detector additionally
 * requires an issue/date signature before it may reach the automatic threshold.
 *
 * The initial set is based on the repeated title/file-name clusters in test14.
 * Migrations mirror it into the database registry, which preserves the
 * canonical identity and parsed provenance for every matching card.
 */

export type PeriodicalTopic =
  | 'science-edu'
  | 'computers'
  | 'electronics'
  | 'engineering'
  | 'popular-science'
  | 'other';

export interface PeriodicalAliasDefinition {
  value: string;
  /** A distinct regional/special edition must not share an issue identity. */
  editionKey?: string;
}

export interface PeriodicalDefinition {
  code: string;
  name: string;
  topic: PeriodicalTopic;
  aliases: PeriodicalAliasDefinition[];
}

export const BUILTIN_PERIODICALS: readonly PeriodicalDefinition[] = [
  {
    code: 'kvant', name: 'Квант', topic: 'science-edu',
    aliases: [{ value: 'Квант' }, { value: 'Журнал Квант' }],
  },
  {
    code: 'xakep', name: 'Хакер', topic: 'computers',
    aliases: [{ value: 'Хакер' }, { value: 'Xakep' }, { value: '][akep' }],
  },
  {
    code: 'xakep', name: 'Хакер', topic: 'computers',
    aliases: [{ value: 'Хакер Спец', editionKey: 'special' }],
  },
  {
    code: 'chip', name: 'CHIP', topic: 'computers',
    aliases: [{ value: 'CHIP' }],
  },
  {
    code: 'linux-format', name: 'Linux Format', topic: 'computers',
    aliases: [{ value: 'Linux Format' }],
  },
  {
    code: 'upgrade', name: 'UPgrade', topic: 'computers',
    aliases: [{ value: 'UPgrade' }],
  },
  {
    code: 'igromania', name: 'Игромания', topic: 'other',
    aliases: [{ value: 'Игромания' }],
  },
  {
    code: 'it-expert', name: 'IT Expert', topic: 'computers',
    aliases: [{ value: 'IT Expert' }],
  },
  {
    code: 'my-friend-computer', name: 'Мой друг компьютер', topic: 'computers',
    aliases: [{ value: 'Мой друг компьютер' }],
  },
  {
    code: 'linux-user-developer', name: 'Linux User & Developer', topic: 'computers',
    aliases: [
      { value: 'Linux User & Developer' },
      { value: 'Linux User amp amp Developer' },
    ],
  },
  {
    code: 'open-source-for-you', name: 'Open Source For You', topic: 'computers',
    aliases: [{ value: 'Open Source For You' }],
  },
  {
    code: 'photoshop-user', name: 'Photoshop User', topic: 'computers',
    aliases: [{ value: 'Photoshop User' }],
  },
  {
    code: 'practical-photoshop', name: 'Practical Photoshop', topic: 'computers',
    aliases: [{ value: 'Practical Photoshop' }],
  },
  {
    code: 'computer-arts', name: 'Computer Arts', topic: 'computers',
    aliases: [{ value: 'Computer Arts' }, { value: 'Computer Arts UK', editionKey: 'uk' }],
  },
  {
    code: 'windows-it-pro', name: 'Windows IT Pro', topic: 'computers',
    aliases: [{ value: 'Windows IT Pro' }, { value: 'Windows IT Pro RE' }],
  },
  {
    code: 'pc-magazine', name: 'PC Magazine', topic: 'computers',
    aliases: [{ value: 'PC Magazine' }],
  },
  {
    code: 'popular-mechanics', name: 'Популярная механика', topic: 'popular-science',
    aliases: [{ value: 'Популярная механика' }],
  },
  {
    code: 'internet-guide', name: 'Интернет гид', topic: 'computers',
    aliases: [{ value: 'Интернет гид' }],
  },
  {
    code: 'sysadmin', name: 'Системный администратор', topic: 'computers',
    aliases: [{ value: 'Системный администратор' }],
  },
];

/** Insert only missing built-ins; manual changes to an existing registry row win. */
export function seedBuiltinPeriodicals(db: any): void {
  const insertPeriodical = db.prepare(`
    INSERT INTO periodicals (code, name, topic_slug, min_auto_confidence, is_active, created_at, updated_at)
    VALUES (?, ?, ?, 90, 1, unixepoch(), unixepoch())
    ON CONFLICT(code) DO NOTHING
  `);
  const getPeriodical = db.prepare(`SELECT id FROM periodicals WHERE code = ?`);
  const insertAlias = db.prepare(`
    INSERT INTO periodical_aliases (
      periodical_id, alias, normalized_alias, edition_key, parser_profile, is_active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'issue', 1, unixepoch(), unixepoch())
    ON CONFLICT(periodical_id, normalized_alias, edition_key) DO NOTHING
  `);

  for (const definition of BUILTIN_PERIODICALS) {
    insertPeriodical.run(definition.code, definition.name, definition.topic);
    const periodical = getPeriodical.get(definition.code) as { id: number } | undefined;
    if (!periodical) continue;
    for (const alias of definition.aliases) {
      insertAlias.run(
        periodical.id,
        alias.value,
        normalizePeriodicalAlias(alias.value),
        alias.editionKey ?? '',
      );
    }
  }
}

export function normalizePeriodicalAlias(value: string): string {
  return value
    .normalize('NFC')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/&/g, ' amp ')
    .replace(/[\[\]]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
