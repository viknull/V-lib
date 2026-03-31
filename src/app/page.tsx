import { redirect } from 'next/navigation';
import { getDb } from '@/libs/database';

export default function Home() {
  const db = getDb();
  const first = db.prepare(`SELECT slug FROM libraries ORDER BY sort_order ASC, id ASC LIMIT 1`).get() as { slug: string } | undefined;
  redirect(first ? `/lib/${first.slug}` : '/lib/fiction');
}
