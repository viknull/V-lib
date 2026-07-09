'use client';

import { useEffect, useState } from 'react';
import { MdFileDownload } from 'react-icons/md';
import type { PwaStatus } from '@/components/PwaBootstrap';

export default function PwaInstallButton() {
  const [canInstall, setCanInstall] = useState(false);
  const [status, setStatus] = useState<PwaStatus | undefined>();

  useEffect(() => {
    const update = () => {
      setCanInstall(Boolean(window.__bookLibInstallPrompt));
      setStatus(window.__bookLibPwaStatus);
    };
    update();
    window.addEventListener('book-lib-install-prompt', update);
    window.addEventListener('book-lib-pwa-status', update);
    return () => {
      window.removeEventListener('book-lib-install-prompt', update);
      window.removeEventListener('book-lib-pwa-status', update);
    };
  }, []);

  if (!canInstall) {
    if (!status?.message || status.isStandalone) return null;

    return (
      <div className="flex w-full items-start gap-3 rounded-lg px-4 py-2.5 text-base-content/60">
        <MdFileDownload className="mt-0.5 flex-shrink-0" size={20} />
        <span className="min-w-0">
          <span className="block font-medium">Установка недоступна</span>
          <span className="mt-0.5 block text-xs leading-snug">{status.message}</span>
        </span>
      </div>
    );
  }

  const handleInstall = async () => {
    const promptEvent = window.__bookLibInstallPrompt;
    if (!promptEvent) return;

    window.__bookLibInstallPrompt = undefined;
    setCanInstall(false);
    try {
      await promptEvent.prompt();
      await promptEvent.userChoice.catch(() => null);
    } catch {
      // The browser may consume the event if it shows the native install UI itself.
    }
  };

  return (
    <button
      className="flex w-full items-center gap-3 px-4 py-2.5 rounded-lg transition-colors hover:bg-base-200"
      onClick={handleInstall}
    >
      <MdFileDownload size={20} />
      <span className="font-medium">Установить приложение</span>
    </button>
  );
}
