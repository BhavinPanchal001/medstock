# MedStock API

This is a single-store Node 24, Express 5 and PostgreSQL API. The React client loads a permission-filtered workspace and uses the API for business data. Printing, spreadsheet parsing, QR rendering and local OCR remain in the browser.

## Start locally

1. Create an empty PostgreSQL database. PostgreSQL 17 was used for testing.
2. From the project root, run `cd server` and `npm ci`.
3. Copy `.env.example` to `.env`. Set `DATABASE_URL`, `OWNER_PHONE` (7–15 digits with optional leading +) and a private `OWNER_PASSWORD` (12–128 characters). Set the owner's display name with `OWNER_NAME`.
4. For sample data only, run `npm run seed:demo` before using the database. This imports the web fixtures, including 52 medicines, example invoices, parties and stock. It refuses to overwrite an active store. Staff passwords are never seeded. The sample balances and history are illustrative.
5. Run `npm run dev`. The service runs migrations and creates the first owner if staff is empty. Open `http://localhost:8080/health`. With no sample data the database starts with three racks and a walk-in customer.

Use `npm start` with environment variables already set for a hosted service. Remove bootstrap credentials from the host after setup. Editing a staff member through the API revokes that person's sessions. Changing an environment variable alone does not reset an existing user's password.

## Northflank

- Create a PostgreSQL add-on and link its private connection URL to the service's `DATABASE_URL` runtime secret. Follow the database provider's TLS requirements. Use a distinct database for each pharmacy.
- Create a combined service from the backend branch. Select the Dockerfile builder, with `server` as build context and `server/Dockerfile` as the repository-relative Dockerfile. The container runs TypeScript using Node 24's built-in type stripping.
- Set the bootstrap variables above, `PORT=8080` and `ALLOWED_ORIGINS=https://bhavinpanchal001.github.io`. Add any development origins separated by commas. Origins exclude the path and trailing slash. Set `TRUST_PROXY_HOPS=1` only for a verified single trusted reverse proxy. Otherwise leave it unset or configure for your actual proxy chain.
- Publish HTTP port 8080 with HTTPS and set the health check to `GET /health`. Keep PostgreSQL private. Verify a login and a synthetic sale before connecting the frontend.
- Use test data on Sandbox. Plan for persistent database backups, tested restore, retention policies, appropriate access controls and capacity testing before live use. A single store row serializes writes. Reads use repeatable-read transactions. Reports aggregate in memory for small stores.

## HTTP contract

All paths below start with `/api`. Send JSON unless scanning an image. First call `POST /auth/login` with `{"phone":"<owner phone>","password":"<password>"}`. Use the returned token in `Authorization: Bearer <token>` for further requests. Sessions last 12 hours. Use `GET /auth/me` and `POST /auth/logout` for session management.

Send a fresh `Idempotency-Key` for each logical write, especially payments, sales, receipts and imports. Reuse it with the identical payload for retries. A changed request under a used key returns 409. The key is optional. Login, logout and scans are outside this mechanism. All writes returning records use HTTP 200. Errors return 401/403 for access, 404 for missing records, 409 for conflicts, and 422 for field or business rule errors. Money uses integer paise. Quantity uses whole base units unless specified. Calendar dates use YYYY-MM-DD with Asia/Kolkata business days.

The exact input contracts are in [schema.ts](src/schema.ts). [Integration tests](test/api.test.ts) contain runnable examples. Omit server-generated IDs, computed totals, balances, and actor names from writes.

