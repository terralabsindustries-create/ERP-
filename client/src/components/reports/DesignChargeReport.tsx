import { useEffect, useState } from "react";
import { format } from "date-fns";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatCard } from "@/components/common/StatTile";
import apiClient from "@/lib/apiClient";
import { formatINR } from "@/lib/printWorkflow";

interface Row {
  employeeId: string | null;
  name: string;
  employeeCode: string;
  designation: string;
  hasLogin: boolean;
  jobs: number;
  amount: number;
}
interface Data {
  year: number;
  month: number | null;
  employees: Row[];
  totals: { jobs: number; amount: number };
  source: string;
}

const csvCell = (v: unknown) => {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Design charge earned by each employee — GET /api/reports/design-charges/employees. */
export function DesignChargeReport({ month, onMonthChange, canExport }: { month: string; onMonthChange: (m: string) => void; canExport: boolean }) {
  const [period, setPeriod] = useState<"month" | "year">("month");
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);

  const year = Number(month.slice(0, 4));
  const mon = Number(month.slice(5, 7));

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setData(null);
    apiClient
      .getEmployeeDesignCharges(year, period === "month" ? mon : undefined)
      .then((res) => !cancelled && setData(res as Data))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : "The design charge report could not be loaded."));
    return () => {
      cancelled = true;
    };
  }, [year, mon, period]);

  const label = period === "month" ? format(new Date(`${month}-01T00:00:00`), "MMMM yyyy") : String(year);
  const withCharge = data?.employees.filter((e) => e.amount > 0) ?? [];

  const exportCsv = () => {
    if (!data) return;
    const rows: unknown[][] = [
      ["Design charge by employee", label],
      [],
      ["Employee", "Code", "Designation", "Jobs", "Design charge (before GST)"],
      ...data.employees.map((e) => [e.name, e.employeeCode, e.designation, e.jobs, e.amount]),
      [],
      ["Total", "", "", data.totals.jobs, data.totals.amount]
    ];
    const url = window.URL.createObjectURL(new Blob([rows.map((r) => r.map(csvCell).join(",")).join("\n")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `design-charge-employees-${period === "month" ? month : year}.csv`;
    a.click();
    window.URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="dc-period">Period</Label>
          <Select value={period} onValueChange={(v) => setPeriod(v as "month" | "year")}>
            <SelectTrigger id="dc-period" className="w-32"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="month">Month</SelectItem>
              <SelectItem value="year">Whole year</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="dc-month">{period === "month" ? "Month" : "Year (of this month)"}</Label>
          <Input id="dc-month" type="month" value={month} onChange={(e) => e.target.value && onMonthChange(e.target.value)} className="w-44" />
        </div>
        {canExport && (
          <Button variant="outline" onClick={exportCsv} disabled={!data}>
            <Download /> CSV
          </Button>
        )}
      </div>

      {error ? (
        <p className="text-sm text-destructive-strong">{error}</p>
      ) : !data ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <StatCard label={`Design charge · ${label}`} value={formatINR(data.totals.amount)} hint="Before GST" />
            <StatCard label="Jobs with a design charge" value={String(data.totals.jobs)} />
            <StatCard label="Employees with a charge" value={String(withCharge.length)} hint={`of ${data.employees.length} listed`} />
          </div>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Design charge by employee</CardTitle>
              <p className="text-sm text-muted-foreground">{data.source}</p>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="px-5 py-2.5 font-medium">Employee</th>
                      <th className="px-5 py-2.5 font-medium">Designation</th>
                      <th className="px-5 py-2.5 text-right font-medium">Jobs</th>
                      <th className="px-5 py-2.5 text-right font-medium">Design charge</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.employees.length === 0 && (
                      <tr><td colSpan={4} className="px-5 py-6 text-center text-muted-foreground">No employees or design charges found.</td></tr>
                    )}
                    {data.employees.map((e) => (
                      <tr key={e.employeeId ?? e.name} className="border-b last:border-0">
                        <td className="px-5 py-2.5">
                          {e.name}
                          {e.employeeCode && <span className="ml-2 text-xs text-muted-foreground">{e.employeeCode}</span>}
                        </td>
                        <td className="px-5 py-2.5 text-muted-foreground">{e.designation || "—"}{!e.hasLogin && " · no login linked"}</td>
                        <td className="px-5 py-2.5 text-right">{e.jobs || "—"}</td>
                        <td className="px-5 py-2.5 text-right">{e.amount > 0 ? formatINR(e.amount) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                  {data.employees.length > 0 && (
                    <tfoot>
                      <tr className="font-semibold">
                        <td className="px-5 py-2.5" colSpan={2}>Total</td>
                        <td className="px-5 py-2.5 text-right">{data.totals.jobs}</td>
                        <td className="px-5 py-2.5 text-right">{formatINR(data.totals.amount)}</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
