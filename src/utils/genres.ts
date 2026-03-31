/**
 * Справочник жанров в стиле author.today
 * Содержит основные жанры и поджанры для категоризации книг
 */

export interface Genre {
  id: string;
  name: string;
  parentId?: string;
  isMain?: boolean;
}

export const GENRES: Genre[] = [
  // Основные жанры
  { id: 'action', name: 'Боевик', isMain: true },
  { id: 'detective', name: 'Детектив', isMain: true },
  { id: 'dorama', name: 'Дорама', isMain: true },
  { id: 'historical-fiction', name: 'Историческая проза', isMain: true },
  { id: 'litrpg', name: 'ЛитРПГ', isMain: true },
  { id: 'romance', name: 'Любовные романы', isMain: true },
  { id: 'paranormal', name: 'Мистика', isMain: true },
  { id: 'teen-prose', name: 'Подростковая проза', isMain: true },
  { id: 'popadantsy', name: 'Попаданцы', isMain: true },
  { id: 'poetry', name: 'Поэзия', isMain: true },
  { id: 'adventure', name: 'Приключения', isMain: true },
  { id: 'other', name: 'Разное', isMain: true },
  { id: 'realrpg', name: 'РеалРПГ', isMain: true },
  { id: 'modern-prose', name: 'Современная проза', isMain: true },
  { id: 'thriller', name: 'Триллер', isMain: true },
  { id: 'horror', name: 'Ужасы', isMain: true },
  { id: 'sci-fi', name: 'Фантастика', isMain: true },
  { id: 'fanfiction', name: 'Фанфик', isMain: true },
  { id: 'fantasy', name: 'Фэнтези', isMain: true },
  { id: 'erotica', name: 'Эротика', isMain: true },
  { id: 'humor', name: 'Юмор', isMain: true },

  // Поджанры Детектива
  { id: 'historical-mystery', name: 'Исторический детектив', parentId: 'detective' },
  { id: 'detective-science-fiction', name: 'Фантастический детектив', parentId: 'detective' },
  { id: 'spy-mystery', name: 'Шпионский детектив', parentId: 'detective' },

  // Поджанры Любовных романов
  { id: 'historical-romance', name: 'Исторический любовный роман', parentId: 'romance' },
  { id: 'short-romance', name: 'Короткий любовный роман', parentId: 'romance' },
  { id: 'contemporary-romance', name: 'Современный любовный роман', parentId: 'romance' },

  // Поджанры Попаданцев
  { id: 'back-to-ussr', name: 'Назад в СССР', parentId: 'popadantsy' },
  { id: 'popadantsy-v-kosmos', name: 'Попаданцы в космос', parentId: 'popadantsy' },
  { id: 'popadantsy-v-magicheskie-miry', name: 'Попаданцы в магические миры', parentId: 'popadantsy' },
  { id: 'popadantsy-vo-vremeni', name: 'Попаданцы во времени', parentId: 'popadantsy' },

  // Поджанры Приключений
  { id: 'historical-adventure', name: 'Исторические приключения', parentId: 'adventure' },

  // Поджанры Разного
  { id: 'biznes-literatura', name: 'Бизнес-литература', parentId: 'other' },
  { id: 'detskaya-literatura', name: 'Детская литература', parentId: 'other' },
  { id: 'non-fiction', name: 'Документальная проза', parentId: 'other' },
  { id: 'drama', name: 'Драма', parentId: 'other' },
  { id: 'publicism', name: 'Публицистика', parentId: 'other' },
  { id: 'fairy-tale', name: 'Сказка', parentId: 'other' },

  // Поджанры Современной прозы
  { id: 'rusreal', name: 'Русреал', parentId: 'modern-prose' },

  // Поджанры Фантастики
  { id: 'sf-history', name: 'Альтернативная история', parentId: 'sci-fi' },
  { id: 'dystopia', name: 'Антиутопия', parentId: 'sci-fi' },
  { id: 'sf-action', name: 'Боевая фантастика', parentId: 'sci-fi' },
  { id: 'sf-heroic', name: 'Героическая фантастика', parentId: 'sci-fi' },
  { id: 'cyberpunk', name: 'Киберпанк', parentId: 'sci-fi' },
  { id: 'sf-space', name: 'Космическая фантастика', parentId: 'sci-fi' },
  { id: 'science-fiction', name: 'Научная фантастика', parentId: 'sci-fi' },
  { id: 'postapocalyptic', name: 'Постапокалипсис', parentId: 'sci-fi' },
  { id: 'sf-romantic', name: 'Романтическая фантастика', parentId: 'sci-fi' },
  { id: 'sf-social', name: 'Социальная фантастика', parentId: 'sci-fi' },
  { id: 'steampunk', name: 'Стимпанк', parentId: 'sci-fi' },
  { id: 'sf-humor', name: 'Юмористическая фантастика', parentId: 'sci-fi' },

  // Поджанры Фэнтези
  { id: 'fantasy-action', name: 'Боевое фэнтези', parentId: 'fantasy' },
  { id: 'boyar-anime', name: 'Бояръ-Аниме', parentId: 'fantasy' },
  { id: 'everyday-fantasy', name: 'Бытовое фэнтези', parentId: 'fantasy' },
  { id: 'heroic-fantasy', name: 'Героическое фэнтези', parentId: 'fantasy' },
  { id: 'urban-fantasy', name: 'Городское фэнтези', parentId: 'fantasy' },
  { id: 'historical-fantasy', name: 'Историческое фэнтези', parentId: 'fantasy' },
  { id: 'classic-fantasy', name: 'Классическое фэнтези', parentId: 'fantasy' },
  { id: 'magic-school', name: 'Магическая академия', parentId: 'fantasy' },
  { id: 'romantic-fantasy', name: 'Романтическое фэнтези', parentId: 'fantasy' },
  { id: 'slavic-fantasy', name: 'Славянское фэнтези', parentId: 'fantasy' },
  { id: 'dark-fantasy', name: 'Тёмное фэнтези', parentId: 'fantasy' },
  { id: 'techno-fantasy', name: 'Технофэнтези', parentId: 'fantasy' },
  { id: 'wuxia', name: 'Уся', parentId: 'fantasy' },
  { id: 'epic-fantasy', name: 'Эпическое фэнтези', parentId: 'fantasy' },
  { id: 'ironical-fantasy', name: 'Юмористическое фэнтези', parentId: 'fantasy' },

  // Поджанры Эротики
  { id: 'romantic-erotika', name: 'Романтическая эротика', parentId: 'erotica' },
  { id: 'sf-erotika', name: 'Эротическая фантастика', parentId: 'erotica' },
  { id: 'fanfiction-erotika', name: 'Эротический фанфик', parentId: 'erotica' },
  { id: 'fantasy-erotika', name: 'Эротическое фэнтези', parentId: 'erotica' },
];

