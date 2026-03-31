export interface GoogleFontConfig {
  family: string;
  weights: string;
  category: 'serif' | 'sans-serif' | 'monospace';
}

export const googleFonts: GoogleFontConfig[] = [
  { family: 'Bitter', weights: 'ital,wght@0,100..900;1,100..900', category: 'serif' },
  { family: 'Fira Code', weights: 'wght@300..700', category: 'monospace' },
  { family: 'Literata', weights: 'ital,opsz,wght@0,7..72,200..900;1,7..72,200..900', category: 'serif' },
  { family: 'Merriweather', weights: 'ital,opsz,wght@0,18..144,300..900;1,18..144,300..900', category: 'serif' },
  { family: 'Noto Sans', weights: 'ital,wght@0,100..900;1,100..900', category: 'sans-serif' },
  { family: 'Open Sans', weights: 'ital,wght@0,300..800;1,300..800', category: 'sans-serif' },
  { family: 'Roboto', weights: 'ital,wght@0,100..900;1,100..900', category: 'sans-serif' },
  { family: 'Roboto Slab', weights: 'ital,wght@0,100..900;1,100..900', category: 'serif' },
  { family: 'Vollkorn', weights: 'ital,wght@0,400..900;1,400..900', category: 'serif' },
  { family: 'PT Sans', weights: 'ital,wght@0,400;0,700;1,400;1,700', category: 'sans-serif' },
  { family: 'PT Serif', weights: 'ital,wght@0,400;0,700;1,400;1,700', category: 'serif' },
  { family: 'PT Mono', weights: '', category: 'monospace' },
];

/** Build a single Google Fonts CSS URL for all fonts */
export function getGoogleFontsUrl(): string {
  const families = googleFonts
    .map(f => {
      const name = f.family.replace(/ /g, '+');
      return f.weights ? `family=${name}:${f.weights}` : `family=${name}`;
    })
    .join('&');
  return `https://fonts.googleapis.com/css2?${families}&display=swap`;
}

/** Get font names by category */
export function getGoogleFontsByCategory(category: GoogleFontConfig['category']): string[] {
  return googleFonts.filter(f => f.category === category).map(f => f.family);
}
