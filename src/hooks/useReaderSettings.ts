'use client';

import { useEffect, useCallback, RefObject } from 'react';
import { useReaderSettingsStore } from '@/store/readerSettingsStore';
import { ReaderViewSettings } from '@/types';
import { getLocalFontsCssUrl } from '@/config/googleFonts';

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
      theme,
      customBgColor,
      customTextColor,
      overrideColor,
      invertImgColorInDark,
    } = settings;

    const isDarkMode = theme === 'dark' || theme === 'night';

    // Book sections are rendered from blob: URLs. A root-relative @import is
    // resolved against that blob document and the local fonts never load, so
    // preserve the application's HTTP(S) origin explicitly.
    const fontsCssUrl = new URL(getLocalFontsCssUrl(), window.location.origin).href;
    let css = `@import url('${fontsCssUrl}');\n`;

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
      css += `
        html, body {
          background-color: ${customBgColor} !important;
          color: ${customTextColor} !important;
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
    const daisyTheme = settings.theme === 'night' ? 'dim' : settings.theme;
    document.documentElement.setAttribute('data-theme', daisyTheme);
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
    theme: store.theme,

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

    setTheme: store.setTheme,

    resetPanelSettings: store.resetPanelSettings,
    resetGlobalSettings: store.resetGlobalSettings,
  };
}
