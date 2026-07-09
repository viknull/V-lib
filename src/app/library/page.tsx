import { redirect } from 'next/navigation';
import { libraryService } from '@/services/libraryService';

export const dynamic = 'force-dynamic';

export default function LibraryLegacyPage() {
  const first = libraryService.findFirst();
  redirect(first ? `/lib/${first.slug}` : '/lib/fiction');
}
