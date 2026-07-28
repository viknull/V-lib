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
    // Keep one navigation-row worth of space in server HTML and in every
    // client state. PWA capability is only known after hydration; inserting a
    // multi-line status block here used to shift the complete filter panel.
    if (!status?.message || status.isStandalone) {
      return <div className="h-11" aria-hidden="true" />;
    }

    return (
      <div
        className="flex h-11 w-full items-center gap-3 rounded-lg px-4 text-base-content/70"
        title={status.message}
      >
        <MdFileDownload className="shrink-0" size={20} />
        <span className="truncate font-medium">Установка недоступна</span>
        <span className="sr-only">: {status.message}</span>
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
      className="flex h-11 w-full items-center gap-3 px-4 rounded-lg transition-colors hover:bg-base-200"
      onClick={handleInstall}
    >
      <MdFileDownload size={20} />
      <span className="font-medium">Установить приложение</span>
    </button>
  );
}
