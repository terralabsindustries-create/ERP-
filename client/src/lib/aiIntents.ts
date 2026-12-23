import { NAVIGATION } from "@/components/layout/navigation";

/**
 * Turns what the person said or typed into a page to open.
 * Runs in the browser with no server call: it scores the sentence against each
 * page's title and a list of everyday words for it. Pages the login has no
 * permission for are never offered.
 */
export interface IntentPage {
  title: string;
  href: string;
  group: string;
  keywords: string[];
  permission?: string | string[];
  ownerOnly?: boolean;
  orgViewOnly?: boolean;
}

const KEYWORDS: Record<string, string[]> = {
  "/": ["home", "dashboard", "overview", "summary", "today", "kpi", "business"],
  "/production": ["production", "board", "kanban", "press", "floor", "work in progress", "wip"],
  "/calendar": ["calendar", "schedule", "deadline", "due date", "events"],
  "/customers": ["customer", "customers", "client", "clients", "party", "parties", "buyer"],
  "/estimator": ["estimate", "estimator", "costing", "calculate price", "price calculator"],
  "/quotations": ["quotation", "quotations", "quote", "quotes", "proposal"],
  "/sales-orders": ["sales order", "sales orders", "orders", "order"],
  "/product-rates": ["rate", "rates", "pricing", "price list", "products", "product"],
  "/discounts": ["discount", "discounts", "offer", "coupon"],
  "/portal": ["portal", "customer portal", "share link"],
  "/emergency-orders": ["rush", "urgent", "emergency", "express"],
  "/jobs": ["job", "jobs", "ticket", "tickets", "job card", "job tickets"],
  "/walk-in-jobs": ["walk in", "walkin", "counter", "counter jobs", "retail"],
  "/proofing": ["proof", "proofing", "approval", "artwork"],
  "/designer-timer": ["design time", "designer", "timer", "design hours"],
  "/delivery": ["delivery", "dispatch", "shipping", "courier", "deliver"],
  "/invoices": ["invoice", "invoices", "bill", "bills", "billing", "sales"],
  "/recurring-invoices": ["recurring", "subscription invoice", "repeat invoice", "monthly invoice"],
  "/bill-review": ["bill review", "review bills", "approve invoice", "approvals"],
  "/payments": ["payment", "payments", "paid", "received"],
  "/payment-collections": ["collection", "collections", "collect", "cash collection"],
  "/collection-verification": ["day end", "verification", "verify collection", "closing"],
  "/payment-reminders": ["reminder", "reminders", "overdue", "outstanding", "dues", "pending payment"],
  "/accounts": ["account", "accounts", "ledger", "books", "accounting", "general ledger", "balance"],
  "/account-reconciliation": ["reconcile", "reconciliation", "bank statement"],
  "/gstin-audit": ["gstin", "gst audit", "gst number"],
  "/tally": ["tally", "export tally"],
  "/costs": ["cost", "costs", "profit", "margin", "profitability"],
  "/reports": ["report", "reports", "analytics", "insights", "statistics"],
  "/gst-reports": ["gst", "gst return", "gstr", "tax return", "tax"],
  "/inventory": ["inventory", "stock", "paper", "materials", "paper stock", "warehouse"],
  "/vendors": ["vendor", "vendors", "supplier", "suppliers"],
  "/purchase-orders": ["purchase order", "purchase orders", "po", "buy"],
  "/purchase-bills": ["purchase bill", "purchase bills", "supplier bill", "expenses"],
  "/team": ["team", "team overview", "everyone", "staff overview"],
  "/staff": ["staff", "tasks", "task", "todo", "to do", "assignments"],
  "/employees": ["employee", "employees", "hr", "human resources", "people"],
  "/attendance": ["attendance", "present", "absent", "punch", "check in"],
  "/leaves": ["leave", "leaves", "time off", "vacation", "holiday"],
  "/payroll": ["payroll", "salary", "salaries", "wages", "payslip"],
  "/users": ["user", "users", "roles", "role", "permissions", "access", "login"],
  "/whatsapp": ["whatsapp", "message", "messages", "chat"],
  "/hsn-codes": ["hsn", "hsn code"],
  "/hsn-defaults": ["hsn defaults", "sac defaults"],
  "/sac-codes": ["sac", "sac code"],
  "/settings": ["setting", "settings", "preferences", "company profile", "configure"],
  "/activity-log": ["activity", "activity log", "audit", "history", "logs"],
  "/subscription": ["plan", "billing plan", "upgrade", "subscribe"],
};

