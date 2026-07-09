'use client';

import { useEffect } from 'react';
import { cacheOfflineReaderShells } from '@/offline/offlineBookStore';
import { startOfflineSyncQueue } from '@/offline/offlineSyncQueue';
import { warmOfflineEntry } from '@/offline/pwaRuntimeCache';
const PWA_STATUS_EVENT = 'book-lib-pwa-status';

type BeforeInstallPromptEvent = Event & {
  preventDefault: () => void;
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

export type PwaStatus = {
  canInstall: boolean;
  isSecureContext: boolean;
  hasServiceWorker: boolean;
  isStandalone: boolean;
  message?: string;
};

declare global {
  interface Window {
    __bookLibInstallPrompt?: BeforeInstallPromptEvent;
    __bookLibPwaStatus?: PwaStatus;
  }
}

function isStandaloneMode(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches;
}

function publishPwaStatus(status: Partial<PwaStatus>): void {
  window.__bookLibPwaStatus = {
    canInstall: Boolean(window.__bookLibInstallPrompt),
    isSecureContext: window.isSecureContext,
    hasServiceWorker: 'serviceWorker' in navigator,
    isStandalone: isStandaloneMode(),
    ...window.__bookLibPwaStatus,
    ...status,
  };
  window.dispatchEvent(new Event(PWA_STATUS_EVENT));
}

export default function PwaBootstrap() {
  useEffect(() => {
    const stopSync = startOfflineSyncQueue();
    const installPromptHandler = (event: Event) => {
      const promptEvent = event as BeforeInstallPromptEvent;
      promptEvent.preventDefault();
      window.__bookLibInstallPrompt = promptEvent;
      publishPwaStatus({
        canInstall: true,
        message: undefined,
      });
      window.dispatchEvent(new Event('book-lib-install-prompt'));
    };
    const appInstalledHandler = () => {
      window.__bookLibInstallPrompt = undefined;
      publishPwaStatus({
        canInstall: false,
        isStandalone: true,
        message: undefined,
      });
      window.dispatchEvent(new Event('book-lib-install-prompt'));
    };

    publishPwaStatus({
      canInstall: false,
      message: !window.isSecureContext
        ? 'Установка и offline на Android требуют HTTPS или http://localhost.'
        : !('serviceWorker' in navigator)
          ? 'Браузер не поддерживает service worker.'
          : undefined,
    });

    window.addEventListener('beforeinstallprompt', installPromptHandler);
    window.addEventListener('appinstalled', appInstalledHandler);

    if (process.env.NODE_ENV === 'production' && window.isSecureContext && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js')
        .then(() => {
          publishPwaStatus({
            message: undefined,
          });
        })
        .catch((error) => {
          publishPwaStatus({
            message: 'Не удалось зарегистрировать service worker.',
          });
          console.warn('[PWA] service worker registration failed:', error);
        });
      warmOfflineEntry().catch(() => {});
      cacheOfflineReaderShells().catch(() => {});
    }

    return () => {
      stopSync();
      window.removeEventListener('beforeinstallprompt', installPromptHandler);
      window.removeEventListener('appinstalled', appInstalledHandler);
    };
  }, []);

  return null;
}
