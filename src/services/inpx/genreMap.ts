/**
 * FB2 genre codes → human-readable names.
 * Generated from genres.lst (Flibusta/MyHomeLib genre reference).
 * Includes all aliases — multiple codes can map to the same genre name.
 */
export const FB2_GENRE_MAP: Record<string, string> = {
  // --- Фантастика ---
  sf: 'Научная Фантастика',
  sf_writing: 'Научная Фантастика',
  romance_sf: 'Научная Фантастика',
  sf_history: 'Альтернативная история',
  sf_action: 'Боевая фантастика',
  sf_epic: 'Эпическая фантастика',
  sf_heroic: 'Героическая фантастика',
  sf_detective: 'Детективная фантастика',
  sf_cyberpunk: 'Киберпанк',
  sf_space: 'Космическая фантастика',
  sf_social: 'Социально-психологическая фантастика',
  sf_su: 'Советская фантастика',
  foreign_sf: 'Зарубежная фантастика',
  utopia: 'Утопия',
  dystopian: 'Антиутопия',
  sf_horror: 'Ужасы и Мистика',
  sf_humor: 'Юмористическая фантастика',
  sf_postapocalyptic: 'Постапокалипсис',
  nsf: 'Ненаучная фантастика',
  magic_school: 'Магическая академия',
  sf_etc: 'Фантастика: прочее',
  sf_all: 'Фантастика: прочее',
  sf_irony: 'Ироническая фантастика',
  sf_mystic: 'Мистика',
  sf_space_opera: 'Космоопера',
  sf_stimpank: 'Стимпанк',
  sf_litrpg: 'РПГ',
  sf_realrpg: 'РеалРПГ',
  hronoopera: 'Хроноопера',
  popadancy: 'Попаданцы',
  popadanec: 'Попаданцы',
  gothic_novel: 'Готический роман',
  sf_industrial_magic: 'Производственная магия',
  boyar_anime: 'Бояръ-аниме',
  dorama: 'Дорама',

  // --- Фэнтези ---
  sf_fantasy: 'Фэнтези',
  fantasy_alt_hist: 'Альтернативная история. Фэнтези',
  adventure_fantasy: 'Приключенческое фэнтези',
  fairy_fantasy: 'Сказочное фэнтези',
  sf_fantasy_city: 'Городское фэнтези',
  dark_fantasy: 'Тёмное фэнтези',
  sf_fantasy_irony: 'Ироническое фэнтези',
  humor_fantasy: 'Ироническое фэнтези',
  historical_fantasy: 'Историческое фэнтези',
  everyday_fantasy: 'Бытовое фэнтези',
  sf_technofantasy: 'Технофэнтези',
  russian_fantasy: 'Русское фэнтези',
  slavic_fantasy: 'Славянское фэнтези',
  asian_fantasy: 'Азиатское фэнтези',
  city_fantasy: 'Городское фэнтези',
  fantasy_fight: 'Боевое фэнтези',
  magician_book: 'Магия / Волшебство',
  vampire_book: 'Вампиры',

  // --- Детективы и Триллеры ---
  detective: 'Детектив',
  det_classic: 'Классический детектив',
  det_police: 'Полицейский детектив',
  det_action: 'Боевик',
  det_irony: 'Иронический детектив',
  fantasy_det: 'Фантастический детектив',
  det_history: 'Исторический детектив',
  det_espionage: 'Шпионский детектив',
  det_crime: 'Криминальный детектив',
  det_political: 'Политический детектив',
  det_maniac: 'Маньяки',
  det_hard: 'Крутой детектив',
  det_artifact: 'Артефакт-детективы',
  thriller: 'Триллер',
  thriller_mystery: 'Мистический триллер',
  det_su: 'Советский детектив',
  love_detective: 'Остросюжетные любовные романы',
  child_det: 'Детские остросюжетные',
  thriller_legal: 'Юридический триллер',
  thriller_medical: 'Медицинский триллер',
  thriller_psychology: 'Психологический триллер',
  thriller_techno: 'Техно триллер',
  det_cozy: 'Дамский детективный роман',
  det_lady: 'Дамский детективный роман',
  det_all: 'Детектив: прочее',
  det_other: 'Детектив: прочее',

  // --- Проза ---
  prose: 'Проза',
  prose_su_classics: 'Советская классическая проза',
  prose_classic: 'Классическая проза',
  prose_history: 'Историческая проза',
  prose_contemporary: 'Современная проза',
  prose_counter: 'Контркультура',
  prose_rus_classic: 'Русская классическая проза',
  prose_military: 'О войне',
  aphorisms: 'Афоризмы',
  essay: 'Эссе',
  story: 'Новелла',
  great_story: 'Повесть',
  short_story: 'Рассказ',
  roman: 'Роман',
  nonf_all: 'Документалистика',
  extravaganza: 'Феерия',
  epistolary_fiction: 'Эпистолярная проза',
  prose_epic: 'Эпопея',
  prose_magic: 'Магический реализм',
  dissident: 'Антисоветская литература',
  sagas: 'Семейный роман/Семейная сага',
  prose_sentimental: 'Сентиментальная проза',
  modern_tale: 'Современная сказка',
  prose_neformatny: 'Неформат',
  prose_abs: 'Абс',
  prose_game: 'Игры',
  comics: 'Комиксы',
  tale_chivalry: 'О рыцарях',
  prose_all: 'Проза: прочее',

  // --- Любовные романы ---
  love: 'О любви',
  love_contemporary: 'Современные любовные романы',
  love_history: 'Исторические любовные романы',
  love_short: 'Короткие любовные романы',
  love_erotica: 'Эротика',
  love_sf: 'Любовно-фантастические романы',
  love_hard: 'Порно',
  love_all: 'О любви: прочее',

  // --- Приключения ---
  adventure: 'Приключения',
  adv_all: 'Приключения',
  adv_western: 'Вестерн',
  adv_history: 'Исторические приключения',
  adv_indian: 'Приключения про индейцев',
  adv_maritime: 'Морские приключения',
  adv_geo: 'Путешествия и география',
  adv_animal: 'Природа и животные',
  adv_modern: 'Современное',
  adv_story: 'Истории',

  // --- Детское ---
  children: 'Детская литература',
  child_all: 'Детская литература',
  child_tale: 'Сказка',
  child_verse: 'Детские стихи',
  child_prose: 'Детская проза',
  child_adv_animal: 'Детское: о животных и природе',
  child_sf: 'Детская фантастика',
  child_sf_space: 'Детская фантастика: космос и пришельцы',
  child_sf_fantasy: 'Фэнтези',
  child_sf_hronoopera: 'Детская фантастика: попаданцы',
  child_sf_horror: 'Детское: ужасы и мистика',
  child_adv: 'Детские приключения',
  child_education: 'Детская образовательная литература',
  child_dramaturgy: 'Драматургия для детей и подростков',
  ya: 'Подростковая литература',
  child_prose_romantic: 'Детское: романтическое',
  child_classical: 'Детская классика',
  child_prose_history: 'Детская историческая литература',
  child_tale_rus: 'Русские сказки',
  child_tale_russian_writers: 'Сказки отечественных писателей',
  child_tale_foreign_writers: 'Сказки зарубежных писателей',
  child_det_children_detectives: 'Детские детективы: дети-сыщики',
  child_det_animal_detectives: 'Детские детективы: животные-сыщики',
  child_det_other: 'Детские детективы: прочее',
  child_prose_humor: 'Детская проза: юмористическая',

  // --- Поэзия. Драматургия ---
  poetry: 'Поэзия',
  dramaturgy: 'Драматургия',
  dramaturgy_all: 'Драматургия',
  fable: 'Басни',
  vers_libre: 'Верлибры',
  visual_poetry: 'Визуальная поэзия',
  lyrics: 'Лирика',
  palindromes: 'Палиндромы',
  song_poetry: 'Песенная поэзия',
  experimental_poetry: 'Экспериментальная поэзия',
  epic_poetry: 'Эпическая поэзия',
  in_verse: 'в стихах',
  drama: 'Драма',
  drama_antique: 'Классическая драма',
  screenplays: 'Киносценарии',
  comedy: 'Комедия',
  mystery: 'Мистерия',
  scenarios: 'Сценарии',
  tragedy: 'Трагедия',
  vaudeville: 'Водевиль',
  poem: 'Поэмы',
  poetry_classical: 'Классика',
  poetry_for_classical: 'Классика',
  poetry_east: 'Восток',
  poetry_modern: 'Современная',
  poetry_for_modern: 'Современная',
  poetry_rus_classical: 'Русская классика',
  poetry_rus_modern: 'Русская современная',
  poetry_all: 'Поэзия: прочее',

  // --- Старинное ---
  antique: 'Старинная литература',
  antique_ant: 'Античная литература',
  antique_european: 'Европейская старинная литература',
  antique_russian: 'Древнерусская литература',
  antique_east: 'Древневосточная литература',
  antique_myths: 'Мифы. Легенды. Эпос',
  antique_all: 'Старинная литература: прочее',

  // --- Наука. Образование ---
  science: 'Научная литература',
  sci_history: 'История',
  sci_psychology: 'Психология',
  psy_theraphy: 'Психотерапия',
  sci_culture: 'Культурология',
  sci_religion: 'Религиоведение',
  sci_philosophy: 'Философия',
  sci_politics: 'Политика',
  sci_business: 'Деловая литература',
  sci_juris: 'Юриспруденция',
  sci_linguistic: 'Языкознание',
  sci_medicine: 'Медицина',
  sci_phys: 'Физика',
  sci_math: 'Математика',
  sci_chem: 'Химия',
  sci_biology: 'Биология',
  sci_tech: 'Технические науки',
  sci_biophys: 'Биофизика',
  sci_biochem: 'Биохимия',
  sci_state: 'Государство и право',
  sci_orgchem: 'Органическая химия',
  sci_anachem: 'Аналитическая химия',
  sci_physchem: 'Физическая химия',
  sci_geo: 'Геология и география',
  sci_cosmos: 'Астрономия и Космос',
  sci_philology: 'Филология',
  sci_pedagogy: 'Педагогика',
  sci_social_studies: 'Обществознание',
  sci_ecology: 'Экология',
  sci_veterinary: 'Ветеринария',
  sci_zoo: 'Зоология',
  sci_botany: 'Ботаника',
  sci_economy: 'Экономика',
  sci_oriental: 'Востоковедение',
  sci_textbook: 'Учебники',
  sci_crib: 'Шпаргалки',
  sci_abstract: 'Рефераты',
  foreign_language: 'Иностранные языки',
  sci_theories: 'Теории',
  tbg_school: 'Школа',
  tbg_higher: 'Высшее образование',
  tbg_secondary: 'Дополнительное образование',
  tbg_computers: 'О компьютерах',
  psy_sex_and_family: 'Секс и семейная психология',
  psy_childs: 'Детская психология',
  sci_all: 'Научная литература: прочее',

  // --- Компьютеры и Интернет ---
  computers: 'Околокомпьютерная литература',
  comp_www: 'Интернет',
  comp_programming: 'Программирование',
  comp_soft: 'Программы',
  comp_db: 'Базы данных',
  comp_osnet: 'ОС и Сети',
  comp_dsp: 'Цифровая обработка сигналов',
  comp_hard: 'Железо',
  comp_all: 'Компьютеры: прочее',

  // --- Справочная литература ---
  reference: 'Справочная литература',
  ref_all: 'Справочная литература',
  ref_encyc: 'Энциклопедии',
  ref_dict: 'Словари',
  ref_ref: 'Справочники',
  ref_guide: 'Руководства',
  geo_guides: 'Путеводители',

  // --- Документальная литература ---
  nonfiction: 'Документальная литература',
  travel_notes: 'Путевые заметки',
  nonf_biography: 'Биографии и Мемуары',
  about_musicians: 'Музыканты. Композиторы. Художники',
  nonf_biography_writers: 'Писатели. Поэты. Драматурги',
  nonf_biography_celebrities: 'Звезды кино. Театра. Балета. Шоу-бизнеса',
  nonf_biography_historical: 'Исторические персоны',
  nonf_publicism: 'Публицистика',
  nonf_criticism: 'Критика',
  design: 'Искусство и Дизайн',
  music: 'Музыка',
  cine: 'Кино',
  theatre: 'Театр',
  nonf_military: 'Военная документалистика и аналитика',
  sci_popular: 'Научпоп',
  nonf_biography_military_figures: 'Военные мемуары',

  // --- Религия и духовность ---
  religion: 'Религия',
  religion_esoterics: 'Эзотерика',
  religion_self: 'Самосовершенствование',
  religion_rel: 'Религиозная литература',
  religion_budda: 'Буддизм',
  religion_christianity: 'Христианство',
  religion_orthodoxy: 'Православие',
  religion_catholicism: 'Католицизм',
  religion_judaism: 'Иудаизм',
  religion_paganism: 'Язычество',
  religion_islam: 'Ислам',
  religion_protestantism: 'Протестантизм',
  religion_hinduism: 'Индуизм',
  religion_all: 'Религия: прочее',

  // --- Антинаука. Мракобесие ---
  sci_medicine_alternative: 'Альтернативная медицина',
  astrology: 'Астрология',
  palmistry: 'Хиромантия',

  // --- Юмор ---
  humor: 'Юмор',
  humor_prose: 'Юмористическая проза',
  humor_verse: 'Юмористические стихи',
  humor_satire: 'Сатира',
  humor_all: 'Юмор: прочее',

  // --- Домоводство (Дом и семья) ---
  home: 'Домоводство',
  home_cooking: 'Кулинария',
  home_pets: 'Домашние животные',
  home_crafts: 'Хобби и ремесла',
  home_entertain: 'Развлечения',
  home_collecting: 'Коллекционирование',
  auto_regulations: 'Автомобили и ПДД',
  home_health: 'Здоровье',
  home_garden: 'Сад и огород',
  home_diy: 'Сделай сам',
  home_sport: 'Спорт',
  sci_psychology_popular: 'Популярная психология',
  home_sex: 'Эротика. Секс',
  family: 'Прочее',
  home_all: 'Прочее',

  // --- Деловая литература ---
  busines: 'Разное',
  accounting: 'Бухучет. Налогообложение. Аудит',
  banking: 'Банковское дело',
  global_economy: 'Внешнеэкономическая деятельность',
  paper_work: 'Делопроизводство',
  org_behavior: 'Корпоративная культура',
  personal_finance: 'Личные финансы',
  small_business: 'Малый бизнес',
  marketing: 'Маркетинг. PR. Реклама',
  real_estate: 'Недвижимость',
  popular_business: 'О бизнесе популярно',
  industries: 'Отраслевые издания',
  job_hunting: 'Поиск работы. Карьера',
  economics_ref: 'Справочники',
  management: 'Управление. Подбор персонала',
  stock: 'Ценные бумаги. Инвестиции',
  economics: 'Экономика',
  trade: 'Торговля',

  // --- Ноты и партитуры ---
  notes: 'Партитуры',

  // --- Техника ---
  tech: 'Техника',
  sci_metal: 'Металлургия',
  sci_radio: 'Радиоэлектроника',
  sci_build: 'Строительство и сопромат',
  sci_transport: 'Транспорт и авиация',
  auto_business: 'Автодело',
  equ_history: 'История техники',
  tech_all: 'Техника: прочее',

  // --- Периодика ---
  periodic: 'Журналы',

  // --- Фольклор ---
  humor_anecdote: 'Анекдоты',
  epic: 'Былины',
  child_folklore: 'Детский фольклор',
  riddles: 'Загадки',
  folk_songs: 'Народные песни',
  folk_tale: 'Народные сказки',
  proverbs: 'Пословицы. Поговорки',
  folklore: 'Фольклор: прочее',
  folklore_all: 'Фольклор: прочее',
  limerick: 'Частушки. Прибаутки. Потешки',

  // --- Военное ---
  military_history: 'Военная история',
  military_arts: 'Боевые искусства',
  military_special: 'Особое',
  military_weapon: 'Оружие',
  military: 'Военное дело: прочее',
  military_all: 'Военное дело: прочее',

  // --- Искусство ---
  art_criticism: 'Критика',
  art_world_culture: 'Мировая культура',
  painting: 'Изобразительное искусство',
  visual_arts: 'Изобразительное искусство',
  architecture_book: 'Архитектура',
  culture_all: 'Культура: прочее',

  // --- Иностранная литература ---
  foreign_antique: 'Классика',
  foreign_children: 'Для детей',
  foreign_prose: 'Проза',

  // --- Прочее ---
  literature_18: '18-й век',
  literature_19: '19-й век',
  literature_20: '20-й век',
  literature_short: 'Малые литературные формы',
  network_literature: 'Сетевая литература',
  diafilm: 'Диафильмы',
  fanfiction: 'Фанфик',
  fan_translation: 'Любительский перевод',
  computer_translation: 'Машинный перевод',
  unfinished: 'Недописанное',
  other: 'Прочее',
  other_all: 'Прочее',
  unordered: 'Неотсортированное',

  // Legacy / fallback
  fairy_tale: 'Сказка',
  unrecognised: 'Неизвестный жанр',
};

