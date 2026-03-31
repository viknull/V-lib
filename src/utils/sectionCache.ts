import { BookSection } from '@/types';

interface SectionCache {
  content: string;
  timestamp: number;
  section: BookSection;
}

/**
 * Менеджер кэширования секций книги
 * Использует Map для хранения в памяти
 */
export class SectionCacheManager {
  private cache: Map<number, SectionCache> = new Map();
  private readonly TTL = 5 * 60 * 1000; // 5 минут

  /**
   * Получить секцию из кэша
   */
  get(sectionIndex: number): SectionCache | null {
    const cached = this.cache.get(sectionIndex);
    if (!cached) return null;

    // Проверка на устаревание
    if (Date.now() - cached.timestamp > this.TTL) {
      this.cache.delete(sectionIndex);
      return null;
    }

    return cached;
  }

  /**
   * Сохранить секцию в кэш
   */
  set(sectionIndex: number, content: string, section: BookSection): void {
    this.cache.set(sectionIndex, {
      content,
      timestamp: Date.now(),
      section,
    });

    // Очистка старых записей
    this.cleanup();
  }

  /**
   * Очистить кэш
   */
  clear(): void {
    this.cache.clear();
  }

  /**
   * Очистить устаревшие записи
   */
  private cleanup(): void {
    const now = Date.now();
    for (const [index, cached] of this.cache.entries()) {
      if (now - cached.timestamp > this.TTL) {
        this.cache.delete(index);
      }
    }

    // Ограничение размера кэша (макс 20 секций)
    if (this.cache.size > 20) {
      const entries = Array.from(this.cache.entries())
        .sort((a, b) => a[1].timestamp - b[1].timestamp);
      
      // Удаляем самые старые
      for (let i = 0; i < entries.length - 15; i++) {
        this.cache.delete(entries[i][0]);
      }
    }
  }

  /**
   * Предзагрузка секции
   */
  async prefetch(
    bookId: number,
    sectionIndex: number,
    fetcher: (index: number) => Promise<{ content: string; section: BookSection }>
  ): Promise<void> {
    // Не загружаем если уже в кэше
    if (this.get(sectionIndex)) return;

    try {
      const { content, section } = await fetcher(sectionIndex);
      this.set(sectionIndex, content, section);
    } catch (error) {
      console.warn(`Failed to prefetch section ${sectionIndex}:`, error);
    }
  }
}

/**
 * Утилита для debounce
 */
export function debounce<T extends (...args: any[]) => any>(
  func: T,
  wait: number
): (...args: Parameters<T>) => void {
  let timeout: NodeJS.Timeout | null = null;

  return (...args: Parameters<T>) => {
    if (timeout) clearTimeout(timeout);
    timeout = setTimeout(() => func(...args), wait);
  };
}

/**
 * Утилита для throttle
 */
export function throttle<T extends (...args: any[]) => any>(
  func: T,
  limit: number
): (...args: Parameters<T>) => void {
  let inThrottle: boolean = false;

  return (...args: Parameters<T>) => {
    if (!inThrottle) {
      func(...args);
      inThrottle = true;
      setTimeout(() => (inThrottle = false), limit);
    }
  };
}
