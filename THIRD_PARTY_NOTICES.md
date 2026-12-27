# Third-Party Notices & License Attributions

HomeStock incorporates open-source software components listed below. The complete terms of each license can be found in the respective upstream repositories or installed packages.

> **Note**: This file addresses attribution obligations verified during the HomeStock IP & License Audit (HEAD `28737df`). Strong-copyleft (`GPL`/`AGPL`/`SSPL`/`BSL`/`CC-BY-NC`) packages are not used.

---

## 1. Runtime Dependencies

### Elysia (`elysia@1.4.34`, `@elysiajs/cors@1.4.3`, `@elysiajs/openapi@1.4.17`)
- **License**: MIT
- **Copyright**: Copyright 2022 saltyAom
- **Source**: https://github.com/elysiajs/elysia

### Zod (`zod@4.6.7`)
- **License**: MIT
- **Copyright**: Copyright (c) 2025 Colin McDonnell
- **Source**: https://github.com/colinhacks/zod

### React & React DOM (`react@19.3.1`, `react-dom@19.3.1`)
- **License**: MIT
- **Copyright**: Copyright (c) Meta Platforms, Inc. and affiliates.
- **Source**: https://github.com/facebook/react

### React Router DOM (`react-router-dom@7.18.8`)
- **License**: MIT
- **Copyright**: Copyright (c) Remix Software Inc.
- **Source**: https://github.com/remix-run/react-router

### Lucide React (`lucide-react@0.511.0`) — Dual Notice (ISC + MIT)
- **License**: ISC (Lucide) / MIT (Feather Icons portions)
- **Verbatim Notice**:
  > ISC License
  >
  > Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2022.
  >
  > Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.
- **Source**: https://github.com/lucide-icons/lucide

### Drizzle ORM (`drizzle-orm@0.45.4`)
- **Declared License**: Apache-2.0
- **Source / Upstream License & NOTICE**: https://github.com/drizzle-team/drizzle-orm *(npm tarball omits a bundled `LICENSE`/`NOTICE` file; verify upstream repository before external redistribution)*

### Postgres.js (`postgres@3.4.12`)
- **Declared License**: Unlicense
- **Source / Upstream UNLICENSE**: https://github.com/porsager/postgres *(npm tarball omits a bundled `LICENSE` file)*

---

## 2. Build-Time & Notable Transitive Dependencies

### TypeScript (`typescript@5.9.3`)
- **License**: Apache-2.0 (`LICENSE.txt` verified)
- **Source**: https://github.com/microsoft/TypeScript

### Tailwind CSS (`tailwindcss@4.3.5`, `@tailwindcss/vite@4.3.5`)
- **License**: MIT
- **Source**: https://github.com/tailwindlabs/tailwindcss

### Vite (`vite@6.4.6`)
- **License**: MIT
- **Source**: https://github.com/vitejs/vite

### Lightning CSS (`lightningcss@1.33.0`, `lightningcss-win32-x64-msvc@1.33.0`)
- **License**: MPL-2.0 (weak file-level copyleft — build-time only; unmodified)
- **Source**: https://github.com/parcel-bundler/lightningcss

### caniuse-lite (`caniuse-lite@1.0.30001835`)
- **License**: CC-BY-4.0 (Attribution 4.0 International — build-time browser support data)
- **Source**: https://github.com/browserslist/caniuse-lite

### Testing & Dev Dependencies (`vitest`, `@vitest/coverage-v8`, `jsdom`, `@testing-library/*`, `drizzle-kit`, `@types/*`)
- **License**: MIT (not bundled into production runtime artifacts)

---

## 3. Container Base Images (Runtime / Dev / Test)

- `oven/bun:1.4-alpine` — Bun (MIT) + Alpine Linux packages
- `nginxinc/nginx-unprivileged:1.27-alpine` — Nginx (BSD-2-Clause) + Alpine Linux packages
- `postgres:16-alpine` — PostgreSQL (PostgreSQL License) + Alpine Linux packages
