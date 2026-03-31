import type { SourceType } from '@/types/library';
import type { BookImporter } from './types';
import { FilesystemImporter } from './filesystemImporter';
import { InpxImporter } from './inpxImporter';
import { FlibImporter } from './flibImporter';
import { LibgenImporter } from './libgenImporter';
import { CatalogDbImporter } from './catalogDbImporter';

export type { BookImporter, ImportedBook, ValidationResult, ScanOptions } from './types';

const importers: Record<string, BookImporter> = {
  filesystem: new FilesystemImporter(),
  inpx: new InpxImporter(),
  flib: new FlibImporter(),
  libgen: new LibgenImporter(),
  catalog_db: new CatalogDbImporter(),
};

/** Get the importer for a given source type */
export function getImporter(type: SourceType): BookImporter {
  const importer = importers[type];
  if (!importer) throw new Error(`No importer for source type: ${type}`);
  return importer;
}