/**
 * Получить основные жанры
 */
export function getMainGenres(): Genre[] {
  return GENRES.filter(g => g.isMain);
}

/**
 * Получить поджанры для основного жанра
 */
export function getSubGenres(parentId: string): Genre[] {
  return GENRES.filter(g => g.parentId === parentId);
}

/**
 * Получить все жанры (основные + поджанры) для конкретного основного жанра
 */
export function getGenreTree(parentId: string): Genre[] {
  const main = GENRES.find(g => g.id === parentId);
  if (!main) return [];
  const subs = getSubGenres(parentId);
  return [main, ...subs];
}

/**
 * Получить название жанра по ID
 */
export function getGenreName(id: string): string {
  return GENRES.find(g => g.id === id)?.name || id;
}

/**
 * Маппинг subjects из метаданных книги на жанры
 */
export const SUBJECT_TO_GENRE_MAP: Record<string, string> = {
  // Фантастика
  'science fiction': 'sci-fi',
  'фантастика': 'sci-fi',
  'киберпанк': 'cyberpunk',
  'cyberpunk': 'cyberpunk',
  'космическая фантастика': 'sf-space',
  'space opera': 'sf-space',
  'постапокалипсис': 'postapocalyptic',
  'post-apocalyptic': 'postapocalyptic',
  'антиутопия': 'dystopia',
  'dystopia': 'dystopia',
  'альтернативная история': 'sf-history',
  'alternative history': 'sf-history',
  'стимпанк': 'steampunk',
  'steampunk': 'steampunk',
  
  // Фэнтези
  'fantasy': 'fantasy',
  'фэнтези': 'fantasy',
  'эпическое фэнтези': 'epic-fantasy',
  'epic fantasy': 'epic-fantasy',
  'городское фэнтези': 'urban-fantasy',
  'urban fantasy': 'urban-fantasy',
  'тёмное фэнтези': 'dark-fantasy',
  'dark fantasy': 'dark-fantasy',
  'историческое фэнтези': 'historical-fantasy',
  'исторический детектив': 'historical-mystery',
  'магическая академия': 'magic-school',
  'академия': 'magic-school',
  'славянское фэнтези': 'slavic-fantasy',
  'китайское фэнтези': 'wuxia',
  'xianxia': 'wuxia',
  'wuxia': 'wuxia',
  
  // Детективы
  'detective': 'detective',
  'детектив': 'detective',
  'триллер': 'thriller',
  'thriller': 'thriller',
  'шпионский': 'spy-mystery',
  'spy': 'spy-mystery',
  
  // Романтика
  'romance': 'romance',
  'любовный роман': 'romance',
  'любовные романы': 'romance',
  'современный любовный роман': 'contemporary-romance',
  'contemporary romance': 'contemporary-romance',
  'исторический любовный роман': 'historical-romance',
  'historical romance': 'historical-romance',
  'романтическое фэнтези': 'romantic-fantasy',
  'romantic fantasy': 'romantic-fantasy',
  
  // Ужасы
  'horror': 'horror',
  'ужасы': 'horror',
  'мистика': 'paranormal',
  'paranormal': 'paranormal',
  
  // Приключения
  'adventure': 'adventure',
  'приключения': 'adventure',
  'исторические приключения': 'historical-adventure',
  
  // ЛитРПГ
  'litrpg': 'litrpg',
  'литрпг': 'litrpg',
  'игровая фантастика': 'litrpg',
  'game lit': 'litrpg',
  'realrpg': 'realrpg',
  'реалрпг': 'realrpg',
  
  // Попаданцы
  'попаданцы': 'popadantsy',
  'isekai': 'popadantsy',
  'попаданец': 'popadantsy',
  
  // Историческая проза
  'historical fiction': 'historical-fiction',
  'историческая проза': 'historical-fiction',
  'исторический': 'historical-fiction',
  
  // Современная проза
  'contemporary fiction': 'modern-prose',
  'современная проза': 'modern-prose',
  'женская проза': 'modern-prose',
  
  // Подростковая проза
  'young adult': 'teen-prose',
  'подростковая проза': 'teen-prose',
  'teen': 'teen-prose',
  
  // Юмор
  'humor': 'humor',
  'юмор': 'humor',
  'юмористическая фантастика': 'sf-humor',
  'юмористическое фэнтези': 'ironical-fantasy',
  
  // Документальная литература
  'non-fiction': 'non-fiction',
  'документальная': 'non-fiction',
  'биография': 'non-fiction',
  'biography': 'non-fiction',
  
  // Другое
  'poetry': 'poetry',
  'поэзия': 'poetry',
  'сказка': 'fairy-tale',
  'fairy tale': 'fairy-tale',
  'драма': 'drama',
  'drama': 'drama',
  'эротика': 'erotica',
  'erotica': 'erotica',
  'фанфик': 'fanfiction',
  'fan fiction': 'fanfiction',
  'фанфикшен': 'fanfiction',
  'дорама': 'dorama',
  'drama korean': 'dorama',
};

