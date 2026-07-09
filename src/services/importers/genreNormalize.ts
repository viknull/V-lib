/**
 * Genre normalization for catalogDb imports.
 *
 * catalogDb stores free-form tags as genres — many are junk, duplicates,
 * technology names, or overly specific labels. This module maps them to
 * a curated set of ~85 genres organized into 13 groups.
 *
 * Flow:
 *   dirty genre string
 *     → GENRE_MAP lookup (exact, case-insensitive)
 *     → regex rules (JUNK_RE → discard, TAG_RE → move to tags)
 *     → fallback: keep as-is if short enough, else discard
 */

// ─── Types ───────────────────────────────────────────────────────────────────

export interface NormalizedGenre {
  genre: string;
  group: string;
}

export interface NormResult {
  /** null = discard */
  mapped: NormalizedGenre | null;
  /** non-null = move to tags instead of genres */
  tag: string | null;
}

// ─── Groups ──────────────────────────────────────────────────────────────────

export const GROUPS = {
  PROG: 'Языки и технологии программирования',
  AI: 'Искусственный интеллект',
  NET: 'Сети и системное администрирование',
  SEC: 'Информационная безопасность',
  HW: 'Аппаратное обеспечение и электроника',
  GFX: 'Графика и дизайн',
  MATH: 'Математика и информатика',
  PHYS: 'Физика',
  ENG: 'Техника, машины и инженерия',
  SCI: 'Естественные науки',
  BIZ: 'Бизнес и управление',
  HUM: 'Общество и человек',
  FIC: 'Проза',
  SCIFI: 'Фантастика',
  FANTASY: 'Фэнтези',
  MISC: 'Общее',
} as const;

const G = GROUPS;

// ─── Curated genre map ───────────────────────────────────────────────────────
// Key: uppercase dirty name from catalogDb → { genre, group }
// Multiple dirty names can map to the same clean genre.

