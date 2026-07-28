import AppShell from '@/components/AppShell';
import { libraryService } from '@/services/libraryService';

export default function BookmarksLayout({ children }: { children: React.ReactNode }) {
  return <AppShell initialLibraries={libraryService.findAll()}>{children}</AppShell>;
}