/**
 * Преобразовать subjects (теги метаданных) в жанры
 */
export function subjectsToGenres(subjects: string[]): string[] {
  const genres = new Set<string>();

  for (const subject of subjects) {
    const normalized = subject.toLowerCase().trim();

    // FB2-код напрямую (sf_space, fantasy_epic и т.д.)
    if (FB2_CODE_TO_GENRE_ID[normalized]) {
      genres.add(FB2_CODE_TO_GENRE_ID[normalized]);
      continue;
    }

    // Прямое совпадение с текстовым описанием
    if (SUBJECT_TO_GENRE_MAP[normalized]) {
      genres.add(SUBJECT_TO_GENRE_MAP[normalized]);
      continue;
    }

    // Частичное совпадение
    for (const [key, genre] of Object.entries(SUBJECT_TO_GENRE_MAP)) {
      if (normalized.includes(key) || key.includes(normalized)) {
        genres.add(genre);
        break;
      }
    }
  }

  return Array.from(genres);
}

/**
 * Извлечь теги из метаданных (оставшиеся subjects которые не стали жанрами)
 */
export function extractTags(subjects: string[], genres: string[]): string[] {
  const usedGenres = new Set(genres);

  return subjects
    .filter(s => {
      const normalized = s.toLowerCase().trim();
      // Исключаем то, что уже стало жанром через FB2-код или текстовое совпадение
      const mappedFb2 = FB2_CODE_TO_GENRE_ID[normalized];
      if (mappedFb2 && usedGenres.has(mappedFb2)) return false;
      const mappedText = SUBJECT_TO_GENRE_MAP[normalized];
      if (mappedText && usedGenres.has(mappedText)) return false;
      return true;
    })
    .map(s => s.toLowerCase().trim());
}

