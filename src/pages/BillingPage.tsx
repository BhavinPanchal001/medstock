import { Picker } from '@/components/ui/Counter';
import { packs, loose, printSale, saleStatus } from '@/utils/counter';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Ban,
  CheckCircle2,
  Keyboard,
  MapPin,
  Minus,
  PauseCircle,
  Plus,
  Printer,
  ReceiptText,
  Search,
  ShoppingCart,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, Input, ModalDialog, SelectDropdown, StatusBadge } from '@/components/ui/Primitives';
import { showError } from '@/services/api';
import { VisualRackMap } from '@/components/rack/VisualRackMap';
import { useBillingDraft, type CartLine } from '@/store/useBillingDraft';
import { useDebounce } from '@/hooks/useDebounce';
import { getEligibleBatchOptions, getTotalPhysicalUnits } from '@/services/pharmacySelectors';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import type { Medicine, PaymentMethod, SaleInvoice, SaleItem, SaleUnitType } from '@/types/pharmacy';
import { cn, expiryLabel, formatDateTime, formatExpiryDate, formatPaise } from '@/utils/formatters';

function getMultiplier(med: Medicine, unitType: SaleUnitType): number {
  if (unitType === 'loose') return 1;
  if (unitType === 'strip') return med.unitsPerPack;
  return med.unitsPerPack * med.stripsPerBox;
}

function getUnitLabel(med: Medicine, unitType: SaleUnitType): string {
  if (unitType === 'loose') return med.baseUnitLabel;
  if (unitType === 'strip') return med.packUnitLabel;
  return 'Box';
}

function calcLine(line: CartLine) {
  const mult = getMultiplier(line.medicine, line.unitType);
  const baseUnitsNeeded = line.quantity * mult;
  const perBase = line.batch.saleRatePaisePerPack / line.medicine.unitsPerPack;
  const unitPricePaise = Math.round(perBase * mult);
  const discount = Number(line.discountPercentInput || 0);
  const gross = unitPricePaise * line.quantity;
  const lineTotalPaise = gross - Math.round((gross * Math.min(100, Math.max(0, discount))) / 100);
  const lineGstPaise = Math.round((lineTotalPaise * line.batch.gstPercent) / (100 + line.batch.gstPercent));
  const lineSubtotalPaise = lineTotalPaise - lineGstPaise;
  const perBaseCost = line.batch.purchaseRatePaisePerPack / line.medicine.unitsPerPack;
  const costPaise = Math.round(perBaseCost * baseUnitsNeeded);
  return {
    mult,
    baseUnitsNeeded,
    unitLabel: getUnitLabel(line.medicine, line.unitType),
    unitPricePaise,
    lineTotalPaise,
    lineGstPaise,
    lineSubtotalPaise,
    costPaise,
  };
}

