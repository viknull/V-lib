import { BookSection } from '@/types';
import { SectionCacheManager } from '@/utils/sectionCache';

/**
 * Сервис для потоковой загрузки секций книги
 */
export class StreamingService {
  private cacheManager: SectionCacheManager;
  private bookId: number;
  private sections: BookSection[] = [];
  private currentSectionIndex: number = 0;
  private preloadCount: number = 2; // Количество секций для предзагрузки

  constructor(bookId: number) {
    this.bookId = bookId;
    this.cacheManager = new SectionCacheManager();
  }

  /**
   * Инициализация сервиса - загрузка списка секций
   */
  async initialize(): Promise<BookSection[]> {
    const res = await fetch(`/api/books/${this.bookId}/sections`);
    const data = await res.json();
    this.sections = data.sections || [];
    return this.sections;
  }

  /**
   * Загрузить секцию по индексу
   */
  async loadSection(index: number): Promise<{ content: string; section: BookSection }> {
    // Проверяем кэш
    const cached = this.cacheManager.get(index);
    if (cached) {
      this.currentSectionIndex = index;
      return { content: cached.content, section: cached.section };
    }

    // Загружаем с сервера
    const res = await fetch(`/api/books/${this.bookId}/sections/${index}/content`);
    
    if (!res.ok) {
      throw new Error(`Failed to load section ${index}`);
    }

    const data = await res.json();
    
    // Кэшируем
    this.cacheManager.set(index, data.content, data.section);
    this.currentSectionIndex = index;

    // Предзагрузка следующих секций
    this.prefetchNextSections(index);

    return { content: data.content, section: data.section };
  }

  /**
   * Предзагрузка следующих секций
   */
  private prefetchNextSections(currentIndex: number): void {
    for (let i = 1; i <= this.preloadCount; i++) {
      const nextIndex = currentIndex + i;
      if (nextIndex < this.sections.length) {
        this.cacheManager.prefetch(
          this.bookId,
          nextIndex,
          async (idx) => {
            const res = await fetch(`/api/books/${this.bookId}/sections/${idx}/content`);
            return res.json();
          }
        );
      }
    }
  }

  /**
   * Перейти к следующей секции
   */
  async nextSection(): Promise<{ content: string; section: BookSection } | null> {
    if (this.currentSectionIndex >= this.sections.length - 1) {
      return null;
    }
    return this.loadSection(this.currentSectionIndex + 1);
  }

  /**
   * Перейти к предыдущей секции
   */
  async prevSection(): Promise<{ content: string; section: BookSection } | null> {
    if (this.currentSectionIndex <= 0) {
      return null;
    }
    return this.loadSection(this.currentSectionIndex - 1);
  }

  /**
   * Получить текущую секцию
   */
  getCurrentSection(): BookSection | null {
    return this.sections[this.currentSectionIndex] || null;
  }

  /**
   * Получить все секции
   */
  getSections(): BookSection[] {
    return this.sections;
  }

  /**
   * Получить индекс текущей секции
   */
  getCurrentIndex(): number {
    return this.currentSectionIndex;
  }

  /**
   * Перейти к секции по индексу
   */
  async goToSection(index: number): Promise<{ content: string; section: BookSection }> {
    if (index < 0 || index >= this.sections.length) {
      throw new Error(`Section index ${index} out of range`);
    }
    return this.loadSection(index);
  }

  /**
   * Очистить кэш
   */
  clearCache(): void {
    this.cacheManager.clear();
  }

  /**
   * Получить прогресс чтения (0.0 - 1.0)
   */
  getProgress(): number {
    if (this.sections.length === 0) return 0;
    return (this.currentSectionIndex + 1) / this.sections.length;
  }
}

/**
 * Хук для использования StreamingService в React компонентах
 */
export function useStreamingReader(bookId: number) {
  // Это будет реализовано в отдельном файле hooks
  // Пока оставляем как заглушку для будущей реализации
  return {
    service: new StreamingService(bookId),
  };
}
