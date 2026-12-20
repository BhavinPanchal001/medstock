import { showError } from '@/services/api';
import { useState } from 'react';
import { DatabaseBackup, Moon, Printer, RefreshCw, Save, Sun } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, Input, SectionHeader } from '@/components/ui/Primitives';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import { useThemeStore } from '@/store/useThemeStore';

export function SettingsPage() {
  const snapshot = usePharmacyStore((s) => s.snapshot);
  const updateStoreProfile = usePharmacyStore((s) => s.updateStoreProfile);
  const updateSettings = usePharmacyStore((s) => s.updateSettings);
  const resetDemoData = usePharmacyStore((s) => s.resetDemoData);
  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);

  const [name, setName] = useState(snapshot.storeProfile.name);
  const [address, setAddress] = useState(snapshot.storeProfile.address);
  const [gstin, setGstin] = useState(snapshot.storeProfile.gstin);
  const [dl, setDl] = useState(snapshot.storeProfile.drugLicenceNo);
  const [prefix, setPrefix] = useState(snapshot.settings.invoicePrefix);

  return (
    <div className="space-y-4 max-w-3xl">
      <SectionHeader
        title="Store Settings"
        subtitle="Configure store profile, billing preferences & demo data reset"
      />

      <Card className="p-4 sm:p-5 space-y-3">
        <h3 className="text-base font-bold text-[#172B36]">Store Profile</h3>
        <Input label="Store Name" value={name} onChange={(e) => setName(e.target.value)} />
        <Input label="Address" value={address} onChange={(e) => setAddress(e.target.value)} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input label="GSTIN" value={gstin} onChange={(e) => setGstin(e.target.value)} />
          <Input label="Drug Licence No." value={dl} onChange={(e) => setDl(e.target.value)} />
        </div>
        <div className="pt-1">
          <Button
            onClick={async () => {
              try {
                await updateStoreProfile(
                  {
                    ...snapshot.storeProfile,
                    name: name.trim(),
                    address: address.trim(),
                    gstin: gstin.trim(),
                    drugLicenceNo: dl.trim(),
                  },
                  {
                    ...snapshot.settings,
                    invoicePrefix: prefix.trim(),
                  },
                );
                toast.success('Store profile & settings saved.');
              } catch (error) {
                showError(error);
              }
            }}
          >
            <Save className="w-4 h-4" /> Save Store Profile
          </Button>
        </div>
      </Card>

      <Card className="p-4 sm:p-5 space-y-4">
        <h3 className="text-base font-bold text-[#172B36]">Billing & Hardware Preferences</h3>
        <Input
          label="Invoice Number Prefix"
          value={prefix}
          onChange={(e) => setPrefix(e.target.value)}
        />
        <label className="flex items-center justify-between gap-3 py-1 cursor-pointer">
          <span className="text-sm font-medium text-[#172B36]">Auto-select FEFO Batch in POS</span>
          <input
            type="checkbox"
            checked={snapshot.settings.autoFefoSelection}
            onChange={(e) =>
              updateSettings({ ...snapshot.settings, autoFefoSelection: e.target.checked }).catch(
                showError,
              )
            }
            className="w-4 h-4 accent-[#0F766E]"
          />
        </label>
        <label className="flex items-center justify-between gap-3 py-1 cursor-pointer">
          <span className="text-sm font-medium text-[#172B36]">Show GST Breakup on Receipt</span>
          <input
            type="checkbox"
            checked={snapshot.settings.printGstBreakup}
            onChange={(e) =>
              updateSettings({ ...snapshot.settings, printGstBreakup: e.target.checked }).catch(
                showError,
              )
            }
            className="w-4 h-4 accent-[#0F766E]"
          />
        </label>
        <div className="flex items-center justify-between gap-3 py-1">
          <span className="text-sm font-medium text-[#172B36]">Appearance Theme</span>
          <Button type="button" variant="outline" size="sm" onClick={toggleTheme}>
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            {theme === 'dark' ? 'Light mode' : 'Dark mode'}
          </Button>
        </div>

        <div className="border-t border-[#E2E8F0] pt-4 flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() => toast.info('Thermal printer integration is deferred to production.')}
          >
            <Printer className="w-4 h-4" /> Test Printer (Demo)
          </Button>
          <Button
            variant="outline"
            onClick={() => toast.info('Backups are managed on the database server.')}
          >
            <DatabaseBackup className="w-4 h-4" /> Backup Data (Demo)
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              resetDemoData();
              toast.success('Local demo removed. Store data is unchanged.');
            }}
          >
            <RefreshCw className="w-4 h-4" /> Reset Demo Dataset
          </Button>
        </div>
      </Card>
    </div>
  );
}
