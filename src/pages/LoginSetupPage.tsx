import { useState } from 'react';
import { ArrowRight, FlaskConical, Info, Moon, Pill, Shield, Store, Sun, UserCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, Input } from '@/components/ui/Primitives';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import { useThemeStore } from '@/store/useThemeStore';

export function LoginSetupPage() {
  const snapshot = usePharmacyStore((s) => s.snapshot);
  const loginAs = usePharmacyStore((s) => s.loginAs);
  const updateStoreProfile = usePharmacyStore((s) => s.updateStoreProfile);
  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);

  const [showSetup, setShowSetup] = useState(false);
  const [name, setName] = useState(snapshot.storeProfile.name);
  const [address, setAddress] = useState(snapshot.storeProfile.address);
  const [gstin, setGstin] = useState(snapshot.storeProfile.gstin);
  const [dl, setDl] = useState(snapshot.storeProfile.drugLicenceNo);

  const handleEnter = (staffId: string) => {
    updateStoreProfile({
      ...snapshot.storeProfile,
      name: name.trim() || snapshot.storeProfile.name,
      address: address.trim() || snapshot.storeProfile.address,
      gstin: gstin.trim() || snapshot.storeProfile.gstin,
      drugLicenceNo: dl.trim() || snapshot.storeProfile.drugLicenceNo,
    });
    loginAs(staffId);
    toast.success('Entered MedStock Demo Mode');
  };

  return (
    <div className="min-h-screen bg-[#F5F7FA] flex items-center justify-center p-4">
      <Card className="w-full max-w-3xl p-5 sm:p-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#0F766E] text-white flex items-center justify-center">
              <Pill className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-[#172B36]">
                MedStock Pharmacy SaaS
              </h1>
              <p className="text-xs sm:text-sm text-[#64748B]">
                Retail Medical Store Billing, Rack Finder & Inventory
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#FFFBEB] border border-[#D97706]/30 text-[#D97706] text-xs font-bold">
              <FlaskConical className="w-3.5 h-3.5" />
              DEMO MODE • No Server Required
            </span>
            <button
              type="button"
              onClick={toggleTheme}
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="p-2 rounded-lg border border-[#E2E8F0] bg-white text-[#64748B] hover:bg-[#F8FAFC] cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[#F0F9FF] border border-[#0369A1]/20 text-xs sm:text-sm text-[#172B36]">
          <Info className="w-4 h-4 text-[#0369A1] shrink-0 mt-0.5" />
          <span>
            Interactive customer demo running in your browser with localStorage persistence. No
            credentials, Firebase setup, or backend server needed.
          </span>
        </div>

        <div className="space-y-3">
          <h2 className="text-sm font-bold text-[#172B36]">Select Demo Role to Enter</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {snapshot.staff.map((member) => {
              const Icon =
                member.role === 'owner'
                  ? Shield
                  : member.role === 'pharmacist'
                    ? UserCheck
                    : Store;
              const desc =
                member.role === 'owner'
                  ? 'Owner • Full Access'
                  : member.role === 'pharmacist'
                    ? 'Pharmacist • Dispensing & Stock'
                    : 'Cashier • Counter POS';
              return (
                <button
                  key={member.id}
                  type="button"
                  onClick={() => handleEnter(member.id)}
                  className="flex items-center gap-3 p-3.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] hover:border-[#0F766E] hover:bg-[#CCFBF1]/30 dark:hover:bg-teal-950/40 text-left transition-colors cursor-pointer"
                >
                  <div className="w-9 h-9 rounded-full bg-[#CCFBF1] text-[#0F766E] flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-[#172B36] truncate">{member.name}</div>
                    <div className="text-xs text-[#64748B] truncate">{desc}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <Button variant="ghost" onClick={() => setShowSetup((v) => !v)}>
            <Store className="w-4 h-4" />
            {showSetup ? 'Hide Store Setup' : 'Edit Store Profile & GSTIN'}
          </Button>
          <Button size="lg" onClick={() => handleEnter(snapshot.staff[0]?.id ?? 'stf_owner')}>
            Skip to Demo
            <ArrowRight className="w-4 h-4" />
          </Button>
        </div>

        {showSetup && (
          <div className="pt-4 border-t border-[#E2E8F0] grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input label="Store Name" value={name} onChange={(e) => setName(e.target.value)} />
            <Input
              label="GSTIN (Placeholder)"
              value={gstin}
              onChange={(e) => setGstin(e.target.value)}
            />
            <Input
              label="Drug Licence No."
              value={dl}
              onChange={(e) => setDl(e.target.value)}
            />
            <Input
              label="Store Address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
            />
          </div>
        )}
      </Card>
    </div>
  );
}
