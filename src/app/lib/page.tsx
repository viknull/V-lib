import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default function LibIndexPage() {
  redirect('/lib/fiction');
}
