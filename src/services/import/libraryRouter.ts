// ─── Genre group → library mapping ───────────────────────────────────────────
// Maps genre group names to library slugs.
// Sources: FB2 genre groups, LibGen topic parents, "Наука. Образование" subgenres.

import {
  isAutomaticPeriodical,
  type PeriodicalDetection,
} from '@/services/periodicals/periodicalDetector';

const GENRE_GROUP_TO_LIBRARY: Record<string, string> = {
  // ── programming (Программирование, ИИ, Графика) ──
  'Языки и технологии программирования': 'programming',
  'Программирование': 'programming',   // legacy name
  'Искусственный интеллект': 'programming',
  'Графика и дизайн': 'programming',
  'Компьютеры и Интернет': 'programming',
  'Компьютеры': 'programming',

  // ── infra (Железо, Сети, ИБ) ──
  'Аппаратное обеспечение и электроника': 'infra',
  'Сети и системное администрирование': 'infra',
  'Информационная безопасность': 'infra',

  // ── engineering (Техника, машины и инженерия) ──
  'Техника, машины и инженерия': 'engineering',
  'Техника': 'engineering',
  'Медицина': 'engineering',

  // ── science (Математика, Физика, Естественные науки) ──
  'Математика и информатика': 'science',
  'Физика': 'science',
  'Естественные науки': 'science',
  'Математика': 'science',
  'Химия': 'science',
  'Биология': 'science',
  'Наука (общее)': 'science',
  'Наука. Образование': 'science',
  'Наука, Образование': 'science',

  // ── humanities ──
  'Общество и человек': 'humanities',
  'Гуманитарные науки': 'humanities',   // legacy name
  'Документальная литература': 'humanities',
  'Военное': 'humanities',
  'История': 'humanities',
  'Общественные науки прочие': 'humanities',
  'Языкознание': 'humanities',
  'Психология': 'humanities',
  'Религия': 'humanities',
  'Религия и духовность': 'humanities',
  'Религия, духовность, эзотерика': 'humanities',
  'Образование': 'humanities',
  'Учебники и пособия': 'humanities',
  'Юридические науки': 'humanities',
  'География': 'humanities',
  'Геология': 'humanities',
  'Искусство': 'humanities',
  'Искусство, Искусствоведение, Дизайн': 'humanities',
  'Физкультура и спорт': 'humanities',
  'Экономика': 'humanities',

  // ── business ──
  'Бизнес и управление': 'business',
  'Деловая литература': 'business',
  'Бизнес': 'business',

  // ── fiction ──
  'Проза и поэзия': 'fiction', // legacy name
  'Проза': 'fiction',
  'Художественная литература': 'fiction', // legacy name
  'Фантастика': 'fiction',
  'Фэнтези': 'fiction',
  'Детективы и Триллеры': 'fiction',
  'Любовные романы': 'fiction',
  'Приключения': 'fiction',
  'Старинное': 'fiction',
  'Поэзия. Драматургия': 'fiction',
  'Поэзия': 'fiction',
  'Драматургия': 'fiction',
  'Юмор': 'fiction',
  'Иностранная литература': 'fiction',
  'Фольклор': 'fiction',
  'Литература': 'fiction',

  // ── children ──
  'Детское': 'children',
  'Литература для детей': 'children',

  // ── misc ──
  'Общее': 'misc',
  'Разное': 'misc',       // legacy name
  'Антинаука. Мракобесие': 'misc',
  'Справочная литература': 'misc',
  'Домоводство (Дом и семья)': 'misc',
  'Домоводство, досуг': 'misc',
  'Дом и семья': 'misc',
  'Периодика': 'periodicals',
  'Ноты и партитуры': 'misc',
  'Прочее': 'misc',
};

// ── Genre-level library overrides (takes priority over group vote) ──
// Some genres belong to a fiction group (e.g. "Приключения") but are actually non-fiction.
// This map overrides the group→library mapping for specific genre names during voting.
const GENRE_VOTE_OVERRIDE: Record<string, string> = {
  'Путешествия и география': 'humanities',
  'Путеводители, карты, атласы': 'humanities',
  'Природа и животные': 'humanities',
};

