import { useEffect, useRef, useState } from "react";
import { format } from "date-fns";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { deliveriesApi, type Delivery, type DeliveryPaymentInfo, type TimeSlot } from "@/lib/api/deliveries";
import { paymentAccountsApi, fitsMethod, type PaymentAccount } from "@/lib/api/paymentAccounts";
import apiClient from "@/lib/apiClient";
import { useAuth } from "@/contexts/AuthContext";
import { formatINR } from "@/lib/format";
import { TIME_SLOTS, dateOnly, isPhone, localToday, slotLabel } from "./deliveryMeta";

/** Spreads a payment over the open invoices, oldest listed first. */
const allocate = (invoices: { _id: string; balance: number }[], amount: number) => {
  let left = amount;
  return invoices.flatMap((i) => { const take = Math.min(left, i.balance); left = Math.round((left - take) * 100) / 100; return take > 0 ? [{ invoiceId: i._id, amount: take }] : []; });
};

export type StatusMode = "dispatch" | "deliver" | "fail" | "reschedule";

const FAIL_REASONS = ["Customer not available", "Address not found", "Premises closed", "Customer refused", "Vehicle problem"];

const TITLE: Record<StatusMode, string> = { dispatch: "Dispatch", deliver: "Mark delivered", fail: "Mark failed", reschedule: "Reschedule" };
const tomorrow = () => format(new Date(Date.now() + 864e5), "yyyy-MM-dd");
const nowLocal = () => format(new Date(), "yyyy-MM-dd'T'HH:mm");

/**
 * The status steps of a delivery, each with what it needs: the driver to
 * dispatch, who received it, why it failed (and optionally a new date), or a
 * new date to try again.
 */
