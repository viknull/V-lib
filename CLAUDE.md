# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

E-book library management and reader application. Handles multi-library book collections with import from multiple sources (filesystem, INPX archives, Flibusta MySQL, LibGen MySQL, catalog.db). Supports EPUB, FB2, PDF, MOBI formats. Designed to handle 1M+ books.

## Tech Stack

- **Next.js 16** (App Router) + **React 19** + **TypeScript** (strict, ES2022)
- **SQLite** (better-sqlite3, WAL mode) as primary DB; **MySQL2** for external source imports
- **Tailwind CSS 4.3** + **DaisyUI 5.6** (light/dark/sepia themes)
- **Zustand 5** for client state
- **JWT auth** (jose + bcryptjs), httpOnly cookies
- **foliate-js** — vendored e-book reader library in `/foliate-js/`

## Commands

```bash
pnpm install          # Install dependencies
pnpm dev              # Start dev server (Turbopack)
pnpm build            # Production build
pnpm start            # Run production server
pnpm lint             # ESLint
pnpm db:migrate       # Run DB migrations
pnpm db:migrate-v2    # Run v2 migrations (multi-library)
pnpm db:seed          # Seed database
pnpm db:seed-v2       # Seed v2 libraries
```

Scripts in `/scripts/` are run via `tsx` (e.g., `npx tsx scripts/migrate.ts`).

## Architecture

### Layers

1. **API routes** (`src/app/api/`) — Next.js route handlers, JWT-protected via `requireAuth`/`requireAdmin` middleware from `src/libs/`
2. **Services** (`src/services/`) — business logic: import orchestration, book CRUD, deduplication, metadata extraction
3. **Data** — SQLite (`data/library.db`), covers in `data/covers/`
4. **UI** — React components (`src/components/`), Zustand stores (`src/store/`), hooks (`src/hooks/`)

### Key routing

- `/lib/[librarySlug]` — main library view
- `/lib/[librarySlug]/book/[id]` — book details
- `/reader/[id]` — full-screen e-book reader
- `/admin` — admin panel
- `/settings` — user settings
- Auth routes grouped under `(auth)/`

### Import system (`src/services/`)

Central orchestrator: `importService.ts`. Five importers in `src/services/importers/` implement a common adapter pattern. Metadata extractors in `src/services/extractors/` handle EPUB/FB2/PDF via `MetadataExtractorFactory`. Deduplication uses MD5, ISBN, and fuzzy title+author matching (Cyrillic-aware).

### Database patterns

- Normalized enums: `enum_authors`, `enum_genres`, `enum_series`, `enum_tags`, `enum_languages`, `enum_publishers`
- Junction tables: `book_authors`, `book_genres`, `book_tags`
- `RELATION_SUBQUERIES` helper + `GROUP_CONCAT` for loading book relationships
- `EnumCache` for in-memory enum optimization during imports
- Foreign keys disabled during bulk imports for performance, re-enabled after
- PRAGMA tuning: `synchronous=NORMAL`, `cache_size=-64MB`, `mmap_size=256MB`

### Client state

Zustand stores: `librariesStore` (multi-library switching), `libraryFiltersStore` (filter state), `readerSettingsStore` (reader preferences). Reader settings also persisted server-side per user.

## External packages config

`next.config.mjs` marks `pdfjs-dist` and `better-sqlite3` as server external packages (native modules). Turbopack source maps disabled for Windows compatibility.