| Feature | Routes |
| --- | --- |
| Store configuration | GET or PUT /store and /settings |
| Staff, customers, suppliers, medicines and racks | GET or POST /{collection}, GET or PUT /{collection}/:id. Use rack code for ID. Only owners manage staff. |
| Finder and FEFO | GET /medicines?q=... and /medicines/:id/eligible |
| Inventory | GET /inventory, /expiry, /batches, /locations and /movements |
| Receiving | POST /stock/opening and /stock/import with parsed workbook entries |
| Counts and transfers | POST /stock/adjust and /stock/transfer. Include expectedQuantityBaseUnits to detect stale counts. |
| Expiry | POST /batches/:id/quarantine or /batches/:id/supplier-return with a reason |
| Purchasing and POS | POST /purchases or /sales. GET the collection or /:id for a printable invoice. |
| Invoice returns | POST /purchases/:id/return or /sales/:id/return. Read the invoice’s returns array for partial and full history. The isReturned flag indicates completion. |
| Settlements | POST /customers/:id/payments or /suppliers/:id/payments with amountPaise and paymentMethod. GET /payments. |
| Expenses | GET or POST /expenses |
| Held bills and purchase drafts | GET or POST /drafts, PUT or DELETE /drafts/:id. Input includes kind (bill or purchase), label and payload. Drafts are staff-specific. Delete returns the saved draft. |
| Summaries | GET /dashboard, /reports and /accounts. Reports include sales, profit, GST/HSN, expenses, movement, valuation and stock alerts. |
| Web client | GET /workspace returns activeStaffId, permitted collections and the current profile and settings. Unauthorized collections are empty. Staff without owner access see only their own staff record. |
| Profile and settings | PUT /configuration with profile and settings saves both in one transaction. |
| Owner data | GET /snapshot for a consistent overview of the UI collections |
| Optional invoice scan | POST /purchase-bill/gemini with raw JPEG, PNG or WebP bytes up to 12 MiB. Set GEMINI_API_KEY on the server to enable. |

Lists for persistent records support `limit` (default 100, maximum 1000), `offset` and equality filters on top-level attributes such as `medicineId`, `batchId`, `invoiceId`, `invoiceNumber`, `customerId`, `supplierId`, `sectionCode`, `partyId` or `type`. Sales, purchases, reports and accounts support inclusive `from` and `to` dates. Balances and shelf counts reflect current state. Recent bills and seven-day dashboard figures use the current date.

## Example of receiving and selling

Create a supplier with `POST /suppliers` and `{"name":"Demo Supplier"}`. Create a medicine with `POST /medicines` and this body.

```json
{
  "brandName": "Sample", "manufacturer": "Demo", "form": "Tablet",
  "baseUnitLabel": "tablet", "packUnitLabel": "strip",
  "unitsPerPack": 10, "stripsPerBox": 5, "gstPercent": 5, "scheduleType": "OTC"
}
```

Substitute the returned IDs in `POST /purchases` to receive 110 units for a supplier balance of 8,400 paise.

```json
{
  "supplierId": "<supplier ID>", "invoiceNumber": "P-1", "invoiceDate": "2026-12-14",
  "terms": "credit", "lines": [{
    "medicineId": "<medicine ID>", "batchNumber": "LOT1", "expiryDate": "2029-12-31",
    "sectionCode": "A-01-01", "paidPacks": 10, "freePacks": 1,
    "purchaseRatePaisePerPack": 800, "saleRatePaisePerPack": 1050,
    "mrpPaisePerPack": 1200, "gstPercent": 5
  }]
}
```

Post to `/sales` to sell one strip for 1,050 paise, leaving 100 units.

```json
{
  "paymentMethod": "upi",
  "items": [{"medicineId": "<medicine ID>", "unitType": "strip", "quantity": 1}]
}
```

## Posting rules and boundaries

- Purchase terms default to credit. Set cash explicitly for immediate settlement. Enter purchase cost per invoiced pack and selling price and MRP per standard pack. Use one line per shelf. An optional draftId consumes the matching purchase draft only if receipt commits. GST is added to the discounted purchase base. Reconciliation validates printed totals before commit.
- The server calculates sales using batch rates. Loose means one base unit, strip means one standard pack and pack means one box. Each line must fit on one shelf. Split across lines for multiple shelves. Omit batch and section for earliest eligible expiry or supply both to choose manually. Available stock excludes expired, returned, quarantined and review stock.
- As in the UI, sales GST is included in line prices after line discounts. The whole-invoice discount reduces the final bill after line GST. Have these reporting rules reviewed before using them for tax filing.
- Sales returns enter review shelf C-02-01. Only inspected units from an eligible batch may be transferred to a selling shelf. A late customer return after a supplier return stays locked in review, contributes to physical quantity only and cannot be transferred or sold. Purchase returns require sufficient stock on each receiving shelf. Expiry returns remove stock without automatically issuing a financial credit note.

