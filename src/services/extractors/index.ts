/**
 * Экспорт всех экстракторов метаданных
 */
export { BaseMetadataExtractor } from './BaseExtractor';
export type { BookMetadata, ExtractOptions } from './BaseExtractor';

export { EpubExtractor } from './EpubExtractor';
export { Fb2Extractor } from './Fb2Extractor';
export { PdfExtractor } from './PdfExtractor';
export { PlainTextExtractor } from './PlainTextExtractor';
export { resolveTitle, enrichTitleFromPath, isMeaningfulTitle } from './titleResolver';

export { MetadataExtractorFactory, extractMetadata } from './MetadataExtractorFactory';