const _map: Array<[string[], NormalizedGenre]> = [

  // ══════════════════════════════════════════════════════════════
  // Программирование
  // ══════════════════════════════════════════════════════════════

  // Общее программирование
  [[
    'ПРОГРАММИРОВАНИЕ, ПРОГРАММЫ, БАЗЫ ДАННЫХ',
    'ПРОГРАММИРОВАНИЕ, ПРОГРАММЫ, БАЗЫ ДАННЫХ',
    'ИНФОРМАТИКА (ПРОГРАММИРОВАНИЕ)',
    'SOFTWARE DESIGN & ENGINEERING',
    'SOFTWARE DESIGN, TESTING & ENGINEERING',
    'LANGUAGES & TOOLS',
    'INTRODUCTORY & BEGINNING',
    'PROGRAMMING & APP DEVELOPMENT',
    'COMPUTERS & TECHNOLOGY',
    'ЗАРУБЕЖНАЯ КОМПЬЮТЕРНАЯ, ОКОЛОКОМПЬЮТЕРНАЯ ЛИТЕРАТУРА',
    'КОМПЬЮТЕРЫ: ПРОЧЕЕ',
    'СИ',
    'IT', 'AI', 'GO', 'JS', 'ML', 'QA', 'VB', 'DB', 'CS', 'PR', 'UX',
  ], { genre: 'Общее программирование', group: G.PROG }],

  // Языки программирования
  [[
    'C / C++',
    'C & C++',
    'C & C++ WINDOWS PROGRAMMING',
    'ПРОГРАММИРОВАНИЕ НА C / C++',
    'C++ ПАРАЛЛЕЛЬНЫЕ ВЫЧИСЛЕНИЯ',
    '97',  // id=97 "C & C++"
  ], { genre: 'C / C++', group: G.PROG }],

  [['ПРОГРАММИРОВАНИЕ НА JAVA', 'COMPUTERS -- PROGRAMMING LANGUAGES -- JAVA',
    'COMPUTERS--PROGRAMMING LANGUAGES--JAVA', 'JAVA (COMPUTER PROGRAM LANGUAGE)',
  ], { genre: 'Java', group: G.PROG }],

  [['ПРОГРАММИРОВАНИЕ НА PYTHON', 'ПРОГРАММИРОВАНИЕ, PYTHON', 'PYTHON, ALGORITHMS',
    'PYTHON ONE-LINERS', 'PYTHON, ЯЗЫК ПРОГРАММИРОВАНИЯ',
  ], { genre: 'Python', group: G.PROG }],

  [['COMPUTERS -- PROGRAMMING LANGUAGES -- JAVASCRIPT', 'COMPUTERS--PROGRAMMING LANGUAGES--JAVASCRIPT',
    'JАVASCRIPT',  // note: Cyrillic А
  ], { genre: 'JavaScript', group: G.PROG }],

  [['ПРОГРАММИРОВАНИЕ НА PASCAL / DELPHI', 'BORLAND DELPHI / CODEGEAR DELPHI',
  ], { genre: 'Pascal / Delphi', group: G.PROG }],

  [['ПРОГРАММИРОВАНИЕ НА FORTRAN'], { genre: 'Fortran', group: G.PROG }],
  [['ПРОГРАММИРОВАНИЕ НА ASSEMBLER'], { genre: 'Assembler', group: G.PROG }],
  [['.NET', '.NET CORE'], { genre: '.NET', group: G.PROG }],
  [['1C', '1С', '1С:ПРЕДПРИЯТИЕ'], { genre: '1С', group: G.PROG }],

  // Паттерны и архитектура
  [[
    'OBJECT-ORIENTED PROGRAMMING', 'OBJECT-ORIENTED DESIGN', 'OBJECT-ORIENTED SOFTWARE DESIGN',
  ], { genre: 'Объектно-ориентированное программирование', group: G.PROG }],

  [[
    'DOMAIN-DRIVEN DESIGN',
  ], { genre: 'Паттерны и архитектура', group: G.PROG }],

  [['ANTI-PATTERNS'], { genre: 'Паттерны и архитектура', group: G.PROG }],

  [[
    'MODEL-VIEW-CONTROLLER PATTERN', 'MODEL-VIEW-CONNECTOR',
    'EVENT-DRIVEN ARCHITECTURE', 'EVENT-DRIVEN MICROSERVICES',
    'EVENT-DRIVEN PROCESSING', 'EVENT-DRIVEN PROGRAMMING',
    'SERVICE-ORIENTED ARCHITECTURE', 'COMMAND-QUERY RESPONSIBILITY SEGREGATION',
    'ASPECT-ORIENTED PROGRAMMING',
  ], { genre: 'Паттерны и архитектура', group: G.PROG }],

  [['TYPE-DRIVEN DEVELOPMENT'], { genre: 'Паттерны и архитектура', group: G.PROG }],

  // Базы данных
  [[
    'БД', 'DB, SQL', 'БАЗЫ ДАННЫХ, SQL', 'ЯЗЫК SQL',
    'MYSQL / MARIADB', 'ADO.NET / LINQ',
    'DATABASE STORAGE & DESIGN', 'DATA MODELING & DESIGN',
    'ENTITY-RELATIONSHIP MODEL', 'E-R MODELING',
    'БУХГАЛТЕРСКИЕ ИНФОРМАЦИОННЫЕ СИСТЕМЫ (1С, ГАРАНТ И ДР.)',
  ], { genre: 'Базы данных', group: G.PROG }],

  // Веб-разработка
  [[
    'HTML / CSS / JAVASCRIPT', 'HTML5 / CSS3',
    'BACK-END DEVELOPMENT', 'FULL-STACK DEVELOPMENT',
    'СИСТЕМЫ CMS / CMF', 'ПРОГРАММИРОВАНИЕ ДЛЯ WEB',
    'WEB DEVELOPMENT & DESIGN',
    'ASP.NET CORE, MVC, DOCKER, AZURE WEB APPS, VISUAL STUDIO, VISUAL STUDIO CODE, C#, JAVASCRIPT, TYPESCRIPT, ENTITY FRAMEWORK',
    'JAVASCRIPTЖ WEB APPLICATIONSЖ ANGULARЖ TYPESCRIPTЖ TESTING',
  ], { genre: 'Веб-разработка', group: G.PROG }],

  // Мобильная разработка
  [[
    'IOS / IPHONE / IPAD / IPOD', 'MOBILE PHONES, TABLETS & E-READERS',
    'CROSS-PLATFORM DEVELOPMENT',
  ], { genre: 'Мобильная разработка', group: G.PROG }],

  // Разработка игр
  [[
    'COMPUTER GAMES -- PROGRAMMING', 'COMPUTER GAMES--PROGRAMMING',
    'VIDEO GAMES -- DESIGN', 'VIDEO GAMES--DESIGN',
    'LEVEL DESIGN (COMPUTER SCIENCE)', 'UNREALSCRIPT (COMPUTER PROGRAM LANGUAGE)',
  ], { genre: 'Разработка игр', group: G.PROG }],

  // Тестирование
  [[
    'TEST-DRIVEN DEVELOPMENT', 'TEST-DRIVEN SECURITY',
    'A/B TESTING', 'WHITE-BOX TESTING', 'BLACK-BOX TESTING',
    'GREY-BOX TESTING', 'PROPERTY-BASED TESTING',
  ], { genre: 'Тестирование', group: G.PROG }],

  // DevOps
  [[
    'CI/CD', 'AGILE / XP / SCRUM', 'УПРАВЛЕНИЕ IT-ПРОЕКТАМИ',
  ], { genre: 'DevOps и управление проектами', group: G.PROG }],

  // Параллельные вычисления
  [[
    'MULTI-THREADING', 'CUDA / OPENCL',
  ], { genre: 'Параллельные вычисления', group: G.PROG }],

  // Алгоритмы
  [[
    "DIJKSTRA'S ALGORITHM", 'UNION-FIND TREES',
    'CONTEXT-FREE LANGUAGES', 'CONTEXT-SENSITIVE LANGUAGES',
    'NP-HARDNESS', 'FULL-TEXT SEARCH',
    'DOMAIN-SPECIFIC LANGUAGES',
  ], { genre: 'Алгоритмы и структуры данных', group: G.PROG }],

  // ══════════════════════════════════════════════════════════════
  // Искусственный интеллект
  // ══════════════════════════════════════════════════════════════

  [[
    'AI & MACHINE LEARNING', 'PYTHON, MACHINE LEARNING',
    'MACHINE LEARNING, PYTHON', 'SCIKIT-LEARN',
    'SEMI-SUPERVISED LEARNING', 'META-LEARNING',
    "NAÏVE BAYES",
  ], { genre: 'Машинное обучение', group: G.AI }],

  [[
    'LONG SHORT-TERM MEMORY', 'FEED-FORWARD NEURAL NETWORKS',
    'BACK-PROPAGATION', 'DEEP Q-NETWORKS',
    'НЕЙРОCЕТИ',
  ], { genre: 'Глубокое обучение и нейросети', group: G.AI }],

  [['COMPUTER VISION & PATTERN RECOGNITION'], { genre: 'Компьютерное зрение', group: G.AI }],

  [[
    'DATABASES & BIG DATA', 'COMPUTATIONAL SCIENCE AND ENGINEERING, PYTHON',
  ], { genre: 'Обработка данных', group: G.AI }],

  [[
    'Q-LEARNING', 'ACTOR-CRITIC METHOD',
    'MODEL-BASED REINFORCEMENT LEARNING', 'MODEL-FREE REINFORCEMENT LEARNING',
    'MULTI-AGENT REINFORCEMENT LEARNING', 'MULTI-AGENT SYSTEMS',
    'N-STEP ALGORITHMS',
  ], { genre: 'Обучение с подкреплением', group: G.AI }],

  [['GPT-3', 'DALL-E'], { genre: 'Генеративный ИИ', group: G.AI }],

  [[
    'ИИ', 'ИСКУССТВЕННЫЙ ИНТЕЛЛЕКТ, МАШИННОЕ ОБУЧЕНИЕ, ГЛУБОКОЕ ОБУЧЕНИЕ, НЕЙРОННЫЕ СЕТИ, МУЛЬТИАГЕНТНАЯ СИСТЕМА, ТЕОРИЯ ИГР',
    'SEQUENCE-TO-SEQUENCE MODELS',
    'SELF-DRIVING CARS',
  ], { genre: 'ИИ: общее', group: G.AI }],

  // ══════════════════════════════════════════════════════════════
  // Сети и системное администрирование
  // ══════════════════════════════════════════════════════════════

  [[
    'ОС', 'OS', 'LINUX / UNIX', 'OPERATING SYSTEMS (COMPUTERS)',
    'СИСТЕМНОЕ ПРОГРАММНОЕ ОБЕСПЕЧЕНИЕ (СПО)',
  ], { genre: 'Операционные системы', group: G.NET }],

  [[
    'TCP/IP', 'WI-FI', 'HTTP (COMPUTER NETWORK PROTOCOL)',
    'NETWORKING & CLOUD COMPUTING', 'NETWORKING & SYSTEM ADMINISTRATION',
    'I²C BUS',
  ], { genre: 'Сети и протоколы', group: G.NET }],

  [['CLOUD-NATIVE APPLICATIONS', 'FUNCTION-AS-A-SERVICE'], { genre: 'Облачные технологии', group: G.NET }],

  [[
    'ОС И СЕТИ, ИНТЕРНЕТ', 'ИНТЕРНЕТ-ТЕХНОЛОГИИ',
    'ИНТЕРНЕТ. СЕТЕВЫЕ ТЕХНОЛОГИИ',
    'INTERNET, GROUPWARE, & TELECOMMUNICATIONS',
    'E-MAIL',
  ], { genre: 'Интернет-технологии', group: G.NET }],

  [['APIS & OPERATING ENVIRONMENTS'], { genre: 'API и системные среды', group: G.NET }],

  // ══════════════════════════════════════════════════════════════
  // Информационная безопасность
  // ══════════════════════════════════════════════════════════════

  [[
    'PUBLIC-KEY CRYPTOGRAPHY', 'PRIVATE-KEY CRYPTOGRAPHY',
    'DIFFIE-HELLMAN FUNCTION', "SHOR'S FACTORING ALGORITHM",
    'POST-QUANTUM CRYPTOGRAPHY', 'SSL/TLS',
    "LET'S ENCRYPT",
    'COMPUTER CRYPTOGRAPHY, COMPUTER HACKING, WEB ENCRYPTION, QUANTUM COMPUTING',
  ], { genre: 'Криптография', group: G.SEC }],

  [[
    'POST-EXPLOITATION', 'AIRCRACK-NG',
  ], { genre: 'Тестирование безопасности', group: G.SEC }],

  [[
    'ИБ', 'SECURITY & ENCRYPTION', 'PRIVACY & ONLINE SAFETY',
    'CROSS-SITE REQUEST FORGERY', 'SERVER-SIDE REQUEST FORGERY',
    'ПРОГРАММНО-АППАРАТНЫЕ СРЕДСТВА ОБЕСПЕЧЕНИЯ ИБ',
    'ОРГАНИЗАЦИОННО-ПРАВОВОЕ ОБЕСПЕЧЕНИЕ ИБ',
    'ИНСАЙД И СИСТЕМЫ ПРЕДОТВРАЩЕНИЯ УТЕЧЕК ИНФОРМАЦИИ (DLP-СИСТЕМЫ)',
  ], { genre: 'Защита информации', group: G.SEC }],

  // ══════════════════════════════════════════════════════════════
  // Аппаратное обеспечение и электроника
  // ══════════════════════════════════════════════════════════════

  [[
    'ARDUINO / FREEDUINO', 'ARDUINO, RASPBERRY, PI, PYTHON',
    'AVR / ATTINY / ATMEGA / ATXMEGA',
    'MCU, ARM, CORTEX-M, STM32', 'BBC MICRO:BIT',
    'МИКРОПРОЦЕССОРНЫЕ СИСТЕМЫ (МПС)',
  ], { genre: 'Микроконтроллеры', group: G.HW }],

  [[
    "КОМПЬЮТЕРНОЕ 'ЖЕЛЕЗО' (АППАРАТНОЕ ОБЕСПЕЧЕНИЕ), ЦИФРОВАЯ ОБРАБОТКА СИГНАЛОВ",
    'АППАРАТНОЕ ОБЕСПЕЧЕНИЕ / ЖЕЛЕЗО',
    'SYSTEMVERILOG, FPGA', 'ЯЗЫКИ ОПИСАНИЯ АППАРАТУРЫ (HDL)',
    'ВЫЧИСЛИТЕЛЬНЫЕ МАШИНЫ, СИСТЕМЫ И СЕТИ (ВМСС)',
    'FLIP-FLOPS', 'X86-64 ARCHITECTURE',
  ], { genre: 'Цифровая электроника', group: G.HW }],

  [[
    'СВЧ-ТЕХНИКА', 'АНТЕННО-ФИДЕРНЫЕ УСТРОЙСТВА',
    'ВОЛОКОННО-ОПТИЧЕСКИЕ СИСТЕМЫ ПЕРЕДАЧИ',
    'ОСНОВЫ РАДИОТЕХНИКИ, ЦЕПИ И СИГНАЛЫ',
    'Z-WAVE',
  ], { genre: 'Радиотехника и связь', group: G.HW }],

  [['3D PRINTING', 'DO-IT-YOURSELF', 'HARDWARE & DIY'], { genre: '3D-печать и DIY', group: G.HW }],

  [[
    'ROBOTICS & AUTOMATION',
    'АТПП, АСУТП, SCADA',
    'ТЕОРИЯ АВТОМАТИЧЕСКОГО УПРАВЛЕНИЯ (ТАУ)',
    'КОНТРОЛЬНО-ИЗМЕРИТЕЛЬНЫЕ ПРИБОРЫ И АВТОМАТИКА',
    'CYBER-PHYSICAL SYSTEMS',
  ], { genre: 'Робототехника и автоматика', group: G.HW }],

  [['P-CAD / DIPTRACE'], { genre: 'САПР электроники', group: G.HW }],

  // ══════════════════════════════════════════════════════════════
  // Графика и дизайн
  // ══════════════════════════════════════════════════════════════

  [[
    '2D', '3D', '2D GRAPHICS', '3D GRAPHICS',
    '3D ГРАФИКА / 3D МОДЕЛИРОВАНИЕ',
    'AUTODESK AUTOCAD / AUTOLISP',
  ], { genre: '2D/3D графика', group: G.GFX }],

  [[
    'ВЕБ-ДИЗАЙН', 'WEB-ДИЗАЙН', 'WEB SITES -- DESIGN',
  ], { genre: 'Веб-дизайн', group: G.GFX }],

  [[
    'GRAPHICS & MULTIMEDIA', 'GRAPHICS &', 'ОБРАБОТКА МЕДИА-ДАННЫХ',
  ], { genre: 'Мультимедиа', group: G.GFX }],

  [[
    'DESIGN & GRAPHICS', 'ДЕКОРАТИВНО-ПРИКЛАДНОЕ ИСКУССТВО',
    'КОРПОРАТИВНЫЙ СТИЛЬ (АЙДЕНТИКА)',
    'ИСКУССТВО, ИСКУССТВОВЕДЕНИЕ, ДИЗАЙН',
  ], { genre: 'Дизайн и искусство', group: G.GFX }],

  // ══════════════════════════════════════════════════════════════
  // Математика и информатика
  // ══════════════════════════════════════════════════════════════

  [['ВЫСШАЯ МАТЕМАТИКА (ОСНОВЫ)'], { genre: 'Высшая математика', group: G.MATH }],

  [['COMPUTER SCIENCE, GENERAL', 'ИНФОРМАТИКА (НАЧАЛЬНЫЙ КУРС)'], { genre: 'Информатика', group: G.MATH }],

  [[
    'MATHEMATICAL & STATISTICAL',
    'ВЕЙВЛЕТ-АНАЛИЗ',
  ], { genre: 'Прикладная математика', group: G.MATH }],

  [[
    'MATHEMATICS -- HISTORY -- POPULAR WORKS.',
    'MATHEMATICS -- HISTORY.',
    'MATHEMATICS -- METHODOLOGY.',
    "MATH'EMATIQUES.",
  ], { genre: 'История математики', group: G.MATH }],

  [['QUANTUM INFORMATION TECHNOLOGY, SPINTRONICS'], { genre: 'Квантовые вычисления', group: G.MATH }],

  [['ТЕОРИЯ ПРИНЯТИЯ РЕШЕНИЙ (ТПР)'], { genre: 'Теория принятия решений', group: G.MATH }],

  [[
    'ТЕОРИЯ РЕШЕНИЯ ИЗОБРЕТАТЕЛЬСКИХ ЗАДАЧ (ТРИЗ)',
  ], { genre: 'ТРИЗ', group: G.MATH }],

  // ══════════════════════════════════════════════════════════════
  // Физика (→ science)
  // ══════════════════════════════════════════════════════════════

  [[
    'ФИЗИКА (ОБЩИЕ КУРСЫ)',
    'ПРАКТИКУМЫ, ЭКСПЕРИМЕНТАЛЬНАЯ ФИЗИКА И ФИЗИЧЕСКИЕ МЕТОДЫ ИССЛЕДОВАНИЯ',
  ], { genre: 'Общая физика', group: G.PHYS }],

  [[
    'ТЕОРЕТИЧЕСКИЕ ОСНОВЫ ЭЛЕКТРОТЕХНИКИ (ТОЭ)',
    'ЭЛЕКТРОДИНАМИКА / ЭЛЕКТРИЧЕСТВО И МАГНЕТИЗМ',
  ], { genre: 'Электротехника', group: G.PHYS }],

  [[
    'QUANTUM THEORY -- HISTORY.',
    "SCHRÖDINGER, ERWIN, -- 1887-1961.",
  ], { genre: 'Квантовая физика', group: G.PHYS }],

  // ══════════════════════════════════════════════════════════════
  // Техника, машины и инженерия (→ engineering)
  // ══════════════════════════════════════════════════════════════

  [[
    'ТЕРМОДИНАМИКА, МОЛЕКУЛЯРНАЯ И СТАТИСТИЧЕСКАЯ ФИЗИКА',
    'ТОПЛИВНО-ЭНЕРГЕТИЧЕСКИЙ КОМПЛЕКС',
    'ТЕПЛО- И МАССООБМЕН',
    'ТЕПЛОВАЯ ЧАСТЬ ТЭС, АЭС, ТЭЦ',
  ], { genre: 'Термодинамика и энергетика', group: G.ENG }],

  [[
    'ПРИКЛАДНАЯ (ТЕХНИЧЕСКАЯ) МЕХАНИКА',
    'ДВИГАТЕЛИ ВНУТРЕННЕГО СГОРАНИЯ (ДВС)',
    'ТРАНСПОРТНО-ТЕХНОЛОГИЧЕСКИЕ МАШИНЫ И КОМПЛЕКСЫ',
  ], { genre: 'Механика и машиностроение', group: G.ENG }],

  [['АРХИТЕКТУРНО-СТРОИТЕЛЬНАЯ ФИЗИКА'], { genre: 'Строительство', group: G.ENG }],

  [['ИНЖЕНЕРНО-ТЕХНИЧЕСКИЕ НАУКИ', 'ENGINEERING & TRANSPORTATION',
    'INDUSTRIAL, MANUFACTURING & OPERATIONAL SYSTEMS',
  ], { genre: 'Инженерные науки', group: G.ENG }],

  [[
    'ФИЗИКО-ХИМИЧЕСКИЕ ПРОЦЕССЫ В АТМОСФЕРЕ. МЕТОДЫ ИЗМЕРЕНИЙ',
  ], { genre: 'Метеорология', group: G.ENG }],

  // ══════════════════════════════════════════════════════════════
  // Естественные науки
  // ══════════════════════════════════════════════════════════════

  [[
    'БИОЛОГИЯ, БИОФИЗИКА, БИОХИМИЯ',
    'ЭВОЛЮЦИЯ, ХИМИЧЕСКАЯ ЭВОЛЮЦИЯ, БИОЛОГИЯ, БИОХИМИЯ',
  ], { genre: 'Биология', group: G.SCI }],

  [['НАУЧНО-ПОПУЛЯРНАЯ АСТРОНОМИЯ'], { genre: 'Астрономия', group: G.SCI }],

  [[
    'ОКЕАНОЛОГИЯ (ОКЕАНОГРАФИЯ)',
    'ГОРНО-ГЕОЛОГИЧЕСКАЯ ОТРАСЛЬ',
  ], { genre: 'Науки о Земле', group: G.SCI }],

  // ══════════════════════════════════════════════════════════════
  // Бизнес и управление
  // ══════════════════════════════════════════════════════════════

  [[
    'BUSINESS & ECONOMICS', 'BUSINESS, NONFICTION, BUS000000',
  ], { genre: 'Менеджмент', group: G.BIZ }],

  [['МАРКЕТИНГ, PR'], { genre: 'Маркетинг', group: G.BIZ }],
  [['КАРЬЕРА, КАДРЫ'], { genre: 'Карьера', group: G.BIZ }],

  [[
    'ФИНАНСОВО-ЭКОНОМИЧЕСКИЕ ДИСЦИПЛИНЫ',
    'BLACK-SCHOLES-MERTON MODEL',
  ], { genre: 'Финансы и экономика', group: G.BIZ }],

  [[
    'БИЗНЕС-ПСИХОЛОГИЯ', 'БИЗНЕС-РЕКОМЕНДАЦИИ',
    'SELF-IMPROVEMENT',
  ], { genre: 'Бизнес-психология', group: G.BIZ }],

  // ══════════════════════════════════════════════════════════════
  // Гуманитарные науки
  // ══════════════════════════════════════════════════════════════

  [[
    'ПСИХОЛОГИЯ. ПЕДАГОГИКА',
    'МОЗГ, МЫШЛЕНИЕ И ЗАГАДОЧНЫЕ ЯВЛЕНИЯ ПСИХИКИ',
    'МЫШЛЕНИЕ, ИНТЕЛЛЕКТ, ТВОРЧЕСКИЙ ПОТЕНЦИАЛ',
    'PSYCHOLOGY, NONFICTION, PSY000000',
    'HUMAN-COMPUTER INTERACTION',
  ], { genre: 'Психология', group: G.HUM }],

  [[
    'ПЕДАГОГИКА, ВОСПИТАНИЕ ДЕТЕЙ, ЛИТЕРАТУРА ДЛЯ РОДИТЕЛЕЙ',
    'РАЗВИТИЕ ПОИСКОВО-ЭКСПЕРИМЕНТАЛЬНОЙ ДЕЯТЕЛЬНОСТИ',
  ], { genre: 'Педагогика', group: G.HUM }],

  [[
    'ОБЩЕСТВОЗНАНИЕ, СОЦИОЛОГИЯ', 'СОЦИАЛЬНО-ГУМАНИТАРНЫЕ НАУКИ',
  ], { genre: 'Социология', group: G.HUM }],

  [['ЯЗЫКОЗНАНИЕ, ИНОСТРАННЫЕ ЯЗЫКИ'], { genre: 'Языкознание', group: G.HUM }],

  [[
    'РЕЛИГИЯ, ДУХОВНОСТЬ, ЭЗОТЕРИКА', 'РЕЛИГИЯ, РЕЛИГИОЗНАЯ ЛИТЕРАТУРА',
    'ЭЗОТЕРИКА, ЭЗОТЕРИЧЕСКАЯ ЛИТЕРАТУРА',
    'ПАРАНАУКА, ПСЕВДОНАУКА, АЛЬТЕРНАТИВНЫЕ ТЕОРИИ',
  ], { genre: 'Философия и религия', group: G.HUM }],

  [['ПУБЛИЦИСТИКА: ПРОЧЕЕ'], { genre: 'Публицистика', group: G.HUM }],

  [[
    'LABOR SUPPLY -- EFFECT OF AUTOMATION ON.',
    'LABOR SUPPLY -- EFFECT OF TECHNOLOGICAL INNOVATIONS ON.',
    'TECHNOLOGICAL INNOVATIONS -- ECONOMIC ASPECTS.',
    'DUNNING–KRUGER EFFECT',
    'ON-CALL',
  ], { genre: 'Социология', group: G.HUM }],

  // ══════════════════════════════════════════════════════════════
  // Художественная литература
  // ══════════════════════════════════════════════════════════════

  [['СОЦИАЛЬНО-ПСИХОЛОГИЧЕСКАЯ ФАНТАСТИКА'], { genre: 'Фантастика', group: G.SCIFI }],
  [['ЛЮБОВНОЕ ФЭНТЕЗИ, ЛЮБОВНО-ФАНТАСТИЧЕСКИЕ РОМАНЫ'], { genre: 'Фэнтези', group: G.FANTASY }],
  [['КЛАССИЧЕСКАЯ ПРОЗА ХIX ВЕКА'], { genre: 'Классическая проза', group: G.FIC }],
  [['САМИЗДАТ, СЕТЕВАЯ ЛИТЕРАТУРА'], { genre: 'Самиздат', group: G.FIC }],

  // ══════════════════════════════════════════════════════════════
  // Разное
  // ══════════════════════════════════════════════════════════════

  [[
    'ЖУРНАЛЫ, ГАЗЕТЫ', 'НАУЧНО-ПОПУЛЯРНЫЕ ЖУРНАЛЫ',
    'НОВОЕ В ЖИЗНИ, НАУКЕ, ТЕХНИКЕ (ЗНАНИЕ)',
    'НОВОЕ В ЖИЗНИ, НАУКЕ, ТЕХНИКЕ (МАТЕМАТИКА, КИБЕРНЕТИКА)',
    'НОВОЕ В ЖИЗНИ, НАУКЕ, ТЕХНИКЕ (НАУКА О ЗЕМЛЕ / НАУКИ О ЗЕМЛЕ)',
  ], { genre: 'Периодика', group: G.MISC }],

  [[
    'НАУКА, ОБРАЗОВАНИЕ',
    'УЧЕНЫЕ, ИЗОБРЕТАТЕЛИ, ДЕЯТЕЛИ НАУКИ',
    'УЧЕНЫЕ - ШКОЛЬНИКУ',
    'BIOGRAPHY & AUTOBIOGRAPHY, NONFICTION, BIO000000',
  ], { genre: 'Научно-популярное', group: G.MISC }],

  [[
    'ИГРЫ, ЗАДАЧКИ, ГОЛОВОЛОМКИ',
    'БОЕВЫЕ ИСКУССТВА, СПОРТ',
  ], { genre: 'Хобби и досуг', group: G.MISC }],

  [[
    "CHILDREN'S",
    'ИГРЫ, УПРАЖНЕНИЯ ДЛЯ ДЕТЕЙ',
  ], { genre: 'Детское', group: G.MISC }],

  [['ВОЕННОЕ ДЕЛО, ВОЕННАЯ ТЕХНИКА И ВООРУЖЕНИЕ'], { genre: 'Военное дело', group: G.MISC }],

  [[
    'СПРАВОЧНИКИ, КАТАЛОГИ, ТАБЛИЦЫ',
    'ЭНЦИКЛОПЕДИЧЕСКИЙ СЛОВАРЬ ЮНОГО...',
  ], { genre: 'Справочники', group: G.MISC }],

  [[
    'ШКОЛЬНЫЕ УЧЕБНИКИ И ПОСОБИЯ, РЕФЕРАТЫ, ШПАРГАЛКИ',
    'ИНФОРМАТИКА (НАЧАЛЬНЫЙ КУРС)',
  ], { genre: 'Школьное образование', group: G.MISC }],

  // GUI / Python misc
  [[
    'GUI, PYTHON, PYQT, NETWORK PROGRAMMING, SIMULATION, PYGAME, GAME DEVELOPMENT, AUDIO, ELEMENTARY',
    'QT / WXWIDGETS',
  ], { genre: 'Общее программирование', group: G.PROG }],

  // Remaining specific mappings
  [['АНАЛИЗ ЭКОНОМИЧЕСКИХ ДАННЫХ В STATISTICA'], { genre: 'Обработка данных', group: G.AI }],
  [['PROGRAMMING, ALGORITHMS, R'], { genre: 'Обработка данных', group: G.AI }],

  [[
    'COMPUTERS, LANGUAGES, GENERAL, SOFTWARE DEVELOPMENT & ENGINEERING, PROGRAMMING',
    'COM051000 - COMPUTERS / PROGRAMMING / GENERAL',
    'COM051210 - COMPUTERS / PROGRAMMING / OBJECT ORIENTED',
    'COM051390 - COMPUTERS / PROGRAMMING / OPEN SOURCE',
    'COM051000 - COMPUTERS / PROGRAMMING / GENERAL',
  ], { genre: 'Общее программирование', group: G.PROG }],

  [[
    'LARGE-SCALE CHANGES',
  ], { genre: 'DevOps и управление проектами', group: G.PROG }],
];