### Invoice returns and rollout

The updated API advertises `invoiceReturns: 2` on GET /health and GET /api/workspace. Until the workspace advertises support, the client offers only explicit whole-invoice reversals for untouched invoices. Reload after changing the service version. If reverting a release after partial returns, pause return processing until the compatible service is back. Older servers do not track partial quantities.

Send a reason (1–250 characters), the number of previous returns as `expectedReturns`, and selected lines. Use zero-based invoice line numbers. For example, to return four base units from the first line of a sale, POST to /api/sales/:id/return with a unique Idempotency-Key and this body.

```json
{"reason":"Customer returned four units","expectedReturns":0,"lines":[{"lineIndex":0,"quantity":4}]}
```

For purchases, quantity counts paid packs in the invoiced unit. Use freePacks for the free portion. Omit unselected lines. Set quantity to zero to return only free packs. For a retry use the same body and key. A stale count or completed invoice returns 409. Requests containing only a reason are supported for untouched invoices. No request moves external funds.

Amounts, GST and costs are apportioned from the original invoice using cumulative rounding. Reports show the original transaction on its issue date and the reversal on the return date in India. Cash, card and UPI use the original method. Credit invoices adjust the party balance, which can become negative after settlement. Legacy returns without dated entries keep their previous net treatment. A purchase reversal removes the receipt’s cost and recalculates the remaining batch rate. Rounding or unallocated value is recorded as a signed variance.

### Deploying the API image

On the feature branch a commit containing `[package-api]` runs the release candidate workflow. It builds a Linux image, rehearses an upgrade on disposable PostgreSQL and uploads a ZIP containing a Docker tar and SHA256SUMS. Extract it and verify with `sha256sum -c SHA256SUMS`. In the Northflank Default project, open Images → Import image → Upload archive. Choose the tar, image name medstock-api and the version tag from its filename. Once Ready, use Deploy on the existing medstock-api service and select that project image. Retain the current database, environment, ports and previous image. Verify a healthy instance and both version indicators before processing partial returns.
- Gemini processing is optional. Keep keys off the frontend and use synthetic or redacted test invoices. Scans are suggestions only. A purchase must be reviewed and posted explicitly.
- The demo reset control does not modify PostgreSQL.

## Verification

Use Node 24. Run npm ci at both the repository root and in server. The browser test imports the client's spreadsheet parser. Run npm run build at the root and npm run check in server. In server, set TEST_DATABASE_URL to a disposable loopback PostgreSQL database with schema creation privileges. Set BROWSER_BIN to an absolute Chromium executable path.

- Run npm test for API checks and the integrated browser workflow. Without BROWSER_BIN the browser cases are skipped.
- Run `node test/excel.mjs` in `server` with the same database and Chromium settings after building the client. It downloads the starter workbook, checks all 24 fields after a reload and in PostgreSQL, and tests legacy files, invalid rows, 1,000 items and retry after a lost response.
- Run ENGINE=firefox node --test test/browser.test.mjs or ENGINE=webkit node --test test/browser.test.mjs with matching Playwright browsers installed and BROWSER_BIN still set.
- Use node test/operations.mjs with a disposable cluster, CREATEDB and matching pg_dump and pg_restore on PATH. The test needs port 18088.
- Set ORIGINAL_DIST to the absolute path of a production build of main at fc3b0e2 and run node test/upgrade.mjs for service worker and layout checks.
- EVIDENCE_DIR selects the directory for synthetic traces and screenshots. Scanner tests use a simulated provider.

