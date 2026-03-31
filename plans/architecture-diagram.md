# Technical Architecture: Demo Integration

## System Overview
```
┌─────────────────────────────────────────────────────────────────┐
│                    Enhanced Book Library App                    │
├─────────────────────────────────────────────────────────────────┤
│  ┌─────────────────┐  ┌──────────────────────────────────────┐ │
│  │     Header      │  │              Sidebar               │ │
│  │  (Enhanced)     │  │      (Updated Styling)             │ │
│  └─────────────────┘  └──────────────────────────────────────┘ │
│                                                               │
│  ┌───────────────────────────────────────────────────────────┐ │
│  │                    Main Content Area                      │ │
│  │                                                           │ │
│  │  ┌─────────────────┐ ┌─────────────────────────────────┐  │ │
│  │  │   Filter Panel  │ │        Book Grid/List         │  │ │
│  │  │   (Advanced)    │ │        (Enhanced Cards)       │  │ │
│  │  │                 │ │                                 │  │ │
│  │  │ • Genre Filter  │ │ ┌─────────────┐ ┌─────────────┐ │  │ │
│  │  │ • Status Filter │ │ │   Book      │ │   Book      │ │  │ │
│  │  │ • Sort Options  │ │ │   Card      │ │   Card      │ │  │ │
│  │  │ • Mobile Sheet  │ │ │ (Enhanced)  │ │ (Enhanced)  │ │  │ │
│  │  └─────────────────┘ │ └─────────────┘ └─────────────┘ │  │ │
│  │                      │                                 │  │ │
│  │                      │          ...more...             │  │ │
│  │                      │                                 │  │ │
│  │                      └─────────────────────────────────┘  │ │
│  └───────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────┘
```

## Component Hierarchy

### Layout Structure
```
RootLayout
├── EnhancedHeader
├── Sidebar (with updated styling)
└── MainContentArea
    ├── CatalogPage / BookDetailPage
    │   ├── FilterPanel (for catalog)
    │   ├── BookGrid / BookDetailLayout
    │   └── EnhancedBookCard (for catalog)
    └── Other Pages
```

## Data Flow Diagram

### Enhanced Book Card Component
```
Database Query → getBooksAction → Book Data → EnhancedBookCard → UI Display
     ↓              ↓                ↓              ↓              ↓
  Schema      Filtering        Stats Join    Stats Display    Interactive UI
  Relations   & Sorting      (views, likes)  (badges, etc)   (hover, etc)
```

### Filter Panel Component
```
Client State ↔ Filter Panel ↔ URL Params ↔ Server Action ↔ Database Query
     ↑            ↓              ↓            ↓              ↓
   (Check-   (Genre,      (Search        (getBooks-     (Drizzle ORM)
   box UI)   Status,      Params)        Action)        
            Sort By)
```

## Component Specifications

### Enhanced Book Card
```typescript
interface EnhancedBookCardProps {
  book: {
    id: number;
    title: string;
    author: string;  // Could be array from relations
    coverUrl?: string;
    genres: Genre[];
    status: 'Completed' | 'In Progress'; // Based on reading progress
    series?: {
      id: number;
      title: string;
      order: number;
    };
    stats: {
      views: number;
      likes: number;
    };
  };
}
```

### Filter Panel
```typescript
interface FilterPanelProps {
  genres: Genre[];
  authors: Author[];
  onFilterChange: (filters: FilterState) => void;
  selectedFilters: FilterState;
}

interface FilterState {
  genreIds: number[];
  authorIds: number[];
  status: 'all' | 'completed' | 'in-progress';
  sortBy: 'popularity' | 'recent' | 'title';
}
```

## Database Integration Points

### Reading Progress Stats
- Views: Count of reading sessions from `reading_progress` table
- Likes: From potential `ratings` or `favorites` table
- Status: Derived from reading progress completion percentage

### Series Integration
- Use existing `series` and `books_to_series` tables
- Display series order and navigation

### Genre/Category Filtering
- Use existing `genres` and `books_to_genres` tables
- Convert select dropdowns to checkbox filters

## API Endpoints Affected

### Updated Actions
- `getBooksAction`: Enhanced to include stats and status
- `getBookById`: Enhanced to include complete stats and series info

### New Potential Actions
- `toggleFavorite`: For like functionality
- `updateReadingStatus`: For marking books as completed/in-progress

## Styling Architecture

### CSS Custom Properties
```
Main Project Colors → Updated to Slate-based Palette
Base Components → Enhanced with Demo Styling
Animations → Added Hover Effects & Transitions
Responsive → Mobile-First Approach
```

### Component Styling Flow
```
Tailwind Base → Shadcn/UI Defaults → Demo Style Overrides → Custom Enhancements
```

## Migration Strategy

### Phase 1: Component Creation
1. Create new enhanced components alongside existing ones
2. Ensure backward compatibility
3. Test with existing data structures

### Phase 2: Gradual Replacement
1. Replace catalog page with enhanced version
2. Update book detail pages
3. Enhance homepage components

### Phase 3: Polish & Optimization
1. Add animations and transitions
2. Optimize performance
3. Ensure responsive behavior
4. Cross-browser testing