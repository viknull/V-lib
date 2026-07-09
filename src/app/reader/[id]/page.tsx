'use client';

import { useParams, useRouter, useSearchParams } from 'next/navigation';
import ReaderClient from '@/components/reader/ReaderClient';

export default function ReaderPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const bookId = Number(params.id);
  const formatOverride = searchParams.get('format');

  return (
    <ReaderClient
      bookId={bookId}
      formatOverride={formatOverride}
      onBack={() => router.back()}
    />
  );
}