### Separate frontend and API origins

From the root with the test environment above, run the following on a local test machine. The browser opens the React production build on a dynamic port and the test starts the API on a different loopback port.

```sh
VITE_API_URL=http://127.0.0.1:18119/api npm run build -- --outDir dist-cross
cd server
UI_DIST=../dist-cross TEST_API_PORT=18119 npm test
```

### Posting, recovery and image verification

Draft creation and update return id, data and the database creation time in created_at. The held cart does not include a changing client timestamp in the request. The resumed bill uses the stored shelf and batch, and stock is revalidated when posted. Supply draftId on POST /purchases to consume an owned purchase draft in the same transaction as the receipt. A failure leaves that draft intact. Idempotency applies to requests with a supplied key and an identical body. A failed refresh after a confirmed commit produces a reload warning.

The production browser tests make all business changes through rendered controls. They intercept responses, check PostgreSQL in read-only transactions and save a path and status trace without request bodies. Chromium runs local English OCR on a generated invoice and saves a print-media PDF of the reprint markup. The optional cloud response is simulated. Same-origin checks truncate a committed expense response. The separate-origin variant sends a gateway error. Both verify the original retry key and a single row.

For the independent OCI filesystem check run bash test/oci-smoke.sh in this directory after npm ci. It needs a fresh loopback cluster with CREATEDB, PostgreSQL clients, Linux user namespaces, chroot, curl, skopeo and umoci. Use NODE_OCI for an existing local node:24-bookworm-slim image directory tagged base. Otherwise the script retrieves the base image. It verifies the Dockerfile checksum and assembles its steps into an OCI image, unpacks it and starts the entrypoint twice as uid 1000. This method does not exercise Docker's build engine, cgroups or container networking. The normal image build command from the project root is docker build -f server/Dockerfile -t medstock-local server. Only use disposable runtime configuration and database connections for tests.

Run node test/tables.mjs from server with the same disposable test settings for the two local supplier table layouts. It checks the single-row quantity, batch, prices, review draft, discard and an inconsistent amount. No cloud provider is invoked. When EVIDENCE_DIR is set, npm test also saves api-routes.txt containing the observed request methods, normalized paths and statuses for the API tests.

## Multi-store SaaS foundation

The existing store remains in its original schema (store code `main`); existing
phone/password logins and pre-upgrade sessions continue working. Each new store
has an independent PostgreSQL schema, including staff, credentials, sessions,
medicines, stock movements, racks, customers, bills, suppliers, payments and
invoice counters. Every authenticated operation selects exactly one schema from
the validated session's store code; a token is hashed in full, including its
store prefix. No request header or entity ID can independently select a tenant.
The original per-schema `storeId: "store"` is a local record identifier, not an
authorization boundary. Do not combine independent tenant exports on that field.

### Operator onboarding (not a public signup)

Run from `server` using a trusted operator environment with the database URI.
Set `NEW_OWNER_PHONE`, `NEW_OWNER_PASSWORD` (at least 12 characters), and optionally
`NEW_OWNER_NAME` as secured runtime variables; never commit them or put passwords
on the command line. Create a tenant with a unique lowercase store code:

    npm run tenant:manage -- create sunrise-medical "Sunrise Medical"
    npm run tenant:manage -- list
    npm run tenant:manage -- suspend sunrise-medical
    npm run tenant:manage -- resume sunrise-medical

Creation is atomic; duplicate codes are rejected without restoring or copying
other stores' data. Suspension revokes sessions; resume requires a fresh login.
The original `main` store cannot be suspended through this command. The owner
uses their supplied code and credentials on the shared login page. Staff are
managed by that store's owner from the existing Settings module.

