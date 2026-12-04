import { useCallback, useEffect, useState } from "react";
import { BadgeCheck, Eye, FileCheck2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState } from "@/components/common/EmptyState";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageShell } from "@/components/layout/PageShell";
import { DataCard, DataTable, EntityCell, Pagination, SearchField, StatusPill, Toolbar, ViewTabs, type Column } from "@/components/data";
import { ViewInvoiceDialog } from "@/components/invoices/ViewInvoiceDialog";
import { APPROVAL_META, approvalOf } from "@/components/invoices/InvoiceApprovalPanel";
import { useToast } from "@/hooks/use-toast";
import { useDebounced } from "@/hooks/useDebounced";
import apiClient, { type ApprovalQueueRow } from "@/lib/apiClient";
import { fmtDate, fmtDateTime, formatINR } from "@/lib/format";

type Tab = "pending" | "rejected" | "approved";
const PAGE_SIZE = 25;

/**
 * The printing team's review queue: bills awaiting approval (oldest first),
 * bills sent back, and those approved. Open a bill to check it in full (with
 * remarks), or approve / reject it from the list. Route: /bill-review, for
 * the admin and "Invoicing: Approve" logins; the API enforces the same.
 */
export default function BillReview() {
  const { toast } = useToast();
  const [tab, setTab] = useState<Tab>("pending");
  const [search, setSearch] = useState("");
  const q = useDebounced(search.trim(), 300);
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<ApprovalQueueRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [viewing, setViewing] = useState<ApprovalQueueRow | null>(null);
  const [rejecting, setRejecting] = useState<ApprovalQueueRow | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.getApprovalQueue({ status: tab, search: q || undefined, page, limit: PAGE_SIZE });
      setRows(res.invoices);
      setTotal(res.pagination.total);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, [tab, q, page]);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => setPage(1), [tab, q]);

  const approve = async (r: ApprovalQueueRow) => {
    setBusy(r._id);
    try {
      await apiClient.approveInvoice(r._id);
      toast({ title: `${r.invoiceNumber} approved` });
      load();
    } catch (e) {
      toast({ title: "Not approved", description: e instanceof Error ? e.message : undefined, variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };
  const reject = async () => {
    if (!rejecting) return;
    setBusy(rejecting._id);
    try {
      await apiClient.rejectInvoice(rejecting._id, reason.trim());
      toast({ title: `${rejecting.invoiceNumber} sent back` });
      setRejecting(null);
      setReason("");
      load();
    } catch (e) {
      toast({ title: "Not rejected", description: e instanceof Error ? e.message : undefined, variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  const creator = (r: ApprovalQueueRow) => (typeof r.userId === "object" && r.userId ? r.userId.fullName : "") || "—";
  const columns: Column<ApprovalQueueRow>[] = [
    { id: "invoice", header: "Bill", cell: (r) => <span className="font-mono text-[13px] font-semibold text-primary">{r.invoiceNumber}</span>, className: "w-[150px]" },
    { id: "customer", header: "Customer & job", cell: (r) => <EntityCell avatar={r.customerName || "?"} title={r.customerName || "—"} subtitle={r.jobTitle || ""} />, className: "min-w-[220px]" },
    { id: "by", header: "Raised by", cell: (r) => <span>{creator(r)}<span className="block text-xs text-muted-foreground">{fmtDateTime(r.createdAt)}</span></span>, hideBelow: "md" },
    { id: "date", header: "Bill date", cell: (r) => fmtDate(r.invoiceDate), hideBelow: "lg" },
    { id: "amount", header: "Amount", align: "right", cell: (r) => <span className="font-semibold">{formatINR(r.totalAmount || 0)}</span> },
    {
      id: "review",
      header: "Review",
      cell: (r) => (
        <div className="flex flex-col items-start gap-1">
          <StatusPill tone={APPROVAL_META[approvalOf(r)].tone}>{APPROVAL_META[approvalOf(r)].label}</StatusPill>
          {r.approval?.note && approvalOf(r) === "rejected" && <span className="max-w-[220px] truncate text-xs text-muted-foreground" title={r.approval.note}>{r.approval.note}</span>}
        </div>
      ),
      className: "w-[170px]"
    }
  ];

  return (
    <PageShell>
      <PageHeader eyebrow="Billing & finance" title="Bill review" description="The printing team checks each bill before it can be downloaded, sent or paid against. Every decision is kept in the bill's review history." />
      <ViewTabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "pending", label: "Awaiting approval", tone: "warning" },
          { value: "rejected", label: "Sent back", tone: "danger" },
          { value: "approved", label: "Approved" }
        ]}
      />
      <DataCard
        toolbar={<Toolbar search={<SearchField value={search} onChange={setSearch} placeholder="Search bill no., customer or job" />} />}
        footer={!loading && total > PAGE_SIZE && <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} noun="bills" />}
      >
        <DataTable
          error={error}
          onRetry={load}
          columns={columns}
          rows={rows}
          rowKey={(r) => r._id}
          loading={loading}
          onRowClick={(r) => setViewing(r)}
          actions={(r) => [
            { label: "Open bill", icon: Eye, onClick: () => setViewing(r) },
            { label: "Approve", icon: BadgeCheck, onClick: () => approve(r), hidden: tab === "approved" || busy === r._id },
            { label: "Reject (send back)", icon: XCircle, onClick: () => { setReason(""); setRejecting(r); }, hidden: tab !== "pending" }
          ]}
          actionsLabel={(r) => `Review actions for ${r.invoiceNumber}`}
          mobile={(r) => (
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-3">
                <span className="truncate font-medium">{r.customerName}</span>
                <span className="num font-semibold">{formatINR(r.totalAmount || 0)}</span>
              </div>
              <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                <span className="font-mono">{r.invoiceNumber} · {creator(r)}</span>
                <StatusPill tone={APPROVAL_META[approvalOf(r)].tone}>{APPROVAL_META[approvalOf(r)].label}</StatusPill>
              </div>
            </div>
          )}
          empty={<EmptyState compact icon={FileCheck2} title={tab === "pending" ? "Nothing waiting for review" : tab === "rejected" ? "No bills sent back" : "No approved bills here"} description={q ? "Try another search." : undefined} />}
        />
      </DataCard>

      <ViewInvoiceDialog
        open={!!viewing}
        onOpenChange={(o) => !o && setViewing(null)}
        invoice={viewing as never}
        onInvoiceUpdated={load}
      />

      <Dialog open={!!rejecting} onOpenChange={(o) => !o && setRejecting(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Send {rejecting?.invoiceNumber} back</DialogTitle>
            <DialogDescription>Say what needs changing. The person who raised it sees this on the bill.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="reject-reason">What needs changing?</Label>
            <Textarea id="reject-reason" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejecting(null)}>Cancel</Button>
            <Button variant="destructive" disabled={reason.trim().length < 3} loading={busy === rejecting?._id} onClick={reject}>
              Reject
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}