// ─── Genres to move to tags (format/type, not genre) ─────────────────────────

const MOVE_TO_TAGS: Set<string> = new Set([
  'ЗАРУБЕЖНАЯ ОБРАЗОВАТЕЛЬНАЯ ЛИТЕРАТУРА, ЗАРУБЕЖНАЯ ПРИКЛАДНАЯ,  НАУЧНО-ПОПУЛЯРНАЯ  ЛИТЕРАТУРА',
  'УЧЕБНО-МЕТОДИЧЕСКОЕ',
  'РАБОТА В MICROSOFT OFFICE / OPENOFFICE',
  'КОНТРОЛЬНЫЕ РАБОТЫ, PГР, РЕШЕНИЯ ЗАДАЧ',
].map(s => s.toUpperCase()));

const JUNK_EXACT: Set<string> = new Set([
  'NONE',
  'NULL',
  'UNDEFINED',
  'N/A',
  'NA',
  'IT EBOOKS',
  'EBOOKS',
  'WWW.ALLITEBOOKS.COM',
  'WWW.IT-EBOOKS.INFO',
  'WWW.EBOOK3000.COM',
  'WWW.TECH-JOURNALS.RU',
  'WWW.EBOOKS-IT.ORG',
  '_CHANNEL_POST',
  '_COURSE',
  '_JOB_POST',
  '_TASK_POST',
  '_VIDEO',
  'ЗАДАЧНИК',
  'ЗАДАЧИ',
  'УЧЕБНИК',
  'УЧЕБНЫЕ ПОСОБИЯ, САМОУЧИТЕЛИ',
  'БИБЛИОТЕКА',
  'ПОДБОРКА',
  'ПОДБОРКА_КНИГ',
  'САМОУЧИТЕЛЬ',
  'СПРАВОЧНИК',
].map(s => s.toUpperCase()));

