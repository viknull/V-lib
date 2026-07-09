'use client';

import React from 'react';
import { useReaderSettings } from '@/hooks/useReaderSettings';
import { getGoogleFontsByCategory } from '@/config/googleFonts';
import NumberInput from './NumberInput';
import Select from './Select';

interface FontPanelProps {
  viewRef?: React.RefObject<any>;
  onRegisterReset?: (resetFn: () => void) => void;
}

export default function FontPanel({ viewRef, onRegisterReset }: FontPanelProps) {
  const { viewSettings, updateSetting } = useReaderSettings(undefined, viewRef);

  const fontFamilyOptions = [
    { value: 'Serif', label: 'Шрифт с засечками' },
    { value: 'Sans-serif', label: 'Шрифт без засечек' },
    { value: 'Monospace', label: 'Monospace' },
  ];

  const serifFonts = [
    'Georgia',
    'Times New Roman',
    'Palatino Linotype',
    'Book Antiqua',
    'Garamond',
    'Cambria',
    ...getGoogleFontsByCategory('serif'),
  ];

  const sansSerifFonts = [
    'Arial',
    'Helvetica',
    'Verdana',
    'Geneva',
    'Tahoma',
    'Trebuchet MS',
    ...getGoogleFontsByCategory('sans-serif'),
  ];

  const monospaceFonts = [
    'Courier New',
    'Courier',
    'Lucida Console',
    'Monaco',
    'Consolas',
    ...getGoogleFontsByCategory('monospace'),
  ];

  const handleReset = React.useCallback(() => {
    updateSetting('defaultFont', 'Serif');
    updateSetting('defaultFontSize', 16);
    updateSetting('minimumFontSize', 8);
    updateSetting('fontWeight', 400);
    updateSetting('overrideFont', false);
    updateSetting('serifFont', 'Georgia');
    updateSetting('sansSerifFont', 'Arial');
    updateSetting('monospaceFont', 'Courier New');
  }, [updateSetting]);

  React.useEffect(() => {
    onRegisterReset?.(handleReset);
  }, [handleReset, onRegisterReset]);

  return (
    <div className="my-4 w-full space-y-6">
      {/* Override Font */}
      <div className="flex items-center justify-between">
        <h2 className="font-medium">Переопределить шрифт книги</h2>
        <input
          type="checkbox"
          className="toggle"
          checked={viewSettings.overrideFont}
          onChange={() => updateSetting('overrideFont', !viewSettings.overrideFont)}
        />
      </div>

      {/* Font Size */}
      <div className="w-full">
        <h2 className="mb-2 font-medium">Размер шрифта</h2>
        <div className="card border border-base-200 bg-base-100 shadow">
          <div className="divide-y divide-base-200">
            <NumberInput
              label="Размер шрифта"
              value={viewSettings.defaultFontSize}
              onChange={(value) => updateSetting('defaultFontSize', value)}
              min={viewSettings.minimumFontSize}
              max={120}
              unit="px"
            />
            <NumberInput
              label="Минимальный размер"
              value={viewSettings.minimumFontSize}
              onChange={(value) => updateSetting('minimumFontSize', value)}
              min={1}
              max={120}
              unit="px"
            />
          </div>
        </div>
      </div>

      {/* Font Weight */}
      <div className="w-full">
        <h2 className="mb-2 font-medium">Жирность шрифта</h2>
        <div className="card border border-base-200 bg-base-100 shadow">
          <div className="divide-y divide-base-200">
            <NumberInput
              label="Жирность"
              value={viewSettings.fontWeight}
              onChange={(value) => updateSetting('fontWeight', value)}
              min={100}
              max={900}
              step={100}
            />
          </div>
        </div>
      </div>

      {/* Font Family */}
      <div className="w-full">
        <h2 className="mb-2 font-medium">Семейство шрифтов</h2>
        <div className="card border border-base-200 bg-base-100 shadow">
          <div className="divide-y divide-base-200">
            <div className="config-item flex items-center justify-between py-3 px-4">
              <span className="">Шрифт по умолчанию</span>
              <Select
                value={viewSettings.defaultFont}
                onChange={(e) => updateSetting('defaultFont', e.target.value)}
                options={fontFamilyOptions}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Font Face */}
      <div className="w-full">
        <h2 className="mb-2 font-medium">Начертание шрифта</h2>
        <div className="card border border-base-200 bg-base-100 shadow">
          <div className="divide-y divide-base-200">
            <div className="config-item flex items-center justify-between py-3 px-4">
              <span className="">Шрифт с засечками</span>
              <Select
                value={viewSettings.serifFont}
                onChange={(e) => updateSetting('serifFont', e.target.value)}
                options={serifFonts.map((f) => ({ value: f, label: f }))}
              />
            </div>
            <div className="config-item flex items-center justify-between py-3 px-4">
              <span className="">Шрифт без засечек</span>
              <Select
                value={viewSettings.sansSerifFont}
                onChange={(e) => updateSetting('sansSerifFont', e.target.value)}
                options={sansSerifFonts.map((f) => ({ value: f, label: f }))}
              />
            </div>
            <div className="config-item flex items-center justify-between py-3 px-4">
              <span className="">Monospace шрифт</span>
              <Select
                value={viewSettings.monospaceFont}
                onChange={(e) => updateSetting('monospaceFont', e.target.value)}
                options={monospaceFonts.map((f) => ({ value: f, label: f }))}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
