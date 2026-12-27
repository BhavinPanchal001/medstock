export interface AppModuleMeta {
  path: string;
  label: string;
  shortLabel: string;
  group: 'core' | 'management' | 'linked';
  mobilePrimary?: boolean;
}

export const APP_MODULES: AppModuleMeta[] = [
  { path: '/', label: 'Home', shortLabel: 'Home', group: 'core', mobilePrimary: true },
  { path: '/purchases', label: 'Purchases', shortLabel: 'Purchases', group: 'core', mobilePrimary: true },
  { path: '/billing', label: 'Sales', shortLabel: 'Sales', group: 'core', mobilePrimary: true },
  { path: '/inventory', label: 'Stock', shortLabel: 'Stock', group: 'core', mobilePrimary: true },
  { path: '/racks', label: 'Manage Racks', shortLabel: 'Racks', group: 'core' },
  { path: '/finder', label: 'Medicine Finder', shortLabel: 'Find', group: 'linked' },
  { path: '/medicines', label: 'Medicines', shortLabel: 'Meds', group: 'linked' },
  { path: '/expiry', label: 'Expiry Alerts', shortLabel: 'Expiry', group: 'linked' },
  { path: '/sales', label: 'Sales History & Returns', shortLabel: 'History', group: 'linked' },
  { path: '/suppliers', label: 'Suppliers', shortLabel: 'Suppliers', group: 'linked' },
  { path: '/customers', label: 'Customers', shortLabel: 'Customers', group: 'management' },
  { path: '/accounts', label: 'Accounts & Expenses', shortLabel: 'Accounts', group: 'management' },
  { path: '/reports', label: 'Reports & Analytics', shortLabel: 'Reports', group: 'management' },
  { path: '/staff', label: 'Staff & Permissions', shortLabel: 'Staff', group: 'management' },
  { path: '/settings', label: 'Settings', shortLabel: 'Settings', group: 'management' },
];
