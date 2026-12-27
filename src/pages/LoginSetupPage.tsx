import { Link } from "react-router-dom";
import { useState } from "react";
import { ArrowRight, Info, Moon, Pill, Shield, Sun } from "lucide-react";
import { toast } from "sonner";
import { Button, Card, Input } from "@/components/ui/Primitives";
import { usePharmacyStore } from "@/store/usePharmacyStore";
import { useThemeStore } from "@/store/useThemeStore";

export function LoginSetupPage() {
  const login = usePharmacyStore((s) => s.loginAs);
  const [storeCode, setStoreCode] = useState("main");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);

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
              <Shield className="w-3.5 h-3.5" />
              Staff access
            </span>
            <button
              type="button"
              onClick={toggleTheme}
              title={
                theme === "dark"
                  ? "Switch to light mode"
                  : "Switch to dark mode"
              }
              aria-label={
                theme === "dark"
                  ? "Switch to light mode"
                  : "Switch to dark mode"
              }
              className="p-2 rounded-lg border border-[#E2E8F0] bg-white text-[#64748B] hover:bg-[#F8FAFC] cursor-pointer"
            >
              {theme === "dark" ? (
                <Sun className="w-4 h-4" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>

        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[#F0F9FF] border border-[#0369A1]/20 text-xs sm:text-sm text-[#172B36]">
          <Info className="w-4 h-4 text-[#0369A1] shrink-0 mt-0.5" />
          <span>
            Enter the store code provided by MedStock, then sign in with your
            staff phone number and password. Store setup is available in
            Settings after sign-in.
          </span>
        </div>

        <form
          className="space-y-3"
          onSubmit={async (event) => {
            event.preventDefault();
            if (pending) return;
            const code = storeCode.trim().toLowerCase();
            if (!code) {
              toast.error("Enter your store code.");
              return;
            }
            setPending(true);
            try {
              await login(phone.trim(), password, code);
            } catch (error) {
              toast.error(
                error instanceof Error ? error.message : "Sign-in failed",
              );
            } finally {
              setPending(false);
            }
          }}
        >
          <h2 className="text-sm font-bold text-[#172B36]">Staff sign-in</h2>
          <Input
            label="Store code"
            required
            autoComplete="organization"
            value={storeCode}
            onChange={(e) => setStoreCode(e.target.value)}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Phone"
              autoComplete="username"
              type="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
            <Input
              label="Password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <div className="flex justify-end pt-1">
            <Button type="submit" size="lg" disabled={pending}>
              {pending ? "Signing in…" : "Sign in"}
              <ArrowRight className="w-4 h-4" />
            </Button>
          </div>
        </form>
        <div className="text-right">
          <Link
            to="/super-admin"
            className="text-xs font-semibold text-[#64748B] hover:text-[#0F766E]"
          >
            Super Admin sign-in
          </Link>
        </div>
      </Card>
    </div>
  );
}