Migrations are applied to the existing schema and each registered tenant,
including suspended tenants. Take a tested database backup before upgrading
the hosted API. Use the same database connection/default schema as before
and deploy the API before publishing the SaaS frontend. Do not run the old
single-store API against new tenants. Use the Super Admin dashboard for subscriptions. The operator CLI remains
available for recovery and legacy provisioning.
The shared app database role can access all schemas; protect its credentials
and do not give customers direct database access.

Integration test: run `TEST_DATABASE_URL=... node --test test/tenants.test.ts`
against a disposable PostgreSQL database, never a live customer database.

## Super Admin web portal

The platform administrator is separate from pharmacy staff. Configure
`SUPER_ADMIN_EMAIL` and a unique `SUPER_ADMIN_PASSWORD` (16–128 characters)
as protected API runtime environment variables. The first API startup
initializes the singleton administrator with a salted password hash. There is
no default password and no public registration route. Setting these
variables again does not overwrite an existing administrator. To explicitly
rotate/reset administrator credentials, run `npm run platform:reset-admin`
in the trusted operator environment with the new protected variables. This
revokes all platform sessions. Never commit credentials or expose them in
frontend build variables.

Open `/medstock/super-admin` on the web application (or use the Super Admin
sign-in link on the store login page). The portal includes:

- Separate, eight-hour platform sessions; pharmacy staff tokens cannot access
  platform endpoints and platform tokens cannot access pharmacy APIs.
- Configurable plans (name, INR price, access-period days, trial days, active
  status); no prices are hard-coded. Inactive plans cannot be assigned to
  new accounts, but existing access periods are not changed.
- Store onboarding with an initial owner, unique store code, plan and initial
  trial or paid period. Database provisioning, owner, subscription and audit
  commit atomically. Private pharmacy business records are not exposed to
  platform administrators; directory shows store/contact and aggregate counts.
- Suspension revokes staff sessions; reactivation does not override an
  expired subscription. Subscription expiry is enforced on every tenant API
  request and sign-in. To renew, select a plan, trial/paid status and inclusive
  India expiry date. Renewal requires staff to sign in again. Include the
  version from the store directory in PUT /platform/stores/:code/subscription
  (null for an unassigned legacy store). A stale version returns 409. Reload
  and review the current dates before submitting again. A zero-day trial plan
  only accepts paid subscriptions.
- Leaving the administration area for the store clears the tab's admin session
  and requests server logout. Sign out explicitly before handing over a device.
- A store marked Store data unavailable needs operator review. Check its
  database schema and server logs. Other directory entries remain available.
- Manual payment recording in paise, method, date and per-store unique
  transaction/receipt reference. Recording a payment does not charge a
  customer or renew access. Renew access separately after payment verification.
  Payment totals represent receipts recorded by the operator, not bank-verified
  revenue. Payments and activity each load 100 rows at a time. Use Load older
  payments or Load older activity to view earlier entries. The API returns
  morePayments and moreActivity on /platform/overview. For the next page,
  GET /platform/history/payments or /platform/history/activity with the last
  visible id in the before query parameter. Responses contain rows and more.
- The original `main` store remains protected and legacy CLI-provisioned stores
  without a subscription retain access until an operator assigns one.
  Existing inventory and billing behavior remain unchanged.

Deployment order: back up the database, configure protected runtime bootstrap
variables, deploy/migrate the API first, then publish the matching frontend.
Verify two synthetic stores, expiry, role separation and admin login before
customer rollout. No public signup, online payment gateway, recurring
autopay, tax invoicing for subscriptions, usage quotas or MFA are included.
Run `TEST_DATABASE_URL=... BROWSER_BIN=... node --test test/platform.test.ts`
in a disposable PostgreSQL database after building the React frontend.

## Deferred shelf assignment

Both Purchase price per pack and Cost per pack are accepted as alternative headers. Leave Shelf section blank for sellable UNASSIGNED stock. Enter individual units. Use Stock → medicine → Move to shelf → Move → Confirm Move to assign a physical shelf later. Run node test/excel.mjs with TEST_IMPORT_TEMPLATE pointing to an optional blank revised workbook.
