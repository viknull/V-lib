'use client';

import { create } from 'zustand';
import { ReaderViewSettings, AppTheme } from '@/types';

const STORAGE_KEY = 'reader-settings';
const THEME_COOKIE_KEY = 'book-lib-theme';

function toDaisyTheme(theme: AppTheme): string {
  return theme === 'night' ? 'dim' : theme;
}

function persistDocumentTheme(theme: AppTheme): void {
  if (typeof document === 'undefined') return;
  const daisyTheme = toDaisyTheme(theme);
  document.documentElement.setAttribute('data-theme', daisyTheme);
  document.documentElement.setAttribute('data-theme-ready', '1');
  document.cookie = `${THEME_COOKIE_KEY}=${encodeURIComponent(theme)}; path=/; max-age=31536000; SameSite=Lax`;
}

// Значения по умолчанию
const defaultViewSettings: ReaderViewSettings = {
  // Шрифты
  defaultFont: 'Serif',
  defaultFontSize: 16,
  minimumFontSize: 8,
  fontWeight: 400,
  overrideFont: true,
  serifFont: 'Literata',
  sansSerifFont: 'Arial',
  monospaceFont: 'Courier New',
  defaultCJKFont: 'SimSun',

  // Отступы и интервалы
  paragraphMargin: 1,
  lineHeight: 1.5,
  wordSpacing: 0,
  letterSpacing: 0,
  textIndent: 0,
  fullJustification: true,
  hyphenation: false,
  marginTopPx: 8,
  marginBottomPx: 8,
  marginLeftPx: 8,
  marginRightPx: 8,
  compactMarginTopPx: 4,
  compactMarginBottomPx: 4,
  compactMarginLeftPx: 4,
  compactMarginRightPx: 4,
  gapPercent: 5,

  // Макет
  maxColumnCount: 2,
  maxInlineSize: 1160,
  maxBlockSize: 1200,
  writingMode: 'auto',
  overrideLayout: true,
  vertical: false,

  // Цвета и темы
  theme: 'sepia' as AppTheme,
  customBgColor: '#faf6ee',
  customTextColor: '#3d3427',
  overrideColor: true,
  invertImgColorInDark: false,
  backgroundTextureId: 'none',
  backgroundOpacity: 0.6,
  backgroundSize: 'cover' as const,

  // Поведение
  scrolled: true,
  continuousScroll: false,
  scrollingOverlap: 50,
  animated: false,
  disableClick: false,
  disableDoubleClick: false,
  fullscreenClickArea: false,
  swapClickArea: false,
  volumeKeysToFlip: false,
  allowScript: false,
  isEink: false,

  // Прогресс и UI
  showHeader: true,
  showFooter: true,
  showBarsOnScroll: false,
  showMarginsOnScroll: false,
  showRemainingTime: false,
  showRemainingPages: false,
  showProgressInfo: true,
  tapToToggleFooter: true,
  progressStyle: 'percentage',

  // PDF-специфичные настройки
  pdfZoom: 'page-width' as const,
  pdfRotation: 0 as const,
  pdfBrightness: 1,
  pdfContrast: 1,
  pdfScrollMode: 'vertical' as const,
  pdfSpreadMode: 'none' as const,

  // DjVu-специфичные настройки
  djvuScrollMode: 'page' as const,
  djvuSpreadMode: false,
  djvuZoom: 'page-fit',

  // Подсветка
  codeHighlighting: false,
  codeLanguage: '',
  ttsHighlightOptions: {
    style: 'highlight' as const,
    color: '#ffff00',
  },
  enableAnnotationQuickActions: true,
  annotationQuickAction: '',
  copyToNotebook: false,
};

interface ReaderSettingsState {
  // Глобальные настройки
  theme: AppTheme;
  globalViewSettings: ReaderViewSettings;
  
  // Настройки для конкретной книги (по bookId)
  bookSettings: Record<string, ReaderViewSettings>;
  
