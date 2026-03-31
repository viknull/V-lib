'use client';

import { useEffect, useCallback, RefObject } from 'react';
import { useReaderSettingsStore } from '@/store/readerSettingsStore';
import { ReaderViewSettings } from '@/types';
import { getGoogleFontsUrl } from '@/config/googleFonts';

export function useReaderSettings(bookId?: string, viewRef?: RefObject<any>) {
  const viewSettings = useReaderSettingsStore(state =>
    bookId
      ? (state.bookSettings[bookId] || state.globalViewSettings)
      : state.globalViewSettings
  );

  const store = useReaderSettingsStore();

  const getCurrentSettings = useCallback(() => {
    return bookId
      ? (store.bookSettings[bookId] || store.globalViewSettings)
      : store.globalViewSettings;
  }, [bookId, store.bookSettings, store.globalViewSettings]);

  // Build combined stylesheet for book content
  const buildBookStyles = useCallback((settings: ReaderViewSettings): string => {
    const {
      defaultFont,
      serifFont,
      sansSerifFont,
      monospaceFont,
      defaultFontSize,
      fontWeight,
      overrideFont,
      paragraphMargin,
      lineHeight,
      wordSpacing,
      letterSpacing,
      textIndent,
      fullJustification,
      hyphenation,
      themeMode,
      themeColor,
      customBgColor,
      customTextColor,
      overrideColor,
      invertImgColorInDark,
    } = settings;

    const isDarkMode = themeMode === 'dark' ||
      (themeMode === 'auto' && typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches);

    let css = `@import url('${getGoogleFontsUrl()}');\n`;

    // Font styles
    let fontFamily: string;
    switch (defaultFont) {
      case 'Sans-serif':
        fontFamily = `'${sansSerifFont}', sans-serif`;
        break;
      case 'Monospace':
        fontFamily = `'${monospaceFont}', monospace`;
        break;
      case 'Serif':
      default:
        fontFamily = `'${serifFont}', serif`;
        break;
    }

    if (overrideFont) {
      css += `
        /* Шрифт — на всех элементах */
        html, body, * {
          font-family: ${fontFamily} !important;
        }

        /* Базовый размер — только на корне, чтобы em/% в книге работали */
        html {
          font-size: ${defaultFontSize}px !important;
        }
        body {
          font-size: 1rem !important;
          font-weight: ${fontWeight} !important;
        }

        /* Иерархия заголовков */
        h1 { font-size: 2em !important; }
        h2 { font-size: 1.5em !important; }
        h3 { font-size: 1.25em !important; }
        h4 { font-size: 1.1em !important; }
        h5 { font-size: 1em !important; }
        h6 { font-size: 0.875em !important; }
        h1, h2, h3, h4, h5, h6 { font-weight: bold !important; }

        /* Семантическое выделение */
        b, strong, th { font-weight: bold !important; }
        i, em, cite, dfn, var { font-style: italic !important; }
        small { font-size: 0.85em !important; }
        sub, sup { font-size: 0.75em !important; }
        code, kbd, samp, pre { font-family: '${monospaceFont}', monospace !important; }
        blockquote { font-style: italic !important; }
      `;
    } else {
      css += `
        html { font-size: ${defaultFontSize}px !important; }
      `;
    }

    // Layout styles
    css += `
      body {
        line-height: ${lineHeight} !important;
        word-spacing: ${wordSpacing}px !important;
        letter-spacing: ${letterSpacing}px !important;
      }
      p {
        margin-block: ${paragraphMargin}em !important;
        text-align: ${fullJustification ? 'justify' : 'start'} !important;
        hyphens: ${hyphenation ? 'auto' : 'manual'} !important;
        text-indent: ${textIndent}em !important;
      }
    `;

    // Color/theme styles for book content
    if (overrideColor) {
      type ThemeColors = { bg: string; text: string; };
      const colorMap: Record<string, Record<string, ThemeColors>> = {
        default: {
          light: { bg: '#ffffff', text: '#1a1a1a' },
          dark:  { bg: '#1a1a1a', text: '#e8e8e8' },
        },
        sepia: {
          light: { bg: '#f8f1e3', text: '#4a3728' },
          dark:  { bg: '#2d2015', text: '#d4b896' },
        },
        optimal: {
          light: { bg: '#faf6ee', text: '#3d3427' },
          dark:  { bg: '#2a2318', text: '#d6cbba' },
        },
        green: {
          light: { bg: '#eaf5ea', text: '#1a3a1a' },
          dark:  { bg: '#0f2010', text: '#b0d4b0' },
        },
        blue: {
          light: { bg: '#eaf0fa', text: '#1a2a4a' },
          dark:  { bg: '#0f1a2d', text: '#b0c4e8' },
        },
        custom: {
          light: { bg: customBgColor, text: customTextColor },
          dark:  { bg: customBgColor, text: customTextColor },
        },
      };
      const mode = isDarkMode ? 'dark' : 'light';
      const colors = colorMap[themeColor]?.[mode] || colorMap.default[mode];
      css += `
        html, body {
          background-color: ${colors.bg} !important;
          color: ${colors.text} !important;
        }
        * { color: inherit !important; }
        a { color: inherit !important; }
      `;
    }

    // Image inversion
    if (isDarkMode && invertImgColorInDark) {
      css += `img, svg { filter: invert(1) hue-rotate(180deg) !important; }`;
    }

    return css;
  }, []);

  // Apply the DaisyUI app theme
  const applyAppTheme = useCallback((settings: ReaderViewSettings) => {
    const { themeMode, themeColor } = settings;
    const isDarkMode = themeMode === 'dark' ||
      (themeMode === 'auto' && typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches);

    let theme: string;
    if (themeColor === 'sepia' && !isDarkMode) {
      theme = 'sepia';
    } else if (isDarkMode) {
      theme = 'dark';
    } else {
      theme = 'light';
    }

    document.documentElement.setAttribute('data-theme', theme);
  }, []);

  // Apply all settings to the book renderer in one call
  const applyAllSettings = useCallback(() => {
    const currentSettings = getCurrentSettings();

    // Apply app UI theme
    applyAppTheme(currentSettings);

    if (!viewRef?.current?.renderer) return;
    const renderer = viewRef.current.renderer;

    // Apply renderer attributes for layout
    renderer.setAttribute('gap', `${currentSettings.gapPercent}%`);
    renderer.setAttribute('max-column-count', String(currentSettings.maxColumnCount));
    renderer.setAttribute('max-inline-size', `${currentSettings.maxInlineSize}px`);

    // Scroll mode
    if (currentSettings.scrolled) {
      renderer.setAttribute('flow', 'scrolled');
    } else {
      renderer.removeAttribute('flow');
    }

    // Animation
    if (currentSettings.animated) {
      renderer.setAttribute('animated', '');
    } else {
      renderer.removeAttribute('animated');
    }

    // Build and apply combined CSS in a single call
    const css = buildBookStyles(currentSettings);
    if (renderer.setStyles) {
      renderer.setStyles(css);
    }
  }, [getCurrentSettings, applyAppTheme, buildBookStyles, viewRef]);

  // Individual apply functions (backwards compatibility - all delegate to applyAllSettings)
  const applyFontSettings = useCallback(() => applyAllSettings(), [applyAllSettings]);
  const applyLayoutSettings = useCallback(() => applyAllSettings(), [applyAllSettings]);
  const applyScrollSettings = useCallback(() => {
    const currentSettings = getCurrentSettings();
    if (!viewRef?.current?.renderer) return;
    const renderer = viewRef.current.renderer;
    if (currentSettings.scrolled) {
      renderer.setAttribute('flow', 'scrolled');
    } else {
      renderer.removeAttribute('flow');
    }
    if (currentSettings.animated) {
      renderer.setAttribute('animated', '');
    } else {
      renderer.removeAttribute('animated');
    }
  }, [getCurrentSettings, viewRef]);
  const applyThemeSettings = useCallback(() => applyAllSettings(), [applyAllSettings]);

  // Update a single setting and re-apply
  const updateSetting = useCallback(<K extends keyof ReaderViewSettings>(
    key: K,
    value: ReaderViewSettings[K]
  ) => {
    if (bookId) {
      store.setBookSettings(bookId, { [key]: value });
    } else {
      store.setGlobalViewSettings({ [key]: value });
    }
    // Apply after store update
    setTimeout(() => applyAllSettings(), 50);
  }, [bookId, store, applyAllSettings]);

  // Auto-apply when viewSettings change and renderer is ready
  useEffect(() => {
    const timeoutId = setTimeout(() => {
      applyAllSettings();
    }, 100);
    return () => clearTimeout(timeoutId);
  }, [viewSettings]);  // eslint-disable-line react-hooks/exhaustive-deps

  return {
    viewSettings,
    themeMode: store.themeMode,
    themeColor: store.themeColor,

    updateSetting,
    applyAllSettings,
    applyFontSettings,
    applyLayoutSettings,
    applyScrollSettings,
    applyThemeSettings,

    openSettingsDialog: store.openSettingsDialog,
    closeSettingsDialog: store.closeSettingsDialog,
    isSettingsDialogOpen: store.isSettingsDialogOpen,
    settingsDialogBookId: store.settingsDialogBookId,
    activePanel: store.activePanel,
    setActivePanel: store.setActivePanel,
    fontPanelView: store.fontPanelView,
    setFontPanelView: store.setFontPanelView,

    setThemeMode: store.setThemeMode,
    setThemeColor: store.setThemeColor,

    resetPanelSettings: store.resetPanelSettings,
    resetGlobalSettings: store.resetGlobalSettings,
  };
}
