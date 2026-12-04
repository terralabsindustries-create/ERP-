import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import apiClient, { type JobReadyTemplate } from "@/lib/apiClient";
import { useToast } from "@/hooks/use-toast";
import type { MetaTemplate } from "./whatsappMeta";

const KEY_LABEL: Record<string, string> = { customerName: "Customer name", jobTitle: "Job title", jobNumber: "Job number", businessName: "Your business name" };
const FREE_TEXT = "";
const keyOf = (t: { name: string; language: string }) => `${t.name}|${t.language}`;
const bodyVariables = (t?: MetaTemplate) => {
  const body = (t?.components || []).find((c: { type?: string }) => String(c.type).toUpperCase() === "BODY");
  return new Set(String(body?.text || "").match(/\{\{(\d+)\}\}/g) || []).size;
};

/**
 * Which approved template "Tell the customer it's ready" uses
 * (POST /api/whatsapp/settings/job-ready-template). Without one, the notice
 * is free text, which WhatsApp delivers only within 24 hours of the
 * customer's last message.
 */
export function JobReadyTemplateSetting({ templates, canEdit }: { templates: MetaTemplate[]; canEdit: boolean }) {
  const { toast } = useToast();
  const [saved, setSaved] = useState<JobReadyTemplate | null>(null);
  const [starterName, setStarterName] = useState("job_ready");
  const [keys, setKeys] = useState<string[]>(Object.keys(KEY_LABEL));
  const [choice, setChoice] = useState(FREE_TEXT);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    apiClient.getJobReadyTemplate().then((r) => {
      setSaved(r.template);
      setStarterName(r.starterName || "job_ready");
      if (r.contextKeys?.length) setKeys(r.contextKeys);
      setChoice(r.template ? keyOf(r.template) : FREE_TEXT);
      setMapping(r.template?.mapping || {});
    }).catch(() => undefined);
  }, []);

  const approved = useMemo(() => templates.filter((t) => t.status === "APPROVED"), [templates]);
  const selected = approved.find((t) => keyOf(t) === choice);
  const count = bodyVariables(selected);
  const isStarter = selected?.name === starterName;
  const savedMissing = saved && !approved.some((t) => keyOf(t) === keyOf(saved));

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const body = selected
        ? { metaTemplateName: selected.name, metaTemplateLanguage: selected.language, ...(isStarter ? {} : { templateVariableMapping: mapping }) }
        : { metaTemplateName: "" };
      const r = await apiClient.setJobReadyTemplate(body);
      setSaved(r.template);
      if (r.template?.mapping) setMapping(r.template.mapping);
      toast({ title: r.template ? `Job-ready notices use “${r.template.name}”` : "Job-ready notices go as free text" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Not saved");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="overflow-hidden rounded-xl border bg-card shadow-card">
      <div className="border-b px-4 py-3">
        <h2 className="text-sm font-semibold">Job-ready notices</h2>
        <p className="text-xs text-muted-foreground">
          {saved ? `Uses the approved template “${saved.name}”: reaches customers at any time.` : "Free text: delivered only to customers who messaged you in the last 24 hours."}
        </p>
      </div>
      <div className="space-y-3 px-4 py-3">
        {savedMissing && (
          <p className="text-xs text-warning-strong" role="status">“{saved?.name}” is no longer approved on this account, so notices using it will fail. Choose another template.</p>
        )}
        <div className="space-y-1">
          <Label htmlFor="job-ready-template">Template</Label>
          <select
            id="job-ready-template"
            value={choice}
            disabled={!canEdit || busy}
            onChange={(e) => { setChoice(e.target.value); setMapping({}); setError(""); }}
            className="flex h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
          >
            <option value={FREE_TEXT}>No template: free text (24-hour window only)</option>
            {approved.map((t) => <option key={keyOf(t)} value={keyOf(t)}>{t.name} ({t.language})</option>)}
          </select>
          {!approved.some((t) => t.name === starterName) && (
            <p className="text-xs text-muted-foreground">Add “{starterName}” under Templates the ERP sends; it can be chosen here once Meta approves it.</p>
          )}
        </div>
        {selected && !isStarter && count > 0 && (
          <div className="grid gap-2 sm:grid-cols-2">
            {Array.from({ length: count }, (_, i) => String(i + 1)).map((n) => (
              <div key={n} className="space-y-1">
                <Label htmlFor={`job-ready-var-${n}`}>{`Variable {{${n}}}`}</Label>
                <select
                  id={`job-ready-var-${n}`}
                  value={mapping[n] || ""}
                  disabled={!canEdit || busy}
                  onChange={(e) => setMapping((m) => ({ ...m, [n]: e.target.value }))}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                >
                  <option value="">Choose a value</option>
                  {keys.map((k) => <option key={k} value={k}>{KEY_LABEL[k] || k}</option>)}
                </select>
              </div>
            ))}
          </div>
        )}
        {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
        {canEdit && (
          <Button size="sm" onClick={save} loading={busy} disabled={choice === (saved ? keyOf(saved) : FREE_TEXT) && (isStarter || !selected || JSON.stringify(mapping) === JSON.stringify(saved?.mapping || {}))}>
            Save
          </Button>
        )}
      </div>
    </section>
  );
}
