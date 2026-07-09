'use client';

import React from 'react';
import { useReaderSettings } from '@/hooks/useReaderSettings';
import NumberInput from './NumberInput';

interface LayoutPanelProps {
  viewRef?: React.RefObject<any>;
  onRegisterReset?: (resetFn: () => void) => void;
}

export default function LayoutPanel({ viewRef, onRegisterReset }: LayoutPanelProps) {
  const { viewSettings, updateSetting } = useReaderSettings(undefined, viewRef);

  const handleReset = React.useCallback(() => {
    updateSetting('paragraphMargin', 1);
    updateSetting('lineHeight', 1.5);
    updateSetting('wordSpacing', 0);
    updateSetting('letterSpacing', 0);
    updateSetting('textIndent', 0);
    updateSetting('fullJustification', true);
    updateSetting('hyphenation', false);
    updateSetting('marginTopPx', 8);
    updateSetting('marginBottomPx', 8);
    updateSetting('marginLeftPx', 8);
    updateSetting('marginRightPx', 8);
    updateSetting('gapPercent', 5);
    updateSetting('maxColumnCount', 2);
    updateSetting('maxInlineSize', 720);
    updateSetting('overrideLayout', false);
  }, [updateSetting]);

  React.useEffect(() => {
    onRegisterReset?.(handleReset);
  }, [handleReset, onRegisterReset]);

  return (
    <div className="my-4 w-full space-y-6">
      {/* Override Layout */}
      <div className="flex items-center justify-between">
        <h2 className="font-medium">Переопределить макет книги</h2>
        <input
          type="checkbox"
          className="toggle"
          checked={viewSettings.overrideLayout}
          onChange={() => updateSetting('overrideLayout', !viewSettings.overrideLayout)}
        />
      </div>

      {/* Paragraph Settings */}
      <div className="w-full">
        <h2 className="mb-2 font-medium">Абзац</h2>
        <div className="card border border-base-200 bg-base-100 shadow">
          <div className="divide-y divide-base-200">
            <NumberInput
              label="Отступ абзаца"
              value={viewSettings.paragraphMargin}
              onChange={(value) => updateSetting('paragraphMargin', value)}
              min={0}
              max={4}
              step={0.1}
              unit="em"
            />
            <NumberInput
              label="Межстрочный интервал"
              value={viewSettings.lineHeight}
              onChange={(value) => updateSetting('lineHeight', value)}
              min={1.0}
              max={3.0}
              step={0.1}
            />
            <NumberInput
              label="Интервал между словами"
              value={viewSettings.wordSpacing}
              onChange={(value) => updateSetting('wordSpacing', value)}
              min={-4}
              max={8}
              step={0.5}
              unit="px"
            />
            <NumberInput
              label="Интервал между буквами"
              value={viewSettings.letterSpacing}
              onChange={(value) => updateSetting('letterSpacing', value)}
              min={-2}
              max={4}
              step={0.5}
              unit="px"
            />
            <NumberInput
              label="Отступ первой строки"
              value={viewSettings.textIndent}
              onChange={(value) => updateSetting('textIndent', value)}
              min={-2}
              max={4}
              step={1}
              unit="em"
            />
            <div className="config-item flex items-center justify-between py-3 px-4">
              <span className="">Выключка по ширине</span>
              <input
                type="checkbox"
                className="toggle"
                checked={viewSettings.fullJustification}
                onChange={() => updateSetting('fullJustification', !viewSettings.fullJustification)}
              />
            </div>
            <div className="config-item flex items-center justify-between py-3 px-4">
              <span className="">Перенос слов</span>
              <input
                type="checkbox"
                className="toggle"
                checked={viewSettings.hyphenation}
                onChange={() => updateSetting('hyphenation', !viewSettings.hyphenation)}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Page Settings */}
      <div className="w-full">
        <h2 className="mb-2 font-medium">Страница</h2>
        <div className="card border border-base-200 bg-base-100 shadow">
          <div className="divide-y divide-base-200">
            <NumberInput
              label="Верхнее поле"
              value={viewSettings.marginTopPx}
              onChange={(value) => updateSetting('marginTopPx', value)}
              min={0}
              max={88}
              step={4}
              unit="px"
            />
            <NumberInput
              label="Нижнее поле"
              value={viewSettings.marginBottomPx}
              onChange={(value) => updateSetting('marginBottomPx', value)}
              min={0}
              max={88}
              step={4}
              unit="px"
            />
            <NumberInput
              label="Левое поле"
              value={viewSettings.marginLeftPx}
              onChange={(value) => updateSetting('marginLeftPx', value)}
              min={0}
              max={88}
              step={4}
              unit="px"
            />
            <NumberInput
              label="Правое поле"
              value={viewSettings.marginRightPx}
              onChange={(value) => updateSetting('marginRightPx', value)}
              min={0}
              max={88}
              step={4}
              unit="px"
            />
            <NumberInput
              label="Межколонный интервал"
              value={viewSettings.gapPercent}
              onChange={(value) => updateSetting('gapPercent', value)}
              min={0}
              max={30}
              unit="%"
            />
            <NumberInput
              label="Макс. количество колонок"
              value={viewSettings.maxColumnCount}
              onChange={(value) => updateSetting('maxColumnCount', value)}
              min={1}
              max={4}
            />
            <NumberInput
              label="Макс. ширина строки"
              value={viewSettings.maxInlineSize}
              onChange={(value) => updateSetting('maxInlineSize', value)}
              min={400}
              max={1200}
              step={40}
              unit="px"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
