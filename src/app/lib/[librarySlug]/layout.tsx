import AppShell from '@/components/AppShell';

export default function LibSlugLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <AppShell>{children}</AppShell>;
}
