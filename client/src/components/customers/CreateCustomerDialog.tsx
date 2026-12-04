import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { gstinError, normalizeGstin } from "@/lib/gstin";
import { GST_STATES, stateFromGstin } from "@/lib/gstStates";
import apiClient from "@/lib/apiClient";
import { CustomerTypePicker } from "./CustomerTypePicker";

interface CreateCustomerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Receives the newly created customer, so a caller opening this inline can auto-select it. */
  onCustomerCreated: (customer?: any) => void;
}

export function CreateCustomerDialog({ open, onOpenChange, onCustomerCreated }: CreateCustomerDialogProps) {
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    phone: "",
    company: "",
    address: "",
    customerType: "Walk-in",
    gstNumber: "",
    state: "",
    paymentTermsDays: "",
    notes: ""
  });
  const [loading, setLoading] = useState(false);
  // Every problem is shown beside its field at once, and what was typed is kept.
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const { toast } = useToast();
  const clear = (k: string) => setErrors((e) => { if (!e[k]) return e; const { [k]: _gone, ...rest } = e; return rest; });

  const validate = () => {
    const e: Record<string, string> = {};
    if (!formData.name.trim()) e.name = "Customer name is required";
    if (formData.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email.trim())) e.email = "Enter a valid email address";
    if (formData.phone && !/^\+?[\d\s()-]{7,20}$/.test(formData.phone.trim())) e.phone = "Enter a valid phone number";
    const g = gstinError(formData.gstNumber);
    if (g) e.gstNumber = g;
    if (formData.paymentTermsDays !== "" && !(Number.isInteger(Number(formData.paymentTermsDays)) && Number(formData.paymentTermsDays) >= 0 && Number(formData.paymentTermsDays) <= 365)) e.paymentTermsDays = "Enter 0 to 365 days";
    return e;
  };
  const stateWarning = (() => {
    const fromGstin = stateFromGstin(formData.gstNumber);
    return fromGstin && formData.state && fromGstin !== formData.state ? `The GSTIN is registered in ${fromGstin}, but the state is ${formData.state}. Check both.` : null;
  })();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const found = validate();
    setErrors(found);
    const first = ["name", "email", "phone", "gstNumber", "paymentTermsDays"].find((k) => found[k]);
    if (first) { document.getElementById(first)?.focus(); return; }

    setLoading(true);
    try {
      const response: any = await apiClient.createCustomer({ ...formData, gstNumber: normalizeGstin(formData.gstNumber), paymentTermsDays: formData.paymentTermsDays === "" ? undefined : Number(formData.paymentTermsDays) });

      toast({
        title: "Customer Created",
        description: "Customer has been created successfully",
      });

      onCustomerCreated(response?.customer || response);
      onOpenChange(false);

      // Reset form
      setFormData({
        name: "",
        email: "",
        phone: "",
        company: "",
        address: "",
        customerType: "Walk-in",
        gstNumber: "",
        state: "",
        paymentTermsDays: "",
        notes: ""
      });
      setErrors({});
    } catch (error) {
      console.error('Error creating customer:', error);

      const errorMessage =
        (error as any)?.message ||
        (typeof error === 'string' ? error : null) ||
        "Failed to create customer";

      setFormError(errorMessage);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[425px] max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add New Customer</DialogTitle>
          <DialogDescription>
            A walk-in customer or an agency. Another customer may already have the same name.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          {formError && <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">{formError}</p>}
          <CustomerTypePicker value={formData.customerType} onChange={(customerType) => setFormData(prev => ({ ...prev, customerType }))} />

          <div className="space-y-2">
            <Label htmlFor="name">{formData.customerType === "Agency" ? "Agency name *" : "Customer Name *"}</Label>
            <Input
              id="name"
              value={formData.name}
              onChange={(e) => { setFormData(prev => ({ ...prev, name: e.target.value })); clear("name"); }}
              placeholder="Enter customer name"
              aria-invalid={!!errors.name}
            />
            {errors.name && <p className="text-xs text-destructive" role="alert">{errors.name}</p>}
          </div>

          <div className="space-y-2">
            <Label htmlFor="email">Email Address</Label>
            <Input
              id="email"
              type="email"
              value={formData.email}
              onChange={(e) => { setFormData(prev => ({ ...prev, email: e.target.value })); clear("email"); }}
              placeholder="Enter email address (optional)"
              aria-invalid={!!errors.email}
            />
            {errors.email && <p className="text-xs text-destructive" role="alert">{errors.email}</p>}
          </div>

          <div className="space-y-2">
            <Label htmlFor="phone">Phone Number</Label>
            <Input
              id="phone"
              value={formData.phone}
              onChange={(e) => { setFormData(prev => ({ ...prev, phone: e.target.value })); clear("phone"); }}
              placeholder="Enter phone number"
              aria-invalid={!!errors.phone}
            />
            {errors.phone && <p className="text-xs text-destructive" role="alert">{errors.phone}</p>}
          </div>

          <div className="space-y-2">
            <Label htmlFor="company">Company / Business Name</Label>
            <Input
              id="company"
              value={formData.company}
              onChange={(e) => setFormData(prev => ({ ...prev, company: e.target.value }))}
              placeholder="Enter company name (optional)"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="address">Address</Label>
            <Textarea
              id="address"
              value={formData.address}
              onChange={(e) => setFormData(prev => ({ ...prev, address: e.target.value }))}
              placeholder="Enter customer address"
              rows={3}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="gstNumber">GST Number</Label>
            <Input
              id="gstNumber"
              value={formData.gstNumber}
              onChange={(e) => setFormData(prev => { const gstNumber = e.target.value.toUpperCase(); return { ...prev, gstNumber, state: prev.state || stateFromGstin(gstNumber) }; })}
              placeholder="e.g. 22AAAAA0000A1Z5 (leave blank if unregistered)"
              maxLength={15}
              aria-invalid={!!gstinError(formData.gstNumber)}
            />
            {(errors.gstNumber || gstinError(formData.gstNumber)) && (
              <p className="text-xs text-destructive" role="alert">{errors.gstNumber || gstinError(formData.gstNumber)}</p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="state">State</Label>
            <select
              id="state"
              value={formData.state}
              onChange={(e) => setFormData(prev => ({ ...prev, state: e.target.value }))}
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="">Select state (sets CGST+SGST or IGST)</option>
              {GST_STATES.map((st) => <option key={st.code} value={st.name}>{st.name}</option>)}
            </select>
          </div>

          {stateWarning && <p className="text-xs text-amber-600" role="status">{stateWarning}</p>}

          <div className="space-y-2">
            <Label htmlFor="paymentTermsDays">Payment terms (days)</Label>
            <Input
              id="paymentTermsDays"
              type="number"
              min={0}
              max={365}
              value={formData.paymentTermsDays}
              onChange={(e) => { setFormData(prev => ({ ...prev, paymentTermsDays: e.target.value })); clear("paymentTermsDays"); }}
              placeholder="Blank = business default (30). 0 = due on receipt"
              aria-invalid={!!errors.paymentTermsDays}
            />
            {errors.paymentTermsDays && <p className="text-xs text-destructive" role="alert">{errors.paymentTermsDays}</p>}
          </div>

          <div className="space-y-2">
            <Label htmlFor="notes">Notes</Label>
            <Textarea
              id="notes"
              value={formData.notes}
              onChange={(e) => setFormData(prev => ({ ...prev, notes: e.target.value }))}
              placeholder="Additional notes (optional)"
              rows={3}
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={loading}>
              {loading ? "Creating..." : "Create Customer"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}