// ── Genre name → library (for genres without a group, e.g. "Наука. Образование" subgenres) ──
const GENRE_NAME_TO_LIBRARY: Record<string, string> = {
  // Science (Математика, Физика, Естественные науки)
  'Математика': 'science',
  'Физика': 'science',
  'Химия': 'science',
  'Физическая химия': 'science',
  'Биология': 'science',
  'Биохимия': 'science',
  'Ботаника': 'science',
  'Зоология': 'science',
  'Экология': 'science',
  'Астрономия и Космос': 'science',
  'Научная литература': 'science',
  'Общая физика': 'science',
  'Электротехника': 'science',
  'Квантовая физика': 'science',
  'Высшая математика': 'science',
  'Прикладная математика': 'science',
  'Информатика': 'science',

  // Engineering (Техника, машины и инженерия)
  'Медицина': 'engineering',
  'Ветеринария': 'engineering',
  'Технические науки': 'engineering',
  'Термодинамика и энергетика': 'engineering',
  'Механика и машиностроение': 'engineering',
  'Инженерные науки': 'engineering',
  'Строительство': 'engineering',
  'Метеорология': 'engineering',

  // Humanities
  'История': 'humanities',
  'Философия': 'humanities',
  'Политика': 'humanities',
  'Психология': 'humanities',
  'Детская психология': 'humanities',
  'Психотерапия': 'humanities',
  'Культурология': 'humanities',
  'Языкознание': 'humanities',
  'Филология': 'humanities',
  'Педагогика': 'humanities',
  'Религиоведение': 'humanities',
  'Государство и право': 'humanities',
  'Юриспруденция': 'humanities',
  'Обществознание': 'humanities',
  'Востоковедение': 'humanities',
  'Иностранные языки': 'humanities',
  'Геология и география': 'humanities',
  'Экономика': 'humanities',
  'Учебники': 'humanities',
  'Учебные пособия, самоучители': 'humanities',
  'Высшее образование': 'humanities',
  'Дополнительное образование': 'humanities',
  'Школа': 'humanities',
  'Военное дело': 'humanities',

  // Programming
  'О компьютерах': 'programming',
  'Программирование, программы, базы данных': 'programming',
  'Общее программирование': 'programming',
  'Машинное обучение': 'programming',
  'ИИ: общее': 'programming',
  '2D/3D графика': 'programming',
  'Веб-дизайн': 'programming',

  // Infra
  'Операционные системы': 'infra',
  'Сети и протоколы': 'infra',
  'Защита информации': 'infra',
  'Криптография': 'infra',
  'Микроконтроллеры': 'infra',
  'Цифровая электроника': 'infra',

  // Business
  'Деловая литература': 'business',
  'Карьера': 'business',
  'Маркетинг': 'business',
  'Бизнес-психология': 'business',

  // Children
  'Зарубежная литература для детей': 'children',
  'Приключения для детей и подростков': 'children',
  'Классическая детская литература': 'children',

  // Fiction
  'Самиздат, сетевая литература': 'fiction',
  'Любовное фэнтези, любовно-фантастические романы': 'fiction',
  'Детективы': 'fiction',
  'Проза о войне': 'fiction',
  'ЛитРПГ': 'fiction',
  'Любовные романы': 'fiction',
  'Роман, повесть': 'fiction',
  'Классическая проза ХIX века': 'fiction',
  'Фантастика': 'fiction',
  'Фэнтези': 'fiction',
  'Классическая проза': 'fiction',
  'Самиздат': 'fiction',

  // Periodicals
  'Журналы': 'periodicals',
  'Газеты и журналы': 'periodicals',
  'Периодические издания': 'periodicals',
};

