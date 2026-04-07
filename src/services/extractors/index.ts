/**
 * Экспорт всех экстракторов метаданных
 */
export { BaseMetadataExtractor } from './BaseExtractor';
export type { BookMetadata } from './BaseExtractor';

export { EpubExtractor } from './EpubExtractor';
export { Fb2Extractor } from './Fb2Extractor';
export { PdfExtractor } from './PdfExtractor';
export { PlainTextExtractor } from './PlainTextExtractor';

export { MetadataExtractorFactory, extractMetadata } from './MetadataExtractorFactory';