export function DeliveryStatusDialog({
  delivery: deliveryProp,
  mode: modeProp,
  onClose,
  onDone
}: {
  delivery: Delivery | null;
  mode: StatusMode | null;
  onClose: () => void;
  onDone: (d: Delivery) => void;
}) {
  const { toast } = useToast();
  const { hasPermission } = useAuth();
  const canRelease = hasPermission("Delivery: Release Unpaid");
  const canCollect = hasPermission("Payments: Record Payment");
  // Keep showing the last delivery while the dialog animates closed.
  const last = useRef<{ delivery: Delivery; mode: StatusMode } | null>(null);
  if (deliveryProp && modeProp) last.current = { delivery: deliveryProp, mode: modeProp };
  const open = !!(deliveryProp && modeProp);
  const delivery = last.current?.delivery || null;
  const mode = last.current?.mode || null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [driver, setDriver] = useState({ name: "", phone: "", vehicleNumber: "" });
  const [receivedBy, setReceivedBy] = useState("");
  const [deliveredAt, setDeliveredAt] = useState(nowLocal);
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const [reschedule, setReschedule] = useState(true);
  const [newDate, setNewDate] = useState(tomorrow);
  const [slot, setSlot] = useState<TimeSlot>("Flexible");
  // Delivering: what the order owes, what is left on each line, how the money is handled.
  const [info, setInfo] = useState<DeliveryPaymentInfo | null>(null);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [qty, setQty] = useState<Record<number, string>>({});
  const [accounts, setAccounts] = useState<PaymentAccount[]>([]);
  const [payMode, setPayMode] = useState<"none" | "collect" | "release">("none");
  const [collectAmount, setCollectAmount] = useState("");
  const [collectMethod, setCollectMethod] = useState("cash");
  const [accountId, setAccountId] = useState("");
  const [releaseReason, setReleaseReason] = useState("");
  // One idempotency key per collection attempt: a retry can never take the money twice.
  const payKey = useRef<string>("");

  useEffect(() => {
    if (!open || !delivery || !mode) return;
    setError(null);
    setDriver({ name: delivery.driverInfo?.name || "", phone: delivery.driverInfo?.phone || "", vehicleNumber: delivery.driverInfo?.vehicleNumber || "" });
    setReceivedBy(delivery.contactInfo?.name || "");
    setDeliveredAt(nowLocal());
    setNote("");
    setReason("");
    setReschedule(true);
    setNewDate(tomorrow());
    setSlot(delivery.deliveryTimeSlot || "Flexible");
    setInfo(null); setInfoError(null); setQty({}); setPayMode("none"); setReleaseReason(""); setCollectMethod("cash");
    payKey.current = `dispatch-${delivery._id}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    if (mode === "deliver") {
      const jobId = typeof delivery.jobId === "string" ? delivery.jobId : delivery.jobId?._id;
      if (jobId) {
        deliveriesApi.paymentInfo(jobId).then((i) => {
          setInfo(i);
          setCollectAmount(i.outstanding > 0 ? String(i.outstanding) : "");
          // Default: everything left on each line.
          setQty(Object.fromEntries(i.lines.map((l) => [l.key, String(l.remaining)])));
        }).catch((e) => setInfoError(e instanceof Error ? e.message : "Could not read the balance"));
      }
      paymentAccountsApi.list(true).then(setAccounts).catch(() => setAccounts([]));
    }
  }, [open, delivery, mode]);
  const fitting = accounts.filter((a) => fitsMethod(a.kind, collectMethod));
  useEffect(() => { setAccountId((cur) => (fitting.some((a) => a._id === cur) ? cur : fitting[0]?._id || "")); }, [collectMethod, accounts]); // eslint-disable-line react-hooks/exhaustive-deps
  const owed = info?.outstanding || 0;

  if (!delivery || !mode) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const today = localToday();
    if (mode === "dispatch") {
      if (!driver.name.trim()) return setError("Enter the driver's name");
      if (driver.phone.trim() && !isPhone(driver.phone)) return setError("Enter a valid phone number for the driver");
    }
    if (mode === "deliver") {
      if (!receivedBy.trim()) return setError("Enter who received it");
      if (!deliveredAt) return setError("Enter when it was delivered");
      if (new Date(deliveredAt).getTime() > Date.now() + 60e3) return setError("The delivery time can't be in the future");
      if (!info) return setError(infoError || "Still reading what the order owes. Try again in a moment.");
      for (const l of info.lines) {
        const n = Number(qty[l.key] || 0);
        if (n < 0 || n > l.remaining + 1e-9) return setError(`${l.description}: deliver between 0 and ${l.remaining}`);
      }
      if (!info.lines.some((l) => Number(qty[l.key] || 0) > 0)) return setError("Enter a quantity delivered for at least one line");
      if (owed > 0.005 && payMode === "none") return setError(`${formatINR(owed)} is still owed. Collect the payment now${canRelease ? ", or release the delivery with a reason" : ""}.`);
      if (payMode === "release" && releaseReason.trim().length < 5) return setError("Give a reason (at least 5 characters) for releasing an unpaid delivery");
      if (payMode === "collect") {
        const amt = Number(collectAmount);
        if (!(amt > 0) || amt > owed + 0.005) return setError(`Enter an amount up to ${formatINR(owed)}`);
        if (accounts.length > 0 && !accountId) return setError("Choose the account the money was received into");
      }
    }
    if (mode === "fail" && !reason.trim()) return setError("Say why it failed");
    if ((mode === "reschedule" || (mode === "fail" && reschedule)) && (!newDate || newDate < today)) return setError("Choose a new date from today on");

    setBusy(true);
    try {
      let saved: Delivery;
      if (mode === "dispatch") {
        saved = await deliveriesApi.setStatus(delivery._id, {
          status: "in_transit",
          driverInfo: { name: driver.name.trim(), phone: driver.phone.trim() || undefined, vehicleNumber: driver.vehicleNumber.trim() || undefined },
          note: note.trim() || undefined
        });
        toast({ title: `${delivery.deliveryId} dispatched`, description: `With ${driver.name.trim()}` });
      } else if (mode === "deliver") {
        // Collect first (idempotent), then confirm the delivery.
        if (payMode === "collect") {
          await apiClient.createPayment({
            customerId: info!.customerId, amount: Number(collectAmount), paymentMethod: collectMethod, status: "completed",
            paymentAccountId: accountId || undefined, idempotencyKey: payKey.current,
            ...(info!.invoiced ? { allocations: allocate(info!.invoices, Number(collectAmount)) } : { salesOrderId: info!.salesOrderId || undefined }),
            notes: `Collected on delivery ${delivery.deliveryId}`
          });
        }
        saved = await deliveriesApi.setStatus(delivery._id, {
          status: "delivered", receivedBy: receivedBy.trim(), deliveredAt: new Date(deliveredAt).toISOString(), note: note.trim() || undefined,
          deliveredItems: info!.lines.map((l) => ({ key: l.key, quantity: Number(qty[l.key] || 0) })).filter((l) => l.quantity > 0),
          ...(payMode === "release" ? { releaseUnpaid: { reason: releaseReason.trim() } } : {})
        });
        toast({ title: `${delivery.deliveryId} delivered`, description: `Received by ${receivedBy.trim()}` });
      } else if (mode === "fail") {
        saved = await deliveriesApi.setStatus(delivery._id, { status: "failed", reason: reason.trim() });
        if (reschedule) {
          saved = await deliveriesApi.setStatus(delivery._id, { status: "scheduled", deliveryDate: newDate, deliveryTimeSlot: slot, today });
          toast({ title: `${delivery.deliveryId} rescheduled`, description: `Failed: ${reason.trim()}. Next try ${fmtDate(dateOnly(newDate))}.` });
        } else {
          toast({ title: `${delivery.deliveryId} marked failed`, description: reason.trim() });
        }
      } else {
        saved = await deliveriesApi.setStatus(delivery._id, { status: "scheduled", deliveryDate: newDate, deliveryTimeSlot: slot, note: note.trim() || undefined, today });
        toast({ title: `${delivery.deliveryId} rescheduled`, description: `${fmtDate(dateOnly(newDate))}, ${slotLabel(slot).toLowerCase()}` });
      }
      onDone(saved);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      // A failed delivery that couldn't be rescheduled is still recorded as failed.
      if (mode === "fail") deliveriesApi.get(delivery._id).then(onDone).catch(() => undefined);
    } finally {
      setBusy(false);
    }
  };

  const showDate = mode === "reschedule" || (mode === "fail" && reschedule);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn("max-w-md", mode === "deliver" && "max-w-xl max-h-[90vh] overflow-y-auto")}>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{TITLE[mode]}</DialogTitle>
            <DialogDescription>
              {delivery.deliveryId} · {delivery.customerName} · {fmtDate(dateOnly(delivery.deliveryDate))}
            </DialogDescription>
          </DialogHeader>

          {mode === "dispatch" && (
            <div className="grid gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="st-driver">Driver</Label>
                <Input id="st-driver" value={driver.name} onChange={(e) => setDriver({ ...driver, name: e.target.value })} autoFocus autoComplete="off" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="st-driver-phone">Phone</Label>
                  <Input id="st-driver-phone" type="tel" inputMode="tel" value={driver.phone} onChange={(e) => setDriver({ ...driver, phone: e.target.value })} placeholder="Optional" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="st-vehicle">Vehicle no.</Label>
                  <Input id="st-vehicle" value={driver.vehicleNumber} onChange={(e) => setDriver({ ...driver, vehicleNumber: e.target.value.toUpperCase() })} placeholder="Optional" />
                </div>
              </div>
            </div>
          )}

          {mode === "deliver" && (
            <div className="grid gap-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="st-received">Received by</Label>
                  <Input id="st-received" value={receivedBy} onChange={(e) => setReceivedBy(e.target.value)} autoFocus autoComplete="off" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="st-at">Delivered at</Label>
                  <Input id="st-at" type="datetime-local" value={deliveredAt} max={nowLocal()} onChange={(e) => setDeliveredAt(e.target.value)} />
                </div>
              </div>
            </div>
          )}

          {mode === "deliver" && (
            <div className="grid gap-3" data-testid="deliver-lines">
              {infoError && <p className="rounded-md bg-destructive-soft px-3 py-2 text-sm text-destructive-strong" role="alert">{infoError}</p>}
              {!info && !infoError && <p className="text-sm text-muted-foreground">Reading the order…</p>}
              {info && (
                <>
                  <div className="rounded-md border">
                    <div className="grid grid-cols-[1fr_auto_auto_auto_5.5rem] gap-2 border-b bg-muted/40 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"><span>Line</span><span>Ordered</span><span>Sent</span><span>Left</span><span>Deliver now</span></div>
                    {info.lines.map((l) => (
                      <div key={l.key} className="grid grid-cols-[1fr_auto_auto_auto_5.5rem] items-center gap-2 px-3 py-1.5 text-sm">
                        <span className="min-w-0 truncate">{l.description}</span><span className="num">{l.ordered}</span><span className="num">{l.delivered}</span><span className="num">{l.remaining}</span>
                        <Input aria-label={`Deliver now: ${l.description}`} type="number" min={0} max={l.remaining} step="any" value={qty[l.key] ?? ""} onChange={(e) => setQty({ ...qty, [l.key]: e.target.value })} className="h-8" disabled={l.remaining <= 0} />
                      </div>
                    ))}
                  </div>
                  <div className="rounded-md border px-3 py-2 text-sm" data-testid="deliver-balance">
                    <div className="flex justify-between"><span>Order total</span><span className="num">{formatINR(info.total)}</span></div>
                    <div className="flex justify-between"><span>Paid</span><span className="num">{formatINR(info.paid)}</span></div>
                    <div className="flex justify-between font-medium"><span>Still owed</span><span className="num">{formatINR(owed)}</span></div>
                    {!info.invoiced && <p className="mt-1 text-xs text-warning-strong">This job has no issued invoice yet.</p>}
                  </div>
                  {owed > 0.005 && (
                    <div className="grid gap-2 rounded-md border border-warning/50 bg-warning-soft/40 p-3" role="group" aria-label="Unpaid delivery">
                      <p className="text-sm font-medium text-warning-strong">{formatINR(owed)} is unpaid. Delivery is blocked until it is paid or released.</p>
                      <div className="flex flex-wrap gap-2">
                        {canCollect && <Button type="button" size="sm" variant={payMode === "collect" ? "default" : "outline"} onClick={() => setPayMode("collect")}>Collect payment now</Button>}
                        {canRelease && <Button type="button" size="sm" variant={payMode === "release" ? "default" : "outline"} onClick={() => setPayMode("release")}>Release unpaid</Button>}
                        {!canCollect && !canRelease && <span className="text-xs text-muted-foreground">Ask someone who can record payments, or release unpaid deliveries.</span>}
                      </div>
                      {payMode === "collect" && (
                        <div className="grid grid-cols-3 gap-2">
                          <div className="space-y-1"><Label htmlFor="st-pay-amt">Amount ₹</Label><Input id="st-pay-amt" type="number" min="0.01" step="0.01" max={owed} value={collectAmount} onChange={(e) => setCollectAmount(e.target.value)} /></div>
                          <div className="space-y-1"><Label>Method</Label>
                            <Select value={collectMethod} onValueChange={setCollectMethod}><SelectTrigger aria-label="Payment method"><SelectValue /></SelectTrigger>
                              <SelectContent>{[["cash", "Cash"], ["upi", "UPI"], ["bank_transfer", "Bank"], ["card", "Card"], ["cheque", "Cheque"]].map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent></Select></div>
                          {accounts.length > 0 && (
                            <div className="space-y-1"><Label>Received into</Label>
                              <Select value={accountId} onValueChange={setAccountId}><SelectTrigger aria-label="Received into account"><SelectValue placeholder="Account" /></SelectTrigger>
                                <SelectContent>{fitting.map((a) => <SelectItem key={a._id} value={a._id}>{a.nickname}</SelectItem>)}</SelectContent></Select></div>
                          )}
                        </div>
                      )}
                      {payMode === "release" && (
                        <div className="space-y-1"><Label htmlFor="st-release">Reason for releasing unpaid (required)</Label><Textarea id="st-release" rows={2} value={releaseReason} onChange={(e) => setReleaseReason(e.target.value)} placeholder="Recorded with your name and the amount owed" /></div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {mode === "fail" && (
            <div className="grid gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="st-reason">Why did it fail?</Label>
                <div className="flex flex-wrap gap-1.5">
                  {FAIL_REASONS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setReason(r)}
                      className={cn(
                        "rounded-full border px-2.5 py-1 text-xs transition-colors hover:bg-muted",
                        reason === r && "border-primary/50 bg-primary-soft/50 text-primary-strong"
                      )}
                    >
                      {r}
                    </button>
                  ))}
                </div>
                <Input id="st-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Or type the reason" autoComplete="off" />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={reschedule} onCheckedChange={(v) => setReschedule(v === true)} />
                Reschedule to a new date now
              </label>
            </div>
          )}

          {showDate && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="st-date">New date</Label>
                <Input id="st-date" type="date" min={localToday()} value={newDate} onChange={(e) => setNewDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="st-slot">Time slot</Label>
                <Select value={slot} onValueChange={(v) => setSlot(v as TimeSlot)}>
                  <SelectTrigger id="st-slot">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TIME_SLOTS.map((t) => (
                      <SelectItem key={t.value} value={t.value}>
                        {t.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {(mode === "fail" || delivery.status === "failed") && <p className="col-span-2 text-xs text-muted-foreground">The next try is attempt {(delivery.attempts || 0) + 2}.</p>}
            </div>
          )}

          {mode !== "fail" && (
            <div className="space-y-1.5">
              <Label htmlFor="st-note">Note</Label>
              <Textarea id="st-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" />
            </div>
          )}

          {error && <p className="rounded-md bg-destructive-soft px-3 py-2 text-sm text-destructive-strong">{error}</p>}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || (mode === "deliver" && !info)} variant={mode === "fail" ? "destructive" : "default"}>
              {busy && <Loader2 className="animate-spin" />}
              {mode === "fail" && reschedule ? "Mark failed and reschedule" : TITLE[mode]}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