// ── Keyword → library (for UPPER_CASE tags moved from genres) ──
const KEYWORD_TO_LIBRARY: Record<string, string> = {
  // programming
  'PYTHON': 'programming', 'JAVASCRIPT': 'programming', 'JAVA': 'programming',
  'CPP': 'programming', 'C++': 'programming', 'CPLUSPLUS': 'programming',
  'C_LANG': 'programming', 'C_SHARP': 'programming', 'CSHARP': 'programming',
  'KOTLIN': 'programming', 'SWIFT': 'programming', 'PHP': 'programming',
  'SQL': 'programming', 'CSS': 'programming', 'HTML': 'programming',
  'WEB': 'programming', 'ANGULAR': 'programming', 'ANDROID': 'programming',
  'MOBILE': 'programming', 'GAMEDEV': 'programming', 'PROGRAMMING': 'programming',
  'ПРОГРАММИРОВАНИЕ': 'programming', 'DEVOPS': 'programming',
  'ASSEMBLY': 'programming', 'AGILE': 'programming', 'API': 'programming',
  'GIT': 'programming', 'ALGORITHM': 'programming', 'ALGORITHMS': 'programming',
  'АЛГОРИТМЫ': 'programming', 'MACHINE_LEARNING': 'programming', 'AI': 'programming',
  'DEEP_LEARNING': 'programming', 'NEURAL_NETWORK': 'programming',
  'DATA_SCIENCE': 'programming', 'SCIKIT_LEARN': 'programming',
  'COMPUTER_VISION': 'programming', 'NLP': 'programming',
  'TENSORFLOW': 'programming', 'PYTORCH': 'programming',
  'DOCKER': 'programming', 'KUBERNETES': 'programming',
  'REACT': 'programming', 'VUE': 'programming', 'NODE': 'programming',
  'TYPESCRIPT': 'programming', 'RUST': 'programming', 'GO': 'programming',
  'RUBY': 'programming', 'PERL': 'programming', 'SCALA': 'programming',
  'HASKELL': 'programming', 'ERLANG': 'programming', 'CLOJURE': 'programming',
  'DESIGN_PATTERNS': 'programming', 'MICROSERVICES': 'programming',
  'REST': 'programming', 'GRAPHQL': 'programming', 'WEBSOCKET': 'programming',
  'REGEXP': 'programming', 'КОМПИЛЯТОР': 'programming',
  'ИНФОРМАТИКА': 'programming', 'ИНФОРМАТИКА И ВЫЧИСЛИТЕЛЬНАЯ ТЕХНИКА': 'programming',
  'КОМПЬЮТЕРНАЯ ЛИТЕРАТУРА': 'programming', 'КОМПЬЮТЕРЫ И ИНТЕРНЕТ': 'programming',
  'ПРОГРИНЖЕНЕРИЯ': 'programming', 'ПРОГРАММНАЯ ИНЖЕНЕРИЯ': 'programming',
  'ДИЗАЙН': 'programming',

  // infra
  'LINUX': 'infra', 'SECURITY': 'infra', 'NETWORKING': 'infra',
  'EMBEDDED': 'infra', 'ARDUINO': 'infra', 'HARDWARE': 'infra',
  'ARM': 'infra', 'ЭЛЕКТРОНИКА': 'infra', 'FPGA': 'infra',
  'RASPBERRY': 'infra', 'STM32': 'infra', 'VHDL': 'infra',
  'VERILOG': 'infra', 'CISCO': 'infra', 'FIREWALL': 'infra',
  'PENTEST': 'infra', 'WIRESHARK': 'infra', 'NMAP': 'infra',
  'CRYPTOGRAPHY': 'infra', 'WINDOWS_SERVER': 'infra',
  'UNIX': 'infra', 'FREEBSD': 'infra', 'ANSIBLE': 'infra',
  'PUPPET': 'infra', 'NAGIOS': 'infra', 'ZABBIX': 'infra',
  'СЕТИ': 'infra',

  // engineering
  'МЕХАНИКА': 'engineering', 'СТРОИТЕЛЬСТВО': 'engineering',
  'СОПРОМАТ': 'engineering', 'ЭЛЕКТРОПРИВОД': 'engineering',
  'ТЕХНИКА': 'engineering', 'ПРИБОРОСТРОЕНИЕ': 'engineering',

  // science
  'ФИЗИКА': 'science', 'PHYSICS': 'science', 'ХИМИЯ': 'science',
  'АСТРОНОМИЯ': 'science', 'БИОЛОГИЯ': 'science',
  'МАТЕМАТИКА': 'science', 'MATH': 'science', 'MATHS': 'science',
  'ALGEBRA': 'science', 'АЛГЕБРА': 'science', 'ГЕОМЕТРИЯ': 'science',
  'МАТАНАЛИЗ': 'science', 'ТЕОРВЕР': 'science',
  'НАУКА': 'science', 'SCIENCE': 'science',
  'CALCULUS': 'science', 'STATISTICS': 'science',
  'ЗАДАЧНИК': 'science', 'ЗАДАЧИ': 'science',
  'ОПТИКА': 'science', 'КИБЕРНЕТИКА': 'science',
  'КИБЕРНЕТИЧЕСКИЙ СБОРНИК': 'science',

  // humanities
  'ИСТОРИЯ': 'humanities', 'ФИЛОСОФИЯ': 'humanities',
  'ПСИХОЛОГИЯ': 'humanities', 'ПЕДАГОГИКА': 'humanities',
  'СОЦИОЛОГИЯ': 'humanities', 'ЛИНГВИСТИКА': 'humanities',

  // business
  'БИЗНЕС': 'business', 'МАРКЕТИНГ': 'business',
  'МЕНЕДЖМЕНТ': 'business', 'ФИНАНСЫ': 'business',
  'ЭКОНОМИКА': 'business',

  // periodicals
  'ЖУРНАЛ': 'periodicals', 'ПЕРИОДИКА': 'periodicals',
};

