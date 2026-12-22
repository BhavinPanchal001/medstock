# SaaS foundation verification — 2026-12-20

Implementation: a26dc490c4ae722b08a509d817054fc0c78cdb3c; based on main cd544e3da2582d7fa86be9d1a33b11e23130ba16.

## Verified locally

- React production build and server TypeScript check passed. Frontend lint completed with a pre-existing React table-library warning.
- Real PostgreSQL 17.12 and Chromium 158.0.8127.0, disposable database and synthetic fixtures only.
- SaaS integration test: 1/1 including browser sign-in into two independently provisioned stores, reload, legacy main-store migration/session compatibility, duplicate and failed provisioning, same phone across tenants, token-prefix tampering, cross-store record reads/updates/returns, same barcode and invoice number per tenant, draft isolation, concurrent workspace requests, reports, suspension/revocation and resume.
- Existing browser/API/business-rule regression: 17/17, no skips or failures. All 20 routes visited at desktop/mobile sizes; purchase, billing, GST, FEFO, stock, returns, permissions, concurrent tills, idempotency, settings and local OCR. Gemini provider response was simulated, not an external live Gemini request.
- Dedicated Excel import browser verification passed: invalid file/header/field/duplicate handling; all 24 fields persisted; legacy 23-column compatibility; mobile and reordered columns; 1,000 catalogue rows; exactly-once retry after an ambiguous committed response.

## Deployment status / scope

Not deployed to Northflank or GitHub Pages; main and live database were not changed. Before deployment, take a verified backup, confirm database schema-creation permissions and free-plan capacity, deploy API before the new frontend, and run isolated hosted smoke tests. Store provisioning and suspension are operator CLI functions documented in server/README.md; platform-admin web UI, public signup, subscriptions, payment collection and quota enforcement are not implemented. The shared database application role can access each schema, so credential protection remains necessary.