  // UI состояния
  isSettingsDialogOpen: boolean;
  settingsDialogBookId: string | null;
  activePanel: 'Font' | 'Layout' | 'Color' | 'Control' | 'Language' | 'Custom' | 'Pdf';
  fontPanelView: 'main-fonts' | 'custom-fonts';

  // Действия
  loadSettings: () => void;
  saveSettings: () => void;
  
  // Глобальные настройки
  setTheme: (theme: AppTheme) => void;
  setGlobalViewSettings: (settings: Partial<ReaderViewSettings>) => void;
  
  // Настройки книги
  getBookSettings: (bookId: string) => ReaderViewSettings;
  setBookSettings: (bookId: string, settings: Partial<ReaderViewSettings>) => void;
  resetBookSettings: (bookId: string) => void;
  
  // UI
  openSettingsDialog: (bookId: string) => void;
  closeSettingsDialog: () => void;
  setActivePanel: (panel: 'Font' | 'Layout' | 'Color' | 'Control' | 'Language' | 'Custom' | 'Pdf') => void;
  setFontPanelView: (view: 'main-fonts' | 'custom-fonts') => void;
  
  // Сброс
  resetGlobalSettings: () => void;
  resetPanelSettings: (panel: 'Font' | 'Layout' | 'Color' | 'Control' | 'Pdf') => void;
}

// Загрузка настроек из localStorage
const loadFromStorage = (): Partial<ReaderSettingsState> => {
  if (typeof window === 'undefined') return {};
  
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return {};
    
    const parsed = JSON.parse(stored);
    return parsed;
  } catch (e) {
    console.error('Failed to load reader settings from localStorage:', e);
    return {};
  }
};

