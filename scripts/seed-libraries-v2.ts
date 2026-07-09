/**
 * Seed V2: 12 libraries with subcategories from LIBRARIES.md
 *
 * Replaces old 4-library seed with proper 12-library structure.
 * Run: npx tsx scripts/seed-libraries-v2.ts
 */

import Database from 'better-sqlite3';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = join(__dirname, '..');
const dataDir = join(rootDir, 'data');
const dbPath = join(dataDir, 'library.db');

const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

interface LibDef {
  slug: string;
  name: string;
  icon: string;
  sortOrder: number;
  categories: { name: string; slug: string; description: string }[];
}

const LIBRARIES: LibDef[] = [
  {
    slug: 'programming', name: 'Программирование и разработка ПО', icon: '💻', sortOrder: 0,
    categories: [
      { name: 'Языки программирования', slug: 'languages', description: 'Python, Java, C/C++, JavaScript, Go, Rust, C#' },
      { name: 'Web-разработка', slug: 'web', description: 'Frontend, Backend, REST, API' },
      { name: 'Мобильная разработка', slug: 'mobile', description: 'Android, iOS, Flutter, React Native' },
      { name: 'Базы данных', slug: 'databases', description: 'SQL, NoSQL, PostgreSQL, MongoDB' },
      { name: 'DevOps и инфраструктура', slug: 'devops', description: 'Docker, Kubernetes, CI/CD' },
      { name: 'Игровая разработка', slug: 'gamedev', description: 'Unity, Unreal, геймдизайн' },
      { name: 'Алгоритмы и структуры данных', slug: 'algorithms', description: 'Классические алгоритмы, олимпиадное' },
      { name: 'Архитектура ПО', slug: 'architecture', description: 'Паттерны, микросервисы, DDD' },
      { name: 'Тестирование и QA', slug: 'testing', description: 'Автотесты, TDD, качество кода' },
    ],
  },
  {
    slug: 'security', name: 'Информационная безопасность', icon: '🔒', sortOrder: 1,
    categories: [
      { name: 'Криптография', slug: 'cryptography', description: 'Шифрование, протоколы, PKI' },
      { name: 'Сетевая безопасность', slug: 'network-security', description: 'Пентест, защита сетей, firewall' },
      { name: 'Безопасность приложений', slug: 'app-security', description: 'OWASP, secure coding' },
      { name: 'Форензика и реверс-инжиниринг', slug: 'forensics', description: 'Анализ ВПО, CTF' },
    ],
  },
  {
    slug: 'data-ai', name: 'Data Science и ИИ', icon: '🤖', sortOrder: 2,
    categories: [
      { name: 'Машинное обучение', slug: 'ml', description: 'Классический ML, sklearn' },
      { name: 'Глубокое обучение', slug: 'deep-learning', description: 'Нейросети, TensorFlow, PyTorch' },
      { name: 'Анализ данных', slug: 'data-analysis', description: 'Pandas, визуализация, статистика' },
      { name: 'NLP', slug: 'nlp', description: 'Обработка естественного языка' },
      { name: 'Computer Vision', slug: 'cv', description: 'Компьютерное зрение' },
      { name: 'Большие данные', slug: 'big-data', description: 'Spark, Hadoop, потоковая обработка' },
    ],
  },
  {
    slug: 'sysadmin', name: 'Системное администрирование и сети', icon: '🖧', sortOrder: 3,
    categories: [
      { name: 'Операционные системы', slug: 'os', description: 'Linux, Windows Server, Unix' },
      { name: 'Сети', slug: 'networks', description: 'TCP/IP, маршрутизация, Cisco' },
      { name: 'Системное администрирование', slug: 'admin', description: 'Bash, PowerShell, автоматизация' },
      { name: 'Виртуализация', slug: 'virtualization', description: 'VMware, Hyper-V, KVM' },
    ],
  },
  {
    slug: 'electronics', name: 'Электроника и встраиваемые системы', icon: '🔌', sortOrder: 4,
    categories: [
      { name: 'Схемотехника', slug: 'circuits', description: 'Аналоговая и цифровая электроника' },
      { name: 'Микроконтроллеры', slug: 'mcu', description: 'Arduino, STM32, ESP32, FPGA' },
      { name: 'Робототехника', slug: 'robotics', description: 'Датчики, приводы, автоматизация' },
      { name: 'Радиотехника и связь', slug: 'radio', description: 'Антенны, SDR, телекоммуникации' },
      { name: 'Электротехника', slug: 'electrical', description: 'Энергетика, силовая электроника' },
    ],
  },
  {
    slug: 'math', name: 'Математика', icon: '∑', sortOrder: 5,
    categories: [
      { name: 'Анализ', slug: 'analysis', description: 'Математический анализ, дифуры' },
      { name: 'Алгебра', slug: 'algebra', description: 'Линейная, абстрактная' },
      { name: 'Геометрия и топология', slug: 'geometry', description: 'Дифф. геометрия, топология' },
      { name: 'Теория вероятностей и статистика', slug: 'probability', description: 'Случайные процессы, мат. статистика' },
      { name: 'Дискретная математика', slug: 'discrete', description: 'Комбинаторика, графы, логика' },
      { name: 'Прикладная математика', slug: 'applied', description: 'Численные методы, оптимизация' },
      { name: 'Задачники и олимпиады', slug: 'problems', description: 'Сборники задач, подготовка' },
    ],
  },
  {
    slug: 'science', name: 'Физика и естественные науки', icon: '🔬', sortOrder: 6,
    categories: [
      { name: 'Физика', slug: 'physics', description: 'Механика, электродинамика, квантовая' },
      { name: 'Химия', slug: 'chemistry', description: 'Общая, органическая, аналитическая' },
      { name: 'Биология', slug: 'biology', description: 'Генетика, экология, молекулярная' },
      { name: 'Астрономия и космос', slug: 'astronomy', description: 'Астрофизика, космонавтика' },
      { name: 'Науки о Земле', slug: 'earth', description: 'Геология, география, геофизика' },
      { name: 'Научно-популярное', slug: 'popular', description: 'Популяризация науки' },
    ],
  },
  {
    slug: 'engineering', name: 'Инженерия и техника', icon: '⚙️', sortOrder: 7,
    categories: [
      { name: 'Машиностроение', slug: 'mechanical', description: 'Конструирование, CAD/CAM' },
      { name: 'Строительство', slug: 'construction', description: 'Архитектура, конструкции' },
      { name: 'Энергетика', slug: 'energy', description: 'Электростанции, ВИЭ' },
      { name: 'Транспорт', slug: 'transport', description: 'Авиация, автомобили, ж/д' },
      { name: 'Метрология и стандарты', slug: 'metrology', description: 'ГОСТы, измерения' },
    ],
  },
  {
    slug: 'business', name: 'Бизнес и профессиональное развитие', icon: '💼', sortOrder: 8,
    categories: [
      { name: 'Менеджмент', slug: 'management', description: 'Управление проектами, Agile, лидерство' },
      { name: 'Маркетинг', slug: 'marketing', description: 'Продвижение, аналитика, SMM' },
      { name: 'Финансы и экономика', slug: 'finance', description: 'Инвестиции, бухгалтерия, трейдинг' },
      { name: 'Карьера и soft skills', slug: 'career', description: 'Собеседования, коммуникации' },
      { name: 'Предпринимательство', slug: 'startup', description: 'Стартапы, бизнес-модели' },
    ],
  },
  {
    slug: 'humanities', name: 'Гуманитарные науки', icon: '📜', sortOrder: 9,
    categories: [
      { name: 'История', slug: 'history', description: 'Всемирная, военная, история науки' },
      { name: 'Философия', slug: 'philosophy', description: 'Классическая, современная' },
      { name: 'Психология', slug: 'psychology', description: 'Когнитивная, социальная, психотерапия' },
      { name: 'Языкознание', slug: 'linguistics', description: 'Лингвистика, изучение языков' },
      { name: 'Право', slug: 'law', description: 'Юридическая литература' },
      { name: 'Образование и педагогика', slug: 'education', description: 'Методики, дидактика' },
    ],
  },
  {
    slug: 'fiction', name: 'Художественная литература', icon: '📖', sortOrder: 10,
    categories: [
      { name: 'Научная фантастика', slug: 'sci-fi', description: 'Hard SF, космоопера, киберпанк' },
      { name: 'Фэнтези', slug: 'fantasy', description: 'Классическое, городское, LitRPG' },
      { name: 'Детективы и триллеры', slug: 'detective', description: 'Криминал, политический триллер' },
      { name: 'Классическая проза', slug: 'classic', description: 'Русская и зарубежная классика' },
      { name: 'Современная проза', slug: 'modern', description: 'Современные романы' },
      { name: 'Биографии и мемуары', slug: 'biography', description: 'Автобиографии, документальная проза' },
    ],
  },
  {
    slug: 'children', name: 'Детская литература', icon: '🧒', sortOrder: 11,
    categories: [
      { name: 'Детская проза', slug: 'prose', description: 'Детские повести и рассказы' },
      { name: 'Сказки', slug: 'tales', description: 'Народные и авторские сказки' },
      { name: 'Детские приключения', slug: 'adventures', description: 'Приключенческие книги для детей' },
      { name: 'Детская фантастика', slug: 'sci-fi', description: 'Фантастика и фэнтези для детей' },
      { name: 'Детские детективы', slug: 'detective', description: 'Детективы для детей' },
      { name: 'Детская поэзия', slug: 'poetry', description: 'Стихи для детей' },
      { name: 'Детская образовательная', slug: 'education', description: 'Познавательная литература для детей' },
      { name: 'Книги о животных', slug: 'animals', description: 'Рассказы о животных и природе для детей' },
      { name: 'Подростковая литература', slug: 'ya', description: 'Young adult, книги для подростков' },
      { name: 'Детская классика', slug: 'classics', description: 'Классические произведения для детей' },
    ],
  },
  {
    slug: 'periodicals', name: 'Журналы и периодика', icon: '📰', sortOrder: 12,
    categories: [
      { name: 'Наука и образование', slug: 'science-edu', description: 'Квант, Наука и жизнь, Успехи физических наук' },
      { name: 'Компьютеры и технологии', slug: 'computers', description: 'Хакер, Upgrade, Компьютерра, ][akep' },
      { name: 'Электроника и радио', slug: 'electronics', description: 'Радио, Схемотехника, Электроника' },
      { name: 'Техника и инженерия', slug: 'engineering', description: 'Техника молодёжи, Юный техник, Моделист-конструктор' },
      { name: 'Научно-популярное', slug: 'popular-science', description: 'Вокруг света, National Geographic, Scientific American' },
      { name: 'Прочая периодика', slug: 'other', description: 'Газеты, сборники, прочие журналы' },
    ],
  },
  {
    slug: 'misc', name: 'Разное', icon: '📦', sortOrder: 13,
    categories: [
      { name: 'Справочники', slug: 'reference', description: 'Энциклопедии, словари' },
      { name: 'Домоводство и хобби', slug: 'hobby', description: 'Кулинария, рукоделие, спорт' },
      { name: 'Дизайн и искусство', slug: 'design', description: 'Графический дизайн, UX/UI, музыка, фото' },
      { name: 'Религия и эзотерика', slug: 'religion', description: 'Религиоведение, духовные практики' },
    ],
  },
];