/**
 * Маппинг FB2-кодов жанров напрямую в внутренние ID жанров
 */
export const FB2_CODE_TO_GENRE_ID: Record<string, string> = {
  // Фантастика
  'sf_action': 'sf-action',
  'sf_epic': 'sci-fi',
  'sf_heroic': 'sf-heroic',
  'sf_detective': 'detective-science-fiction',
  'sf_cyberpunk': 'cyberpunk',
  'sf_space': 'sf-space',
  'sf_social': 'sf-social',
  'sf_time': 'sci-fi',
  'sf_alternative': 'sf-history',
  'sf_fantasy': 'fantasy',
  'sf_horror': 'horror',
  'sf_humor': 'sf-humor',
  'sf_postapocalyptic': 'postapocalyptic',
  'sf_dystopia': 'dystopia',
  'sf_steampunk': 'steampunk',

  // Фэнтези
  'fantasy_epic': 'epic-fantasy',
  'fantasy_heroic': 'heroic-fantasy',
  'fantasy_detective': 'detective-science-fiction',
  'fantasy_irony': 'ironical-fantasy',
  'fantasy_romantic': 'romantic-fantasy',
  'fantasy_city': 'urban-fantasy',
  'fantasy_dark': 'dark-fantasy',
  'fantasy_god': 'fantasy',
  'fantasy_demon': 'dark-fantasy',
  'fantasy_dragon': 'fantasy',
  'fantasy_magic': 'fantasy',
  'fantasy_school': 'magic-school',
  'fantasy_wizard': 'fantasy',
  'fantasy_elf': 'epic-fantasy',
  'fantasy_vampire': 'dark-fantasy',
  'fantasy_werewolf': 'dark-fantasy',
  'fantasy_nekr': 'dark-fantasy',
  'fantasy_lit': 'litrpg',
  'fantasy_litrpg': 'litrpg',
  'fantasy_popadantsy': 'popadantsy',
  'fantasy_boyar': 'boyar-anime',

  // Детективы
  'detective_classic': 'detective',
  'detective_police': 'detective',
  'detective_action': 'action',
  'detective_irony': 'detective',
  'detective_romantic': 'romance',
  'detective_spy': 'spy-mystery',
  'detective_crime': 'detective',
  'detective_political': 'detective',
  'detective_maniac': 'thriller',
  'detective_hard': 'detective',
  'detective_mystic': 'paranormal',
  'detective_fantasy': 'detective-science-fiction',
  'detective_history': 'historical-mystery',
  'detective_alternative': 'sf-history',

  // Любовные романы
  'love_contemporary': 'contemporary-romance',
  'love_history': 'historical-romance',
  'love_detective': 'romance',
  'love_short': 'short-romance',
  'love_erotica': 'erotica',
  'love_sf': 'sf-romantic',
  'love_fantasy': 'romantic-fantasy',

  // Проза
  'prose_classic': 'modern-prose',
  'prose_history': 'historical-fiction',
  'prose_contemporary': 'modern-prose',
  'prose_counter': 'modern-prose',
  'prose_rus_classic': 'modern-prose',
  'prose_su_classic': 'modern-prose',
  'prose_military': 'historical-fiction',

  // Приключения
  'adventure_western': 'adventure',
  'adventure_history': 'historical-adventure',
  'adventure_indian': 'adventure',
  'adventure_maritime': 'adventure',
  'adventure_geo': 'adventure',
  'adventure_children': 'detskaya-literatura',
  'adventure_classic': 'adventure',

  // Детская литература
  'child_tale': 'fairy-tale',
  'child_verse': 'poetry',
  'child_prose': 'detskaya-literatura',
  'child_sf': 'sci-fi',
  'child_det': 'detective',
  'child_adv': 'adventure',
  'child_fantasy': 'fantasy',

  // Поэзия
  'poetry_classic': 'poetry',
  'poetry_contemporary': 'poetry',
  'poetry_rus': 'poetry',
  'poetry_su': 'poetry',
  'poetry_verse': 'poetry',
  'poetry_lyric': 'poetry',

  // Наука и образование
  'sci_history': 'non-fiction',
  'sci_psychology': 'non-fiction',
  'sci_culture': 'non-fiction',
  'sci_religion': 'non-fiction',
  'sci_philosophy': 'non-fiction',
  'sci_politics': 'publicism',
  'sci_business': 'biznes-literatura',
  'sci_economics': 'biznes-literatura',
  'sci_law': 'non-fiction',
  'sci_tech': 'non-fiction',
  'sci_medicine': 'non-fiction',
  'sci_phys': 'non-fiction',
  'sci_math': 'non-fiction',
  'sci_chem': 'non-fiction',
  'sci_bio': 'non-fiction',
  'sci_ecology': 'non-fiction',
  'sci_cosmos': 'non-fiction',
  'sci_popular': 'non-fiction',

  // Публицистика
  'nonfiction_publicism': 'publicism',
  'nonfiction_biography': 'non-fiction',
  'nonfiction_memoirs': 'non-fiction',
  'nonfiction_essay': 'non-fiction',
  'nonfiction_criticism': 'non-fiction',

  // Драматургия
  'dramaturgy_classic': 'drama',
  'dramaturgy_contemporary': 'drama',
  'dramaturgy_drama': 'drama',
  'dramaturgy_tragedy': 'drama',
  'dramaturgy_comedy': 'humor',
  'dramaturgy_vaudeville': 'humor',

  // Другое
  'other': 'other',
};

