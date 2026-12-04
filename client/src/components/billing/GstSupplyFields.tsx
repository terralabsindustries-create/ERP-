import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { GST_STATES } from "@/lib/gstStates";

/**
 * Place of supply, reverse charge and the design charge's SAC for a bill.
 * Place of supply left on "Automatic" is taken by the server from the
 * customer's GSTIN, then their state, then (within the state) the business's
 * own state. The server validates all three (state code, 6-digit SAC).
 */
export function GstSupplyFields({
  idPrefix,
  placeOfSupply,
  onPlaceOfSupplyChange,
  reverseCharge,
  onReverseChargeChange,
  designChargeSacCode,
  onDesignChargeSacCodeChange,
  showSac,
  customerHint,
}: {
  idPrefix: string;
  placeOfSupply: string;
  onPlaceOfSupplyChange: (code: string) => void;
  reverseCharge: boolean;
  onReverseChargeChange: (v: boolean) => void;
  designChargeSacCode: string;
  onDesignChargeSacCodeChange: (v: string) => void;
  /** Show the SAC field (when there is a design charge). */
  showSac: boolean;
  /** e.g. "Customer GSTIN 32… (Kerala)", shown under Automatic. */
  customerHint?: string;
}) {
  const sacInvalid = !!designChargeSacCode && !/^\d{6}$/.test(designChargeSacCode);
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-pos`}>Place of supply</Label>
        <Select value={placeOfSupply || "auto"} onValueChange={(v) => onPlaceOfSupplyChange(v === "auto" ? "" : v)}>
          <SelectTrigger id={`${idPrefix}-pos`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="max-h-72">
            <SelectItem value="auto">Automatic (from the customer)</SelectItem>
            {GST_STATES.map((s) => (
              <SelectItem key={s.code} value={s.code}>
                {s.code} – {s.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {!placeOfSupply && customerHint && <p className="text-xs text-muted-foreground">{customerHint}</p>}
      </div>
      {showSac && (
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-sac`}>Design charge SAC</Label>
          <Input
            id={`${idPrefix}-sac`}
            inputMode="numeric"
            maxLength={6}
            placeholder="6 digits, e.g. 998391"
            value={designChargeSacCode}
            aria-invalid={sacInvalid || undefined}
            onChange={(e) => onDesignChargeSacCodeChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
          />
          {sacInvalid && <p className="text-xs text-destructive-strong">SAC is 6 digits.</p>}
        </div>
      )}
      <div className="flex items-center gap-2 pt-6">
        <Checkbox id={`${idPrefix}-rc`} checked={reverseCharge} onCheckedChange={(v) => onReverseChargeChange(v === true)} />
        <Label htmlFor={`${idPrefix}-rc`} className="font-normal">Reverse charge applies</Label>
      </div>
    </div>
  );
}