// Сохранение настроек в localStorage
const saveToStorage = (state: Partial<ReaderSettingsState>) => {
  if (typeof window === 'undefined') return;
  
  try {
    const toSave = {
      theme: state.theme,
      globalViewSettings: state.globalViewSettings,
      bookSettings: state.bookSettings,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
  } catch (e) {
    console.error('Failed to save reader settings to localStorage:', e);
  }
};

export const useReaderSettingsStore = create<ReaderSettingsState>((set, get) => {
  // Загружаем сохраненные настройки
  const stored = loadFromStorage();
  
  return {
    // Глобальные настройки
    theme: (stored as any).theme || 'sepia',
    // Merge with defaults so new fields added after a user's first save are populated
    globalViewSettings: stored.globalViewSettings
      ? { ...defaultViewSettings, ...stored.globalViewSettings }
      : { ...defaultViewSettings },
    
    // Настройки для книг — мержим каждую запись с дефолтами
    bookSettings: stored.bookSettings
      ? Object.fromEntries(
          Object.entries(stored.bookSettings).map(([id, s]) => [
            id,
            { ...defaultViewSettings, ...(s as object) },
          ])
        )
      : {},
    
    // UI состояния
    isSettingsDialogOpen: false,
    settingsDialogBookId: null,
    activePanel: 'Font',
    fontPanelView: 'main-fonts',

    // Загрузка настроек (явная)
    loadSettings: () => {
      const stored = loadFromStorage();
      set({
        theme: (stored as any).theme || 'sepia',
        globalViewSettings: stored.globalViewSettings || { ...defaultViewSettings },
        bookSettings: stored.bookSettings || {},
      });
    },

    // Сохранение настроек (явное)
    saveSettings: () => {
      saveToStorage(get());
    },
    
    // Глобальные настройки
    setTheme: (theme) => {
      const themeDefaults: Record<string, { bg: string; text: string }> = {
        light: { bg: '#faf6ee',  text: '#3d3427' },
        dark:  { bg: '#1f2937',  text: '#e5e7eb' },
        sepia: { bg: '#f8f1e3',  text: '#4a3728' },
        night: { bg: '#1e2030',  text: '#c0caf5' },
        nord:  { bg: '#eceff4',  text: '#2e3440' },
      };
      const colors = themeDefaults[theme] || themeDefaults.light;
      set((state) => ({
        theme,
        globalViewSettings: {
          ...state.globalViewSettings,
          theme,
          customBgColor: colors.bg,
          customTextColor: colors.text,
        },
      }));
      persistDocumentTheme(theme);
      saveToStorage(get());
    },
    
    setGlobalViewSettings: (settings) => {
      set((state) => ({
        globalViewSettings: { ...state.globalViewSettings, ...settings },
      }));
      if (settings.theme) {
        persistDocumentTheme(settings.theme);
      }
      saveToStorage(get());
    },
    
    // Настройки книги
    getBookSettings: (bookId) => {
      const state = get();
      return state.bookSettings[bookId] || { ...state.globalViewSettings };
    },
    
    setBookSettings: (bookId, settings) => {
      set((state) => ({
        bookSettings: {
          ...state.bookSettings,
          [bookId]: {
            ...(state.bookSettings[bookId] || { ...state.globalViewSettings }),
            ...settings,
          },
        },
      }));
      saveToStorage(get());
    },
    
    resetBookSettings: (bookId) => {
      set((state) => {
        const newBookSettings = { ...state.bookSettings };
        delete newBookSettings[bookId];
        return { bookSettings: newBookSettings };
      });
      saveToStorage(get());
    },
    
    // UI
    openSettingsDialog: (bookId) => {
      // Загружаем последнюю активную панель из localStorage
      const lastPanel = localStorage.getItem('lastConfigPanel') as ReaderSettingsState['activePanel'] || 'Font';
      set({ 
        isSettingsDialogOpen: true, 
        settingsDialogBookId: bookId,
        activePanel: lastPanel,
      });
    },
    
    closeSettingsDialog: () => {
      set({ isSettingsDialogOpen: false, settingsDialogBookId: null });
    },
    
    setActivePanel: (panel: 'Font' | 'Layout' | 'Color' | 'Control' | 'Language' | 'Custom' | 'Pdf') => {
      set({ activePanel: panel });
      localStorage.setItem('lastConfigPanel', panel);
    },
    
    setFontPanelView: (view) => {
      set({ fontPanelView: view });
    },
    
    // Сброс
    resetGlobalSettings: () => {
      set({
        globalViewSettings: { ...defaultViewSettings },
        theme: 'sepia',
      });
      persistDocumentTheme('sepia');
      saveToStorage(get());
    },
    
    resetPanelSettings: (panel) => {
      const state = get();
      let resetSettings: Partial<ReaderViewSettings> = {};
      
      switch (panel) {
        case 'Font':
          resetSettings = {
            defaultFont: defaultViewSettings.defaultFont,
            defaultFontSize: defaultViewSettings.defaultFontSize,
            minimumFontSize: defaultViewSettings.minimumFontSize,
            fontWeight: defaultViewSettings.fontWeight,
            overrideFont: defaultViewSettings.overrideFont,
            serifFont: defaultViewSettings.serifFont,
            sansSerifFont: defaultViewSettings.sansSerifFont,
            monospaceFont: defaultViewSettings.monospaceFont,
            defaultCJKFont: defaultViewSettings.defaultCJKFont,
          };
          break;
        case 'Layout':
          resetSettings = {
            paragraphMargin: defaultViewSettings.paragraphMargin,
            lineHeight: defaultViewSettings.lineHeight,
            wordSpacing: defaultViewSettings.wordSpacing,
            letterSpacing: defaultViewSettings.letterSpacing,
            textIndent: defaultViewSettings.textIndent,
            fullJustification: defaultViewSettings.fullJustification,
            hyphenation: defaultViewSettings.hyphenation,
            marginTopPx: defaultViewSettings.marginTopPx,
            marginBottomPx: defaultViewSettings.marginBottomPx,
            marginLeftPx: defaultViewSettings.marginLeftPx,
            marginRightPx: defaultViewSettings.marginRightPx,
            compactMarginTopPx: defaultViewSettings.compactMarginTopPx,
            compactMarginBottomPx: defaultViewSettings.compactMarginBottomPx,
            compactMarginLeftPx: defaultViewSettings.compactMarginLeftPx,
            compactMarginRightPx: defaultViewSettings.compactMarginRightPx,
            gapPercent: defaultViewSettings.gapPercent,
            maxColumnCount: defaultViewSettings.maxColumnCount,
            maxInlineSize: defaultViewSettings.maxInlineSize,
            maxBlockSize: defaultViewSettings.maxBlockSize,
            writingMode: defaultViewSettings.writingMode,
            overrideLayout: defaultViewSettings.overrideLayout,
            pdfZoom: defaultViewSettings.pdfZoom,
            pdfRotation: defaultViewSettings.pdfRotation,
            pdfBrightness: defaultViewSettings.pdfBrightness,
            pdfContrast: defaultViewSettings.pdfContrast,
            pdfScrollMode: defaultViewSettings.pdfScrollMode,
            pdfSpreadMode: defaultViewSettings.pdfSpreadMode,
          };
          break;
        case 'Color':
          resetSettings = {
            theme: defaultViewSettings.theme,
            overrideColor: defaultViewSettings.overrideColor,
            invertImgColorInDark: defaultViewSettings.invertImgColorInDark,
            backgroundTextureId: defaultViewSettings.backgroundTextureId,
            backgroundOpacity: defaultViewSettings.backgroundOpacity,
            backgroundSize: defaultViewSettings.backgroundSize,
            codeHighlighting: defaultViewSettings.codeHighlighting,
            codeLanguage: defaultViewSettings.codeLanguage,
          };
          break;
        case 'Control':
          resetSettings = {
            scrolled: defaultViewSettings.scrolled,
            continuousScroll: defaultViewSettings.continuousScroll,
            scrollingOverlap: defaultViewSettings.scrollingOverlap,
            animated: defaultViewSettings.animated,
            disableClick: defaultViewSettings.disableClick,
            disableDoubleClick: defaultViewSettings.disableDoubleClick,
            fullscreenClickArea: defaultViewSettings.fullscreenClickArea,
            swapClickArea: defaultViewSettings.swapClickArea,
            volumeKeysToFlip: defaultViewSettings.volumeKeysToFlip,
            allowScript: defaultViewSettings.allowScript,
            isEink: defaultViewSettings.isEink,
            showHeader: defaultViewSettings.showHeader,
            showFooter: defaultViewSettings.showFooter,
            showBarsOnScroll: defaultViewSettings.showBarsOnScroll,
            showMarginsOnScroll: defaultViewSettings.showMarginsOnScroll,
            showRemainingTime: defaultViewSettings.showRemainingTime,
            showRemainingPages: defaultViewSettings.showRemainingPages,
            showProgressInfo: defaultViewSettings.showProgressInfo,
            tapToToggleFooter: defaultViewSettings.tapToToggleFooter,
            progressStyle: defaultViewSettings.progressStyle,
            enableAnnotationQuickActions: defaultViewSettings.enableAnnotationQuickActions,
            annotationQuickAction: defaultViewSettings.annotationQuickAction,
            copyToNotebook: defaultViewSettings.copyToNotebook,
          };
          break;
        case 'Pdf':
          resetSettings = {
            pdfZoom: defaultViewSettings.pdfZoom,
            pdfRotation: defaultViewSettings.pdfRotation,
            pdfBrightness: defaultViewSettings.pdfBrightness,
            pdfContrast: defaultViewSettings.pdfContrast,
            pdfScrollMode: defaultViewSettings.pdfScrollMode,
            pdfSpreadMode: defaultViewSettings.pdfSpreadMode,
          };
          break;
      }

      state.setGlobalViewSettings(resetSettings);
    },
  };
});