// ─── Seed ───────────────────────────────────────────────────────────────────

console.log('Seeding 14 libraries with subcategories...\n');

const insertLib = db.prepare(`
  INSERT OR IGNORE INTO libraries (name, slug, description, icon, sort_order, created_at)
  VALUES (?, ?, ?, ?, ?, unixepoch())
`);

const insertCat = db.prepare(`
  INSERT OR IGNORE INTO categories (library_id, parent_id, name, slug, description, sort_order, created_at)
  VALUES (?, ?, ?, ?, ?, ?, unixepoch())
`);

const getLibId = db.prepare(`SELECT id FROM libraries WHERE slug = ?`);

db.transaction(() => {
  for (const lib of LIBRARIES) {
    insertLib.run(lib.name, lib.slug, lib.name, lib.icon, lib.sortOrder);
    const libRow = getLibId.get(lib.slug) as { id: number } | undefined;
    if (!libRow) continue;

    const libId = libRow.id;
    console.log(`  ${lib.icon} ${lib.name} (id=${libId})`);

    // Create root category (same as library)
    const rootResult = db.prepare(`
      INSERT OR IGNORE INTO categories (library_id, parent_id, name, slug, description, sort_order, created_at)
      VALUES (?, NULL, ?, ?, ?, 0, unixepoch())
    `).run(libId, lib.name, lib.slug, lib.name);

    const rootCatId = rootResult.lastInsertRowid
      ? rootResult.lastInsertRowid as number
      : (db.prepare(`SELECT id FROM categories WHERE library_id = ? AND slug = ?`).get(libId, lib.slug) as { id: number })?.id;

    // Create subcategories
    for (let i = 0; i < lib.categories.length; i++) {
      const cat = lib.categories[i];
      insertCat.run(libId, rootCatId, cat.name, cat.slug, cat.description, i + 1);
      console.log(`    └─ ${cat.name}`);
    }
  }
})();

// Summary
const libCount = (db.prepare(`SELECT COUNT(*) as c FROM libraries`).get() as { c: number }).c;
const catCount = (db.prepare(`SELECT COUNT(*) as c FROM categories`).get() as { c: number }).c;

console.log(`\nSeeded: ${libCount} libraries, ${catCount} categories`);

db.close();