// ─── Junk patterns — discard entirely ────────────────────────────────────────

const JUNK_PATTERNS: RegExp[] = [
  /^https?:\/\//i,                              // URLs
  /^www\./i,                                    // site names
  /\b(?:allitebooks|it-ebooks|ebook3000|ebooks-it)\b/i,
  /^(journal-off|natahaus|avaxhome|avxhome)/i,  // site names
  /INDIRECTOBJECT/i,                             // PDF artifacts
  /КОНКУРСDS/i,                                  // typo garbage
  /ПРОПУЩЕНЫ СТРАНИЦ/i,                         // "missing pages"
  /^АРИФМЕТИКА КИСЕЛЁВА/i,                       // book description, not genre
  /^RÉSUMÉ$/i,
  /^ELOSZTOTT/i,                                 // Hungarian
  /^SOFTWARE-ONTWIKKELING$/i,                    // Dutch
  /^НА$/i,                                       // meaningless abbreviation
  /^ВТ$/i,
  /^ЯП$/i,
  /^ПК$/i,
  /^ПО$/i,
  /^RU$/i,                                       // language code, not genre
  /^EN$/i,                                       // language code, not genre
  /^HY$/i,                                       // language code, not genre
  /^QT$/i,                                       // too short, ambiguous
  /^NEW, USED & RENTAL TEXTBOO/i,                // bookstore metadata, not genre
  /^READ-ONLY DATA STORES/i,                     // architecture pattern, not genre
  /^\d[\d.]+$/,                                  // pure numbers: "8.0", "9.0", "4D"... wait, 4D has a letter
  /^[0-9]{1,2}[.-][0-9Е]+$/i,                   // "2-Е", "5-Е", "8-Е", "8.0", "9.0"
  /^4D$/i,
  /^296$/,                                       // stray id
  /^JAVASCRIPTЖ/i,                               // typo with Ж instead of comma — handled in map but also junk if not caught
  /^ISBN(?:-1[03])?:/i,
  /\bISBN(?:-1[03])?:?\s*97[89]/i,
  /\.(?:pdf|djvu?|epub|fb2|mobi|docx?|rtf|txt|zip|rar)$/i,
  /(?:^|\s)(?:19|20)\d{2}\s*[.—-]\s*\d+\s*(?:с|стр|pp)\.?$/i,
  /\n/,
  /^(?:книга|автор|издательство|формат|качество|язык)\b/i,
  /\b(?:книга будет полезна|вы узнаете|прочитав эту книгу|посвящена вопросам|познакомитесь|поможет понять)\b/i,
];