const EXTRA_PAGES: IntentPage[] = [
  { title: "Settings", href: "/settings", group: "Account", keywords: KEYWORDS["/settings"], permission: "Settings" },
  { title: "Activity Log", href: "/activity-log", group: "Account", keywords: KEYWORDS["/activity-log"], permission: "Activity Log" },
];

export const INTENT_PAGES: IntentPage[] = [
  ...NAVIGATION.flatMap((g) =>
    g.items.map((i) => ({
      title: i.title,
      href: i.href,
      group: g.label,
      keywords: KEYWORDS[i.href] ?? [],
      permission: i.permission,
      ownerOnly: i.ownerOnly,
      orgViewOnly: i.orgViewOnly,
    })),
  ),
  ...EXTRA_PAGES,
];

const FILLER = new Set([
  "show", "me", "open", "go", "to", "take", "pull", "up", "the", "a", "an", "please", "my", "all", "of", "for",
  "page", "screen", "view", "see", "display", "get", "give", "i", "want", "need", "can", "you", "let", "us", "let's", "check", "find", "list", "what", "is", "are", "whats", "what's",
]);

const normalise = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
const stem = (w: string) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);

export interface IntentMatch { page: IntentPage; score: number }

export interface IntentResult {
  /** Clear single winner: open it straight away. */
  best: IntentMatch | null;
  /** Other close pages, offered as buttons when the sentence is ambiguous. */
  alternatives: IntentMatch[];
  /** What the person said, minus "show me the …". Passed to the page as ?q= when it names something. */
  rest: string;
}

export function resolveIntent(
  text: string,
  canOpen: (page: IntentPage) => boolean,
): IntentResult {
  const phrase = normalise(text);
  const words = phrase.split(" ").filter(Boolean);
  const content = words.filter((w) => !FILLER.has(w));
  const contentStems = new Set(content.map(stem));
  const contentPhrase = content.join(" ");

  const matches: IntentMatch[] = [];
  for (const page of INTENT_PAGES) {
    if (!canOpen(page)) continue;
    const title = normalise(page.title);
    let score = 0;
    if (contentPhrase && contentPhrase === title) score += 100;
    else if (contentPhrase && phrase.includes(title)) score += 60 + title.length;
    for (const w of title.split(" ")) if (contentStems.has(stem(w))) score += 8;
    for (const kw of page.keywords) {
      const k = normalise(kw);
      if (!k) continue;
      if (contentPhrase === k) score += 40;
      else if (` ${phrase} `.includes(` ${k} `)) score += 20 + k.split(" ").length * 6;
      else if (k.split(" ").every((w) => contentStems.has(stem(w)))) score += 14;
    }
    if (score > 0) matches.push({ page, score });
  }
  matches.sort((a, b) => b.score - a.score);

  const best = matches[0] ?? null;
  const clear = best && (matches.length === 1 || best.score >= matches[1].score * 1.4);
  return {
    best: clear ? best : null,
    alternatives: clear ? [] : matches.slice(0, 4),
    rest: contentPhrase,
  };
}

export const SUGGESTIONS = [
  "Show me invoices",
  "Open the production board",
  "Who is overdue on payments?",
  "Paper stock",
  "Customers",
  "GST returns",
];
