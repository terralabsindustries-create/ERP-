import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import apiClient from "@/lib/apiClient";
import { formatINR } from "@/lib/printWorkflow";
import { METHOD_LABELS, newIdempotencyKey, type PaymentMethod } from "./paymentMeta";
import { localDate } from "@/lib/format";
import { PaymentAccountSelect, paymentAccountProblem, usePaymentAccounts } from "./PaymentAccountSelect";
import { CustomerSearch, customerIdOf, type CustomerOption } from "@/components/customers/CustomerSearch";
import { moveFocusOnEnter } from "@/lib/formKeys";
import { DocumentSavedDialog } from "@/components/documents/DocumentSavedDialog";

interface CreatePaymentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPaymentCreated?: () => void;
}

interface InvoiceOption {
  _id: string;
  invoiceNumber: string;
  totalAmount: number;
  paidAmount?: number;
  /** What is still due, worked out by the server (the stored balance can be stale on older bills). */
  outstandingAmount?: number;
  balanceAmount: number;
  dueDate?: string;
  /** Why the bill cannot take a payment yet (not approved). */
  paymentBlocked?: string;
}

const dueOf = (i: InvoiceOption) => i.outstandingAmount ?? i.balanceAmount ?? 0;
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

const NO_INVOICE = "none";

const emptyForm = () => ({
  customerId: "",
  invoiceId: NO_INVOICE,
  amount: "",
  paymentMethod: "cash" as PaymentMethod,
  paymentAccountId: "",
  status: "completed" as "completed" | "pending",
  paymentDate: localDate(),
  referenceNumber: "",
  notes: ""
});

