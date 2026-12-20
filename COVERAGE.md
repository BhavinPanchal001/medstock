# MedStock integration coverage map

Pre-edit inventory of fc3b0e2 compared with 2ff3397 on feature/medstock-node-postgres.
The 20 route declarations and login use usePharmacyStore, formerly a synchronous localStorage repository.
Target read contract W = GET /api/workspace, a consistent, permission-filtered replacement for demo hydration.
All paths below omit /api. Owner has all grants. B billing, D discounts, P purchases, I inventoryAdjust, E expiryReturn, R reports, S staffSettings. Any means any authenticated active staff. A slash denotes alternatives. Browser-only search, sorting, paging, keyboard navigation, print and file parsing use the named read unless a write is listed. Each mutation also writes audit and a retry record. Test column lists planned checks, not results.

| Screen or action | React source / gap | Method and path | Expected database result | Grant | Test target |
|---|---|---|---|---|---|
| Login, restore, switch, sign out | LoginSetupPage, AppLayout, replace demo impersonation | POST /auth/login, GET /auth/me, W, POST /auth/logout | Create, validate, revoke session | Active | session expiry, reload, denial |
| Home KPIs, payment graph, recent invoices, shortcuts | DashboardPage + pharmacySelectors | W | Read store, shelves, batches, permitted sales | Any, B/R for sales | day, alerts, navigation |
| Finder search, QR preview, location handoff | MedicineFinderPage | W | Read medicines, racks, locations | Any | search, label, filters |
| Catalogue, add/edit, allow loose | MedicinesPage, SetupForms, remove local packOnly | W, POST /medicines, PUT /medicines/:id | Insert/update medicine | Any, I/P create, I edit | duplicate, conversion |
| Stock filters and batch drilldown | InventoryPage, MedicineStockPage | W | Read batches, locations, permitted movements | Any | expiry, review, history |
| Stock → Add item with optional opening batch | InventoryPage, SetupForms, OpeningStockFields | POST /stock/import for one entry, or POST /medicines without stock | Medicine, batch, shelf balance and opening movement commit together, or medicine alone | I with stock, I/P without | invalid price, single submit, reload, mobile skip |
| Opening new/existing batch | OpeningStockForm | POST /stock/opening | Batch, location increment, movement | I | quantity, invalid rate |
| Spreadsheet template, parse, import | StockImportDialog + stockImport | POST /stock/import | Atomic medicines and openings | I | workbook, rollback |
| Correct count | MedicineStockPage | POST /stock/adjust | Compare expected units, log delta | I | stale conflict |
| Rack map, create/edit sections | RackManagementPage, SetupForms | W, POST /racks, PUT /racks/:id | Read layout, update valid dimensions | Any, I write | reserved review shelf |
| Move stock from map or finder | RackManagementPage, MedicineFinderPage | POST /stock/transfer | Change both locations, log transfer | I | quantity conservation |
| Expiry buckets, quarantine, supplier return | ExpiryPage | W, POST /batches/:id/quarantine or /supplier-return | Restrict batch or remove stock | Any, E write | eligibility and stock |
| Purchases list, new receipt, split, free, discounts, reconciliation | PurchasesPage, replace local terms and due date | W, POST /purchases | Invoice, stock, movements, payable | P/R read, P write | totals, duplicate, credit |
| Auto-save, reopen, discard purchase | PurchasesPage, replace session draft | GET/POST /drafts, PUT/DELETE /drafts/:id | Own purchase draft | P | reload, cleanup |
| Photo, text and OCR review | PurchaseBillScan, remove Vite provider | POST /purchase-bill/gemini | No posting until receipt | P | simulated and disabled scan |
| Purchase detail, invoice search and reversal | PurchaseDetailPage, InvoiceReturnsPage | W, POST /purchases/:id/return | Reverse original shelves and payable | P/R read, P write | conflict and reversal |
| POS search, batch, quantities, discounts, customer, payment, save, print | BillingPage, counter | W, POST /sales | Invoice, counter, FEFO, movements, credit | B, D to discount | tills, receipt, retries |
| Hold and resume | useBillingDraft, replace memory-only holds | GET/POST /drafts, DELETE /drafts/:id | Own held bill only | B | refresh, resume |
| Sales history, date/method filters, detail, reprint | SalesPage, SaleDetailPage | W | Read invoices and store | B/R | print and filters |
| Find and return sale | InvoiceReturnsPage | W, POST /sales/:id/return | Mark returned, review stock, reverse balance | B | refund, repeat |
| Customers, lookup, add/edit, pay | PartnersPages, BillingPage | W, POST /customers, PUT /customers/:id, POST /customers/:id/payments | Contact, payment, balance | B/R read, B write | credit sequence |
| Suppliers, create, alias, pay | PartnersPages, SetupForms, PurchasesPage | W, POST /suppliers, PUT /suppliers/:id, POST /suppliers/:id/payments | Contact, alias, payment, balance | P/R/E read, P write | settlement |
| Accounts, method totals, expense ledger | AccountsPage, replace partial cash sum | GET /accounts, W, POST /expenses | Read net cash, insert expense | R | paise and ledger |
| Reports, ranges, HSN, movement, valuation, export | ReportsPage, remove fixed HSN and mock range | GET /reports?from&to | Filter invoices, aggregate, local export | R | report tabs, totals |
| Staff permissions | StaffPage | W, PUT /staff/:id | Permissions, revoke sessions | Owner | toggles and access |
| Profile, prefix, FEFO, GST | SettingsPage, login setup | W, PUT /configuration, PUT /settings | Atomic profile and prefix, preferences | S | reload, rollback |
| Theme, demo reset, hardware previews | SettingsPage, AppLayout, useThemeStore | Browser only | No live mutation | Any | no reset endpoint |