// Patterns in genre names that override group-based routing → children library.
const CHILDREN_GENRE_RE = /детск|сказк|для детей/i;

// ── Periodical evidence ──────────────────────────────────────────────────
// A magazine name alone is not sufficient: names like "Радио", "Электроника"
// and "Upgrade" occur in ordinary book titles and folders. Route by name only
// when the same hint contains an issue marker; a dedicated periodicals folder
// or a normalized periodicals genre remains independent evidence.
const KNOWN_PERIODICALS = [
  // Наука и образование
  'Квант', 'Наука и жизнь', 'Наука и Техника', 'Природа',
  'Успехи физических наук', 'Успехи математических наук',
  'Успехи химических наук', 'Химия и жизнь',
  'Земля и Вселенная', 'Знание[- ]сила',
  'В мире науки', 'Scientific American',
  'Математическое просвещение',
  // Компьютеры и технологии
  'Хакер', '\\]\\[akep', 'Xakep', 'Upgrade', 'UpgradePC',
  'Upgrade\\s*PC', 'Компьютерра', 'Computerworld',
  'Chip', 'PC\\s*Magazine', 'PC\\s*World', 'Мир\\s*ПК',
  'Byte', 'Открытые системы', 'RSDN',
  'Linux\\s*Journal', 'Linux\\s*Format', 'Linux\\s*Magazine',
  'Dr\\.?\\s*Dobb', 'MSDN\\s*Magazine',
  // Электроника и радио
  'Радио', 'Радиолюбитель', 'Радиоконструктор', 'Радиомир',
  'Схемотехника', 'Электроника', 'Компоненты и технологии',
  'Современная электроника', 'Радиоаматор',
  // Техника и моделирование
  'Техника молодёжи', 'Техника молодежи',
  'Юный техник', 'Юный натуралист',
  'Моделист[- ]конструктор', 'Левша',
  'Изобретатель и рационализатор',
  // Научно-популярное и география
  'Вокруг света', 'National Geographic', 'GEO',
  'Популярная механика', 'Popular Mechanics',
  'Popular Science', 'New Scientist', 'Discover',
  // Прочее
  'Иностранная литература',
].map(s => s.replace(/([()])/g, '\\$1'));
// Match a known name as a word/phrase. Do not use this as an identity on its
// own; see hasPeriodicalIssueHint below.
const PERIODICAL_RE = new RegExp(
  `(?:^|[\\s/\\\\(\\[])(?:журнал\\s+)?(?:${KNOWN_PERIODICALS.join('|')})(?:[\\s/\\\\)\\].,;:!?#№]|$)`,
  'i'
);
const PERIODICAL_ISSUE_RE = /(?:№|\bno\.?|\bissue|\bvol(?:ume)?\.?|\bвыпуск|\bтом)\s*\d{1,4}\b/i;
const PERIODICAL_FOLDER_RE = /(?:^|[/\\])(?:журналы|периодика|periodicals)(?:[/\\]|$)/i;

export function hasPeriodicalIssueHint(hints: {
  title?: string;
  series?: string;
  filePath?: string;
  periodicalDetection?: PeriodicalDetection | null;
}): boolean {
  if (isAutomaticPeriodical(hints.periodicalDetection)) return true;
  const values = [hints.title, hints.series, hints.filePath].filter(Boolean) as string[];
  return values.some(value => PERIODICAL_RE.test(value) && PERIODICAL_ISSUE_RE.test(value))
    || Boolean(hints.filePath && PERIODICAL_FOLDER_RE.test(hints.filePath));
}

export class LibraryRouter {
  private slugToId = new Map<string, number>();
  private defaultLibraryId: number;
  private childrenLibraryId: number | null;
  private periodicalsLibraryId: number | null;

  constructor(db: any) {
    const libs = db.prepare(`SELECT id, slug FROM libraries`).all() as { id: number; slug: string }[];
    for (const lib of libs) {
      this.slugToId.set(lib.slug, lib.id);
    }
    this.defaultLibraryId = this.slugToId.get('misc') || libs[0]?.id || 1;
    this.childrenLibraryId = this.slugToId.get('children') || null;
    this.periodicalsLibraryId = this.slugToId.get('periodicals') || null;
  }