/**
 * Маппинг жанров FB2 (коды) в человекочитаемые названия
 * Основано на стандартной классификации FictionBook
 */
export const FB2_GENRE_MAP: Record<string, string> = {
  // Детективы
  'detective_classic': 'Классический детектив',
  'detective_police': 'Полицейский детектив',
  'detective_action': 'Боевик',
  'detective_irony': 'Иронический детектив',
  'detective_romantic': 'Любовный детектив',
  'detective_spy': 'Шпионский детектив',
  'detective_crime': 'Криминальный детектив',
  'detective_political': 'Политический детектив',
  'detective_maniac': 'Триллер',
  'detective_hard': 'Жесткий детектив',
  'detective_mystic': 'Мистический детектив',
  'detective_fantasy': 'Фантастический детектив',
  'detective_history': 'Исторический детектив',
  'detective_alternative': 'Альтернативная история',
  
  // Проза
  'prose_classic': 'Классическая проза',
  'prose_history': 'Историческая проза',
  'prose_contemporary': 'Современная проза',
  'prose_counter': 'Контркультура',
  'prose_rus_classic': 'Русская классическая проза',
  'prose_su_classic': 'Советская классическая проза',
  'prose_military': 'Военная проза',
  
  // Любовные романы
  'love_contemporary': 'Современный любовный роман',
  'love_history': 'Исторический любовный роман',
  'love_detective': 'Любовный детектив',
  'love_short': 'Короткий любовный роман',
  'love_erotica': 'Эротика',
  'love_sf': 'Любовно-фантастический роман',
  'love_fantasy': 'Любовное фэнтези',
  
  // Фантастика
  'sf_action': 'Боевая фантастика',
  'sf_epic': 'Эпическая фантастика',
  'sf_heroic': 'Героическая фантастика',
  'sf_detective': 'Фантастический детектив',
  'sf_cyberpunk': 'Киберпанк',
  'sf_space': 'Космическая фантастика',
  'sf_social': 'Социальная фантастика',
  'sf_time': 'Фантастика о путешествиях во времени',
  'sf_alternative': 'Альтернативная история',
  'sf_fantasy': 'Фэнтези',
  'sf_horror': 'Ужасы',
  'sf_humor': 'Юмористическая фантастика',
  'sf_postapocalyptic': 'Постапокалипсис',
  'sf_dystopia': 'Антиутопия',
  'sf_steampunk': 'Стимпанк',
  
  // Фэнтези
  'fantasy_epic': 'Эпическое фэнтези',
  'fantasy_heroic': 'Героическое фэнтези',
  'fantasy_detective': 'Фантастический детектив',
  'fantasy_irony': 'Ироническое фэнтези',
  'fantasy_romantic': 'Романтическое фэнтези',
  'fantasy_city': 'Городское фэнтези',
  'fantasy_dark': 'Темное фэнтези',
  'fantasy_god': 'Божественное фэнтези',
  'fantasy_demon': 'Демоническое фэнтези',
  'fantasy_dragon': 'Фэнтези о драконах',
  'fantasy_magic': 'Магическое фэнтези',
  'fantasy_school': 'Магическая академия',
  'fantasy_wizard': 'Фэнтези о волшебниках',
  'fantasy_elf': 'Фэнтези об эльфах',
  'fantasy_vampire': 'Фэнтези о вампирах',
  'fantasy_werewolf': 'Фэнтези об оборотнях',
  'fantasy_nekr': 'Некромантия',
  'fantasy_lit': 'ЛитРПГ',
  'fantasy_litrpg': 'ЛитРПГ',
  'fantasy_popadantsy': 'Попаданцы',
  'fantasy_boyar': 'Бояръ-Аниме',
  
  // Приключения
  'adventure_western': 'Вестерн',
  'adventure_history': 'Исторические приключения',
  'adventure_indian': 'Приключения о индейцах',
  'adventure_maritime': 'Морские приключения',
  'adventure_geo': 'Геологические приключения',
  'adventure_children': 'Детские приключения',
  'adventure_classic': 'Классические приключения',
  
  // Детская литература
  'child_tale': 'Сказка',
  'child_verse': 'Детская поэзия',
  'child_prose': 'Детская проза',
  'child_sf': 'Детская фантастика',
  'child_det': 'Детский детектив',
  'child_adv': 'Детские приключения',
  'child_fantasy': 'Детское фэнтези',
  
  // Поэзия
  'poetry_classic': 'Классическая поэзия',
  'poetry_contemporary': 'Современная поэзия',
  'poetry_rus': 'Русская поэзия',
  'poetry_su': 'Советская поэзия',
  'poetry_verse': 'Стихи',
  'poetry_lyric': 'Лирика',
  
  // Наука и образование
  'sci_history': 'История',
  'sci_psychology': 'Психология',
  'sci_culture': 'Культурология',
  'sci_religion': 'Религиоведение',
  'sci_philosophy': 'Философия',
  'sci_politics': 'Политика',
  'sci_business': 'Бизнес-литература',
  'sci_economics': 'Экономика',
  'sci_law': 'Юриспруденция',
  'sci_tech': 'Научно-техническая литература',
  'sci_medicine': 'Медицина',
  'sci_phys': 'Физика',
  'sci_math': 'Математика',
  'sci_chem': 'Химия',
  'sci_bio': 'Биология',
  'sci_ecology': 'Экология',
  'sci_cosmos': 'Космос',
  'sci_popular': 'Научпоп',
  
  // Компьютеры
  'comp_db': 'Базы данных',
  'comp_prog': 'Программирование',
  'comp_hard': 'Компьютерное железо',
  'comp_soft': 'Программное обеспечение',
  'comp_web': 'Web-технологии',
  'comp_os': 'Операционные системы',
  'comp_security': 'Компьютерная безопасность',
  
  // Справочники
  'ref_encyc': 'Энциклопедии',
  'ref_dict': 'Словари',
  'ref_ref': 'Справочники',
  'ref_guide': 'Руководства',
  
  // Другое
  'other': 'Разное',
  'other_antique': 'Антиквариат',
  'other_ethnic': 'Этнография',
  'other_folklore': 'Фольклор',
  'other_job': 'Работа',
  'other_health': 'Здоровье',
  'other_sport': 'Спорт',
  'other_home': 'Дом и семья',
  'other_garden': 'Сад и огород',
  'other_pets': 'Домашние животные',
  'other_collector': 'Коллекционирование',
  'other_craft': 'Ремесла',
  'other_military': 'Военное дело',
  'other_special': 'Специальная литература',
  
  // Драматургия
  'dramaturgy_classic': 'Классическая драматургия',
  'dramaturgy_contemporary': 'Современная драматургия',
  'dramaturgy_drama': 'Драма',
  'dramaturgy_tragedy': 'Трагедия',
  'dramaturgy_comedy': 'Комедия',
  'dramaturgy_vaudeville': 'Водевиль',
  
  // Публицистика
  'nonfiction_publicism': 'Публицистика',
  'nonfiction_biography': 'Биография',
  'nonfiction_memoirs': 'Мемуары',
  'nonfiction_essay': 'Эссе',
  'nonfiction_criticism': 'Критика',
  
  // Религия
  'religion_rel': 'Религия',
  'religion_christianity': 'Христианство',
  'religion_islam': 'Ислам',
  'religion_judaism': 'Иудаизм',
  'religion_buddhism': 'Буддизм',
  'religion_hinduism': 'Индуизм',
  'religion_esoteric': 'Эзотерика',
  'religion_astrology': 'Астрология',
  'religion_magic': 'Магия',
  'religion_yoga': 'Йога',
  'religion_meditation': 'Медитация',
  
  // Хобби
  'hobby_diy': 'Сделай сам',
  'hobby_collecting': 'Коллекционирование',
  'hobby_gardening': 'Садоводство',
  'hobby_cooking': 'Кулинария',
  'hobby_travel': 'Путешествия',
  'hobby_sport': 'Спорт',
  'hobby_hunting': 'Охота',
  'hobby_fishing': 'Рыбалка',
  'hobby_auto': 'Автомобили',
  'hobby_photo': 'Фотография',
  'hobby_music': 'Музыка',
  'hobby_art': 'Искусство',
  'hobby_cinema': 'Кино',
  'hobby_games': 'Игры',
  'hobby_anime': 'Аниме',
  'hobby_manga': 'Манга',
  'hobby_fandom': 'Фэндом',
};
