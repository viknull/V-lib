'use client';

import React from 'react';
import { useReaderSettings } from '@/hooks/useReaderSettings';

interface PdfPanelProps {
  viewRef?: React.RefObject<any>;
}

const SCROLL_MODES = [
  { value: 'vertical', label: 'Вертикальный' },
  { value: 'page', label: 'Постраничный' },
  { value: 'horizontal', label: 'Горизонтальный' },
  { value: 'wrapped', label: 'Сетка' },
] as const;

const SPREAD_MODES = [
  { value: 'none', label: 'Нет' },
  { value: 'odd', label: 'Нечётные' },
  { value: 'even', label: 'Чётные' },
] as const;

const ZOOM_PRESETS = [
  { value: 'page-width', label: 'По ширине' },
  { value: 'page-fit', label: 'Вся страница' },
  { value: 'auto', label: 'Авто' },
] as const;

const ROTATIONS = [0, 90, 180, 270] as const;

export default function PdfPanel({ viewRef }: PdfPanelProps) {
  const { viewSettings, updateSetting } = useReaderSettings(undefined, viewRef);

  const {
    pdfScrollMode,
    pdfSpreadMode,
    pdfZoom,
    pdfRotation,
    pdfBrightness,
    pdfContrast,
  } = viewSettings;

  const isCustomZoom = typeof pdfZoom === 'number';

  return (
    <div className="space-y-5">
      {/* Режим прокрутки */}
      <div>
        <label className="label pb-1">
          <span className="label-text font-medium">Режим просмотра</span>
        </label>
        <div className="grid grid-cols-2 gap-2">
          {SCROLL_MODES.map(({ value, label }) => (
            <button
              key={value}
              className={`btn btn-sm ${pdfScrollMode === value ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => updateSetting('pdfScrollMode', value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Разворот страниц */}
      <div>
        <label className="label pb-1">
          <span className="label-text font-medium">Разворот страниц</span>
        </label>
        <div className="flex gap-2">
          {SPREAD_MODES.map(({ value, label }) => (
            <button
              key={value}
              className={`btn btn-sm flex-1 ${pdfSpreadMode === value ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => updateSetting('pdfSpreadMode', value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Масштаб */}
      <div>
        <label className="label pb-1">
          <span className="label-text font-medium">Масштаб</span>
        </label>
        <div className="flex flex-wrap gap-2">
          {ZOOM_PRESETS.map(({ value, label }) => (
            <button
              key={value}
              className={`btn btn-sm ${pdfZoom === value ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => updateSetting('pdfZoom', value)}
            >
              {label}
            </button>
          ))}
        </div>
        {/* Произвольный масштаб */}
        <div className="mt-2 flex items-center gap-3">
          <input
            type="range"
            min={0.25}
            max={4}
            step={0.05}
            value={isCustomZoom ? (pdfZoom as number) : 1}
            className="range range-xs flex-1"
            onChange={(e) => updateSetting('pdfZoom', parseFloat(e.target.value))}
          />
          <span className="text-sm w-12 text-right">
            {isCustomZoom ? `${Math.round((pdfZoom as number) * 100)}%` : '—'}
          </span>
        </div>
      </div>

      {/* Поворот */}
      <div>
        <label className="label pb-1">
          <span className="label-text font-medium">Поворот страниц</span>
        </label>
        <div className="flex gap-2">
          {ROTATIONS.map((deg) => (
            <button
              key={deg}
              className={`btn btn-sm flex-1 ${pdfRotation === deg ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => updateSetting('pdfRotation', deg)}
            >
              {deg}°
            </button>
          ))}
        </div>
      </div>

      {/* Яркость */}
      <div>
        <label className="label pb-1">
          <span className="label-text font-medium">
            Яркость: {Math.round((pdfBrightness ?? 1) * 100)}%
          </span>
        </label>
        <input
          type="range"
          min={0.3}
          max={1.5}
          step={0.05}
          value={pdfBrightness ?? 1}
          className="range range-xs w-full"
          onChange={(e) => updateSetting('pdfBrightness', parseFloat(e.target.value))}
        />
        <div className="flex justify-between text-xs text-base-content/50 mt-1">
          <span>30%</span>
          <span>100%</span>
          <span>150%</span>
        </div>
      </div>

      {/* Контраст */}
      <div>
        <label className="label pb-1">
          <span className="label-text font-medium">
            Контраст: {Math.round((pdfContrast ?? 1) * 100)}%
          </span>
        </label>
        <input
          type="range"
          min={0.5}
          max={2}
          step={0.05}
          value={pdfContrast ?? 1}
          className="range range-xs w-full"
          onChange={(e) => updateSetting('pdfContrast', parseFloat(e.target.value))}
        />
        <div className="flex justify-between text-xs text-base-content/50 mt-1">
          <span>50%</span>
          <span>100%</span>
          <span>200%</span>
        </div>
      </div>
    </div>
  );
}
