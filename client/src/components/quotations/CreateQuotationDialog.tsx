import { useState, useEffect, useRef } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { matchItems, SuggestionPopover } from "@/components/ui/suggestion-popover";
import { Plus, Trash2, FileText, Link, UserPlus } from "lucide-react";
import apiClient from "@/lib/apiClient";
import { useToast } from "@/hooks/use-toast";
import { CreateCustomerDialog } from "@/components/customers/CreateCustomerDialog";
import { CustomerSearch, customerIdOf, useCustomerRecord, type CustomerOption } from "@/components/customers/CustomerSearch";
import { BillingTotals } from "@/components/billing/BillingTotals";
import { LinePricingFields } from "@/components/billing/LinePricingFields";
import { DEFAULT_GST_RATE, draftTotals, gstRateProblem, lineDraftFrom, lineDraftFromJobItem, lineInput, lineProblem, newLineDraft, type LineDraft } from "@/components/billing/lineDraft";
import { useHsnGstRates, pickedGstRate } from "@/components/billing/useHsnGstRates";
import { isAreaUnit } from "@/lib/billing";
import { sellingRate } from "@/components/billing/stock";
import { armedLine, disarmedLine, quotePatch, useStockSlabRates } from "@/components/billing/stockSlabRates";
import { localDate } from "@/lib/format";
import { moveFocusOnEnter } from "@/lib/formKeys";
import { QuotationSavedDialog, type SavedQuotation } from "@/components/quotations/QuotationSavedDialog";

/** A line to start a quotation with, in the quotation API's terms (e.g. from the print estimator). */
export interface QuotationItem {
  item_name: string;
  dimension_unit?: string;
  description: string;
  quantity: number;
  unit: string;
  unit_price: number;
  length?: number;
  width?: number;
  hsn_code?: string;
  tax_rate?: number;
}

/** A saved quotation, as GET /api/quotations/:id returns it, to edit. */
export interface QuotationRecord {
  _id: string;
  quotationNumber: string;
  status?: string;
  customer_id: { _id: string; name?: string } | string | null;
  valid_until?: string | null;
  shipping_address?: string;
  payment_link?: string | null;
  terms_conditions?: string;
  notes?: string;
  design_charge?: number;
  design_charge_tax_rate?: number;
  discount_amount?: number;
  is_interstate?: boolean;
  items: QuotationItem[];
}

export interface CreateQuotationDialogProps {
  /** The button that opens the dialog. Leave out when `open` is controlled. */
  children?: React.ReactNode;
  onQuotationCreated?: () => void;
  /** Line items to start the quotation with, e.g. from the print estimator. */
  initialItems?: QuotationItem[];
  /** Start a new quotation with the customer and priced work on a job ticket. */
  initialJob?: {
    id?: string;
    _id?: string;
    title: string;
    customerId: string | { _id: string };
    items?: Array<{
      itemName: string;
      description?: string;
      hsnCode?: string;
      quantity?: number;
      unit?: string;
      unitPrice?: number;
      length?: number;
      width?: number;
      itemType?: string;
      gstRate?: number;
    }>;
    designCharge?: { amount: number; gstRate: number } | null;
    notes?: string;
    description?: string;
    pricingDetails?: { discountAmount?: number };
  };
  /** Edit this quotation (PUT /api/quotations/:id) instead of creating one. */
  quotation?: QuotationRecord | null;
  /** Controlled open state, e.g. when editing from a row action. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Called after an edit is saved. */
  onQuotationUpdated?: () => void;
}

const idOf = (value: QuotationRecord["customer_id"]): string => {
  if (!value) return "";
  return typeof value === "object" ? value._id : value;
};

// A quotation does not use stock, so unlike a job ticket or an invoice it
// does not show what is on hand.
type QuoteLine = LineDraft;

