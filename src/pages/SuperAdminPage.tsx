import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  ShieldCheck,
  Store,
  CreditCard,
  LayoutDashboard,
  ClipboardList,
  LogOut,
  Plus,
  Search,
  RefreshCw,
  Wallet,
  ArrowLeft,
  Users,
  Clock,
  Settings2,
  CircleDollarSign,
} from "lucide-react";
import {
  Button,
  Card,
  Input,
  ModalDialog,
  StatusBadge,
  RowActionMenu,
} from "@/components/ui/Primitives";
import {
  platformApi,
  platformSession,
  setPlatformSession,
} from "@/services/platformApi";
import { toast } from "sonner";

type Plan = {
  id: string;
  name: string;
  price_paise: string;
  period_days: number;
  trial_days: number;
  active: boolean;
};
type Shop = {
  code: string;
  name: string;
  phone: string;
  unavailable?: boolean;
  version: string | null;
  staff: number | null;
  medicines: number | null;
  sales: number | null;
  active: boolean;
  protected: boolean;
  status: "legacy" | "trial" | "paid" | "expired" | "suspended";
  plan_id: string | null;
  plan_name: string | null;
  kind: "trial" | "paid" | null;
  expires_at: string | null;
  created_at: string | null;
};
type Payment = {
  id: string;
  store_code: string;
  amount_paise: string;
  method: string;
  reference: string;
  paid_on: string;
};
type Activity = {
  id: string;
  action: string;
  target: string;
  created_at: string;
};
type Overview = {
  stores: Shop[];
  plans: Plan[];
  payments: Payment[];
  total: string;
  activity: Activity[];
  morePayments: boolean;
  moreActivity: boolean;
};
type Tab = "Overview" | "Medical stores" | "Plans" | "Payments" | "Activity";
type Dialog =
  | { type: "store" }
  | { type: "plan"; plan?: Plan }
  | { type: "subscription" | "payment" | "status"; shop: Shop };
const money = (p: string | number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(
    Number(p) / 100,
  );
const date = (s: string | null) =>
  s
    ? new Intl.DateTimeFormat("en-IN", {
        dateStyle: "medium",
        timeZone: "Asia/Kolkata",
      }).format(new Date(s))
    : "—";
const today = () =>
  new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const dateField = (s: string | null) =>
  s
    ? new Date(new Date(s).getTime() - 1).toLocaleDateString("en-CA", {
        timeZone: "Asia/Kolkata",
      })
    : today();
const label: Record<Shop["status"], string> = {
  legacy: "Existing store",
  trial: "Trial",
  paid: "Paid",
  expired: "Expired",
  suspended: "Suspended",
};
const nav = [
  { title: "Overview", icon: LayoutDashboard },
  { title: "Medical stores", icon: Store },
  { title: "Plans", icon: CreditCard },
  { title: "Payments", icon: Wallet },
  { title: "Activity", icon: ClipboardList },
] as const;
function Badge({ shop }: { shop: Shop }) {
  return (
    <StatusBadge
      label={label[shop.status]}
      tone={
        shop.status === "suspended" || shop.status === "expired"
          ? "danger"
          : shop.status === "trial"
            ? "warning"
            : shop.status === "paid"
              ? "success"
              : "neutral"
      }
    />
  );
}
function Select({
  label,
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  return (
    <label className="block space-y-1.5">
      <span className="block text-xs font-semibold text-[#64748B]">
        {label}
      </span>
      <select className="counter-input w-full min-h-10" {...props}>
        {children}
      </select>
    </label>
  );
}
function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="py-12 text-center text-sm text-[#64748B]">{children}</div>
  );
}
function Kpi({
  name,
  value,
  icon: Icon,
}: {
  name: string;
  value: string | number;
  icon: typeof Store;
}) {
  return (
    <Card className="p-4 sm:p-5 flex items-start justify-between gap-3">
      <div>
        <p className="text-xs font-semibold text-[#64748B]">{name}</p>
        <p className="mt-2 text-2xl font-bold tabular-nums">{value}</p>
      </div>
      <div className="p-2.5 rounded-xl bg-[#CCFBF1] text-[#0F766E]">
        <Icon className="h-5 w-5" />
      </div>
    </Card>
  );
}

