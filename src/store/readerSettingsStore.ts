'use client';

import { create } from 'zustand';
import { ReaderViewSettings, ThemeMode } from '@/types';

const STORAGE_KEY = 'reader-settings';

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
  themeMode: 'auto' as ThemeMode,
  themeColor: 'sepia',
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
  themeMode: ThemeMode;
  themeColor: string;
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
  setThemeMode: (mode: ThemeMode) => void;
  setThemeColor: (color: string) => void;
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
      themeMode: state.themeMode,
      themeColor: state.themeColor,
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
    themeMode: stored.themeMode || 'auto',
    themeColor: stored.themeColor || 'default',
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
        themeMode: stored.themeMode || 'auto',
        themeColor: stored.themeColor || 'default',
        globalViewSettings: stored.globalViewSettings || { ...defaultViewSettings },
        bookSettings: stored.bookSettings || {},
      });
    },

    // Сохранение настроек (явное)
    saveSettings: () => {
      saveToStorage(get());
    },
    
    // Глобальные настройки
    setThemeMode: (mode) => {
      set({ themeMode: mode });
      const isDarkMode = mode === 'dark' || (mode === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      const color = get().themeColor;
      const theme = (color === 'sepia' && !isDarkMode) ? 'sepia' : isDarkMode ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', theme);
      saveToStorage(get());
    },

    setThemeColor: (color) => {
      set({ themeColor: color });
      const isDarkMode = get().themeMode === 'dark' || (get().themeMode === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      const theme = (color === 'sepia' && !isDarkMode) ? 'sepia' : isDarkMode ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', theme);
      saveToStorage(get());
    },
    
    setGlobalViewSettings: (settings) => {
      set((state) => ({
        globalViewSettings: { ...state.globalViewSettings, ...settings },
      }));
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
        themeMode: 'auto',
        themeColor: 'default',
      });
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
            themeMode: defaultViewSettings.themeMode,
            themeColor: defaultViewSettings.themeColor,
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
