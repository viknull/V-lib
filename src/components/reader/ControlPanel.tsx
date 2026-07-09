'use client';

import React from 'react';
import { useReaderSettings } from '@/hooks/useReaderSettings';
import NumberInput from './NumberInput';

interface ControlPanelProps {
  viewRef?: React.RefObject<any>;
  onRegisterReset?: (resetFn: () => void) => void;
}

export default function ControlPanel({ viewRef, onRegisterReset }: ControlPanelProps) {
  const { viewSettings, updateSetting } = useReaderSettings(undefined, viewRef);

  const handleReset = React.useCallback(() => {
    updateSetting('scrolled', false);
    updateSetting('continuousScroll', false);
    updateSetting('scrollingOverlap', 50);
    updateSetting('animated', true);
    updateSetting('disableClick', false);
    updateSetting('disableDoubleClick', false);
    updateSetting('fullscreenClickArea', false);
    updateSetting('swapClickArea', false);
    updateSetting('showHeader', true);
    updateSetting('showFooter', true);
    updateSetting('showProgressInfo', true);
  }, [updateSetting]);

  React.useEffect(() => {
    onRegisterReset?.(handleReset);
  }, [handleReset, onRegisterReset]);

  return (
    <div className="my-4 w-full space-y-6">
      {/* Scroll Settings */}
      <div className="w-full">
        <h2 className="mb-2 font-medium">Прокрутка</h2>
        <div className="card border border-base-200 bg-base-100 shadow">
          <div className="divide-y divide-base-200">
            <div className="config-item flex items-center justify-between py-3 px-4">
              <span className="">Режим прокрутки</span>
              <input
                type="checkbox"
                className="toggle"
                checked={viewSettings.scrolled}
                onChange={() => updateSetting('scrolled', !viewSettings.scrolled)}
              />
            </div>
            <div className="config-item flex items-center justify-between py-3 px-4">
              <span className="">Непрерывная прокрутка</span>
              <input
                type="checkbox"
                className="toggle"
                checked={viewSettings.continuousScroll}
                onChange={() => updateSetting('continuousScroll', !viewSettings.continuousScroll)}
                disabled={!viewSettings.scrolled}
              />
            </div>
            <NumberInput
              label="Перекрытие (пиксели)"
              value={viewSettings.scrollingOverlap}
              onChange={(value) => updateSetting('scrollingOverlap', value)}
              min={0}
              max={200}
              step={10}
              disabled={!viewSettings.scrolled}
            />
          </div>
        </div>
      </div>

      {/* Pagination Settings */}
      <div className="w-full">
        <h2 className="mb-2 font-medium">Пагинация</h2>
        <div className="card border border-base-200 bg-base-100 shadow">
          <div className="divide-y divide-base-200">
            <div className="config-item flex items-center justify-between py-3 px-4">
              <span className="">Клик для перелистывания</span>
              <input
                type="checkbox"
                className="toggle"
                checked={!viewSettings.disableClick}
                onChange={() => updateSetting('disableClick', !(!viewSettings.disableClick))}
              />
            </div>
            <div className="config-item flex items-center justify-between py-3 px-4">
              <span className="">Клик по обеим сторонам</span>
              <input
                type="checkbox"
                className="toggle"
                checked={viewSettings.fullscreenClickArea}
                onChange={() => updateSetting('fullscreenClickArea', !viewSettings.fullscreenClickArea)}
                disabled={viewSettings.disableClick}
              />
            </div>
            <div className="config-item flex items-center justify-between py-3 px-4">
              <span className="">Поменять стороны клика</span>
              <input
                type="checkbox"
                className="toggle"
                checked={viewSettings.swapClickArea}
                onChange={() => updateSetting('swapClickArea', !viewSettings.swapClickArea)}
                disabled={viewSettings.disableClick || viewSettings.fullscreenClickArea}
              />
            </div>
            <div className="config-item flex items-center justify-between py-3 px-4">
              <span className="">Отключить двойной клик</span>
              <input
                type="checkbox"
                className="toggle"
                checked={viewSettings.disableDoubleClick}
                onChange={() => updateSetting('disableDoubleClick', !viewSettings.disableDoubleClick)}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Animation */}
      <div className="w-full">
        <h2 className="mb-2 font-medium">Анимация</h2>
        <div className="card border border-base-200 bg-base-100 shadow">
          <div className="divide-y divide-base-200">
            <div className="config-item flex items-center justify-between py-3 px-4">
              <span className="">Анимация перелистывания</span>
              <input
                type="checkbox"
                className="toggle"
                checked={viewSettings.animated}
                onChange={() => updateSetting('animated', !viewSettings.animated)}
              />
            </div>
          </div>
        </div>
      </div>

      {/* UI Settings */}
      <div className="w-full">
        <h2 className="mb-2 font-medium">Интерфейс</h2>
        <div className="card border border-base-200 bg-base-100 shadow">
          <div className="divide-y divide-base-200">
            <div className="config-item flex items-center justify-between py-3 px-4">
              <span className="">Показывать шапку</span>
              <input
                type="checkbox"
                className="toggle"
                checked={viewSettings.showHeader}
                onChange={() => updateSetting('showHeader', !viewSettings.showHeader)}
              />
            </div>
            <div className="config-item flex items-center justify-between py-3 px-4">
              <span className="">Показывать подвал</span>
              <input
                type="checkbox"
                className="toggle"
                checked={viewSettings.showFooter}
                onChange={() => updateSetting('showFooter', !viewSettings.showFooter)}
              />
            </div>
            <div className="config-item flex items-center justify-between py-3 px-4">
              <span className="">Показывать прогресс</span>
              <input
                type="checkbox"
                className="toggle"
                checked={viewSettings.showProgressInfo}
                onChange={() => updateSetting('showProgressInfo', !viewSettings.showProgressInfo)}
              />
            </div>
            <div className="config-item flex items-center justify-between py-3 px-4">
              <span className="">Полосы при прокрутке</span>
              <input
                type="checkbox"
                className="toggle"
                checked={viewSettings.showBarsOnScroll}
                onChange={() => updateSetting('showBarsOnScroll', !viewSettings.showBarsOnScroll)}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Security */}
      <div className="w-full">
        <h2 className="mb-2 font-medium">Безопасность</h2>
        <div className="card border border-base-200 bg-base-100 shadow">
          <div className="divide-y divide-base-200">
            <div className="config-item flex items-center justify-between py-3 px-4">
              <span className="">Разрешить JavaScript</span>
              <input
                type="checkbox"
                className="toggle"
                checked={viewSettings.allowScript}
                onChange={() => updateSetting('allowScript', !viewSettings.allowScript)}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
