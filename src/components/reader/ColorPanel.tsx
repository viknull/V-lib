'use client';

import React, { useState, useRef, useCallback } from 'react';
import { useReaderSettings } from '@/hooks/useReaderSettings';

interface ColorPanelProps {
  viewRef?: React.RefObject<any>;
  onRegisterReset?: (resetFn: () => void) => void;
}

export default function ColorPanel({ viewRef, onRegisterReset }: ColorPanelProps) {
  const { viewSettings, updateSetting, themeMode, setThemeMode, themeColor, setThemeColor, applyAllSettings } =
    useReaderSettings(undefined, viewRef);

  const themeModes = [
    { value: 'light', label: 'Светлая', icon: '☀️' },
    { value: 'dark', label: 'Тёмная', icon: '🌙' },
    { value: 'auto', label: 'Авто', icon: '⚙️' },
  ];

  const themeColors = [
    { value: 'default', label: 'Стандарт',    bgLight: '#ffffff', bgDark: '#1a1a1a' },
    { value: 'sepia',   label: 'Сепия',       bgLight: '#f8f1e3', bgDark: '#2d2015' },
    { value: 'optimal', label: 'Оптимальный', bgLight: '#faf6ee', bgDark: '#2a2318' },
    { value: 'green',   label: 'Зелёный',     bgLight: '#eaf5ea', bgDark: '#0f2010' },
    { value: 'blue',    label: 'Синий',        bgLight: '#eaf0fa', bgDark: '#0f1a2d' },
    { value: 'custom',  label: 'Свой',         bgLight: viewSettings.customBgColor, bgDark: viewSettings.customBgColor },
  ];

  const isDark = themeMode === 'dark' ||
    (themeMode === 'auto' && typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches);

  const [localBgColor, setLocalBgColor] = useState(viewSettings.customBgColor);
  const [localTextColor, setLocalTextColor] = useState(viewSettings.customTextColor);
  const bgTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const textTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  const handleThemeModeChange = (mode: 'light' | 'dark' | 'auto') => {
    setThemeMode(mode);
    // Also update in book settings and re-apply
    updateSetting('themeMode', mode);
  };

  const handleThemeColorChange = (color: string) => {
    setThemeColor(color);
    updateSetting('themeColor', color);
  };

  const handleReset = () => {
    setThemeMode('auto');
    setThemeColor('default');
    updateSetting('overrideColor', false);
    updateSetting('invertImgColorInDark', true);
    updateSetting('themeMode', 'auto');
    updateSetting('themeColor', 'default');
  };

  React.useEffect(() => {
    onRegisterReset?.(handleReset);
  }, []);  // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="my-4 w-full space-y-6">
      {/* Theme Mode */}
      <div className="w-full">
        <h2 className="mb-2 font-medium">Тема</h2>
        <div className="card border border-base-200 bg-base-100 p-4 shadow">
          <div className="flex gap-2">
            {themeModes.map((mode) => (
              <button
                key={mode.value}
                className={`btn btn-sm flex-1 ${themeMode === mode.value ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => handleThemeModeChange(mode.value as 'light' | 'dark' | 'auto')}
              >
                <span>{mode.icon}</span>
                <span className="ml-1">{mode.label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Theme Color */}
      <div className="w-full">
        <h2 className="mb-2 font-medium">Цвет фона</h2>
        <div className="card border border-base-200 bg-base-100 p-4 shadow">
          <div className="grid grid-cols-3 gap-3">
            {themeColors.map((color) => (
              <button
                key={color.value}
                className={`flex flex-col items-center gap-2 rounded-lg p-2 transition-all ${
                  themeColor === color.value
                    ? 'ring-2 ring-primary ring-offset-1'
                    : 'hover:bg-base-200'
                }`}
                onClick={() => handleThemeColorChange(color.value)}
              >
                <div
                  className="h-10 w-10 rounded-full border border-base-300 shadow-sm"
                  style={{ backgroundColor: isDark ? color.bgDark : color.bgLight }}
                />
                <span className="text-xs">{color.label}</span>
              </button>
            ))}
          </div>
          {themeColor === 'custom' && (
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
