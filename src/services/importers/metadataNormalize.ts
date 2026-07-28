// Compatibility facade. New code must import from metadata/metadataNormalizer;
// keeping this module avoids a broad, risky import-path migration in one change.
export {
  cleanBookAuthor,
  cleanBookAuthors,
  cleanBookDescription,
  cleanBookTitle,
  isUsefulDescription,
} from '../metadata/metadataNormalizer';
