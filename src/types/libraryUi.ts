export interface SidebarFilterSnapshot {
  genreGroups: { group: string; genres: string[] }[];
  authorCount: number;
  seriesCount: number;
  tagCount: number;
}
