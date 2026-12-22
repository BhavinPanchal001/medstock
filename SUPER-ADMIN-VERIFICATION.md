# Super Admin verification — 2026-12-20

Implementation commit: f55ffb35ed2e22137425069fedc14f2680ada4ab. The original main branch and live Northflank data were not modified.

## Local tests
- Frontend production build and server TypeScript check passed.
- PostgreSQL 17.12 and Chromium 158.0.8127.0 with disposable schemas and synthetic accounts.
- Super Admin API/browser integration: 1/1 passed. Verified separate staff/admin authorization, invalid login, duplicate plan/store/payment prevention, protected original store, two independent tenant subscriptions, suspension and session revocation, actual expiry, renewal, inactive plan restriction, and migration rerun. Browser verified admin login, plan creation, store creation, payment recording, suspension/reactivation, subscription renewal, reload, mobile sign-out and owner login. Trusted operator password reset revoked prior platform sessions.
- Existing application regression: 18/18 passed, no skips or failures; all 20 routes tested at desktop/mobile sizes, including tenant isolation, purchase, billing, stock, returns, GST, FEFO, staff permissions, concurrency and local OCR. Gemini response was simulated, not sent to a live provider.
- Separate Excel browser suite passed invalid files/headers/fields, 24-column persistence, legacy and mobile import, 1,000 catalogue rows, and exactly-once retry after a lost reply.
- Inspected actual dashboard screenshots at desktop and mobile widths; mobile navigation and tables scroll horizontally.

## Release status
The portal is implemented on feature/medstock-saas, not deployed. The operator must create their initial admin using protected SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD; no password is committed. Public signup, actual payment gateway/autopay, subscription tax invoices, usage quotas and MFA are not implemented. Payments are manually recorded receipts and renewal is independent. The primary store remains protected; legacy stores retain access until assigned a subscription. New tenant access is enforced at login and each API call. Before hosted release, back up the database, verify schema creation permissions, deploy the API before the frontend, verify cross-origin hosted workflows, and confirm capacity and admin security.
