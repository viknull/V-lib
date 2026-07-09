'use client';

import React, { useRef } from 'react';
import { useReaderSettings } from '@/hooks/useReaderSettings';
import { MdClose } from 'react-icons/md';
import { RiFontSize } from 'react-icons/ri';
import { RiDashboardLine } from 'react-icons/ri';
import { VscSymbolColor } from 'react-icons/vsc';
import { LiaHandPointerSolid } from 'react-icons/lia';
import { PiDotsThreeVerticalBold } from 'react-icons/pi';
import { BsFiletypePdf } from 'react-icons/bs';
import FontPanel from './FontPanel';
import LayoutPanel from './LayoutPanel';
import ColorPanel from './ColorPanel';
import ControlPanel from './ControlPanel';
import PdfPanel from './PdfPanel';

type SettingsPanelType = 'Font' | 'Layout' | 'Color' | 'Control' | 'Language' | 'Custom' | 'Pdf';

interface SettingsDialogProps {
  viewRef?: React.RefObject<any>;
  isOpen: boolean;
  onClose: () => void;
  bookFormat?: string;
}

const tabConfigDefault = [
  { tab: 'Font' as SettingsPanelType, icon: RiFontSize, label: 'Шрифт' },
  { tab: 'Layout' as SettingsPanelType, icon: RiDashboardLine, label: 'Отступы' },
  { tab: 'Color' as SettingsPanelType, icon: VscSymbolColor, label: 'Цвет' },
  { tab: 'Control' as SettingsPanelType, icon: LiaHandPointerSolid, label: 'Поведение' },
];

const tabConfigPdf = [
  { tab: 'Pdf' as SettingsPanelType, icon: BsFiletypePdf, label: 'PDF' },
  { tab: 'Color' as SettingsPanelType, icon: VscSymbolColor, label: 'Цвет' },
  { tab: 'Control' as SettingsPanelType, icon: LiaHandPointerSolid, label: 'Поведение' },
];

const tabConfigAll = [
  { tab: 'Font' as SettingsPanelType, icon: RiFontSize, label: 'Шрифт' },
  { tab: 'Layout' as SettingsPanelType, icon: RiDashboardLine, label: 'Отступы' },
  { tab: 'Color' as SettingsPanelType, icon: VscSymbolColor, label: 'Цвет' },
  { tab: 'Control' as SettingsPanelType, icon: LiaHandPointerSolid, label: 'Поведение' },
  { tab: 'Pdf' as SettingsPanelType, icon: BsFiletypePdf, label: 'PDF' },
];

export default function SettingsDialog({ viewRef, isOpen, onClose, bookFormat }: SettingsDialogProps) {
  const isPdf = bookFormat === 'PDF' || bookFormat === 'DJVU';
  const tabConfig =
    bookFormat === undefined ? tabConfigAll : isPdf ? tabConfigPdf : tabConfigDefault;

  const {
    activePanel,
    setActivePanel,
    resetPanelSettings,
    resetGlobalSettings,
  } = useReaderSettings(undefined, viewRef);

  const tabsRef = useRef<HTMLDivElement | null>(null);

  const handleResetCurrentPanel = () => {
    const panel = activePanel as 'Font' | 'Layout' | 'Color' | 'Control' | 'Pdf';
    if (['Font', 'Layout', 'Color', 'Control', 'Pdf'].includes(panel)) {
      resetPanelSettings(panel);
    }
  };

  const handleResetAll = () => {
    if (confirm('Сбросить все настройки?')) {
      resetGlobalSettings();
    }
  };

  if (!isOpen) return null;

  const currentPanel = tabConfig.find((tab) => tab.tab === activePanel);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      {/* Закрытие по клику на фон */}
      <div
        className="absolute inset-0"
        onClick={onClose}
      />

      {/* Модальное окно */}
      <div className="relative z-10 flex h-[80vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg bg-base-100 shadow-2xl sm:h-auto sm:max-h-[600px]">
        {/* Заголовок */}
        <div className="flex w-full flex-col items-center border-b border-base-200 p-4">
          <div className="flex w-full items-center justify-between gap-x-2">
            <div className="flex flex-1" />

            {/* Вкладки */}
            <div
              ref={tabsRef}
              className="flex items-center gap-1 overflow-x-auto"
              style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
            >
              {tabConfig.map(({ tab, icon: Icon, label }) => (
                <button
                  key={tab}
                  data-tab={tab}
                  title={label}
                  className={`btn btn-ghost btn-sm gap-1 px-2 ${
                    activePanel === tab ? 'btn-active bg-base-200' : ''
                  }`}
                  onClick={() => setActivePanel(tab)}
                >
                  <Icon className="mr-0" size={18} />
                  <span className="hidden sm:inline">{label}</span>
                </button>
              ))}
            </div>

            {/* Кнопки действий */}
            <div className="flex flex-1 items-center justify-end gap-2">
              {/* Меню сброса */}
              <div className="dropdown dropdown-end">
                <label tabIndex={0} className="btn btn-ghost btn-circle btn-sm">
                  <PiDotsThreeVerticalBold size={18} />
                </label>
                <ul
                  tabIndex={0}
                  className="dropdown-content z-[1] menu p-2 shadow-lg bg-base-100 rounded-box w-52"
                >
                  <li>
                    <button onClick={handleResetCurrentPanel}>
                      Сбросить &ldquo;{currentPanel?.label}&rdquo;
                    </button>
                  </li>
                  <li>
                    <button onClick={handleResetAll} className="text-error">
                      Сбросить все настройки
                    </button>
                  </li>
                </ul>
              </div>

              <button
                onClick={onClose}
                aria-label="Закрыть"
                className="btn btn-ghost btn-circle btn-sm"
              >
                <MdClose size={18} />
              </button>
            </div>
          </div>
        </div>

        {/* Контент */}
        <div className="flex-1 overflow-y-auto p-4">
          {activePanel === 'Pdf' && (
            <PdfPanel viewRef={viewRef} />
          )}
          {activePanel === 'Font' && !isPdf && (
            <FontPanel viewRef={viewRef} onRegisterReset={() => {}} />
          )}
          {activePanel === 'Layout' && !isPdf && (
            <LayoutPanel viewRef={viewRef} onRegisterReset={() => {}} />
          )}
          {activePanel === 'Color' && (
            <ColorPanel viewRef={viewRef} onRegisterReset={() => {}} />
          )}
          {activePanel === 'Control' && (
            <ControlPanel viewRef={viewRef} onRegisterReset={() => {}} />
          )}
        </div>
      </div>
    </div>
  );
}
