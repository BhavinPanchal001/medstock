# MedStock — Pharmacy Management SaaS (React + TypeScript Web Demo)

A modern, responsive React.js + TypeScript web application migrated from the Flutter MedStock Pharmacy Management demo. Runs completely in the browser with `localStorage` persistence and 52 realistic Indian pharmacy SKUs—no Node.js backend, Firebase credentials, or paid services required.

---

## Node.js and PostgreSQL API

The [backend setup and API reference](server/README.md) covers the independent Node.js server, database, demo fixtures, tests and Northflank setup. The frontend continues to use its local demo repository.

## Tech Stack
- **React 19 + TypeScript + Vite**
- **Tailwind CSS v4** + custom SaaS UI primitives
- **Lucide React** icons
- **React Router v7** with route-based `React.lazy` code splitting
- **Zustand** state management backed by `IPharmacyRepository` (`localStorage` demo implementation, ready for Dexie.js + Firestore)
- **TanStack Table** (sorting, search, pagination, mobile card view)
- **React Hook Form + Zod** form validation
- **Recharts** dashboard charts
- **Sonner** toast notifications
- **vite-plugin-pwa** + `firebase.json` SPA rewrites

---

## Local Development & Build

```bash
cd pharmacy-web
npm install
npm run dev      # Start Vite dev server
npm run build    # TypeScript check (tsc -b) + production bundle in dist/
npm run preview  # Preview production build locally
```

### Deploy to Firebase Hosting (Static)
```bash
npm run build
firebase deploy --only hosting
```
`firebase.json` is pre-configured to serve `dist/` with SPA fallback rewrites to `/index.html`.

---

## Customer Demo Walkthrough
1. **Login / Store Setup**: Click **Skip to Demo** or pick Owner / Pharmacist / Cashier.
2. **Dashboard**: Review today's sales (`₹18,450`), gross profit (`₹3,690`), live stock valuation, 7-day Recharts bar chart, low-stock & expiry alerts.
3. **Medicine Finder & Visual Rack Map**: Search `Dolo 650`, `Pan 40`, `Vitamin C`, or `Cetirizine 10 mg`. Inspect exact rack/shelf/section codes, QR label preview, rack transfers, and picking list.
4. **New Billing / POS**: FEFO auto-batch selection, Strip/Box/Loose tablet conversion, expired-batch blocking, hold/resume bills, keyboard shortcuts (`F2`, `F4`, `F8`, `F9`), and browser-printable invoice preview.
5. **Inventory, Purchases & Expiry**: Adjust stock, view stock movements, enter supplier purchases with paid + free quantities (`10+1`), quarantine expired batches, or run mock supplier returns.
6. **Settings**: Edit store profile or click **Reset Demo Dataset** to restore initial 52-SKU fixtures.
