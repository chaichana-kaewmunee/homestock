# Dependency Vulnerability Report (`bun audit`)

**Executed**: `bun audit` (Bun v1.4.2)  
**Result**: **0 vulnerabilities found (checked 267 packages)**  
**Exit Code**: `0`

## Remediations Applied

| Package | Previous Vulnerable Version | Advisory | Severity | Remediation Applied | Verification |
|---|---|---|---|---|---|
| `zod` | `3.25.76` | `GHSA-mrhx-c7xc-m3w5` (`<4.6.6`) | **HIGH** | Upgraded to `zod@^4.6.6` in `@homestock/shared`, `@homestock/api`, and `@homestock/web`. | `bun audit` clean + full test suite verified |
| `esbuild` | `0.18.20` (transitive in `drizzle-kit`) | `GHSA-67mh-4wv8-2f99` (`<=0.24.2`) | **MODERATE** | Added root `overrides: { "esbuild": "^0.25.12" }` in `package.json`. | `bun audit` clean |
