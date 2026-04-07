'use client';

import React, { useState, useRef, useCallback } from 'react';
import { AppTheme } from '@/types';
import { useReaderSettings } from '@/hooks/useReaderSettings';

interface ColorPanelProps {
  viewRef?: React.RefObject<any>;
  onRegisterReset?: (resetFn: () => void) => void;
}

type ColorVariant = { label: string; bg: string; text: string };

const THEMES: { value: AppTheme; label: string; bg: string; text: string }[] = [
  { value: 'light', label: 'Светлая',  bg: '#faf6ee', text: '#3d3427' },
  { value: 'dark',  label: 'Тёмная',   bg: '#1f2937', text: '#e5e7eb' },
  { value: 'sepia', label: 'Сепия',    bg: '#f8f1e3', text: '#4a3728' },
  { value: 'night', label: 'Ночная',   bg: '#1e2030', text: '#c0caf5' },
  { value: 'nord',  label: 'Северная', bg: '#eceff4', text: '#2e3440' },
];

const THEME_VARIANTS: Record<AppTheme, ColorVariant[]> = {
  light: [
    { label: 'Оптимал.', bg: '#faf6ee', text: '#3d3427' },
    { label: 'Белый',    bg: '#ffffff', text: '#1a1a1a' },
    { label: 'Голубой',  bg: '#eef3ff', text: '#1a2a4a' },
    { label: 'Зелёный',  bg: '#eef5ee', text: '#1a3a1a' },
    { label: 'Розовый',  bg: '#fff0f5', text: '#3a1a2a' },
  ],
  dark: [
    { label: 'Серый',        bg: '#1f2937', text: '#e5e7eb' },
    { label: 'Чёрный',       bg: '#111827', text: '#e5e7eb' },
    { label: 'Тёмно-синий',  bg: '#1a1f2e', text: '#c8d5f0' },
    { label: 'Тёмно-зелён.', bg: '#182218', text: '#c0d4c0' },
    { label: 'Кофе',         bg: '#221a14', text: '#d4c8bc' },
  ],
  sepia: [
    { label: 'Классич.',  bg: '#f8f1e3', text: '#4a3728' },
    { label: 'Тёплая',   bg: '#f5ead5', text: '#3d2e1e' },
    { label: 'Пергамент', bg: '#efe8d5', text: '#3d2e1e' },
    { label: 'Охра',     bg: '#f0e6c8', text: '#3d3000' },
    { label: 'Светлее',  bg: '#fdf8ef', text: '#4a3728' },
  ],
  night: [
    { label: 'Tokyo',    bg: '#1e2030', text: '#c0caf5' },
    { label: 'Полночь',  bg: '#0d1117', text: '#b8c4e8' },
    { label: 'Аметист',  bg: '#1a1625', text: '#d0b8f0' },
    { label: 'Сталь',    bg: '#1a2030', text: '#b0c8e0' },
    { label: 'Болото',   bg: '#141e1a', text: '#a0ccb8' },
  ],
  nord: [
    { label: 'Nord',     bg: '#eceff4', text: '#2e3440' },
    { label: 'Снег',     bg: '#f8f9fb', text: '#2e3440' },
    { label: 'Ледник',   bg: '#dce8f0', text: '#2e3440' },
    { label: 'Туман',    bg: '#e8ecf0', text: '#3b4252' },
    { label: 'Сумерки',  bg: '#d8e4ed', text: '#2e3440' },
  ],
};

