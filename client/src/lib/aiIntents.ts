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
  "/": ["home", "dashboard", "overview", "summary", "today", "kpi", "business", "ഡാഷ്ബോർഡ്", "ഹോം", "ഇന്നത്തെ കണക്ക്"],
  "/production": ["production", "board", "kanban", "press", "floor", "work in progress", "wip", "പ്രൊഡക്ഷൻ", "ബോർഡ്"],
  "/calendar": ["calendar", "schedule", "deadline", "due date", "events", "കലണ്ടർ", "ഷെഡ്യൂൾ"],
  "/customers": ["customer", "customers", "client", "clients", "party", "parties", "buyer", "കസ്റ്റമർ", "ഉപഭോക്താവ്", "ഇടപാടുകാർ", "പാർട്ടി"],
  "/estimator": ["estimate", "estimator", "costing", "calculate price", "price calculator"],
  "/quotations": ["quotation", "quotations", "quote", "quotes", "proposal", "ക്വട്ടേഷൻ", "ക്വോട്ട്"],
  "/sales-orders": ["sales order", "sales orders", "orders", "order", "ഓർഡർ"],
  "/product-rates": ["rate", "rates", "pricing", "price list", "products", "product"],
  "/discounts": ["discount", "discounts", "offer", "coupon"],
  "/portal": ["portal", "customer portal", "share link"],
  "/emergency-orders": ["rush", "urgent", "emergency", "express"],
  "/jobs": ["job", "jobs", "ticket", "tickets", "job card", "job tickets", "ജോബ്", "ജോലി", "ജോബ് ടിക്കറ്റ്"],
  "/walk-in-jobs": ["walk in", "walkin", "counter", "counter jobs", "retail"],
  "/proofing": ["proof", "proofing", "approval", "artwork", "പ്രൂഫ്"],
  "/designer-timer": ["design time", "designer", "timer", "design hours"],
  "/delivery": ["delivery", "dispatch", "shipping", "courier", "deliver", "ഡെലിവറി", "ഡിസ്പാച്ച്"],
  "/invoices": ["invoice", "invoices", "bill", "bills", "billing", "sales", "ഇൻവോയ്സ്", "ബിൽ", "ബില്ല്"],
  "/recurring-invoices": ["recurring", "subscription invoice", "repeat invoice", "monthly invoice"],
  "/bill-review": ["bill review", "review bills", "approve invoice", "approvals"],
  "/payments": ["payment", "payments", "paid", "received", "പേയ്മെന്റ്", "പണം", "പേയ്‌മെന്റ്"],
  "/payment-collections": ["collection", "collections", "collect", "cash collection"],
  "/collection-verification": ["day end", "verification", "verify collection", "closing"],
  "/payment-reminders": ["reminder", "reminders", "overdue", "outstanding", "dues", "pending payment", "ബാക്കി", "കുടിശ്ശിക", "റിമൈൻഡർ"],
  "/accounts": ["account", "accounts", "ledger", "books", "accounting", "general ledger", "balance", "അക്കൗണ്ട്", "കണക്ക്"],
  "/account-reconciliation": ["reconcile", "reconciliation", "bank statement"],
  "/gstin-audit": ["gstin", "gst audit", "gst number"],
  "/tally": ["tally", "export tally"],
  "/costs": ["cost", "costs", "profit", "margin", "profitability"],
  "/reports": ["report", "reports", "analytics", "insights", "statistics", "റിപ്പോർട്ട്"],
  "/gst-reports": ["gst", "gst return", "gstr", "tax return", "tax", "ജിഎസ്ടി", "ടാക്സ്"],
  "/inventory": ["inventory", "stock", "paper", "materials", "paper stock", "warehouse", "സ്റ്റോക്ക്", "പേപ്പർ", "സാധനങ്ങൾ"],
  "/vendors": ["vendor", "vendors", "supplier", "suppliers", "വിതരണക്കാർ", "സപ്ലയർ"],
  "/purchase-orders": ["purchase order", "purchase orders", "po", "buy", "പർച്ചേസ് ഓർഡർ"],
  "/purchase-bills": ["purchase bill", "purchase bills", "supplier bill", "expenses", "പർച്ചേസ് ബിൽ"],
  "/team": ["team", "team overview", "everyone", "staff overview"],
  "/staff": ["staff", "tasks", "task", "todo", "to do", "assignments", "സ്റ്റാഫ്", "ടാസ്ക്", "ജോലിക്കാർ"],
  "/employees": ["employee", "employees", "hr", "human resources", "people", "ജീവനക്കാർ", "എംപ്ലോയി"],
  "/attendance": ["attendance", "present", "absent", "punch", "check in", "ഹാജർ", "അറ്റൻഡൻസ്"],
  "/leaves": ["leave", "leaves", "time off", "vacation", "holiday", "ലീവ്", "അവധി"],
  "/payroll": ["payroll", "salary", "salaries", "wages", "payslip", "ശമ്പളം", "പേറോൾ"],
  "/users": ["user", "users", "roles", "role", "permissions", "access", "login", "യൂസർ", "ഉപയോക്താവ്"],
  "/whatsapp": ["whatsapp", "message", "messages", "chat", "വാട്സ്ആപ്പ്", "വാട്സാപ്പ്"],
  "/hsn-codes": ["hsn", "hsn code"],
  "/hsn-defaults": ["hsn defaults", "sac defaults"],
  "/sac-codes": ["sac", "sac code"],
  "/settings": ["setting", "settings", "preferences", "company profile", "configure", "സെറ്റിംഗ്സ്", "ക്രമീകരണം"],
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
  "page", "screen", "view", "see", "display", "get", "give", "i", "want", "need", "കാണിക്കൂ", "തുറക്കൂ", "കാണിക്കുക", "തുറക്കുക", "എനിക്ക്", "ഒന്ന", "ഒന്ന്", "വേണം", "പറയൂ", "can", "you", "let", "us", "let's", "check", "find", "list", "what", "is", "are", "whats", "what's",
]);

const normalise = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s]/gu, " ").replace(/\s+/g, " ").trim();
const isMalayalam = (s: string) => /[\u0D00-\u0D7F]/.test(s);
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
      // Malayalam words take endings (ഇൻവോയ്സ് → ഇൻവോയ്സുകൾ, the final virama becomes a vowel sign), so match the stem.
      else if (isMalayalam(k) ? phrase.includes(k.replace(/\u0D4D$/, "")) : ` ${phrase} `.includes(` ${k} `)) score += 20 + k.split(" ").length * 6;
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