export function BillingPage() {
  const snapshot = usePharmacyStore((s) => s.snapshot);
  const completeSale = usePharmacyStore((s) => s.completeSale);
  const upsertCustomer = usePharmacyStore((s) => s.upsertCustomer);
  const [params] = useSearchParams();
  const requestedMedicine = params.get('medicine');
  const requestedBatch = params.get('batch');
  const requestedSection = params.get('section');
  const passedMedicine = snapshot.medicines.find((med) => med.id === requestedMedicine);

  const searchRef = useRef<HTMLInputElement>(null);
  const [searchOverride, setSearchOverride] = useState<{ medicine: string | null; text: string } | null>(
    null,
  );
  const searchText =
    searchOverride?.medicine === requestedMedicine ? searchOverride.text : (passedMedicine?.brandName ?? '');
  const setSearchText = (text: string) => setSearchOverride({ medicine: requestedMedicine, text });
  const debouncedSearch = useDebounce(searchText, 120);

  const {
    cart,
    setCart,
    heldCarts,

    customerId,
    setCustomerId,
    paymentMethod,
    setPaymentMethod,
    discountRupees,
    setDiscountRupees,
  } = useBillingDraft();
  const [cash, setCash] = useState('');
  const walkIn = snapshot.customers.find((c) => c.isWalkIn);
  function options(m: Medicine) {
    const allow = loose(m);
    const choices = getEligibleBatchOptions(snapshot, m.id, now);
    return allow
      ? choices
      : choices
          .filter((o) => o.location.quantityBaseUnits >= m.unitsPerPack)
          .map((o) => ({
            ...o,
            location: {
              ...o.location,
              quantityBaseUnits: Math.floor(o.location.quantityBaseUnits / m.unitsPerPack) * m.unitsPerPack,
            },
          }));
  }
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [heldModalOpen, setHeldModalOpen] = useState(false);
  const [receiptInvoice, setReceiptInvoice] = useState<SaleInvoice | null>(null);
  const [pickDetails, setPickDetails] = useState<{ medicine: Medicine; sectionCode?: string } | null>(null);
  const [addCustomerOpen, setAddCustomerOpen] = useState(false);
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custAddress, setCustAddress] = useState('');
  const [now] = useState(() => new Date());

  const pickOptions = pickDetails ? options(pickDetails.medicine) : [];
  const selectedCustomer = snapshot.customers.find((c) => c.id === customerId) ?? walkIn;

  const filteredMedicines = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    if (!q) return snapshot.medicines;
    return snapshot.medicines.filter(
      (m) =>
        m.brandName.toLowerCase().includes(q) ||
        m.genericSalt.toLowerCase().includes(q) ||
        m.barcode.toLowerCase().includes(q),
    );
  }, [snapshot.medicines, debouncedSearch]);

  const addMedicineToCart = (med: Medicine, preference?: { batchId: string; sectionCode: string }) => {
    const opts = options(med);
    if (opts.length === 0) {
      if (!loose(med)) {
        toast.error('No whole packs available.');
        return;
      }
      toast.error(`${med.brandName} has no sellable (non-expired) stock.`);
      return;
    }
    const requested =
      preference ??
      (med.id === requestedMedicine && requestedBatch && requestedSection
        ? { batchId: requestedBatch, sectionCode: requestedSection }
        : undefined);
    const selected = requested
      ? opts.find(
          ({ batch, location }) =>
            batch.id === requested.batchId && location.sectionCode === requested.sectionCode,
        )
      : undefined;
    if (!requested && !snapshot.settings.autoFefoSelection) {
      setPickDetails({medicine:med});
      return;
    }
    if (requested && !selected) {
      toast.warning('That shelf is no longer available. Select a current location.');
      setPickDetails({ medicine: med });
      return;
    }
    setCart((prev) => {
      const fefo =
        selected ??
        opts.find(({ batch, location }) => {
          const line = prev.find(
            (entry) => entry.batch.id === batch.id && entry.sectionCode === location.sectionCode,
          );
          return (
            !line ||
            (line.quantity + 1) * getMultiplier(line.medicine, line.unitType) <= location.quantityBaseUnits
          );
        });
      if (!fefo) {
        toast.warning('All available shelf quantities for this item are already in the bill.');
        return prev;
      }
      const idx = prev.findIndex(
        (c) =>
          c.medicine.id === med.id &&
          c.batch.id === fefo.batch.id &&
          c.sectionCode === fefo.location.sectionCode,
      );
      if (idx >= 0) {
        const line = prev[idx];
        const mult = getMultiplier(line.medicine, line.unitType);
        if ((line.quantity + 1) * mult > fefo.location.quantityBaseUnits) {
          toast.warning(`Max available in ${fefo.location.sectionCode} (${fefo.batch.batchNumber}) reached.`);
          return prev;
        }
        return prev.map((item, i) =>
          i === idx
            ? { ...item, quantity: item.quantity + 1, availableBaseUnits: fefo.location.quantityBaseUnits }
            : item,
        );
      }
      const defaultUnit: SaleUnitType =
        fefo.location.quantityBaseUnits >= med.unitsPerPack ? 'strip' : 'loose';
      return [
        ...prev,
        {
          medicine: med,
          batch: fefo.batch,
          sectionCode: fefo.location.sectionCode,
          availableBaseUnits: fefo.location.quantityBaseUnits,
          unitType: defaultUnit,
          quantity: 1,
        },
      ];
    });
  };

  const cartTotals = useMemo(() => {
    let gross = 0;
    let gst = 0;
    for (const line of cart) {
      const c = calcLine(line);
      gross += c.lineTotalPaise;
      gst += c.lineGstPaise;
    }
    const discVal = Number.parseFloat(discountRupees) || 0;
    const discountPaise = Math.min(gross, Math.max(0, Math.round(discVal * 100)));
    return {
      gross,
      gst,
      discountPaise,
      netPayable: Math.max(0, gross - discountPaise),
    };
  }, [cart, discountRupees]);

  const change = Math.round(Number(cash) * 100) - cartTotals.netPayable;
  const problem = cart.some((l) => Number(l.discountPercentInput) < 0 || Number(l.discountPercentInput) > 100)
    ? 'Use a discount from 0 to 100%.'
    : cart.some((l) => l.unitType === 'loose' && !loose(l.medicine))
      ? 'Choose a whole pack or remove the loose item.'
      : paymentMethod === 'cash' && cash && change < 0
        ? 'Cash received is below the bill total.'
        : paymentMethod === 'credit' && selectedCustomer?.isWalkIn
          ? 'Select a named customer for credit.'
          : '';
  const handleCompleteSale = async (print = false) => {
    if (problem) {
      toast.error(problem);
      return;
    }
    if (isSubmitting || cart.length === 0 || !selectedCustomer) return;
    setIsSubmitting(true);
    try {
      const items: SaleItem[] = cart.map((l) => {
        const c = calcLine(l);
        return {
          medicineId: l.medicine.id,
          medicineName: l.medicine.brandName,
          batchId: l.batch.id,
          batchNumber: l.batch.batchNumber,
          sectionCode: l.sectionCode,
          unitType: l.unitType,
          unitLabel: c.unitLabel,
          quantity: l.quantity,
          baseUnitsDeducted: c.baseUnitsNeeded,
          unitPricePaise: c.unitPricePaise,
          discountPercent: Number(l.discountPercentInput || 0),
          gstPercent: l.batch.gstPercent,
          lineSubtotalPaise: c.lineSubtotalPaise,
          lineGstPaise: c.lineGstPaise,
          lineTotalPaise: c.lineTotalPaise,
          costPaise: c.costPaise,
        };
      });

      const inv = await completeSale({
        customer: selectedCustomer,
        paymentMethod,
        items,
        discountPaise: cartTotals.discountPaise,
      });

      setCart([]);
      setDiscountRupees('0');
      setMobileCartOpen(false);
      setReceiptInvoice(inv);
      setCash('');
      if (print) requestAnimationFrame(() => printSale(inv));
      toast.success(`Invoice ${inv.invoiceNumber} completed & stock updated.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to complete sale');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Keyboard shortcuts on desktop
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (receiptInvoice || addCustomerOpen || pickDetails || heldModalOpen) return;
      if (e.key === 'F2') {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === 'F4') {
        e.preventDefault();
        setCart((prev) => {
          if (prev.length === 0) return prev;
          const last = prev[prev.length - 1];
          const mult = getMultiplier(last.medicine, last.unitType);
          if ((last.quantity + 1) * mult > last.availableBaseUnits) return prev;
          return prev.map((it, idx) => (idx === prev.length - 1 ? { ...it, quantity: it.quantity + 1 } : it));
        });
      } else if (e.key === 'F8') {
        e.preventDefault();
        if (cart.length > 0) handleCompleteSale();
      } else if (e.key === 'F9') {
        e.preventDefault();
        if (receiptInvoice) setReceiptInvoice(receiptInvoice);
        else if (snapshot.sales[0]) setReceiptInvoice(snapshot.sales[0]);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });

  const renderCartPanel = () => (
    <Card className="flex flex-col h-full overflow-y-auto">
      {/* Customer + Hold */}
      <div className="p-3 border-b border-[#E2E8F0] flex items-center gap-2">
        <Picker
          label="Customer name or mobile"
          items={snapshot.customers.map((c) => ({ ...c, detail: c.phone }))}
          id={selectedCustomer?.id ?? ''}
          choose={setCustomerId}
        />
        {walkIn && (
          <button
            className="text-xs font-semibold text-teal-700"
            onClick={() => {
              setCustomerId(walkIn.id);
              if (paymentMethod === 'credit') setPaymentMethod('cash');
            }}
          >
            Walk-in
          </button>
        )}
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setCustName('');
            setCustPhone('');
            setCustAddress('');
            setAddCustomerOpen(true);
          }}
          title="Add New Customer"
          aria-label="Add New Customer"
        >
          <UserPlus className="w-4 h-4" />
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={cart.length === 0}
          onClick={async () => {
            if (!selectedCustomer) return;
            try {
              await usePharmacyStore.getState().hold({
                label: `${selectedCustomer.name} (${cart.length} items)`,
                customer:selectedCustomer,lines:cart,heldAt:new Date().toISOString(),paymentMethod,discountRupees
              });
            } catch(error){showError(error);return;}
            setCash('');
            setCart([]);
            setDiscountRupees('0');
            toast.info('Cart placed on hold.');
          }}
          title="Hold Cart"
        >
          <PauseCircle className="w-4 h-4" />
        </Button>
        {snapshot.sales[0] && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => setReceiptInvoice(snapshot.sales[0])}
            title="Last Receipt (F9)"
          >
            <ReceiptText className="w-4 h-4" />
          </Button>
        )}
      </div>

      {selectedCustomer && !selectedCustomer.isWalkIn && (
        <div className="px-3 py-1 text-xs text-slate-600">
          {selectedCustomer.phone} · Customer balance {formatPaise(selectedCustomer.creditBalancePaise, true)}
        </div>
      )}
      {/* Cart Lines */}
      <div className="flex-1 overflow-auto min-h-40">
        {cart.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center py-10 text-center text-[#64748B]">
            <ShoppingCart className="w-9 h-9 mb-2 opacity-60" />
            <p className="text-sm font-medium">Cart is empty. Tap + Add on any medicine.</p>
          </div>
        ) : (
          <table className="counter-grid bill-lines">
            <thead className="sticky top-0">
              <tr>
                {['Medicine / Batch', 'Unit / Qty', 'MRP / Rate', 'Disc. %', 'Amount', ''].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {cart.map((line, idx) => {
                const c = calcLine(line);
                const opts = options(line.medicine);

                return (
                  <tr key={line.batch.id + '-' + line.sectionCode}>
                    <td className="min-w-0 lg:max-w-52">
                      <strong className="block max-w-52 whitespace-normal">{line.medicine.brandName}</strong>
                      <button
                        className="block text-xs text-teal-700"
                        onClick={() =>
                          setPickDetails({ medicine: line.medicine, sectionCode: line.sectionCode })
                        }
                      >
                        {line.sectionCode} · {formatExpiryDate(line.batch.expiryDate, line.batch.expiryMonth)}{' '}
                        · Map
                      </button>
                      <small>{packs(line.medicine, line.availableBaseUnits)} available</small>
                      <SelectDropdown
                        aria-label={`Batch and shelf for ${line.medicine.brandName}`}
                        value={`${line.batch.id}|${line.sectionCode}`}
                        wrapperClassName="w-full max-w-full lg:max-w-52"
                        className="h-10 sm:h-8 px-2 text-sm sm:text-xs"
                        menuClassName="min-w-[260px]"
                        onChange={(val) => {
                          const [bId, sec] = val.split('|');
                          const chosen = opts.find(
                            (o) => o.batch.id === bId && o.location.sectionCode === sec,
                          );
                          if (!chosen) return;
                          setCart((prev) =>
                            prev.map((it, i) =>
                              i === idx
                                ? {
                                    ...it,
                                    batch: chosen.batch,
                                    sectionCode: chosen.location.sectionCode,
                                    availableBaseUnits: chosen.location.quantityBaseUnits,
                                    quantity: 1,
                                    unitType:
                                      chosen.location.quantityBaseUnits >= it.medicine.unitsPerPack
                                        ? it.unitType
                                        : 'loose',
                                  }
                                : it,
                            ),
                          );
                        }}
                        options={opts.map((o, i) => ({
                          value: `${o.batch.id}|${o.location.sectionCode}`,
                          disabled: cart.some(
                            (other, index) =>
                              index !== idx &&
                              other.batch.id === o.batch.id &&
                              other.sectionCode === o.location.sectionCode,
                          ),
                          label: `${o.batch.batchNumber} (${o.location.sectionCode}) • ${packs(line.medicine, o.location.quantityBaseUnits)} · ${formatExpiryDate(o.batch.expiryDate, o.batch.expiryMonth)} · MRP ${formatPaise(o.batch.mrpPaisePerPack, true)} · Sale ${formatPaise(o.batch.saleRatePaisePerPack, true)}${i === 0 ? ' · First expiry' : ''}`,
                        }))}
                      />
                    </td>
                    <td>
                      <div className="flex flex-col items-start gap-1">
                        <SelectDropdown
                          aria-label={`Sale unit for ${line.medicine.brandName}`}
                          value={line.unitType}
                          className="h-10 sm:h-8 px-2 text-sm sm:text-xs"
                          onChange={(val) => {
                            const nextUnit = val as SaleUnitType;
                            const mult = getMultiplier(line.medicine, nextUnit);
                            setCart((prev) =>
                              prev.map((it, i) =>
                                i === idx
                                  ? {
                                      ...it,
                                      unitType: nextUnit,
                                      quantity: it.quantity * mult > it.availableBaseUnits ? 1 : it.quantity,
                                    }
                                  : it,
                              ),
                            );
                          }}
                          options={[
                            ...(line.medicine.unitsPerPack > 1
                              ? [
                                  {
                                    value: 'strip',
                                    label: line.medicine.packUnitLabel,
                                    disabled: line.medicine.unitsPerPack > line.availableBaseUnits,
                                  },
                                ]
                              : []),
                            {
                              value: 'loose',
                              label: line.medicine.baseUnitLabel,
                              disabled: !loose(line.medicine),
                            },
                            ...(line.medicine.stripsPerBox > 1
                              ? [
                                  {
                                    value: 'pack',
                                    label: 'Box',
                                    disabled:
                                      line.medicine.unitsPerPack * line.medicine.stripsPerBox >
                                      line.availableBaseUnits,
                                  },
                                ]
                              : []),
                          ]}
                        />

                        <div className="inline-flex items-center bg-white border border-[#E2E8F0] rounded-lg h-10 sm:h-8 overflow-hidden">
                          <button
                            type="button"
                            aria-label={`Decrease quantity for ${line.medicine.brandName}`}
                            disabled={line.quantity <= 1}
                            onClick={() =>
                              setCart((prev) =>
                                prev.map((it, i) => (i === idx ? { ...it, quantity: it.quantity - 1 } : it)),
                              )
                            }
                            className="w-9 sm:w-7 h-full flex items-center justify-center hover:bg-[#F8FAFC] disabled:opacity-40 cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="text-sm sm:text-xs font-bold w-8 sm:w-6 text-center">
                            {line.quantity}
                          </span>
                          <button
                            type="button"
                            aria-label={`Increase quantity for ${line.medicine.brandName}`}
                            disabled={(line.quantity + 1) * c.mult > line.availableBaseUnits}
                            onClick={() =>
                              setCart((prev) =>
                                prev.map((it, i) => (i === idx ? { ...it, quantity: it.quantity + 1 } : it)),
                              )
                            }
                            className="w-9 sm:w-7 h-full flex items-center justify-center hover:bg-[#F8FAFC] disabled:opacity-40 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </td>
                    <td>
                      {' '}
                      <small>MRP / {line.medicine.packUnitLabel}</small>
                      {formatPaise(line.batch.mrpPaisePerPack, true)}
                      <small>Per {c.unitLabel}</small>
                      {formatPaise(c.unitPricePaise, true)}
                    </td>
                    <td>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step=".01"
                        aria-label={'Discount % for ' + line.medicine.brandName}
                        placeholder="0"
                        value={line.discountPercentInput ?? ''}
                        className="counter-input w-16"
                        onChange={(e) => {
                          const value = e.target.value;
                          setCart((prev) =>
                            prev.map((it, i) => (i === idx ? { ...it, discountPercentInput: value } : it)),
                          );
                        }}
                      />
                      <small>GST {line.batch.gstPercent}%</small>
                    </td>
                    <td className="font-bold">
                      {formatPaise(c.lineTotalPaise, true)}
                      {Number(line.discountPercentInput) > 0 && (
                        <small>
                          {formatPaise(Math.round(c.lineTotalPaise / line.quantity), true)}/{c.unitLabel}
                        </small>
                      )}
                    </td>
                    <td>
                      <button
                        aria-label={'Remove ' + line.medicine.brandName}
                        className="p-1 text-red-600"
                        onClick={() => setCart((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {/* Payment Summary */}
      <div className="p-3.5 bg-[#F8FAFC] border-t border-[#E2E8F0] space-y-3 shrink-0">
        <div className="flex items-center justify-between text-xs text-[#64748B]">
          <span>GST Included (approx.)</span>
          <span>{formatPaise(cartTotals.gst, true)}</span>
        </div>
        <div className="flex items-center justify-between text-xs">
          <span className="text-[#64748B]">Bill Discount (₹)</span>
          <input
            type="number"
            min={0}
            value={discountRupees}
            onChange={(e) => setDiscountRupees(e.target.value)}
            className="w-24 h-10 sm:h-8 px-2 rounded-lg border border-[#E2E8F0] bg-white text-right text-sm sm:text-xs font-semibold"
          />
        </div>
        <div className="grid grid-cols-4 gap-1.5">
          {(['upi', 'cash', 'card', 'credit'] as PaymentMethod[]).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                if (m !== paymentMethod) setCash('');
                setPaymentMethod(m);
              }}
              className={cn(
                'h-10 sm:h-8 rounded-lg border text-xs font-bold uppercase cursor-pointer transition-colors',
                paymentMethod === m
                  ? 'bg-[#CCFBF1] border-[#0F766E] text-[#0F766E]'
                  : 'bg-white border-[#E2E8F0] text-[#64748B]',
              )}
            >
              {m}
            </button>
          ))}
        </div>

        {paymentMethod === 'cash' && (
          <label className="flex flex-wrap items-center justify-between gap-2 text-xs">
            Cash received (₹)
            <input
              type="number"
              min="0"
              step=".01"
              className="counter-input w-28"
              placeholder="Exact cash"
              value={cash}
              onChange={(e) => setCash(e.target.value)}
            />
            Change {formatPaise(cash ? Math.max(0, change) : 0, true)}
          </label>
        )}
        {problem && (
          <p role="alert" className="text-xs text-red-700">
            {problem}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div>
            <div className="text-[11px] text-[#64748B]">Net Payable</div>
            <div className="text-xl font-bold text-[#0F766E]">{formatPaise(cartTotals.netPayable, true)}</div>
          </div>
          <Button
            size="sm"
            className="flex-1 whitespace-nowrap"
            disabled={!cart.length || isSubmitting || !!problem}
            onClick={() => handleCompleteSale()}
          >
            <CheckCircle2 className="w-4 h-4" />
            {isSubmitting ? 'Saving...' : 'Save bill'}
          </Button>
          <Button
            variant="outline"
            disabled={!cart.length || isSubmitting || !!problem}
            onClick={() => handleCompleteSale(true)}
          >
            <Printer className="size-4" />
            Save &amp; print
          </Button>
        </div>
      </div>
    </Card>
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pb-24 lg:pb-0 lg:h-[calc(100vh-7.5rem)]">
      {/* Left: Search & Catalog */}
      <div className="lg:col-span-4 min-w-0 flex flex-col gap-3 min-h-0">
        <Card className="p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">New sale</h2>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-sm font-semibold text-teal-700">
              <Link className="hover:underline" to="/sales">
                Sales history
              </Link>
              <Link className="hover:underline" to="/sales/returns">
                Sales Returns
              </Link>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                ref={searchRef}
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searchText.trim()) {
                    const exactBarcode = snapshot.medicines.find((m) => m.barcode === searchText.trim());
                    if (exactBarcode) {
                      addMedicineToCart(exactBarcode);
                      setSearchText('');
                    } else if (filteredMedicines.length === 1) {
                      addMedicineToCart(filteredMedicines[0]);
                      setSearchText('');
                    }
                  }
                }}
                placeholder="Search brand, salt, or scan barcode + Enter (F2)..."
                className="w-full h-11 sm:h-10 pl-9 pr-10 rounded-lg border border-[#E2E8F0] bg-white text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#0F766E]/30 focus:border-[#0F766E]"
              />
              {searchText && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setSearchText('')}
                  className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center text-[#64748B] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            {heldCarts.length > 0 && (
              <Button variant="outline" size="sm" onClick={() => setHeldModalOpen(true)}>
                <PauseCircle className="w-4 h-4" /> Held ({heldCarts.length})
              </Button>
            )}
          </div>
          <div className="hidden lg:flex items-center gap-1.5 text-[11px] text-[#64748B]">
            <Keyboard className="w-3.5 h-3.5" />
            <span>Shortcuts: F2 Search • F4 +1 Qty • F8 Save bill • F9 Last Receipt</span>
          </div>
        </Card>

        <div className="flex-1 overflow-y-auto space-y-2 pr-0.5">
          {filteredMedicines.map((med) => {
            const opts = options(med);
            const totalAvail = opts.reduce((s, o) => s + o.location.quantityBaseUnits, 0);
            const fefo = opts[0];
            const packShort =
              !loose(med) && !totalAvail && getEligibleBatchOptions(snapshot, med.id, now).length > 0;
            const hasExpiredOnly = totalAvail === 0 && getTotalPhysicalUnits(snapshot, med.id) > 0;

            return (
              <Card
                key={med.id}
                onClick={totalAvail > 0 ? () => addMedicineToCart(med) : undefined}
                className="p-3 flex flex-col justify-between gap-2"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-[#172B36] truncate">{med.brandName}</span>
                    {fefo && (
                      <StatusBadge label={fefo.location.sectionCode} icon={MapPin} tone="info" compact />
                    )}
                  </div>
                  <div className="text-xs text-[#64748B] truncate">
                    {med.genericSalt} • {med.unitsPerPack} {med.baseUnitLabel}s/{med.packUnitLabel}
                  </div>
                  {fefo ? (
                    <div className="text-xs text-[#172B36]">
                      First expiry: {fefo.batch.batchNumber} • Exp{' '}
                      {formatExpiryDate(fefo.batch.expiryDate, fefo.batch.expiryMonth)} (
                      {expiryLabel(fefo.batch.expiryDate, now)}) •{' '}
                      <strong>{formatPaise(fefo.batch.saleRatePaisePerPack)}</strong>/{med.packUnitLabel}
                    </div>
                  ) : (
                    <div className="text-xs font-semibold text-[#DC2626] flex items-center gap-1">
                      <Ban className="w-3.5 h-3.5" />
                      {packShort
                        ? 'No full packs available'
                        : hasExpiredOnly
                          ? 'Blocked: Expired / Quarantined stock only'
                          : 'Out of Stock'}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <StatusBadge
                    label={packs(med, totalAvail)}
                    tone={totalAvail > med.minStockUnits ? 'success' : totalAvail > 0 ? 'warning' : 'danger'}
                    compact
                  />
                  <Button
                    size="sm"
                    aria-label={`Add ${med.brandName}`}
                    disabled={totalAvail === 0}
                    onClick={(e) => {
                      e.stopPropagation();
                      addMedicineToCart(med);
                    }}
                  >
                    <Plus className="w-3.5 h-3.5" /> Add
                  </Button>
                  {opts.length > 0 && (
                    <button
                      type="button"
                      aria-label={`Pick a shelf for ${med.brandName}`}
                      className="cursor-pointer text-xs font-semibold text-teal-700 hover:underline"
                      onClick={(event) => {
                        event.stopPropagation();
                        setPickDetails({ medicine: med, sectionCode: fefo.location.sectionCode });
                      }}
                    >
                      Pick a shelf
                    </button>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      </div>

      {/* Right: Desktop Cart */}
      <div className="hidden lg:block lg:col-span-8 min-w-0 min-h-0">{renderCartPanel()}</div>

      {/* Mobile Sticky Bottom Cart Bar */}
      <div className="lg:hidden fixed bottom-16 md:bottom-0 inset-x-0 z-30 bg-white border-t border-[#E2E8F0] px-4 py-2.5 pb-safe flex items-center justify-between gap-3 shadow-[0_-4px_12px_rgba(15,23,42,0.06)] no-print">
        <div className="min-w-0">
          <div className="text-[11px] text-[#64748B]">
            {cart.length} item{cart.length === 1 ? '' : 's'} in bill
          </div>
          <div className="text-lg font-bold text-[#0F766E] truncate">
            {formatPaise(cartTotals.netPayable, true)}
          </div>
        </div>
        <Button onClick={() => setMobileCartOpen(true)} className="shrink-0">
          <ShoppingCart className="w-4 h-4" /> Review & Pay
        </Button>
      </div>

      {/* Mobile Cart Sheet */}
      {mobileCartOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 bg-slate-900/50 flex items-end"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileCartOpen(false);
          }}
        >
          <div className="bg-[#F5F7FA] w-full h-[92dvh] rounded-t-2xl flex flex-col overflow-hidden pb-safe">
            <div className="bg-white px-4 py-3 border-b border-[#E2E8F0] flex items-center justify-between shrink-0">
              <span className="text-base font-bold">Current Bill ({cart.length})</span>
              <button
                type="button"
                aria-label="Close bill drawer"
                onClick={() => setMobileCartOpen(false)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-[#64748B]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 p-3 min-h-0">{renderCartPanel()}</div>
          </div>
        </div>
      )}

      {/* Held Carts Modal */}
      <ModalDialog
        open={heldModalOpen}
        onClose={() => setHeldModalOpen(false)}
        title="Held Bills"
        maxWidth="max-w-md"
      >
        <div className="space-y-2.5">
          {heldCarts.map((h, i) => (
            <div
              key={i}
              className="p-3 rounded-xl border border-[#E2E8F0] flex items-center justify-between gap-2"
            >
              <div>
                <div className="text-sm font-bold">{h.label}</div>
                <div className="text-xs text-[#64748B]">{formatDateTime(h.heldAt)}</div>
              </div>
              <Button
                size="sm"
                onClick={async () => {
                  try {await usePharmacyStore.getState().resume(h.id);}
                  catch(error){showError(error);return;}
                  setCash('');
                  setCart(h.lines);
                  setCustomerId(h.customer.id);
                  setPaymentMethod(h.paymentMethod ?? 'upi');
                  setDiscountRupees(h.discountRupees ?? '0');
                  setHeldModalOpen(false);
                }}
              >
                Resume
              </Button>
            </div>
          ))}
        </div>
      </ModalDialog>

      <ModalDialog
        open={Boolean(pickDetails)}
        onClose={() => setPickDetails(null)}
        title={pickDetails ? `Shelf pick · ${pickDetails.medicine.brandName}` : 'Shelf pick'}
        maxWidth="max-w-2xl"
      >
        {pickDetails && (
          <div className="space-y-4">
            <VisualRackMap
              racks={snapshot.racks.filter((rack) =>
                pickOptions.some(({ location }) => location.sectionCode.startsWith(`${rack.code}-`)),
              )}
              locations={snapshot.locations.filter(
                (location) => location.medicineId === pickDetails.medicine.id,
              )}
              highlightedSections={new Set(pickOptions.map(({ location }) => location.sectionCode))}
              selectedSectionCode={pickDetails.sectionCode ?? null}
              onSelectSection={(sectionCode) => setPickDetails({ ...pickDetails, sectionCode })}
            />
            {pickOptions.map(({ batch, location }) => (
              <div
                key={location.id}
                className={cn(
                  'flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-3',
                  pickDetails.sectionCode === location.sectionCode && 'bg-teal-50',
                )}
              >
                <div>
                  <strong>
                    {location.sectionCode} · Batch {batch.batchNumber}
                  </strong>
                  <p className="text-sm text-slate-600">
                    {packs(pickDetails.medicine, location.quantityBaseUnits)} · MRP{' '}
                    {formatPaise(batch.mrpPaisePerPack, true)} · Sale{' '}
                    {formatPaise(batch.saleRatePaisePerPack, true)} / {pickDetails.medicine.packUnitLabel}{' '}
                    {pickOptions[0].location.id === location.id ? '· First expiry' : ''} · Expires{' '}
                    {formatExpiryDate(batch.expiryDate, batch.expiryMonth)}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    addMedicineToCart(pickDetails.medicine, {
                      batchId: batch.id,
                      sectionCode: location.sectionCode,
                    });
                    setPickDetails(null);
                  }}
                >
                  Add from {location.sectionCode}
                </Button>
              </div>
            ))}
          </div>
        )}
      </ModalDialog>

      <ModalDialog
        open={addCustomerOpen}
        onClose={() => setAddCustomerOpen(false)}
        title="Add New Customer"
        maxWidth="max-w-sm"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!custName.trim()) {
              toast.error('Customer name is required.');
              return;
            }
            const id = `cust_${Date.now()}`;
            const saved=await upsertCustomer({
              id,
              storeId: snapshot.storeProfile.storeId,
              name: custName.trim(),
              phone: custPhone.trim() || '—',
              address: custAddress.trim(),
              creditBalancePaise: 0,
              totalPurchasesPaise: 0,
              isWalkIn: false,
            }).catch(showError);
            if(!saved) return;
            setCustomerId(saved.id);
            setAddCustomerOpen(false);
            toast.success(`Added ${custName.trim()} and selected for this bill.`);
          }}
          className="space-y-3"
        >
          <Input
            label="Customer Name *"
            value={custName}
            onChange={(e) => setCustName(e.target.value)}
            placeholder="e.g. Suresh Nair"
            autoFocus
          />
          <Input
            label="Phone"
            value={custPhone}
            onChange={(e) => setCustPhone(e.target.value)}
            placeholder="+91 98..."
          />
          <Input
            label="Address"
            value={custAddress}
            onChange={(e) => setCustAddress(e.target.value)}
            placeholder="Area / Street"
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setAddCustomerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Save & Select</Button>
          </div>
        </form>
      </ModalDialog>

      {/* Invoice Receipt Preview Modal */}
      <ModalDialog
        open={Boolean(receiptInvoice)}
        onClose={() => setReceiptInvoice(null)}
        title="Tax Invoice Preview"
        maxWidth="max-w-md"
      >
        {receiptInvoice && (
          <div className="space-y-4">
            <div className="p-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] space-y-2 text-sm">
              <div className="font-bold text-base">{snapshot.storeProfile.name}</div>
              <div className="text-xs text-[#64748B]">
                {snapshot.storeProfile.address}
                <br />
                GSTIN: {snapshot.storeProfile.gstin} • DL: {snapshot.storeProfile.drugLicenceNo}
              </div>
              <div className="border-t border-[#E2E8F0] pt-2 text-xs space-y-0.5">
                <div>
                  <strong>Invoice:</strong> {receiptInvoice.invoiceNumber}
                </div>
                <div>
                  <strong>Date:</strong> {formatDateTime(receiptInvoice.createdAt)}
                </div>
                <div>
                  <strong>Customer:</strong> {receiptInvoice.customerName} (
                  {receiptInvoice.paymentMethod.toUpperCase()})
                </div>
              </div>
              <div className="border-t border-[#E2E8F0] pt-2 space-y-1.5">
                {receiptInvoice.items.map((it, idx) => (
                  <div key={idx} className="flex justify-between gap-2 text-xs">
                    <div>
                      <div className="font-semibold">
                        {it.medicineName} ({it.batchNumber})
                      </div>
                      <div className="text-[#64748B]">
                        {it.quantity} {it.unitLabel}{' '}
                        {it.discountPercent > 0 && ' · Discount ' + it.discountPercent + '%'} • Rack{' '}
                        {it.sectionCode}
                      </div>
                    </div>
                    <div className="font-bold shrink-0">{formatPaise(it.lineTotalPaise, true)}</div>
                  </div>
                ))}
              </div>
              <div className="border-t border-[#E2E8F0] pt-2 space-y-1 text-xs">
                {snapshot.settings.printGstBreakup && <div className="flex justify-between text-[#64748B]">
                  <span>GST Included</span>
                  <span>{formatPaise(receiptInvoice.gstPaise, true)}</span>
                </div>}
                {receiptInvoice.discountPaise > 0 && (
                  <div className="flex justify-between text-[#64748B]">
                    <span>Discount</span>
                    <span>-{formatPaise(receiptInvoice.discountPaise, true)}</span>
                  </div>
                )}
                <div className="flex justify-between text-base font-bold text-[#0F766E] pt-1">
                  <span>{saleStatus(receiptInvoice)}</span>
                  <span>{formatPaise(receiptInvoice.totalPaise, true)}</span>
                </div>
              </div>
            </div>
            <p className="text-[11px] font-semibold text-[#D97706]">
              Browser print preview only. No physical thermal printer or payment
              gateway connected.
            </p>
            <div className="flex justify-end gap-2 no-print">
              <Link
                className="self-center text-sm font-semibold text-teal-700 hover:underline"
                to={`/inventory?view=movements&invoice=${encodeURIComponent(receiptInvoice.id)}`}
              >
                View stock movements
              </Link>
              <Button variant="outline" onClick={() => setReceiptInvoice(null)}>
                Close
              </Button>
              <Button onClick={() => printSale(receiptInvoice)}>
                <Printer className="w-4 h-4" /> Print Invoice
              </Button>
            </div>
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
