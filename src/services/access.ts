import type { StaffMember, StaffPermissions } from '@/types/pharmacy';
type Grant = keyof StaffPermissions | 'owner';
const grants: Record<string, Grant[]> = {
  billing: ['billing'],
  sales: ['billing', 'reports'],
  customers: ['billing', 'reports'],
  purchases: ['purchases', 'reports'],
  suppliers: ['purchases', 'reports', 'expiryReturn'],
  accounts: ['reports'],
  reports: ['reports'],
  staff: ['owner'],
  settings: ['staffSettings'],
};
export function canVisit(user: StaffMember, path: string) {
  const required = grants[path.split(/[/?]/)[1]];
  return (
    !required || user.role === 'owner' || required.some((k) => k !== 'owner' && user.permissions[k])
  );
}