export const CreateQuotationDialog = ({
  children,
  onQuotationCreated,
  initialItems,
  initialJob,
  quotation,
  open: openProp,
  onOpenChange,
  onQuotationUpdated
}: CreateQuotationDialogProps) => {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = openProp ?? uncontrolledOpen;
  const setOpen = (value: boolean) => {
    if (openProp === undefined) setUncontrolledOpen(value);
    onOpenChange?.(value);
  };
  const editing = !!quotation;
  const [loading, setLoading] = useState(false);
  // The customer picked or created here, until the next one.
  const [pickedCustomer, setPickedCustomer] = useState<CustomerOption | null>(null);
  const [showCreateCustomer, setShowCreateCustomer] = useState(false);
  // Which item row's inventory suggestion list is open, if any. A typed name
  // that matches nothing is kept as-is — the backend only requires a
  // non-empty item_name, not an inventory match.
  const [openItemSuggestion, setOpenItemSuggestion] = useState<number | null>(null);
  const [inventoryItems, setInventoryItems] = useState<any[]>([]);
  const emptyForm = {
    customer_id: "",
    valid_until: "",
    shipping_address: "",
    payment_link: "",
    terms_conditions: "",
    notes: "",
    design_charge: "",
    design_charge_tax_rate: DEFAULT_GST_RATE,
    discount_amount: "",
    is_interstate: false,
  };
  const [formData, setFormData] = useState(emptyForm);
  // The full record of the chosen customer (contact details, GSTIN and
  // address for the summary below) — loaded by id for a saved quotation.
  const selectedCustomer = useCustomerRecord(formData.customer_id, [pickedCustomer]);
  const nextKey = useRef(1);
  const [items, setItems] = useState<QuoteLine[]>(() => [newLineDraft(nextKey.current++)]);

  const { toast } = useToast();
  // A line given an HSN code from the HSN master starts at that code's rate.
  const hsnRate = useHsnGstRates(open);

  // Editing: start from the saved quotation each time the dialog opens, so an
  // abandoned edit is never carried into the next one.
  const prefilledFor = useRef<string | null>(null);
  useEffect(() => {
    if (!open || !quotation) {
      prefilledFor.current = null;
      return;
    }
    if (prefilledFor.current === quotation._id) return;
    prefilledFor.current = quotation._id;
    fetchInventoryItems();
    setFormData({
      customer_id: idOf(quotation.customer_id),
      valid_until: quotation.valid_until ? localDate(quotation.valid_until) : "",
      shipping_address: quotation.shipping_address || "",
      payment_link: quotation.payment_link || "",
      terms_conditions: quotation.terms_conditions || "",
      notes: quotation.notes || "",
      design_charge: quotation.design_charge ? String(quotation.design_charge) : "",
      design_charge_tax_rate: quotation.design_charge ? String(quotation.design_charge_tax_rate ?? 0) : DEFAULT_GST_RATE,
      discount_amount: quotation.discount_amount ? String(quotation.discount_amount) : "",
      is_interstate: quotation.is_interstate === true
    });
    setItems(
      quotation.items.length
        ? quotation.items.map((i) =>
            lineDraftFrom(nextKey.current++, { itemName: i.item_name, description: i.description, hsnCode: i.hsn_code, quantity: i.quantity, unit: i.unit, unitPrice: i.unit_price, length: i.length, width: i.width, gstRate: i.tax_rate, dimensionUnit: i.dimension_unit })
          )
        : [newLineDraft(nextKey.current++)]
    );
    // fetchInventoryItems only reads setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, quotation]);

  // A controlled dialog does not go through DialogTrigger. Prefill it when a
  // job is chosen, and only once per opening so edits in the form stay put.
  const prefilledJobFor = useRef<string | null>(null);
  useEffect(() => {
    if (!open || quotation || !initialJob) {
      prefilledJobFor.current = null;
      return;
    }
    const jobId = initialJob.id || initialJob._id || "";
    if (prefilledJobFor.current === jobId) return;
    prefilledJobFor.current = jobId;
    fetchInventoryItems();
    setFormData({
      ...emptyForm,
      customer_id: typeof initialJob.customerId === "string" ? initialJob.customerId : initialJob.customerId?._id || "",
      notes: initialJob.notes || initialJob.description || "",
      design_charge: initialJob.designCharge?.amount ? String(initialJob.designCharge.amount) : "",
      design_charge_tax_rate: initialJob.designCharge?.amount ? String(initialJob.designCharge.gstRate ?? 0) : DEFAULT_GST_RATE,
      discount_amount: initialJob.pricingDetails?.discountAmount ? String(initialJob.pricingDetails.discountAmount) : "",
    });
    setItems(initialJob.items?.length
      ? initialJob.items.map((item) => lineDraftFromJobItem(nextKey.current++, item))
      : [newLineDraft(nextKey.current++, { itemName: initialJob.title })]);
    // fetchInventoryItems only reads setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialJob, quotation]);

  const fetchInventoryItems = async () => {
    try {
      const response = await apiClient.getInventory();
      const data = Array.isArray(response) ? response : ((response as any)?.inventory || []);
      setInventoryItems(data);
    } catch (error) {
      console.error('Error fetching inventory items:', error);
      toast({
        title: "Inventory unavailable",
        description: "Could not load inventory. You can still enter items manually.",
        variant: "destructive",
      });
    }
  };

  const updateItem = (index: number, patch: Partial<QuoteLine>) => {
    setItems((list) => list.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  };

  // A stock item picked for a line is priced by its quantity slabs (server: /inventory/quote).
  useStockSlabRates({
    lines: items,
    stockItems: inventoryItems,
    customerId: formData.customer_id || undefined,
    onQuote: (index, quote, sig) => updateItem(index, quotePatch(quote, sig, true)),
    onError: (_index, message) => toast({ title: "No rate for this quantity", description: message, variant: "destructive" })
  });

  // Picking an inventory item fills in its price, description and HSN code,
  // and prices it by size when the stock is counted in sq ft / sq m.
  const selectInventoryItem = (index: number, name: string) => {
    const inv = inventoryItems.find((i) => i.name === name);
    if (!inv) return;
    const unit = inv.unit || 'pieces';
    const hsnCode = inv.hsnCode || items[index].hsnCode;
    updateItem(index, {
      ...armedLine,
      itemName: inv.name,
      description: items[index].description || inv.description || '',
      hsnCode,
      unitPrice: String(sellingRate(inv)),
      unit,
      pricing: isAreaUnit(unit) ? unit : 'unit',
      gstRate: pickedGstRate(hsnRate(hsnCode), (inv as { gstRate?: number }).gstRate, items[index].gstRate),
    });
  };

  // The dialog just created a customer inline — add it to the list without a
  // refetch and select it, so the person quoting never loses their place.
  const handleCustomerCreated = (customer?: any) => {
    if (customer) {
      setPickedCustomer(customer);
      setFormData((prev) => ({ ...prev, customer_id: customerIdOf(customer) }));
    }
    setShowCreateCustomer(false);
  };

  // A new line starts at the rate of the line above it.
  const addItem = () => {
    setItems([...items, newLineDraft(nextKey.current++, { gstRate: items[items.length - 1]?.gstRate || "" })]);
  };

  const removeItem = (index: number) => {
    if (items.length > 1) {
      setItems(items.filter((_, i) => i !== index));
    }
  };

  // Same arithmetic as the server: lines (area × pieces × rate for sized
  // lines) plus the design charge, less the discount, plus GST at each rate.
  const totals = draftTotals(items, { amount: formData.design_charge, gstRate: formData.design_charge_tax_rate }, formData.discount_amount, formData.is_interstate);

  // One save at a time: a second click while saving creates nothing.
  const saving = useRef(false);
  // The quotation just saved, for its Print / Download / Send actions.
  const [saved, setSaved] = useState<{ quotation: SavedQuotation; title: string; edited: boolean } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving.current) return;

    const problem = !formData.customer_id
      ? "Select a customer."
      : items.map((l, i) => lineProblem(l, i + 1)).find(Boolean) ||
        (Number(formData.design_charge) > 0 ? gstRateProblem(formData.design_charge_tax_rate, "The design charge") : "") ||
        (totals.discount > totals.gross ? "The discount is more than the quotation." : "");
    if (problem) {
      toast({ title: "Check the quotation", description: problem, variant: "destructive" });
      return;
    }

    saving.current = true;
    setLoading(true);
    try {
      const payload = {
        customer_id: formData.customer_id,
        ...(!quotation && initialJob ? { jobId: initialJob._id || initialJob.id } : {}),
        valid_until: formData.valid_until,
        shipping_address: formData.shipping_address,
        payment_link: formData.payment_link,
        terms_conditions: formData.terms_conditions,
        notes: formData.notes,
        design_charge: Number(formData.design_charge) || 0,
        design_charge_tax_rate: Number(formData.design_charge_tax_rate) || 0,
        discount_amount: Number(formData.discount_amount) || 0,
        is_interstate: formData.is_interstate,
        items: items.map((l) => {
          const p = lineInput(l);
          return {
            item_name: l.itemName.trim(),
            description: l.description.trim(),
            hsn_code: l.hsnCode.trim(),
            quantity: p.quantity,
            unit: p.unit,
            unit_price: p.unitPrice,
            length: p.length,
            width: p.width,
            tax_rate: p.gstRate,
            ...(l.productRateId ? { productRateId: l.productRateId } : {}),
            ...(p.dimensionUnit ? { dimension_unit: p.dimensionUnit } : {})
          };
        }),
      };

      if (quotation) {
        const res = (await apiClient.updateQuotation(quotation._id, payload)) as { quotation?: SavedQuotation } | undefined;
        if (quotation.status === "sent") {
          toast({ title: `${quotation.quotationNumber} updated`, description: "The customer has the earlier version — send it again so they see the changes." });
        }
        setOpen(false);
        onQuotationUpdated?.();
        // Saved: offer Print / Download / Send. Nothing is downloaded or printed by itself.
        if (res?.quotation?._id) setSaved({ quotation: res.quotation, title: `${quotation.quotationNumber} updated`, edited: true });
        else if (quotation.status !== "sent") toast({ title: `${quotation.quotationNumber} updated` });
        return;
      }

      const res = (await apiClient.createQuotation(payload)) as { quotation?: SavedQuotation } | undefined;

      setOpen(false);
      setFormData(emptyForm);
      setItems([newLineDraft(nextKey.current++)]);
      onQuotationCreated?.();
      if (res?.quotation?._id) setSaved({ quotation: res.quotation, title: `${res.quotation.quotationNumber || "Quotation"} created`, edited: false });
      else toast({ title: "Quotation created" });
    } catch (error) {
      console.error(quotation ? 'Error updating quotation:' : 'Error creating quotation:', error);
      toast({
        title: quotation ? "Quotation not saved" : "Error",
        description: error instanceof Error ? error.message : quotation ? "Failed to save the quotation" : "Failed to create quotation",
        variant: "destructive",
      });
    } finally {
      saving.current = false;
      setLoading(false);
    }
  };

  return (
    <>
    <Dialog open={open} onOpenChange={setOpen}>
      {children && (
      <DialogTrigger
        asChild
        onClick={() => {
          fetchInventoryItems();
          if (initialItems?.length) {
            setItems(
              initialItems.map((i) =>
                lineDraftFrom(nextKey.current++, { itemName: i.item_name, description: i.description, hsnCode: i.hsn_code, quantity: i.quantity, unit: i.unit, unitPrice: i.unit_price, length: i.length, width: i.width, gstRate: i.tax_rate, dimensionUnit: i.dimension_unit })
              )
            );
          }
        }}
      >
        {children}
      </DialogTrigger>
      )}
      <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileText className="w-5 h-5" />
            {quotation ? `Edit quotation ${quotation.quotationNumber}` : "Create Quotation"}
          </DialogTitle>
        </DialogHeader>

        {/* Enter moves between fields; only the button below saves. */}
        <form onSubmit={handleSubmit} onKeyDown={moveFocusOnEnter} className="space-y-6">
          {/* Customer Selection */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="customer">Customer</Label>
              <Button type="button" variant="ghost" size="sm" className="gap-1 h-auto py-1" onClick={() => setShowCreateCustomer(true)}>
                <UserPlus className="w-3.5 h-3.5" />
                New Customer
              </Button>
            </div>
            <CustomerSearch
              id="customer"
              value={formData.customer_id}
              customer={selectedCustomer}
              onSelect={(c) => {
                setPickedCustomer(c);
                setFormData(prev => ({ ...prev, customer_id: customerIdOf(c) }));
              }}
              onCreateNew={() => setShowCreateCustomer(true)}
            />
          </div>

          {formData.customer_id && (() => {
            const customer = selectedCustomer;
            if (!customer) return null;
            return (
              <div className="grid gap-3 rounded-md border bg-muted/30 p-4 text-sm sm:grid-cols-3">
                <div>
                  <p className="font-semibold">Customer</p>
                  <p>{customer.name}</p>
                  {customer.phone && <p>{customer.phone}</p>}
                  {customer.email && <p className="break-all">{customer.email}</p>}
                  {customer.gstNumber && <p>GSTIN: {customer.gstNumber}</p>}
                </div>
                <div>
                  <p className="font-semibold">Billing address</p>
                  <p className="whitespace-pre-wrap">{customer.address || "Not provided"}</p>
                </div>
                <div>
                  <p className="font-semibold">Shipping address</p>
                  <p className="whitespace-pre-wrap">{formData.shipping_address || customer.address || "Not provided"}</p>
                </div>
              </div>
            );
          })()}

          <div className="space-y-2">
            <Label htmlFor="quotation-shipping-address">Shipping address (optional)</Label>
            <Textarea
              id="quotation-shipping-address"
              value={formData.shipping_address}
              onChange={(e) => setFormData((prev) => ({ ...prev, shipping_address: e.target.value }))}
              placeholder="Leave blank to use the customer's billing address"
              maxLength={1000}
              rows={2}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* Valid Until */}
            <div className="space-y-2">
              <Label htmlFor="valid_until">Valid Until</Label>
              <Input
                id="valid_until"
                type="date"
                value={formData.valid_until}
                onChange={(e) => setFormData(prev => ({ ...prev, valid_until: e.target.value }))}
              />
            </div>

            {/* Payment Link */}
            <div className="space-y-2">
              <Label htmlFor="payment_link" className="flex items-center gap-2">
                <Link className="w-4 h-4" />
                Payment Link
              </Label>
              <Input
                id="payment_link"
                type="url"
                value={formData.payment_link}
                onChange={(e) => setFormData(prev => ({ ...prev, payment_link: e.target.value }))}
                placeholder="https://razorpay.com/... (optional)"
              />
            </div>
          </div>

          {/* Items */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <Label>Items</Label>
              <Button type="button" onClick={addItem} size="sm" className="gap-2">
                <Plus className="w-4 h-4" />
                Add Item
              </Button>
            </div>

            {items.map((item, index) => (
              <Card key={item.key}>
                <CardContent className="space-y-3 p-4">
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-[1fr_1fr_7rem]">
                    <div className="space-y-1">
                      <Label htmlFor={`quote-item-${item.key}`} className="text-xs">Item Name</Label>
                      <SuggestionPopover
                        open={openItemSuggestion === index}
                        onOpenChange={(next) => setOpenItemSuggestion(next ? index : null)}
                        items={(() => {
                          const query = item.itemName.trim().toLowerCase();
                          return matchItems(inventoryItems, query, (inv) => inv.name);
                        })()}
                        getKey={(invItem) => invItem._id || invItem.id || invItem.name}
                        onSelect={(invItem) => selectInventoryItem(index, invItem.name)}
                        listLabel="Inventory items"
                        empty={
                          <div className="p-2 text-sm text-muted-foreground">
                            No matching inventory item — will be added as a custom item
                          </div>
                        }
                        renderItem={(invItem) => (
                          <div className="flex flex-col items-start">
                            <span className="font-medium">{invItem.name}</span>
                            <span className="text-xs text-muted-foreground">
                              ₹{sellingRate(invItem)}{invItem.unit ? ` per ${invItem.unit}` : ''}
                              {invItem.hsnCode ? ` · HSN ${invItem.hsnCode}` : ''}
                            </span>
                          </div>
                        )}
                      >
                        <Input
                          id={`quote-item-${item.key}`}
                          value={item.itemName}
                          onChange={(e) => {
                            updateItem(index, { ...disarmedLine, itemName: e.target.value });
                            setOpenItemSuggestion(index);
                          }}
                          onFocus={() => setOpenItemSuggestion(index)}
                          onKeyDown={(e) => {
                            // Leaving the field by keyboard closes its suggestions.
                            if (e.key === "Enter" || e.key === "Tab") setOpenItemSuggestion(null);
                          }}
                          placeholder="Type or pick an inventory item"
                          autoComplete="off"
                        />
                      </SuggestionPopover>
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor={`quote-desc-${item.key}`} className="text-xs">Description</Label>
                      <Input
                        id={`quote-desc-${item.key}`}
                        value={item.description}
                        onChange={(e) => updateItem(index, { description: e.target.value })}
                        placeholder="Description"
                      />
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor={`quote-hsn-${item.key}`} className="text-xs">HSN code</Label>
                      <Input
                        id={`quote-hsn-${item.key}`}
                        value={item.hsnCode}
                        onChange={(e) => {
                          const hsnCode = e.target.value.replace(/\D/g, '').slice(0, 8);
                          updateItem(index, { hsnCode, ...((item.gstRate === "" || item.gstRate === DEFAULT_GST_RATE) && hsnRate(hsnCode) !== "" ? { gstRate: hsnRate(hsnCode) } : {}) });
                        }}
                        inputMode="numeric"
                        placeholder="Optional"
                      />
                    </div>
                  </div>

                  <LinePricingFields line={item} idPrefix={`quote-${item.key}`} onChange={(patch) => updateItem(index, "unitPrice" in patch ? { ...patch, ...disarmedLine } : patch)} />

                  {items.length > 1 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => removeItem(index)}
                      className="gap-2"
                    >
                      <Trash2 className="w-4 h-4" />
                      Remove
                    </Button>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Totals */}
          <Card>
            <CardContent className="p-4">
              <BillingTotals
                totals={totals}
                idPrefix="quotation"
                designCharge={formData.design_charge}
                onDesignChargeChange={(v) => setFormData((prev) => ({ ...prev, design_charge: v }))}
                designChargeGstRate={formData.design_charge_tax_rate}
                onDesignChargeGstRateChange={(v) => setFormData((prev) => ({ ...prev, design_charge_tax_rate: v }))}
                isInterState={formData.is_interstate}
                onInterStateChange={(v) => setFormData((prev) => ({ ...prev, is_interstate: v }))}
                discount={formData.discount_amount}
                onDiscountChange={(v) => setFormData((prev) => ({ ...prev, discount_amount: v }))}
                totalLabel="Quotation total"
              />
            </CardContent>
          </Card>

          {/* Terms and Notes */}
          <div className="space-y-2">
            <Label htmlFor="terms_conditions">Terms & Conditions</Label>
            <Textarea
              id="terms_conditions"
              value={formData.terms_conditions}
              onChange={(e) => setFormData(prev => ({ ...prev, terms_conditions: e.target.value }))}
              placeholder="Terms and conditions"
              rows={3}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="notes">Notes</Label>
            <Textarea
              id="notes"
              value={formData.notes}
              onChange={(e) => setFormData(prev => ({ ...prev, notes: e.target.value }))}
              placeholder="Additional notes"
              rows={3}
            />
          </div>

          {/* Submit Button */}
          <div className="flex justify-end space-x-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={loading}>
              {loading ? (editing ? "Saving..." : "Creating...") : editing ? "Save changes" : "Create Quotation"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
    <CreateCustomerDialog
      open={showCreateCustomer}
      onOpenChange={setShowCreateCustomer}
      onCustomerCreated={handleCustomerCreated}
    />
    <QuotationSavedDialog
      quotation={saved?.quotation || null}
      title={saved?.title}
      onClose={() => setSaved(null)}
      onSent={() => (saved?.edited ? onQuotationUpdated?.() : onQuotationCreated?.())}
    />
    </>
  );
};
