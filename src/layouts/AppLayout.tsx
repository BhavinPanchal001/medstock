import { canVisit } from '@/services/access';
import React, { useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  ShoppingCart,
  Search,
  Pill,
  Package,
  LayoutGrid,
  ClipboardPlus,
  CalendarX2,
  ReceiptText,
  Truck,
  Users,
  Wallet,
  BarChart3,
  ShieldCheck,
  Settings,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  FlaskConical,
  Menu,
  X,
  ArrowLeft,
  ArrowLeftRight,
  Moon,
  Sun,
} from 'lucide-react';
import { toast } from 'sonner';
import { APP_MODULES } from '@/constants/modules';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import { useThemeStore } from '@/store/useThemeStore';
import { cn } from '@/utils/formatters';
import { Button, ModalDialog } from '@/components/ui/Primitives';

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  '/': LayoutDashboard,
  '/billing': ShoppingCart,
  '/finder': Search,
  '/medicines': Pill,
  '/inventory': Package,
  '/racks': LayoutGrid,
  '/purchases': ClipboardPlus,
  '/expiry': CalendarX2,
  '/sales': ReceiptText,
  '/suppliers': Truck,
  '/customers': Users,
  '/accounts': Wallet,
  '/reports': BarChart3,
  '/staff': ShieldCheck,
  '/settings': Settings,
};