  getDefaultLibraryId(): number {
    return this.defaultLibraryId;
  }

  isDefaultLibrary(libraryId: number | null | undefined): boolean {
    return libraryId == null || libraryId === this.defaultLibraryId;
  }

  isPeriodicalsLibrary(libraryId: number | null | undefined): boolean {
    return !!this.periodicalsLibraryId && libraryId === this.periodicalsLibraryId;
  }

  /** Determine library_id from book's genre groups, genre names, keywords, and text hints.
   *  Priority: proven periodical > children > genre group (majority vote) > genre name > keyword > default. */
  resolve(
    genreGroups?: string[], genres?: string[], keywords?: string[],
    genreToGroup?: Map<string, string>,
    hints?: {
      title?: string;
      series?: string;
      filePath?: string;
      periodicalDetection?: PeriodicalDetection | null;
    },
  ): number {
    // ── Periodical detection by an issue marker or a dedicated folder ──
    if (this.periodicalsLibraryId && hints && hasPeriodicalIssueHint(hints)) {
      return this.periodicalsLibraryId;
    }

    // Check genre names for children patterns
    if (this.childrenLibraryId && genres) {
      for (const name of genres) {
        if (CHILDREN_GENRE_RE.test(name)) return this.childrenLibraryId;
      }
    }

    // Try genre groups first (most reliable: FB2 groups, LibGen parent categories)
    // Use majority voting: one vote per genre (via genreToGroup), not per unique group.
    // E.g. book with genres [Психология, Медицина, Педагогика, Игры] →
    //   groups [Наука.Образование, Наука.Образование, Наука.Образование, Проза] → science wins 3:1.
    if (genreGroups && genreGroups.length > 0) {
      // Collect per-genre group votes (duplicates = more votes for that library)
      // Check genre-level overrides first (e.g. "Путешествия и география" → humanities)
      const votes = new Map<number, number>(); // libraryId → vote count
      const miscId = this.slugToId.get('misc') || null;

      if (genreToGroup && genreToGroup.size > 0) {
        for (const [genre, group] of genreToGroup) {
          const overrideSlug = GENRE_VOTE_OVERRIDE[genre];
          const slug = overrideSlug || GENRE_GROUP_TO_LIBRARY[group];
          if (!slug) continue;
          const id = this.slugToId.get(slug);
          if (id) votes.set(id, (votes.get(id) || 0) + 1);
        }
      } else {
        for (const group of genreGroups) {
          const slug = GENRE_GROUP_TO_LIBRARY[group];
          if (!slug) continue;
          const id = this.slugToId.get(slug);
          if (id) votes.set(id, (votes.get(id) || 0) + 1);
        }
      }

      if (votes.size > 0) {
        let bestId = 0, bestCount = 0;
        const fictionId = this.slugToId.get('fiction');
        for (const [id, count] of votes) {
          if (count > bestCount) {
            bestId = id; bestCount = count;
          } else if (count === bestCount) {
            // On tie: misc loses to anything, fiction loses to non-fiction/non-misc
            const bestIsMisc = bestId === miscId;
            const bestIsFiction = bestId === fictionId;
            const curIsMisc = id === miscId;
            if (bestIsMisc && !curIsMisc) {
              bestId = id;
            } else if (bestIsFiction && !curIsMisc) {
              bestId = id;
            }
          }
        }
        return bestId;
      }
    }

    // Try individual genre names (for genres without group, e.g. "Наука. Образование" subgenres)
    if (genres) {
      for (const name of genres) {
        const slug = GENRE_NAME_TO_LIBRARY[name];
        if (slug) {
          const id = this.slugToId.get(slug);
          if (id) return id;
        }
      }
    }

    // Try keywords (for UPPER_CASE tags like PYTHON, ФИЗИКА, SQL)
    if (keywords) {
      for (const kw of keywords) {
        const upper = kw.toUpperCase();
        // Exact match first
        const slug = KEYWORD_TO_LIBRARY[upper];
        if (slug) {
          const id = this.slugToId.get(slug);
          if (id) return id;
        }
        // Partial match: check if the tag contains a known keyword (min 3 chars to avoid false positives)
        for (const [pattern, pSlug] of Object.entries(KEYWORD_TO_LIBRARY)) {
          if (pattern.length >= 3 && upper.includes(pattern)) {
            const id = this.slugToId.get(pSlug);
            if (id) return id;
          }
        }
      }
    }

    return this.defaultLibraryId;
  }
}