// ─── Build lookup map ────────────────────────────────────────────────────────

const GENRE_MAP = new Map<string, NormalizedGenre>();

for (const [keys, value] of _map) {
  for (const key of keys) {
    GENRE_MAP.set(key.toUpperCase().trim(), value);
  }
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Normalize a single genre string from catalogDb.
 *
 * Returns:
 * - { mapped: {genre, group}, tag: null } — mapped to a clean genre
 * - { mapped: null, tag: "..." } — should be moved to tags
 * - { mapped: null, tag: null } — junk, discard
 */
export function normalizeCatalogGenre(raw: string): NormResult {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length < 2) return { mapped: null, tag: null };

  const upper = trimmed.toUpperCase();

  if (JUNK_EXACT.has(upper)) return { mapped: null, tag: null };

  // 1. Exact lookup in curated map
  const mapped = GENRE_MAP.get(upper);
  if (mapped) return { mapped, tag: null };

  // 2. Move-to-tags list
  if (MOVE_TO_TAGS.has(upper)) return { mapped: null, tag: trimmed };

  // 3. Junk patterns
  for (const re of JUNK_PATTERNS) {
    if (re.test(trimmed)) return { mapped: null, tag: null };
  }

  // 4. Pure numbers → discard
  if (/^\d+$/.test(trimmed)) return { mapped: null, tag: null };

  // 5. Random hex/garbage → discard
  if (/^[0-9a-f)(\[\]]{5,}$/i.test(trimmed)) return { mapped: null, tag: null };

  // 6. If it looks like a tag (ALL-CAPS with underscores, short uppercase) → tag
  if (isTagLike(trimmed)) return { mapped: null, tag: trimmed };

  // 7. Fallback: keep as-is in "Разное" group if it looks reasonable
  //    (mixed case, not too long, no obvious garbage chars)
  if (isValidGenreCandidate(trimmed)) {
    return { mapped: { genre: trimmed, group: G.MISC }, tag: null };
  }

  // 8. Too long or weird chars → discard
  return { mapped: null, tag: null };
}