export default function ColorPanel({ viewRef, onRegisterReset }: ColorPanelProps) {
  const { viewSettings, updateSetting, theme, setTheme } = useReaderSettings(undefined, viewRef);

  const [localBgColor, setLocalBgColor] = useState(viewSettings.customBgColor);
  const [localTextColor, setLocalTextColor] = useState(viewSettings.customTextColor);
  const [showCustom, setShowCustom] = useState(false);
  const bgTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const textTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const variants = THEME_VARIANTS[theme] ?? THEME_VARIANTS.light;

  const activeVariantIndex = showCustom ? -1 : variants.findIndex(
    (v) => v.bg === viewSettings.customBgColor && v.text === viewSettings.customTextColor
  );

  const handleThemeChange = (t: AppTheme) => {
    setTheme(t);
    const def = THEME_VARIANTS[t][0];
    setLocalBgColor(def.bg);
    setLocalTextColor(def.text);
    setShowCustom(false);
  };

  const handleVariantChange = (v: ColorVariant) => {
    updateSetting('customBgColor', v.bg);
    updateSetting('customTextColor', v.text);
    setLocalBgColor(v.bg);
    setLocalTextColor(v.text);
    setShowCustom(false);
  };

  const handleCustomBgChange = useCallback((value: string) => {
    setLocalBgColor(value);
    if (bgTimerRef.current) clearTimeout(bgTimerRef.current);
    bgTimerRef.current = setTimeout(() => updateSetting('customBgColor', value), 150);
  }, [updateSetting]);

  const handleCustomTextChange = useCallback((value: string) => {
    setLocalTextColor(value);
    if (textTimerRef.current) clearTimeout(textTimerRef.current);
    textTimerRef.current = setTimeout(() => updateSetting('customTextColor', value), 150);
  }, [updateSetting]);

  const handleReset = () => {
    setTheme('sepia');
    updateSetting('overrideColor', true);
    updateSetting('invertImgColorInDark', false);
    setShowCustom(false);
    const def = THEME_VARIANTS.sepia[0];
    updateSetting('customBgColor', def.bg);
    updateSetting('customTextColor', def.text);
    setLocalBgColor(def.bg);
    setLocalTextColor(def.text);
  };

  React.useEffect(() => {
    onRegisterReset?.(handleReset);
  }, []);  // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="my-4 w-full space-y-6">
      {/* Theme picker */}
      <div className="w-full">
        <h2 className="mb-2 font-medium">Тема</h2>
        <div className="card border border-base-200 bg-base-100 p-4 shadow">
          <div className="grid grid-cols-5 gap-2">
            {THEMES.map((t) => (
              <button
                key={t.value}
                onClick={() => handleThemeChange(t.value)}
                className={`flex flex-col items-center gap-2 rounded-lg p-2 transition-all ${
                  theme === t.value ? 'ring-2 ring-primary ring-offset-1' : 'hover:bg-base-200'
                }`}
              >
                <div
                  className="h-10 w-10 rounded-full border border-base-300 shadow-sm flex items-center justify-center"
                  style={{ backgroundColor: t.bg }}
                >
                  <span className="text-[10px] font-bold leading-none" style={{ color: t.text }}>
                    Аа
                  </span>
                </div>
                <span className="text-xs text-center leading-tight">{t.label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Color variant picker */}
      <div className="w-full">
        <h2 className="mb-2 font-medium">Цвет фона</h2>
        <div className="card border border-base-200 bg-base-100 p-4 shadow">
          <div className="grid grid-cols-6 gap-2">
            {variants.map((v, i) => (
              <button
                key={v.bg}
                onClick={() => handleVariantChange(v)}
                className={`flex flex-col items-center gap-1.5 rounded-lg p-1.5 transition-all ${
                  activeVariantIndex === i ? 'ring-2 ring-primary ring-offset-1' : 'hover:bg-base-200'
                }`}
              >
                <div
                  className="h-8 w-8 rounded-full border border-base-300 shadow-sm"
                  style={{ backgroundColor: v.bg }}
                />
                <span className="text-[10px] text-center leading-tight">{v.label}</span>
              </button>
            ))}

            {/* Custom */}
            <button
              onClick={() => setShowCustom(true)}
              className={`flex flex-col items-center gap-1.5 rounded-lg p-1.5 transition-all ${
                activeVariantIndex === -1 ? 'ring-2 ring-primary ring-offset-1' : 'hover:bg-base-200'
              }`}
            >
              <div
                className="h-8 w-8 rounded-full border border-base-300 shadow-sm"
                style={{ background: `conic-gradient(#f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)` }}
              />
              <span className="text-[10px] text-center leading-tight">Свой</span>
            </button>
          </div>

          {/* Custom color pickers */}
          {activeVariantIndex === -1 && (
            <div className="mt-4 space-y-3 border-t border-base-200 pt-4">
              <div className="flex items-center justify-between">
                <span className="text-sm">Цвет фона</span>
                <input
                  type="color"
                  value={localBgColor}
                  onChange={(e) => handleCustomBgChange(e.target.value)}
                  className="h-8 w-12 cursor-pointer rounded border border-base-300"
                />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm">Цвет текста</span>
                <input
                  type="color"
                  value={localTextColor}
                  onChange={(e) => handleCustomTextChange(e.target.value)}
                  className="h-8 w-12 cursor-pointer rounded border border-base-300"
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Override Color */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="font-medium">Переопределить цвета книги</h2>
          <p className="text-xs text-base-content/50 mt-0.5">Применить цвет фона к содержимому книги</p>
        </div>
        <input
          type="checkbox"
          className="toggle toggle-primary"
          checked={viewSettings.overrideColor}
          onChange={() => updateSetting('overrideColor', !viewSettings.overrideColor)}
        />
      </div>

      {/* Override Font */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="font-medium">Переопределить шрифт книги</h2>
          <p className="text-xs text-base-content/50 mt-0.5">Заменить шрифт книги выбранным</p>
        </div>
        <input
          type="checkbox"
          className="toggle toggle-primary"
          checked={viewSettings.overrideFont}
          onChange={() => updateSetting('overrideFont', !viewSettings.overrideFont)}
        />
      </div>

      {/* Invert images */}
      <div className="flex items-center justify-between">
        <h2 className="font-medium">Инвертировать изображения в тёмной теме</h2>
        <input
          type="checkbox"
          className="toggle toggle-primary"
          checked={viewSettings.invertImgColorInDark}
          onChange={() => updateSetting('invertImgColorInDark', !viewSettings.invertImgColorInDark)}
        />
      </div>
    </div>
  );
}