/**
 * Genre group hierarchy: genre code → group display name.
 */
export const FB2_GENRE_GROUP_MAP: Record<string, string> = {
  // Фантастика
  sf: 'Фантастика', sf_writing: 'Фантастика', romance_sf: 'Фантастика',
  sf_history: 'Фантастика', sf_action: 'Фантастика', sf_epic: 'Фантастика',
  sf_heroic: 'Фантастика', sf_detective: 'Фантастика', sf_cyberpunk: 'Фантастика',
  sf_space: 'Фантастика', sf_social: 'Фантастика', sf_su: 'Фантастика',
  foreign_sf: 'Фантастика', utopia: 'Фантастика', dystopian: 'Фантастика',
  sf_horror: 'Фантастика', sf_humor: 'Фантастика', sf_postapocalyptic: 'Фантастика',
  nsf: 'Фантастика', magic_school: 'Фантастика', sf_etc: 'Фантастика', sf_all: 'Фантастика',
  sf_irony: 'Фантастика', sf_mystic: 'Фантастика', sf_space_opera: 'Фантастика',
  sf_stimpank: 'Фантастика', sf_litrpg: 'Фантастика', sf_realrpg: 'Фантастика',
  hronoopera: 'Фантастика', popadancy: 'Фантастика', popadanec: 'Фантастика',
  gothic_novel: 'Фантастика', sf_industrial_magic: 'Фантастика',
  boyar_anime: 'Фантастика', dorama: 'Фантастика',

  // Фэнтези
  sf_fantasy: 'Фэнтези', fantasy_alt_hist: 'Фэнтези', adventure_fantasy: 'Фэнтези',
  fairy_fantasy: 'Фэнтези', sf_fantasy_city: 'Фэнтези', dark_fantasy: 'Фэнтези',
  sf_fantasy_irony: 'Фэнтези', humor_fantasy: 'Фэнтези', historical_fantasy: 'Фэнтези',
  everyday_fantasy: 'Фэнтези', sf_technofantasy: 'Фэнтези', russian_fantasy: 'Фэнтези',
  slavic_fantasy: 'Фэнтези', asian_fantasy: 'Фэнтези',
  city_fantasy: 'Фэнтези', fantasy_fight: 'Фэнтези',
  magician_book: 'Фэнтези', vampire_book: 'Фэнтези',

  // Детективы и Триллеры
  detective: 'Детективы и Триллеры', det_classic: 'Детективы и Триллеры',
  det_police: 'Детективы и Триллеры', det_action: 'Детективы и Триллеры',
  det_irony: 'Детективы и Триллеры', fantasy_det: 'Детективы и Триллеры',
  det_history: 'Детективы и Триллеры', det_espionage: 'Детективы и Триллеры',
  det_crime: 'Детективы и Триллеры', det_political: 'Детективы и Триллеры',
  det_maniac: 'Детективы и Триллеры', det_hard: 'Детективы и Триллеры',
  det_artifact: 'Детективы и Триллеры', thriller: 'Детективы и Триллеры',
  thriller_mystery: 'Детективы и Триллеры', det_su: 'Детективы и Триллеры',
  love_detective: 'Детективы и Триллеры', child_det: 'Детективы и Триллеры',
  thriller_legal: 'Детективы и Триллеры', thriller_medical: 'Детективы и Триллеры',
  thriller_psychology: 'Детективы и Триллеры', thriller_techno: 'Детективы и Триллеры',
  det_cozy: 'Детективы и Триллеры', det_lady: 'Детективы и Триллеры',
  det_all: 'Детективы и Триллеры', det_other: 'Детективы и Триллеры',

  // Проза
  prose: 'Проза', prose_su_classics: 'Проза', prose_classic: 'Проза',
  prose_history: 'Проза', prose_contemporary: 'Проза', prose_counter: 'Проза',
  prose_rus_classic: 'Проза', prose_military: 'Проза', aphorisms: 'Проза',
  essay: 'Проза', story: 'Проза', great_story: 'Проза', short_story: 'Проза',
  roman: 'Проза', nonf_all: 'Проза', extravaganza: 'Проза',
  epistolary_fiction: 'Проза', prose_epic: 'Проза', prose_magic: 'Проза',
  dissident: 'Проза', sagas: 'Проза', prose_sentimental: 'Проза',
  modern_tale: 'Проза', prose_neformatny: 'Проза', prose_abs: 'Проза',
  prose_game: 'Проза', comics: 'Проза', tale_chivalry: 'Проза', prose_all: 'Проза',

  // Любовные романы
  love: 'Любовные романы', love_contemporary: 'Любовные романы',
  love_history: 'Любовные романы', love_short: 'Любовные романы',
  love_erotica: 'Любовные романы', love_sf: 'Любовные романы',
  love_hard: 'Любовные романы', love_all: 'Любовные романы',

  // Приключения
  adventure: 'Приключения', adv_all: 'Приключения', adv_western: 'Приключения',
  adv_history: 'Приключения', adv_indian: 'Приключения', adv_maritime: 'Приключения',
  adv_geo: 'Приключения', adv_animal: 'Приключения', adv_modern: 'Приключения',
  adv_story: 'Приключения',

  // Детское
  children: 'Детское', child_all: 'Детское', child_tale: 'Детское',
  child_verse: 'Детское', child_prose: 'Детское', child_adv_animal: 'Детское',
  child_sf: 'Детское', child_sf_space: 'Детское', child_sf_fantasy: 'Детское',
  child_sf_hronoopera: 'Детское', child_sf_horror: 'Детское', child_adv: 'Детское',
  child_education: 'Детское', child_dramaturgy: 'Детское', ya: 'Детское',
  child_prose_romantic: 'Детское', child_classical: 'Детское',
  child_prose_history: 'Детское', child_tale_rus: 'Детское',
  child_tale_russian_writers: 'Детское', child_tale_foreign_writers: 'Детское',
  child_det_children_detectives: 'Детское', child_det_animal_detectives: 'Детское',
  child_det_other: 'Детское', child_prose_humor: 'Детское',

  // Поэзия. Драматургия
  poetry: 'Поэзия. Драматургия', dramaturgy: 'Поэзия. Драматургия',
  dramaturgy_all: 'Поэзия. Драматургия', fable: 'Поэзия. Драматургия',
  vers_libre: 'Поэзия. Драматургия', visual_poetry: 'Поэзия. Драматургия',
  lyrics: 'Поэзия. Драматургия', palindromes: 'Поэзия. Драматургия',
  song_poetry: 'Поэзия. Драматургия', experimental_poetry: 'Поэзия. Драматургия',
  epic_poetry: 'Поэзия. Драматургия', in_verse: 'Поэзия. Драматургия',
  drama: 'Поэзия. Драматургия', drama_antique: 'Поэзия. Драматургия',
  screenplays: 'Поэзия. Драматургия', comedy: 'Поэзия. Драматургия',
  mystery: 'Поэзия. Драматургия', scenarios: 'Поэзия. Драматургия',
  tragedy: 'Поэзия. Драматургия', vaudeville: 'Поэзия. Драматургия',
  poem: 'Поэзия. Драматургия', poetry_classical: 'Поэзия. Драматургия',
  poetry_for_classical: 'Поэзия. Драматургия', poetry_east: 'Поэзия. Драматургия',
  poetry_modern: 'Поэзия. Драматургия', poetry_for_modern: 'Поэзия. Драматургия',
  poetry_rus_classical: 'Поэзия. Драматургия', poetry_rus_modern: 'Поэзия. Драматургия',
  poetry_all: 'Поэзия. Драматургия',

  // Старинное
  antique: 'Старинное', antique_ant: 'Старинное', antique_european: 'Старинное',
  antique_russian: 'Старинное', antique_east: 'Старинное', antique_myths: 'Старинное',
  antique_all: 'Старинное',

  // Наука. Образование
  science: 'Наука. Образование', sci_history: 'Наука. Образование',
  sci_psychology: 'Наука. Образование', psy_theraphy: 'Наука. Образование',
  sci_culture: 'Наука. Образование', sci_religion: 'Наука. Образование',
  sci_philosophy: 'Наука. Образование', sci_politics: 'Наука. Образование',
  sci_business: 'Наука. Образование', sci_juris: 'Наука. Образование',
  sci_linguistic: 'Наука. Образование', sci_medicine: 'Наука. Образование',
  sci_phys: 'Наука. Образование', sci_math: 'Наука. Образование',
  sci_chem: 'Наука. Образование', sci_biology: 'Наука. Образование',
  sci_tech: 'Наука. Образование', sci_biophys: 'Наука. Образование',
  sci_biochem: 'Наука. Образование', sci_state: 'Наука. Образование',
  sci_orgchem: 'Наука. Образование', sci_anachem: 'Наука. Образование',
  sci_physchem: 'Наука. Образование', sci_geo: 'Наука. Образование',
  sci_cosmos: 'Наука. Образование', sci_philology: 'Наука. Образование',
  sci_pedagogy: 'Наука. Образование', sci_social_studies: 'Наука. Образование',
  sci_ecology: 'Наука. Образование', sci_veterinary: 'Наука. Образование',
  sci_zoo: 'Наука. Образование', sci_botany: 'Наука. Образование',
  sci_economy: 'Наука. Образование', sci_oriental: 'Наука. Образование',
  sci_textbook: 'Наука. Образование', sci_crib: 'Наука. Образование',
  sci_abstract: 'Наука. Образование', foreign_language: 'Наука. Образование',
  sci_theories: 'Наука. Образование', tbg_school: 'Наука. Образование',
  tbg_higher: 'Наука. Образование', tbg_secondary: 'Наука. Образование',
  tbg_computers: 'Наука. Образование', psy_sex_and_family: 'Наука. Образование',
  psy_childs: 'Наука. Образование', sci_all: 'Наука. Образование',

  // Антинаука
  sci_medicine_alternative: 'Антинаука. Мракобесие',
  astrology: 'Антинаука. Мракобесие',
  palmistry: 'Антинаука. Мракобесие',

  // Компьютеры и Интернет
  computers: 'Компьютеры и Интернет', comp_www: 'Компьютеры и Интернет',
  comp_programming: 'Компьютеры и Интернет', comp_soft: 'Компьютеры и Интернет',
  comp_db: 'Компьютеры и Интернет', comp_osnet: 'Компьютеры и Интернет',
  comp_dsp: 'Компьютеры и Интернет', comp_hard: 'Компьютеры и Интернет',
  comp_all: 'Компьютеры и Интернет',

  // Справочная литература
  reference: 'Справочная литература', ref_all: 'Справочная литература',
  ref_encyc: 'Справочная литература', ref_dict: 'Справочная литература',
  ref_ref: 'Справочная литература', ref_guide: 'Справочная литература',
  geo_guides: 'Справочная литература',

  // Документальная литература
  nonfiction: 'Документальная литература', travel_notes: 'Документальная литература',
  nonf_biography: 'Документальная литература', about_musicians: 'Документальная литература',
  nonf_biography_writers: 'Документальная литература',
  nonf_biography_celebrities: 'Документальная литература',
  nonf_biography_historical: 'Документальная литература',
  nonf_publicism: 'Документальная литература', nonf_criticism: 'Документальная литература',
  design: 'Документальная литература', music: 'Документальная литература',
  cine: 'Документальная литература', theatre: 'Документальная литература',
  nonf_military: 'Документальная литература', sci_popular: 'Документальная литература',
  nonf_biography_military_figures: 'Документальная литература',

  // Религия и духовность
  religion: 'Религия и духовность', religion_esoterics: 'Религия и духовность',
  religion_self: 'Религия и духовность', religion_rel: 'Религия и духовность',
  religion_budda: 'Религия и духовность', religion_christianity: 'Религия и духовность',
  religion_orthodoxy: 'Религия и духовность', religion_catholicism: 'Религия и духовность',
  religion_judaism: 'Религия и духовность', religion_paganism: 'Религия и духовность',
  religion_islam: 'Религия и духовность', religion_protestantism: 'Религия и духовность',
  religion_hinduism: 'Религия и духовность', religion_all: 'Религия и духовность',

  // Юмор
  humor: 'Юмор', humor_prose: 'Юмор', humor_verse: 'Юмор',
  humor_satire: 'Юмор', humor_all: 'Юмор',

  // Домоводство
  home: 'Домоводство (Дом и семья)', home_cooking: 'Домоводство (Дом и семья)',
  home_pets: 'Домоводство (Дом и семья)', home_crafts: 'Домоводство (Дом и семья)',
  home_entertain: 'Домоводство (Дом и семья)', home_collecting: 'Домоводство (Дом и семья)',
  auto_regulations: 'Домоводство (Дом и семья)', home_health: 'Домоводство (Дом и семья)',
  home_garden: 'Домоводство (Дом и семья)', home_diy: 'Домоводство (Дом и семья)',
  home_sport: 'Домоводство (Дом и семья)', sci_psychology_popular: 'Домоводство (Дом и семья)',
  home_sex: 'Домоводство (Дом и семья)', family: 'Домоводство (Дом и семья)',
  home_all: 'Домоводство (Дом и семья)',

  // Деловая литература
  busines: 'Деловая литература', accounting: 'Деловая литература',
  banking: 'Деловая литература', global_economy: 'Деловая литература',
  paper_work: 'Деловая литература', org_behavior: 'Деловая литература',
  personal_finance: 'Деловая литература', small_business: 'Деловая литература',
  marketing: 'Деловая литература', real_estate: 'Деловая литература',
  popular_business: 'Деловая литература', industries: 'Деловая литература',
  job_hunting: 'Деловая литература', economics_ref: 'Деловая литература',
  management: 'Деловая литература', stock: 'Деловая литература',
  economics: 'Деловая литература', trade: 'Деловая литература',

  // Ноты
  notes: 'Ноты и партитуры',

  // Техника
  tech: 'Техника', sci_metal: 'Техника', sci_radio: 'Техника',
  sci_build: 'Техника', sci_transport: 'Техника', auto_business: 'Техника',
  equ_history: 'Техника', tech_all: 'Техника',

  // Периодика
  periodic: 'Периодика',

  // Фольклор
  humor_anecdote: 'Фольклор', epic: 'Фольклор', child_folklore: 'Фольклор',
  riddles: 'Фольклор', folk_songs: 'Фольклор', folk_tale: 'Фольклор',
  proverbs: 'Фольклор', folklore: 'Фольклор', folklore_all: 'Фольклор',
  limerick: 'Фольклор',

  // Военное
  military_history: 'Военное', military_arts: 'Военное', military_special: 'Военное',
  military_weapon: 'Военное', military: 'Военное', military_all: 'Военное',

  // Искусство
  art_criticism: 'Искусство', art_world_culture: 'Искусство',
  painting: 'Искусство', visual_arts: 'Искусство',
  architecture_book: 'Искусство', culture_all: 'Искусство',

  // Иностранная литература
  foreign_antique: 'Иностранная литература', foreign_children: 'Иностранная литература',
  foreign_prose: 'Иностранная литература',

  // Прочее
  literature_18: 'Прочее', literature_19: 'Прочее', literature_20: 'Прочее', literature_short: 'Прочее',
  network_literature: 'Прочее', diafilm: 'Прочее', fanfiction: 'Прочее',
  fan_translation: 'Прочее', computer_translation: 'Прочее', unfinished: 'Прочее',
  other: 'Прочее', other_all: 'Прочее', unordered: 'Прочее',
};

