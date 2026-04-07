import { useEffect } from 'react';

const APP_NAME = 'BookLib';

export function usePageTitle(title: string | null | undefined) {
  useEffect(() => {
    if (!title) return;
    document.title = `${title} — ${APP_NAME}`;
    return () => { document.title = APP_NAME; };
  }, [title]);
}