export function SuperAdminPage() {
  const [signed, setSigned] = useState(!!platformSession());
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<Tab>("Overview");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [selectedPlan, setSelectedPlan] = useState("");
  const [kind, setKind] = useState<"trial" | "paid">("trial");
  async function older(kind: "payments" | "activity") {
    const before = data?.[kind].at(-1)?.id;
    if (!before || busy) return;
    setBusy(true);
    try {
      const page = await platformApi<{ rows: Payment[] | Activity[]; more: boolean }>(
        "/history/" + kind + "?before=" + encodeURIComponent(before)
      );
      setData(current => {
        if (!current || current[kind].at(-1)?.id !== before) return current;
        return kind === "payments"
          ? { ...current, payments: current.payments.concat(page.rows as Payment[]), morePayments: page.more }
          : { ...current, activity: current.activity.concat(page.rows as Activity[]), moreActivity: page.more };
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load older records");
    } finally {
      setBusy(false);
    }
  }
  async function load() {
    try {
      setError("");
      setData(await platformApi<Overview>("/overview"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load");
    }
  }
  useEffect(() => {
    const expired = () => {
      setSigned(false);
      setData(null);
      setDialog(null);
      setError("Your Super Admin session has expired.");
    };
    window.addEventListener("platform-expired", expired);
    return () => window.removeEventListener("platform-expired", expired);
  }, []);
  useEffect(() => {
    if (signed) void load();
  }, [signed]);
  function open(d: Dialog) {
    const preferred =
      "shop" in d
        ? data?.plans.find((p) => p.id === d.shop.plan_id && p.active)
        : undefined;
    const first = "shop" in d && d.shop.plan_id ? preferred : data?.plans.find((p) => p.active);
    setSelectedPlan(first?.id || "");
    setKind(
      "shop" in d && d.shop.kind && first?.trial_days
        ? d.shop.kind
        : first?.trial_days
          ? "trial"
          : "paid",
    );
    setDialog(d);
  }
  async function logout() {
    setBusy(true);
    try {
      await platformApi("/logout", "POST");
    } catch {
      toast.error("Server logout could not be confirmed.");
    } finally {
      setPlatformSession("");
      setSigned(false);
      setDialog(null);
      setData(null);
      setBusy(false);
    }
  }
  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      const r = await platformApi<{ token: string }>("/login", "POST", {
        email: f.get("email"),
        password: f.get("password"),
      });
      setPlatformSession(r.token);
      setSigned(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!dialog) return;
    const f = new FormData(e.currentTarget);
    const str = (key: string) => String(f.get(key) || "");
    setBusy(true);
    try {
      if (dialog.type === "plan") {
        await platformApi(
          dialog.plan ? "/plans/" + dialog.plan.id : "/plans",
          dialog.plan ? "PUT" : "POST",
          {
            name: str("name"),
            pricePaise: Math.round(Number(str("price")) * 100),
            periodDays: Number(str("period")),
            trialDays: Number(str("trial")),
            active: str("active") === "yes",
          },
        );
      } else if (dialog.type === "store") {
        await platformApi("/stores", "POST", {
          name: str("name"),
          code: str("code"),
          ownerName: str("owner"),
          ownerPhone: str("phone"),
          ownerPassword: str("password"),
          planId: selectedPlan,
          kind,
        });
      } else if (dialog.type === "subscription") {
        await platformApi(
          "/stores/" + dialog.shop.code + "/subscription",
          "PUT",
          { planId: selectedPlan, kind, expiresOn: str("expires"), version: dialog.shop.version },
        );
      } else if (dialog.type === "payment") {
        await platformApi("/stores/" + dialog.shop.code + "/payments", "POST", {
          amountPaise: Math.round(Number(str("amount")) * 100),
          method: str("method"),
          reference: str("reference"),
          paidOn: str("paidOn"),
        });
      } else if (dialog.type === "status") {
        await platformApi("/stores/" + dialog.shop.code + "/status", "PUT", {
          active: !dialog.shop.active,
        });
      }
      setDialog(null);
      toast.success("Saved successfully");
      await load();
    } catch (e) {
      if (dialog.type === "subscription" && e instanceof Error && e.message.startsWith("Subscription changed")) {
        setDialog(null);
        await load();
      }
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }
  if (!signed)
    return (
      <div className="min-h-screen bg-[#F5F7FA] grid place-items-center p-4">
        <Card className="w-full max-w-md p-7 sm:p-9">
          <div className="w-12 h-12 bg-[#0F766E] text-white rounded-xl grid place-items-center mb-5">
            <ShieldCheck className="w-7 h-7" />
          </div>
          <h1 className="text-2xl font-bold">Super Admin sign-in</h1>
          <p className="text-sm text-[#64748B] mt-1 mb-6">
            Manage medical stores and subscriptions.
          </p>
          <form onSubmit={login} className="space-y-4">
            <Input
              label="Admin email"
              name="email"
              type="email"
              autoComplete="username"
              required
            />
            <Input
              label="Admin password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
            />
            {error && (
              <p role="alert" className="text-sm text-[#DC2626]">
                {error}
              </p>
            )}
            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? "Signing in…" : "Sign in to Super Admin"}
            </Button>
          </form>
          <Link
            to="/"
            className="inline-flex gap-2 items-center text-sm text-[#0F766E] font-semibold mt-6"
          >
            <ArrowLeft className="w-4 h-4" /> Store sign-in
          </Link>
        </Card>
      </div>
    );
  const shops = data?.stores || [];
  const search = query.trim().toLowerCase();
  const visible = shops.filter(
    (s) =>
      (filter === "all" || s.status === filter) &&
      [s.name, s.code, s.phone]
        .join(" ")
        .toLowerCase()
        .includes(search),
  );
  const plans = data?.plans || [];
  const paymentRows = data?.payments || [];
  function shopTable(rows: Shop[]) {
    return (
      <div className="overflow-x-auto">
        <table className="counter-grid">
          <thead>
            <tr>
              <th>Medical store</th>
              <th>Status</th>
              <th>Plan</th>
              <th>Expires</th>
              <th>Staff</th>
              <th>Items</th>
              <th>Bills</th>
              <th className="text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.code}>
                <td>
                  <div className="font-semibold">{s.name}</div>
                  <span className="text-xs text-[#64748B]">
                    {s.code}
                    {s.phone ? " · " + s.phone : ""}
                  </span>
                </td>
                <td>
                  {s.unavailable ? <span role="alert">Store data unavailable</span> : <Badge shop={s} />}
                </td>
                <td>{s.plan_name || "—"}</td>
                <td>{s.expires_at ? date(dateField(s.expires_at)) : "—"}</td>
                <td>{s.staff ?? "—"}</td>
                <td>{s.medicines ?? "—"}</td>
                <td>{s.sales ?? "—"}</td>
                <td className="text-right">
                  {s.unavailable ? "Needs review" : s.protected ? (
                    <span className="text-xs text-[#64748B]">Protected</span>
                  ) : (
                    <RowActionMenu
                      ariaLabel={"Manage " + s.name}
                      actions={[
                        {
                          label: "Manage subscription",
                          onClick: () =>
                            open({ type: "subscription", shop: s }),
                        },
                        {
                          label: "Record payment",
                          onClick: () => open({ type: "payment", shop: s }),
                        },
                        {
                          label: s.active
                            ? "Suspend store"
                            : "Reactivate store",
                          tone: s.active ? "danger" : "default",
                          onClick: () => open({ type: "status", shop: s }),
                        },
                      ]}
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <Empty>No medical stores found.</Empty>}
      </div>
    );
  }
  const dialogTitle =
    dialog?.type === "plan"
      ? dialog.plan
        ? "Edit plan"
        : "Create plan"
      : dialog?.type === "store"
        ? "Register medical store"
        : dialog?.type === "subscription"
          ? "Manage subscription"
          : dialog?.type === "payment"
            ? "Record subscription payment"
            : dialog?.type === "status"
              ? dialog.shop.active
                ? "Suspend store"
                : "Reactivate store"
              : "";
  return (
    <div className="min-h-screen bg-[#F5F7FA] flex flex-col lg:flex-row">
      <aside className="lg:w-60 lg:fixed lg:inset-y-0 bg-white border-b lg:border-r border-[#E2E8F0] flex flex-col">
        <div className="px-5 py-5 flex items-center gap-3">
          <div className="rounded-xl bg-[#0F766E] text-white p-2.5">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <h1 className="font-bold text-lg leading-5">MedStock</h1>
            <p className="text-xs text-[#64748B]">Super Admin</p>
          </div>
        </div>
        <nav
          aria-label="Administration"
          className="flex lg:flex-col overflow-x-auto gap-1 px-3 pb-3"
        >
          {nav.map(({ title, icon: Icon }) => (
            <button
              key={title}
              onClick={() => {
                setTab(title);
                setQuery("");
                setFilter("all");
              }}
              className={
                "flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-semibold whitespace-nowrap " +
                (tab === title
                  ? "bg-[#CCFBF1] text-[#0F766E]"
                  : "text-[#64748B] hover:bg-[#F1F5F9]")
              }
            >
              <Icon className="h-4 w-4" />
              {title}
            </button>
          ))}
        </nav>
        <div className="hidden lg:block mt-auto p-4 border-t border-[#E2E8F0]">
          <Link
            className="flex items-center gap-2 text-sm text-[#64748B] py-2"
            to="/"
          >
            <ArrowLeft className="w-4 h-4" />
            Store application
          </Link>
          <Button
            variant="ghost"
            className="w-full justify-start"
            onClick={logout}
            disabled={busy}
          >
            <LogOut className="h-4 w-4" />
            Sign out
          </Button>
        </div>
      </aside>
      <main className="flex-1 min-w-0 lg:ml-60 p-4 sm:p-6 lg:p-8 max-w-[1600px]">
        <header className="flex flex-wrap gap-3 justify-between items-center mb-6">
          <div>
            <h2 className="text-2xl sm:text-3xl font-bold">{tab}</h2>
            <p className="text-sm text-[#64748B] mt-1">
              {tab === "Overview"
                ? "Monitor your pharmacy platform"
                : tab === "Medical stores"
                  ? "Onboard and manage pharmacy accounts"
                  : tab === "Plans"
                    ? "Configure subscription pricing and trial periods"
                    : tab === "Payments"
                      ? "Track manually verified subscription payments"
                      : "Review administrative changes"}
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={load} aria-label="Refresh">
              <RefreshCw className="h-4 w-4" />
            </Button>
            <Button
              variant="outline"
              className="lg:hidden"
              onClick={logout}
              aria-label="Sign out"
            >
              <LogOut className="w-4 h-4" />
            </Button>
            {tab === "Overview" || tab === "Medical stores" ? (
              <Button
                onClick={() =>
                  plans.some((p) => p.active)
                    ? open({ type: "store" })
                    : (setTab("Plans"),
                      toast.info(
                        "Create an active plan before registering a store.",
                      ))
                }
              >
                <Plus className="w-4 h-4" />
                Register store
              </Button>
            ) : tab === "Plans" ? (
              <Button onClick={() => open({ type: "plan" })}>
                <Plus className="w-4 h-4" />
                Create plan
              </Button>
            ) : null}
          </div>
        </header>
        {error && (
          <Card className="p-4 mb-4 text-[#DC2626]">
            <p role="alert">{error}</p>
            <Button variant="outline" onClick={load} className="mt-3">
              Retry
            </Button>
          </Card>
        )}
        {!data && !error ? (
          <Empty>Loading platform…</Empty>
        ) : (
          data && (
            <>
              {tab === "Overview" && (
                <>
                  <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 mb-6">
                    <Kpi
                      name="Medical stores"
                      value={shops.length}
                      icon={Store}
                    />
                    <Kpi
                      name="Active accounts"
                      value={
                        shops.filter(
                          (s) => !["suspended", "expired"].includes(s.status),
                        ).length
                      }
                      icon={Users}
                    />
                    <Kpi
                      name="Active trials"
                      value={shops.filter((s) => s.status === "trial").length}
                      icon={Clock}
                    />
                    <Kpi
                      name="Payments recorded"
                      value={money(data.total)}
                      icon={CircleDollarSign}
                    />
                  </div>
                  <Card>
                    <div className="p-4 flex items-center justify-between">
                      <h3 className="font-bold">Medical stores</h3>
                      <Button
                        variant="ghost"
                        onClick={() => setTab("Medical stores")}
                      >
                        View all
                      </Button>
                    </div>
                    {shopTable(shops.slice(0, 8))}
                  </Card>
                </>
              )}
              {tab === "Medical stores" && (
                <Card>
                  <div className="p-4 flex flex-wrap items-center gap-3">
                    <div className="flex flex-1 items-center gap-2 min-w-[150px]">
                      <Search className="w-4 h-4 text-[#64748B]" />
                      <input
                        aria-label="Search stores"
                        className="counter-input w-full"
                        placeholder="Search name or store code"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                      />
                    </div>
                    <select
                      aria-label="Filter store status"
                      className="counter-input"
                      value={filter}
                      onChange={(e) => setFilter(e.target.value)}
                    >
                      <option value="all">All statuses</option>
                      {Object.entries(label).map(([v, l]) => (
                        <option value={v} key={v}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </div>
                  {shopTable(visible)}
                </Card>
              )}
              {tab === "Plans" && (
                <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {plans.map((p) => (
                    <Card className="p-5" key={p.id}>
                      <div className="flex items-center justify-between">
                        <h3 className="font-bold text-lg">{p.name}</h3>
                        <StatusBadge
                          label={p.active ? "Active" : "Inactive"}
                          tone={p.active ? "success" : "neutral"}
                        />
                      </div>
                      <div className="mt-4 text-3xl font-bold">
                        {money(p.price_paise)}
                        <span className="text-sm font-normal text-[#64748B]">
                          {" "}
                          / {p.period_days} days
                        </span>
                      </div>
                      <p className="py-4 text-sm text-[#64748B]">
                        {p.trial_days
                          ? p.trial_days + "-day trial"
                          : "No trial"}{" "}
                        · {shops.filter((s) => s.plan_id === p.id).length}{" "}
                        stores
                      </p>
                      <Button
                        variant="outline"
                        onClick={() => open({ type: "plan", plan: p })}
                      >
                        <Settings2 className="h-4 w-4" />
                        Edit plan
                      </Button>
                    </Card>
                  ))}
                  {!plans.length && (
                    <Card className="md:col-span-2 xl:col-span-3">
                      <Empty>
                        Create your first subscription plan to start onboarding
                        stores.
                      </Empty>
                    </Card>
                  )}
                </div>
              )}
              {tab === "Payments" && (
                <Card>
                  <div className="p-4 flex items-center justify-between">
                    <h3 className="font-bold">Latest recorded payments</h3>
                    <span className="font-bold text-[#0F766E]">
                      {money(data.total)}
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="counter-grid">
                      <thead>
                        <tr>
                          <th>Paid date</th>
                          <th>Store</th>
                          <th>Method</th>
                          <th>Reference</th>
                          <th>Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {paymentRows.map((p) => (
                          <tr key={p.id}>
                            <td>{date(p.paid_on)}</td>
                            <td>
                              {shops.find((s) => s.code === p.store_code)
                                ?.name || p.store_code}
                            </td>
                            <td>{p.method}</td>
                            <td>{p.reference}</td>
                            <td className="font-semibold">
                              {money(p.amount_paise)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {!paymentRows.length && (
                      <Empty>
                        No payments recorded. Record verified payments from a
                        store's actions.
                      </Empty>
                    )}
                  </div>
                  {data.morePayments && <Button disabled={busy} onClick={() => older("payments")}>Load older payments</Button>}
                </Card>
              )}
              {tab === "Activity" && (
                <Card>
                  <div className="overflow-x-auto">
                    <table className="counter-grid">
                      <thead>
                        <tr>
                          <th>Time</th>
                          <th>Action</th>
                          <th>Target</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.activity.map((a) => (
                          <tr key={a.id}>
                            <td>
                              {new Date(a.created_at).toLocaleString("en-IN", {
                                timeZone: "Asia/Kolkata",
                              })}
                            </td>
                            <td className="font-medium">
                              {a.action.replaceAll(".", " ")}
                            </td>
                            <td>{a.target}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {!data.activity.length && (
                      <Empty>No administrative activity yet.</Empty>
                    )}
                  </div>
                  {data.moreActivity && <Button disabled={busy} onClick={() => older("activity")}>Load older activity</Button>}
                </Card>
              )}
            </>
          )
        )}
        <ModalDialog
          open={!!dialog}
          onClose={() => {
            if (!busy) setDialog(null);
          }}
          title={dialogTitle}
        >
          <form onSubmit={save} className="space-y-4" key={dialogTitle}>
            {dialog?.type === "plan" && (
              <>
                <Input
                  label="Plan name"
                  name="name"
                  defaultValue={dialog.plan?.name}
                  required
                />
                <Input
                  label="Price (₹)"
                  name="price"
                  type="number"
                  min="0"
                  step="0.01"
                  defaultValue={
                    dialog.plan
                      ? Number(dialog.plan.price_paise) / 100
                      : undefined
                  }
                  required
                />
                <div className="grid grid-cols-2 gap-3">
                  <Input
                    label="Billing period (days)"
                    name="period"
                    type="number"
                    min="1"
                    max="3660"
                    defaultValue={dialog.plan?.period_days || 30}
                    required
                  />
                  <Input
                    label="Trial days"
                    name="trial"
                    type="number"
                    min="0"
                    max="365"
                    defaultValue={dialog.plan?.trial_days ?? 0}
                    required
                  />
                </div>
                <Select
                  label="Availability"
                  name="active"
                  defaultValue={dialog.plan?.active === false ? "no" : "yes"}
                >
                  <option value="yes">Active</option>
                  <option value="no">Inactive</option>
                </Select>
              </>
            )}
            {dialog?.type === "store" && (
              <>
                <Input label="Medical store name" name="name" required />
                <Input
                  label="Store code"
                  name="code"
                  pattern="[a-z0-9][a-z0-9\-]{2,31}"
                  placeholder="e.g. sunrise-medical"
                  required
                />
                <Input label="Owner name" name="owner" required />
                <Input label="Owner phone" name="phone" type="tel" required />
                <Input
                  label="Initial owner password"
                  name="password"
                  type="password"
                  minLength={12}
                  maxLength={128}
                  autoComplete="new-password"
                  required
                />
              </>
            )}
            {(dialog?.type === "store" || dialog?.type === "subscription") && (
              <>
                <Select
                  label="Subscription plan"
                  value={selectedPlan}
                  onChange={(e) => {
                    setSelectedPlan(e.target.value);
                    if (!plans.find((p) => p.id === e.target.value)?.trial_days)
                      setKind("paid");
                  }}
                  required
                >
                  <option value="">Select plan</option>
                  {plans
                    .filter((p) => p.active)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} — {money(p.price_paise)}
                      </option>
                    ))}
                </Select>
                <Select
                  label="Subscription type"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as "trial" | "paid")}
                >
                  <option
                    value="trial"
                    disabled={
                      !plans.find((p) => p.id === selectedPlan)?.trial_days
                    }
                  >
                    Trial
                  </option>
                  <option value="paid">Paid</option>
                </Select>
                {dialog.type === "subscription" ? (
                  <>
                    <p className="text-sm font-medium">{dialog.shop.name}</p>
                    <Input
                      label="Access through (India date)"
                      name="expires"
                      type="date"
                      min={today()}
                      defaultValue={dateField(dialog.shop.expires_at)}
                      required
                    />
                    <p className="text-xs text-[#64748B]">
                      Changing access revokes existing staff sessions.
                    </p>
                  </>
                ) : (
                  <p className="text-xs text-[#64748B]">
                    The initial access period follows the selected plan. Paid
                    access does not automatically collect payment.
                  </p>
                )}
              </>
            )}
            {dialog?.type === "payment" && (
              <>
                <p className="text-sm font-medium">{dialog.shop.name}</p>
                <Input
                  label="Received amount (₹)"
                  name="amount"
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                />
                <Select label="Payment method" name="method">
                  {["Cash", "UPI", "Bank transfer", "Card", "Other"].map(
                    (m) => (
                      <option key={m}>{m}</option>
                    ),
                  )}
                </Select>
                <Input
                  label="Transaction or receipt reference"
                  name="reference"
                  required
                />
                <Input
                  label="Payment date"
                  type="date"
                  name="paidOn"
                  defaultValue={today()}
                  max={today()}
                  required
                />
                <p className="text-xs text-[#64748B]">
                  Record only payments already received. This does not charge
                  the customer or extend the subscription.
                </p>
              </>
            )}
            {dialog?.type === "status" && (
              <p className="text-sm">
                {dialog.shop.active
                  ? "Suspend " +
                    dialog.shop.name +
                    "? Staff sessions will be revoked and access blocked. Existing data will be preserved."
                  : "Reactivate " +
                    dialog.shop.name +
                    "? The subscription must also be valid for staff to sign in."}
              </p>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setDialog(null)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={busy}
                variant={
                  dialog?.type === "status" && dialog.shop.active
                    ? "danger"
                    : "primary"
                }
              >
                {busy
                  ? "Saving…"
                  : dialog?.type === "status"
                    ? dialog.shop.active
                      ? "Suspend"
                      : "Reactivate"
                    : "Save"}
              </Button>
            </div>
          </form>
        </ModalDialog>
      </main>
    </div>
  );
}
