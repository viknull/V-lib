export interface AuthorPhoto {
  index: number;
  filename: string;
  url: string;
}

export interface AuthorFacetCount {
  name: string;
  count: number;
}

export interface AuthorProfile {
  id: number;
  name: string;
  biography: string | null;
  photos: AuthorPhoto[];
  primaryPhotoIndex: number | null;
  bookCount: number;
  firstYear: number | null;
  lastYear: number | null;
  seriesCount: number;
  topGenres: AuthorFacetCount[];
  topSeries: AuthorFacetCount[];
  sourceNames: string[];
}