/** Record money received from a customer, optionally against one of their unpaid invoices. */
export function CreatePaymentDialog({ open, onOpenChange, onPaymentCreated }: CreatePaymentDialogProps) {
  const [form, setForm] = useState(emptyForm);
  const [customer, setCustomer] = useState<CustomerOption | null>(null);
  const [invoices, setInvoices] = useState<InvoiceOption[]>([]);
  const [loadingInvoices, setLoadingInvoices] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { toast } = useToast();
  // The payment just recorded: its receipt can be printed or downloaded at once.
  const [receipt, setReceipt] = useState<{ _id: string; paymentId: string; receiptNumber?: string; amount: number; invoiceNumber?: string; onAccount?: number } | null>(null);
  // The key of the last submission: sent again only with the same payment, so
  // a retry after a dropped connection cannot record it twice.
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const receiving = usePaymentAccounts(open);

  useEffect(() => {
    if (!open) return;
    setForm(emptyForm());
    setError(null);
    attempt.current = null;
  }, [open]);

  useEffect(() => {
    if (!form.customerId) {
      setInvoices([]);
      return;
    }
    // A reply for a customer that is no longer chosen is dropped: it must not
    // replace the list (or let an invoice of the wrong customer be picked).
    let current = true;
    setLoadingInvoices(true);
    setInvoices([]);
    apiClient
      .getInvoices({ customerId: form.customerId, view: "unpaid", limit: 100, sortBy: "dueDate", sortOrder: "asc" })
      .then((res: { invoices?: InvoiceOption[] }) => {
        if (current) setInvoices((res?.invoices || []).filter((i) => dueOf(i) > 0.005));
      })
      .catch(() => current && setInvoices([]))
      .finally(() => current && setLoadingInvoices(false));
    return () => {
      current = false;
    };
  }, [form.customerId]);

  const selectedInvoice = invoices.find((i) => i._id === form.invoiceId);
  const set = <K extends keyof ReturnType<typeof emptyForm>>(key: K, value: ReturnType<typeof emptyForm>[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const amount = Number(form.amount);
    if (!form.customerId) return setError("Choose the customer who paid.");
    if (!(amount > 0)) return setError("Enter the amount received.");
    const accountProblem = paymentAccountProblem(receiving.accounts, form.paymentMethod, form.paymentAccountId);
    if (accountProblem) return setError(accountProblem);

    // Paying more than the invoice needs: the invoice gets what it is owed and
    // the rest stays on the customer's account as an advance.
    const toInvoice = selectedInvoice ? Math.min(amount, dueOf(selectedInvoice)) : 0;
    const payload = {
      customerId: form.customerId,
      allocations: selectedInvoice ? [{ invoiceId: selectedInvoice._id, amount: round2(toInvoice) }] : undefined,
      amount,
      paymentMethod: form.paymentMethod,
      paymentAccountId: form.paymentAccountId || undefined,
      status: form.status,
      paymentDate: form.paymentDate,
      referenceNumber: form.referenceNumber || undefined,
      notes: form.notes || undefined
    };
    const signature = JSON.stringify(payload);
    if (attempt.current?.signature !== signature) attempt.current = { signature, key: newIdempotencyKey() };

    setSaving(true);
    try {
      const created = (await apiClient.createPayment({ ...payload, idempotencyKey: attempt.current.key })) as { payment?: { _id: string; paymentId: string; receiptNumber?: string; amount: number } } | undefined;
      onPaymentCreated?.();
      onOpenChange(false);
      if (created?.payment?._id) setReceipt({ ...created.payment, invoiceNumber: selectedInvoice?.invoiceNumber, onAccount: round2(amount - toInvoice) > 0.005 ? round2(amount - toInvoice) : undefined });
      else toast({ title: "Payment recorded", description: selectedInvoice ? `${formatINR(amount)} recorded against ${selectedInvoice.invoiceNumber}.` : `${formatINR(amount)} recorded.` });
    } catch (err) {
      setError(err instanceof Error ? err.message : "The payment could not be recorded.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
    {receipt && (
      <DocumentSavedDialog
        open
        onOpenChange={(o) => { if (!o) setReceipt(null); }}
        title="Payment recorded"
        details={[
          { label: "Receipt no.", value: receipt.receiptNumber || receipt.paymentId, mono: true },
          ...(receipt.invoiceNumber ? [{ label: "Invoice", value: receipt.invoiceNumber, mono: true }] : []),
          { label: "Amount received", value: formatINR(receipt.amount), strong: true },
          ...(receipt.onAccount ? [{ label: "Held on account (advance)", value: formatINR(receipt.onAccount) }] : [])
        ]}
        documentKey={receipt._id}
        documentName={`Receipt ${receipt.receiptNumber || receipt.paymentId}`}
        loadPdf={(signal) => apiClient.getPaymentReceiptPdfFile(receipt._id, receipt.receiptNumber || receipt.paymentId, signal)}
      />
    )}
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>Record payment</DialogTitle>
          <DialogDescription>Money received from a customer. Recording it against an invoice reduces that invoice's balance.</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} onKeyDown={moveFocusOnEnter} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="pay-customer">Customer</Label>
            <CustomerSearch
              id="pay-customer"
              value={form.customerId}
              customer={customer}
              onSelect={(c) => {
                setCustomer(c);
                const id = customerIdOf(c);
                // Another customer's invoices and amount do not carry over.
                setForm((prev) => (prev.customerId === id ? prev : { ...prev, customerId: id, invoiceId: NO_INVOICE, amount: "" }));
              }}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="pay-invoice">Against invoice</Label>
            <Select
              value={form.invoiceId}
              onValueChange={(v) => {
                const inv = invoices.find((i) => i._id === v);
                setForm((prev) => ({ ...prev, invoiceId: v, amount: inv ? String(dueOf(inv)) : prev.amount }));
              }}
              disabled={!form.customerId || loadingInvoices}
            >
              <SelectTrigger id="pay-invoice">
                <SelectValue placeholder={loadingInvoices ? "Loading invoices…" : "No invoice"} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_INVOICE}>No invoice (advance — allocate it later)</SelectItem>
                {invoices.map((i) => (
                  <SelectItem key={i._id} value={i._id} disabled={!!i.paymentBlocked} textValue={`${i.invoiceNumber} — ${formatINR(dueOf(i))} due`}>
                    {i.invoiceNumber} — {formatINR(dueOf(i))} due{i.paymentBlocked ? ` (${i.paymentBlocked})` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {form.customerId && !loadingInvoices && invoices.length === 0 && (
              <p className="text-xs text-muted-foreground">This customer has no unpaid invoices.</p>
            )}
            {selectedInvoice ? (
              <div data-testid="invoice-summary" className="rounded-md border bg-muted/40 px-3 py-2 text-xs">
                <div className="grid grid-cols-3 gap-2">
                  <span><span className="block text-muted-foreground">Invoice total</span><span className="font-medium">{formatINR(selectedInvoice.totalAmount)}</span></span>
                  <span><span className="block text-muted-foreground">Paid so far</span><span className="font-medium">{formatINR(selectedInvoice.paidAmount ?? 0)}</span></span>
                  <span><span className="block text-muted-foreground">Outstanding</span><span className="font-medium">{formatINR(dueOf(selectedInvoice))}</span></span>
                </div>
                {Number(form.amount) > 0 && (
                  <p data-testid="allocation-note" className="mt-2 text-muted-foreground">
                    {Number(form.amount) > dueOf(selectedInvoice) + 0.005
                      ? `${formatINR(dueOf(selectedInvoice))} clears ${selectedInvoice.invoiceNumber}; the other ${formatINR(round2(Number(form.amount) - dueOf(selectedInvoice)))} is kept on the customer's account as an advance.`
                      : Math.abs(Number(form.amount) - dueOf(selectedInvoice)) < 0.005
                        ? `Clears ${selectedInvoice.invoiceNumber} in full.`
                        : `Part payment: ${formatINR(round2(dueOf(selectedInvoice) - Number(form.amount)))} will remain due on ${selectedInvoice.invoiceNumber}.`}
                  </p>
                )}
              </div>
            ) : form.customerId && Number(form.amount) > 0 ? (
              <p data-testid="allocation-note" className="text-xs text-muted-foreground">Recorded as an advance on the customer's account; apply it to invoices later from the Payments list.</p>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="pay-amount">Amount (₹)</Label>
              <Input id="pay-amount" type="number" inputMode="decimal" min="0.01" step="0.01" value={form.amount} onChange={(e) => set("amount", e.target.value)} placeholder="0.00" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pay-date">Date received</Label>
              <Input id="pay-date" type="date" value={form.paymentDate} onChange={(e) => set("paymentDate", e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pay-method">Method</Label>
              <Select value={form.paymentMethod} onValueChange={(v: PaymentMethod) => set("paymentMethod", v)}>
                <SelectTrigger id="pay-method">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(METHOD_LABELS) as PaymentMethod[]).map((m) => (
                    <SelectItem key={m} value={m}>
                      {METHOD_LABELS[m]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pay-status">Status</Label>
              <Select value={form.status} onValueChange={(v: "completed" | "pending") => set("status", v)}>
                <SelectTrigger id="pay-status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="completed">Completed (money received)</SelectItem>
                  <SelectItem value="pending">Pending (e.g. cheque not cleared)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <PaymentAccountSelect
            accounts={receiving.accounts}
            loading={receiving.loading}
            method={form.paymentMethod}
            value={form.paymentAccountId}
            onChange={(v) => set("paymentAccountId", v)}
          />

          <div className="space-y-1.5">
            <Label htmlFor="pay-ref">Reference</Label>
            <Input id="pay-ref" value={form.referenceNumber} onChange={(e) => set("referenceNumber", e.target.value)} placeholder="UPI ref, cheque no., receipt no." />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="pay-notes">Notes</Label>
            <Textarea id="pay-notes" rows={2} value={form.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Optional" />
          </div>

          {error && (
            <p role="alert" className="rounded-md border border-destructive/25 bg-destructive-soft px-3 py-2 text-sm text-destructive-strong">
              {error}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              {saving ? "Recording…" : "Record payment"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    </>
  );
}
