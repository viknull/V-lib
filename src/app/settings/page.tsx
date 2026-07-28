'use client';

import React from 'react';
import { useReaderSettings } from '@/hooks/useReaderSettings';
import { usePageTitle } from '@/hooks/usePageTitle';
import {
  MdDashboard,
  MdFormatSize,
  MdMoreVert,
  MdPalette,
  MdPictureAsPdf,
  MdTouchApp,
} from 'react-icons/md';
import FontPanel from '@/components/reader/FontPanel';
import LayoutPanel from '@/components/reader/LayoutPanel';
import ColorPanel from '@/components/reader/ColorPanel';
import ControlPanel from '@/components/reader/ControlPanel';
import PdfPanel from '@/components/reader/PdfPanel';

type SettingsPanelType = 'Font' | 'Layout' | 'Color' | 'Control' | 'Pdf';

const tabConfig = [
  { tab: 'Font' as SettingsPanelType, icon: MdFormatSize, label: 'Шрифт' },
  { tab: 'Layout' as SettingsPanelType, icon: MdDashboard, label: 'Отступы' },
  { tab: 'Color' as SettingsPanelType, icon: MdPalette, label: 'Цвет' },
  { tab: 'Control' as SettingsPanelType, icon: MdTouchApp, label: 'Поведение' },
  { tab: 'Pdf' as SettingsPanelType, icon: MdPictureAsPdf, label: 'PDF' },
];

export default function SettingsPage() {
  usePageTitle('Настройки');
  const { activePanel, setActivePanel, resetPanelSettings, resetGlobalSettings } =
    useReaderSettings(undefined, undefined);

  const handleResetCurrentPanel = () => {
    if (['Font', 'Layout', 'Color', 'Control', 'Pdf'].includes(activePanel)) {
      resetPanelSettings(activePanel as SettingsPanelType);
    }
  };

  const handleResetAll = () => {
    if (confirm('Сбросить все настройки?')) {
      resetGlobalSettings();
    }
  };

  const currentPanel = tabConfig.find((t) => t.tab === activePanel);

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold mb-2">Настройки читалки</h1>
          <p className="text-base-content/70">Настройте внешний вид и поведение читалки</p>
        </div>

        <div className="dropdown dropdown-end">
          <label tabIndex={0} className="btn btn-ghost btn-circle">
            <MdMoreVert size={20} />
          </label>
          <ul
            tabIndex={0}
            className="dropdown-content z-[1] menu p-2 shadow-lg bg-base-100 rounded-box w-56"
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
      </div>

      {/* Tabs */}
      <div className="tabs tabs-box mb-6 w-fit">
        {tabConfig.map(({ tab, icon: Icon, label }) => (
          <button
            key={tab}
            className={`tab gap-2 ${activePanel === tab ? 'tab-active' : ''}`}
            onClick={() => setActivePanel(tab)}
          >
            <Icon size={18} />
            {label}
          </button>
        ))}
      </div>

      {/* Panel content */}
      <div className="max-w-2xl">
        {activePanel === 'Font' && <FontPanel onRegisterReset={() => {}} />}
        {activePanel === 'Layout' && <LayoutPanel onRegisterReset={() => {}} />}
        {activePanel === 'Color' && <ColorPanel onRegisterReset={() => {}} />}
        {activePanel === 'Control' && <ControlPanel onRegisterReset={() => {}} />}
        {activePanel === 'Pdf' && <PdfPanel />}
      </div>
    </div>
  );
}