export function AppLayout({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);

  const snapshot = usePharmacyStore((s) => s.snapshot);
  const activeStaffId = usePharmacyStore((s) => s.activeStaffId);
  const collapsed = usePharmacyStore((s) => s.sidebarCollapsed);
  const toggleSidebar = usePharmacyStore((s) => s.toggleSidebar);
  const logoutToSetup = usePharmacyStore((s) => s.logoutToSetup);
  const resetDemoData = usePharmacyStore((s) => s.resetDemoData);
  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);

  const staff = snapshot.staff.find((s) => s.id === activeStaffId) ?? snapshot.staff[0];
  const currentMeta = APP_MODULES.find((module) =>
    module.path === location.pathname ||
    (module.path === '/inventory' && location.pathname.startsWith('/inventory/')) ||
    (module.path === '/sales' && location.pathname.startsWith('/sales/')) ||
    (module.path === '/purchases' && location.pathname.startsWith('/purchases/')),
  ) ?? APP_MODULES[0];
  const groupPath = location.pathname === '/finder' || currentMeta.path === '/sales' ? '/billing'
    : location.pathname === '/expiry' || currentMeta.path === '/inventory' ? '/inventory'
    : ['/suppliers', '/medicines'].includes(location.pathname) || currentMeta.path === '/purchases' ? '/purchases'
    : location.pathname;

  const permitted=APP_MODULES.filter(m=>canVisit(staff,m.path));
  const coreModules = permitted.filter((m) => m.group === 'core');
  const mgmtModules = permitted.filter((m) => m.group === 'management');
  const mobilePrimary = permitted.filter((m) => m.mobilePrimary);
  const mobileMore = permitted.filter(
    (m) => (m.group === 'core' || m.group === 'management') && !m.mobilePrimary,
  );

  const navigateAndCloseDrawer = (path: string) => {
    setMobileDrawerOpen(false);
    setMobileMoreOpen(false);
    navigate(path);
  };

  const isMobilePrimaryActive = (path: string) => groupPath === path;

  return (
    <div className="min-h-screen flex bg-[#F5F7FA] text-[#172B36]">
      {/* Desktop & Tablet Collapsible Sidebar */}
      <aside
        className={cn(
          'hidden md:flex flex-col bg-white border-r border-[#E2E8F0] shrink-0 transition-[width] duration-200 no-print sticky top-0 h-screen',
          collapsed ? 'w-[80px]' : 'w-[252px]',
        )}
      >
        <div
          className={cn(
            'h-16 border-b border-[#E2E8F0] flex items-center',
            collapsed ? 'px-2 justify-between gap-1' : 'px-3.5 gap-2.5',
          )}
        >
          <div
            className={cn(
              'rounded-xl bg-[#0F766E] text-white flex items-center justify-center shrink-0 font-bold',
              collapsed ? 'w-8 h-8' : 'w-9 h-9',
            )}
          >
            <Pill className={collapsed ? 'w-4 h-4' : 'w-5 h-5'} />
          </div>
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <div className="text-sm font-bold text-[#172B36] truncate">MedStock</div>
              <div className="text-[11px] text-[#64748B] truncate">
                {snapshot.storeProfile.name}
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={toggleSidebar}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className={cn(
              'shrink-0 rounded-lg text-[#64748B] hover:bg-[#F1F5F9] cursor-pointer',
              collapsed ? 'p-1' : 'p-1.5',
            )}
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-2.5 space-y-1">
          {!collapsed && (
            <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              Core Operations
            </div>
          )}
          {coreModules.map((m) => {
            const Icon = ICON_MAP[m.path] ?? LayoutDashboard;
            return (
              <NavLink
                key={m.path}
                to={m.path}
                end={m.path === '/'}
                title={collapsed ? m.label : undefined}
                className={() =>
                  cn(
                    'flex items-center gap-3 px-3 h-10 rounded-lg text-sm font-medium transition-colors',
                    collapsed && 'justify-center px-0',
                    m.path === groupPath
                      ? 'bg-[#CCFBF1] text-[#0F766E] font-bold'
                      : 'text-[#172B36] hover:bg-[#F8FAFC]',
                  )
                }
              >
                <Icon className="w-4 h-4 shrink-0" />
                {!collapsed && <span className="truncate">{m.label}</span>}
              </NavLink>
            );
          })}

          <div className="my-2 border-t border-[#E2E8F0]" />
          {!collapsed && (
            <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              Management
            </div>
          )}
          {mgmtModules.map((m) => {
            const Icon = ICON_MAP[m.path] ?? LayoutDashboard;
            return (
              <NavLink
                key={m.path}
                to={m.path}
                title={collapsed ? m.label : undefined}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-3 px-3 h-10 rounded-lg text-sm font-medium transition-colors',
                    collapsed && 'justify-center px-0',
                    isActive
                      ? 'bg-[#CCFBF1] text-[#0F766E] font-bold'
                      : 'text-[#172B36] hover:bg-[#F8FAFC]',
                  )
                }
              >
                <Icon className="w-4 h-4 shrink-0" />
                {!collapsed && <span className="truncate">{m.label}</span>}
              </NavLink>
            );
          })}
        </nav>

        <div className="p-2.5 border-t border-[#E2E8F0]">
          <button
            type="button"
            onClick={logoutToSetup}
            className={cn(
              'w-full flex items-center gap-2.5 p-2 rounded-lg hover:bg-[#F8FAFC] text-left cursor-pointer',
              collapsed && 'justify-center',
            )}
            title="Sign out"
          >
            <div className="w-8 h-8 rounded-full bg-[#CCFBF1] text-[#0F766E] font-bold text-xs flex items-center justify-center shrink-0">
              {staff?.name.charAt(0) ?? 'R'}
            </div>
            {!collapsed && (
              <>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-[#172B36] truncate">
                    {staff?.name}
                  </div>
                  <div className="text-[10px] uppercase text-[#64748B]">
                    {staff?.role}
                  </div>
                </div>
                <ArrowLeftRight className="w-3.5 h-3.5 text-[#64748B]" />
              </>
            )}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        <header className="h-14 sm:h-16 bg-white border-b border-[#E2E8F0] px-2.5 sm:px-6 flex items-center justify-between gap-2 sticky top-0 z-30 no-print pt-safe">
          <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              aria-label="Open navigation menu"
              className="md:hidden min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-[#172B36] hover:bg-[#F1F5F9] cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            {!['/', '/purchases', '/billing', '/inventory', '/racks', '/settings'].includes(
              location.pathname,
            ) && (
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  window.history.length > 1 ? navigate(-1) : navigate('/')
                }
                aria-label="Go back"
              >
                <ArrowLeft className="w-4 h-4" />
                <span className="hidden sm:inline">Back</span>
              </Button>
            )}
            <h1 className="text-base sm:text-lg font-bold text-[#172B36] truncate">
              {currentMeta.label}
            </h1>
            <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#FFFBEB] border border-[#D97706]/30 text-[#D97706] text-xs font-bold whitespace-nowrap">
              <FlaskConical className="w-3.5 h-3.5" />
              Connected
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {location.pathname !== '/billing' && (
              <Button size="sm" onClick={() => navigate('/billing')}>
                <ShoppingCart className="w-4 h-4" />
                <span className="hidden min-[360px]:inline">New Bill</span>
              </Button>
            )}
            <button
              type="button"
              onClick={toggleTheme}
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2 rounded-lg text-[#64748B] hover:bg-[#F1F5F9] cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => setResetConfirmOpen(true)}
              title="Reset Demo Data"
              aria-label="Reset Demo Data"
              className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2 rounded-lg text-[#64748B] hover:bg-[#F1F5F9] cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </header>

        <main className="flex-1 p-3 sm:p-5 pb-24 md:pb-6 max-w-[1600px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Mobile Navigation Drawer (<768px) */}
      {mobileDrawerOpen && (
        <div
          className="md:hidden fixed inset-0 z-50 bg-slate-900/50 flex"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileDrawerOpen(false);
          }}
        >
          <aside className="w-[280px] max-w-[85vw] bg-white h-full flex flex-col shadow-2xl pb-safe">
            <div className="h-14 px-3.5 border-b border-[#E2E8F0] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-[#0F766E] text-white flex items-center justify-center shrink-0">
                  <Pill className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[#172B36] truncate">MedStock</div>
                  <div className="text-[11px] text-[#64748B] truncate">
                    {snapshot.storeProfile.name}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                aria-label="Close navigation menu"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-[#64748B] hover:bg-[#F1F5F9] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <nav className="flex-1 overflow-y-auto p-3 space-y-1">
              <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                Core Operations
              </div>
              {coreModules.map((m) => {
                const Icon = ICON_MAP[m.path] ?? LayoutDashboard;
                const active = location.pathname === m.path || (m.path !== '/' && currentMeta.path === m.path);
                return (
                  <button
                    key={m.path}
                    type="button"
                    onClick={() => navigateAndCloseDrawer(m.path)}
                    className={cn(
                      'w-full flex items-center gap-3 px-3 min-h-[44px] rounded-xl text-sm font-medium transition-colors text-left cursor-pointer',
                      active
                        ? 'bg-[#CCFBF1] text-[#0F766E] font-bold'
                        : 'text-[#172B36] hover:bg-[#F8FAFC]',
                    )}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{m.label}</span>
                  </button>
                );
              })}

              <div className="my-2 border-t border-[#E2E8F0]" />
              <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                Management
              </div>
              {mgmtModules.map((m) => {
                const Icon = ICON_MAP[m.path] ?? LayoutDashboard;
                const active = location.pathname === m.path || currentMeta.path === m.path;
                return (
                  <button
                    key={m.path}
                    type="button"
                    onClick={() => navigateAndCloseDrawer(m.path)}
                    className={cn(
                      'w-full flex items-center gap-3 px-3 min-h-[44px] rounded-xl text-sm font-medium transition-colors text-left cursor-pointer',
                      active
                        ? 'bg-[#CCFBF1] text-[#0F766E] font-bold'
                        : 'text-[#172B36] hover:bg-[#F8FAFC]',
                    )}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{m.label}</span>
                  </button>
                );
              })}
            </nav>

            <div className="p-3 border-t border-[#E2E8F0] space-y-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setMobileDrawerOpen(false);
                  logoutToSetup();
                }}
                className="w-full flex items-center gap-2.5 p-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-left cursor-pointer"
              >
                <div className="w-8 h-8 rounded-full bg-[#CCFBF1] text-[#0F766E] font-bold text-xs flex items-center justify-center shrink-0">
                  {staff?.name.charAt(0) ?? 'R'}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-[#172B36] truncate">{staff?.name}</div>
                  <div className="text-[10px] uppercase text-[#64748B]">{staff?.role} • Switch</div>
                </div>
                <ArrowLeftRight className="w-4 h-4 text-[#64748B] shrink-0" />
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Mobile Bottom Navigation (<768px) */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white border-t border-[#E2E8F0] grid grid-cols-5 min-h-16 pb-safe no-print">
        {mobilePrimary.map((m) => {
          const Icon = ICON_MAP[m.path] ?? LayoutDashboard;
          const active = isMobilePrimaryActive(m.path);
          return (
            <button
              key={m.path}
              type="button"
              onClick={() => navigateAndCloseDrawer(m.path)}
              className={cn(
                'flex flex-col items-center justify-center gap-0.5 py-1.5 text-[11px] font-semibold cursor-pointer',
                active ? 'text-[#0F766E]' : 'text-[#64748B]',
              )}
            >
              <Icon className="w-5 h-5" />
              <span>{m.shortLabel}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileMoreOpen(true)}
          className={cn(
            'flex flex-col items-center justify-center gap-0.5 py-1.5 text-[11px] font-semibold cursor-pointer',
            !mobilePrimary.some((m) => isMobilePrimaryActive(m.path))
              ? 'text-[#0F766E]'
              : 'text-[#64748B]',
          )}
        >
          <Menu className="w-5 h-5" />
          <span>More</span>
        </button>
      </nav>

      {/* Mobile More Sheet */}
      {mobileMoreOpen && (
        <div
          className="md:hidden fixed inset-0 z-50 bg-slate-900/50 flex items-end"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileMoreOpen(false);
          }}
        >
          <div className="bg-white w-full rounded-t-2xl max-h-[85dvh] flex flex-col overflow-hidden pb-safe">
            <div className="px-4 py-3 border-b border-[#E2E8F0] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-bold truncate">{snapshot.storeProfile.name}</div>
                <div className="text-xs text-[#64748B] truncate">
                  {staff?.name} ({staff?.role})
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    logoutToSetup();
                  }}
                >
                  Switch Role
                </Button>
                <button
                  type="button"
                  onClick={() => setMobileMoreOpen(false)}
                  aria-label="Close more menu"
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-[#64748B]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="overflow-y-auto p-3 grid grid-cols-1 min-[360px]:grid-cols-2 gap-2">
              {mobileMore.map((m) => {
                const Icon = ICON_MAP[m.path] ?? LayoutDashboard;
                const active = location.pathname === m.path || currentMeta.path === m.path;
                return (
                  <button
                    key={m.path}
                    type="button"
                    onClick={() => navigateAndCloseDrawer(m.path)}
                    className={cn(
                      'flex items-center gap-2.5 p-3 min-h-[48px] rounded-xl border text-left text-sm font-semibold cursor-pointer',
                      active
                        ? 'bg-[#CCFBF1] border-[#0F766E]/30 text-[#0F766E]'
                        : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#172B36]',
                    )}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{m.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Reset Demo Dialog */}
      <ModalDialog
        open={resetConfirmOpen}
        onClose={() => setResetConfirmOpen(false)}
        title="Reset Demo Data?"
        maxWidth="max-w-md"
      >
        <p className="text-sm text-[#64748B] mb-5">
          Clear the old demo on this browser? Store records will be unchanged.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setResetConfirmOpen(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              resetDemoData();
              setResetConfirmOpen(false);
              toast.success('Local demo removed.');
            }}
          >
            Reset Demo
          </Button>
        </div>
      </ModalDialog>
    </div>
  );
}