export function isValidGenreCandidate(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length < 2) return false;

  const upper = trimmed.toUpperCase();
  if (JUNK_EXACT.has(upper)) return false;
  if (GENRE_MAP.has(upper)) return true;
  if (MOVE_TO_TAGS.has(upper)) return false;

  for (const re of JUNK_PATTERNS) {
    if (re.test(trimmed)) return false;
  }

  if (/^\d+$/.test(trimmed)) return false;
  if (/^[0-9a-f)(\[\]]{5,}$/i.test(trimmed)) return false;
  if (trimmed.length > 60) return false;
  if (/[\r\n]/.test(trimmed)) return false;
  if (!/[а-яёa-z]/i.test(trimmed)) return false;
  if (!/^[\p{L}\p{N}\s.,\-—:()\/&'+#]+$/u.test(trimmed)) return false;
  if (/^www\.|https?:\/\//i.test(trimmed)) return false;
  if (/\b(?:ISBN|ISSN)\b/i.test(trimmed)) return false;
  if ((trimmed.match(/[.!?]/g) || []).length > 1) return false;

  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length > 7 && !/[\/&+#]/.test(trimmed)) return false;

  return true;
}

function isTagLike(name: string): boolean {
  // Has underscore and is all-caps
  if (name.includes('_') && /^[A-ZА-ЯЁ0-9_#+. ]+$/.test(name)) return true;
  // All-caps Latin (3+ chars, not in our map)
  if (/^[A-Z][A-Z0-9#+. ]+$/.test(name) && name.length >= 3) return true;
  // All-caps Cyrillic (3+ chars)
  if (/^[А-ЯЁ][А-ЯЁ0-9_ ]+$/.test(name) && name.length >= 3) return true;
  return false;
}

/**
 * Normalize an array of genres from catalogDb import.
 * Returns clean genres with groups and extracted tags.
 */
export function normalizeCatalogGenres(
  rawGenres: string[],
): { genres: NormalizedGenre[]; tags: string[] } {
  const genres: NormalizedGenre[] = [];
  const tags: string[] = [];
  const seen = new Set<string>();

  for (const raw of rawGenres) {
    const result = normalizeCatalogGenre(raw);
    if (result.tag) {
      tags.push(result.tag);
    } else if (result.mapped) {
      const key = `${result.mapped.group}::${result.mapped.genre}`;
      if (!seen.has(key)) {
        seen.add(key);
        genres.push(result.mapped);
      }
    }
    // else: junk, silently discarded
  }

  return { genres, tags };
}
