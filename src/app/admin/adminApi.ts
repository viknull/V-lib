import type { AdminJob, AdminJobKind, InpxExportJobPayload, InpxExportJobResult } from '@/types/admin';
import type { Category, ImportJob, Library, Source, SourceType } from '@/types/library';

async function readJson(response: Response): Promise<any> {
  return response.json().catch(() => ({}));
}

async function assertOk(response: Response, fallbackMessage: string): Promise<any> {
  const data = await readJson(response);
  if (!response.ok) {
    throw new Error(data.error || fallbackMessage);
  }
  return data;
}

export async function fetchAdminSources(type?: SourceType): Promise<Source[]> {
  const query = type ? `?type=${type}` : '';
  const response = await fetch(`/api/sources${query}`);
  const data = await assertOk(response, 'Ошибка загрузки источников');
  return data.sources || [];
}

export async function fetchSourceJobs(sourceId: number, limit: number): Promise<ImportJob[]> {
  const response = await fetch(`/api/sources/${sourceId}/jobs?limit=${limit}`);
  const data = await assertOk(response, 'Ошибка загрузки задач импорта');
  return data.jobs || [];
}

export async function createAdminSource(input: {
  type: SourceType;
  name: string;
  config: Record<string, any>;
}): Promise<Source> {
  const response = await fetch('/api/sources', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await assertOk(response, 'Ошибка создания');
  return data.source;
}

export async function updateAdminSource(
  sourceId: number,
  input: { name: string; config: Record<string, any> }
): Promise<Source> {
  const response = await fetch(`/api/sources/${sourceId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await assertOk(response, 'Ошибка обновления');
  return data.source;
}

export async function deleteAdminSource(sourceId: number): Promise<void> {
  const response = await fetch(`/api/sources/${sourceId}`, { method: 'DELETE' });
  await assertOk(response, 'Ошибка удаления источника');
}

export async function stopSourceImport(sourceId: number): Promise<void> {
  const response = await fetch(`/api/sources/${sourceId}/import`, { method: 'DELETE' });
  if (!response.ok) {
    await assertOk(response, 'Ошибка остановки импорта');
  }
}

export interface SourceImportOptions {
  /** Reprocess the source rather than using its incremental checkpoint. */
  force?: boolean;
  /** Maximum number of matching books; omitted means no limit. */
  limit?: number;
  /** ISO language codes, for example `ru` and `en`. */
  languages?: string[];
  /** Uppercase file extensions, for example `EPUB` and `PDF`. */
  formats?: string[];
}

export async function startSourceImport(sourceId: number, options: SourceImportOptions = {}): Promise<{
  job: ImportJob;
  conflict: boolean;
}> {
  const response = await fetch(`/api/sources/${sourceId}/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options),
  });
  const data = await readJson(response);
  if (response.status === 409) {
    return { job: data.job, conflict: true };
  }
  if (!response.ok) {
    throw new Error(data.error || 'Ошибка запуска импорта');
  }
  return { job: data.job, conflict: false };
}

export async function fetchAdminJobs<TPayload = unknown, TResult = unknown>(
  kind: AdminJobKind,
  limit: number
): Promise<AdminJob<TPayload, TResult>[]> {
  const response = await fetch(`/api/admin/jobs?kind=${kind}&limit=${limit}`);
  const data = await assertOk(response, 'Ошибка загрузки задач');
  return data.jobs || [];
}

export async function startInpxExportJob(
  payload: InpxExportJobPayload
): Promise<AdminJob<InpxExportJobPayload, InpxExportJobResult> | null> {
  const response = await fetch('/api/admin/exports/inpx', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await readJson(response);
  if (response.status === 409) {
    return data.job || null;
  }
  if (!response.ok) {
    throw new Error(data.error || 'Ошибка запуска экспорта');
  }
  return data.job || null;
}

export async function stopAdminJob(jobId: number): Promise<void> {
  await fetch(`/api/admin/jobs/${jobId}`, { method: 'DELETE' });
}

export async function fetchAdminCategories(libraryId: number): Promise<Category[]> {
  const response = await fetch(`/api/categories?libraryId=${libraryId}&tree=false`);
  const data = await assertOk(response, 'Ошибка загрузки категорий');
  return data.categories || [];
}

export async function createAdminCategory(input: {
  libraryId: number;
  parentId: number | null;
  name: string;
  slug: string;
  sortOrder: number;
}): Promise<Category> {
  const response = await fetch('/api/categories', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await assertOk(response, 'Ошибка создания');
  return data.category;
}

export async function updateAdminCategory(
  categoryId: number,
  input: { name: string; slug: string; parentId: number | null; sortOrder: number }
): Promise<Category> {
  const response = await fetch(`/api/categories/${categoryId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await assertOk(response, 'Ошибка обновления');
  return data.category;
}

export async function deleteAdminCategory(categoryId: number): Promise<void> {
  const response = await fetch(`/api/categories/${categoryId}`, { method: 'DELETE' });
  await assertOk(response, 'Ошибка удаления категории');
}

export async function createAdminLibrary(input: {
  name: string;
  slug: string;
  icon: string | null;
  sortOrder: number;
}): Promise<Library> {
  const response = await fetch('/api/libraries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await assertOk(response, 'Ошибка создания');
  return data.library;
}

export async function updateAdminLibrary(
  slug: string,
  input: { name: string; slug: string; icon: string | null; sortOrder: number }
): Promise<Library> {
  const response = await fetch(`/api/libraries/${slug}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await assertOk(response, 'Ошибка обновления');
  return data.library;
}

export async function deleteAdminLibrary(slug: string): Promise<void> {
  const response = await fetch(`/api/libraries/${slug}`, { method: 'DELETE' });
  await assertOk(response, 'Ошибка удаления библиотеки');
}