/**
 * Reverse map: display name → group display name.
 * Built from FB2_GENRE_MAP + FB2_GENRE_GROUP_MAP.
 */
export const GENRE_DISPLAY_TO_GROUP: Record<string, string> = (() => {
  const result: Record<string, string> = {};
  for (const code of Object.keys(FB2_GENRE_MAP)) {
    const displayName = FB2_GENRE_MAP[code];
    const group = FB2_GENRE_GROUP_MAP[code];
    if (group && !result[displayName]) {
      result[displayName] = group;
    }
  }
  return result;
})();

/**
 * INPX genre hierarchy: groups with their genre display names.
 * Used by FilterPanel to render INPX genres in a tree.
 * Each display name appears in exactly one group (first match wins via GENRE_DISPLAY_TO_GROUP).
 */
export const INPX_GENRE_HIERARCHY: { group: string; genres: string[] }[] = (() => {
  const groupMap = new Map<string, Set<string>>();
  // Use GENRE_DISPLAY_TO_GROUP (already deduped) as the source of truth
  for (const [displayName, group] of Object.entries(GENRE_DISPLAY_TO_GROUP)) {
    if (!groupMap.has(group)) groupMap.set(group, new Set());
    groupMap.get(group)!.add(displayName);
  }
  return Array.from(groupMap.entries())
    .map(([group, genres]) => ({ group, genres: Array.from(genres).sort() }))
    .sort((a, b) => a.group.localeCompare(b.group));
})();

/**
 * Map FB2 genre codes to human-readable names.
 * Unknown codes are returned as-is.
 */
export function mapGenres(codes: string[]): string[] {
  return codes.map((code) => FB2_GENRE_MAP[code] || code);
}

/**
 * Get the group name for a genre code.
 * Returns undefined if the code is unknown.
 */
export function getGenreGroup(code: string): string | undefined {
  return FB2_GENRE_GROUP_MAP[code];
}
