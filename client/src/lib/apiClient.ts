import { printPdf, saveFile, type PdfFile, type PrintOutcome } from "./printPdf";
import { emitDataChanged } from './dataEvents';

// In the Electron app the backend runs on this machine on a port picked at
// startup, so the preload hands us the address. In a browser `serpyDesktop` does
// not exist and this falls straight through to the build-time value.
const desktopApiBase = (globalThis as any).serpyDesktop?.apiBaseUrl;

// The local backend, for `vite` (dev server) and `vite build --mode development`.
// A production build without VITE_API_URL is refused by vite.config.ts, so the
// hosted app can never fall back to an API on the visitor's own machine.
const LOCAL_API = 'https://api.carbonprintflow.com/api';
const forceLocalDevApi = import.meta.env.DEV && import.meta.env.VITE_FORCE_LOCAL === 'true';

export const BASE_URL: string =
  desktopApiBase ||
  (forceLocalDevApi ? LOCAL_API : null) ||
  import.meta.env.VITE_API_URL ||
  (import.meta.env.MODE === 'production'
    ? (() => {
        throw new Error('This build has no API address: set VITE_API_URL and build again.');
      })()
    : LOCAL_API);

// The server makes a PDF in well under a second; this is only for a stalled connection.
const PDF_TIMEOUT_MS = 45_000;

export type OwnerListParams = Record<string, string | number | undefined>;
export interface OwnerPage<T> { items: T[]; pagination: { page: number; limit: number; total: number; pages: number } }
export type OwnerSubscriptionStatus = 'paid' | 'trial' | 'legacy' | 'expired';
export interface OwnerSubscription {
  status: OwnerSubscriptionStatus; isActive: boolean; plan: string; months: number | null;
  startDate: string | null; endDate: string | null; daysLeft: number | null; expiringSoon: boolean;
}
export interface OwnerBusiness {
  id: string; name: string; ownerName: string | null; ownerEmail: string | null; plan: string; subscription: OwnerSubscription;
  users: number; enabledUsers: number; invitedUsers: number; disabledUsers: number;
  activeUsers7d: number; activeUsers30d: number; actions7d: number; actions30d: number;
  lastActivityAt: string | null; createdAt: string | null;
}
export interface OwnerUser {
  id: string; fullName: string; email: string; role: string; status: 'active' | 'invited' | 'disabled';
  lastSignInAt: string | null; lastUsedAt: string | null; lastActiveAt: string | null; createdAt: string;
  business: { id: string; name: string }; event?: 'app_use' | 'sign_in';
}
export interface OwnerAuditEvent {
  id: string; createdAt: string; business: { id: string | null; name: string }; actor: string | null;
  action: string; description: string; entityType: string; actionType: string; severity: 'low' | 'medium' | 'high' | 'critical';
}
export interface OwnerSubscriptionSummary { paid: number; trial: number; legacy: number; expired: number; expiringSoon: number; expiringSoonDays: number }
export type OwnerSubscriptionRow = OwnerSubscription & { id: string; name: string; ownerEmail: string | null; users: number };
export interface OwnerOverview {
  generatedAt: string;
  definitions: Record<'business' | 'enabledUser' | 'activeUser' | 'activeBusiness' | 'auditAction' | 'usage' | 'subscription', string>;
  totals: {
    businesses: number; activeBusinesses7d: number; activeBusinesses30d: number; users: number; enabledUsers: number; invitedUsers: number;
    disabledUsers: number; activeUsers7d: number; activeUsers30d: number; actions1d: number; actions7d: number; actions30d: number;
    newBusinesses7d: number; newBusinesses30d: number;
  };
  subscriptions: OwnerSubscriptionSummary;
  recentSignups: { id: string; name: string; ownerEmail: string | null; plan: string; status: OwnerSubscriptionStatus; createdAt: string | null }[];
  recentAudit: OwnerAuditEvent[];
}
export interface OwnerBusinessDetail {
  business: OwnerBusiness; usersByRole: Record<string, number>; users: OwnerUser[];
  purchases: { id: string; packId: string; months: number; amountPaise: number; currency: string; status: string; paidAt: string | null; createdAt: string; refundedPaise: number; disputeStatus: string }[];
  topEntities30d: { entityType: string; count: number }[]; recentAudit: OwnerAuditEvent[];
}

interface ApiResponse<T = any> {
  status: 'success' | 'error';
  message?: string;
  data?: T;
  errors?: string[];
}

/** How a request failed, so screens can show the right message (never "no records"). */
export type ApiErrorKind = 'timeout' | 'network' | 'auth' | 'forbidden' | 'not_found' | 'validation' | 'subscription' | 'server' | 'cancelled';

export interface ApiError extends Error {
  status?: number;
  kind?: ApiErrorKind;
  code?: string;
}

export const errorKindForStatus = (status: number): ApiErrorKind =>
  status === 401 ? 'auth'
    : status === 402 ? 'subscription'
      : status === 403 ? 'forbidden'
        : status === 404 ? 'not_found'
          : status === 400 || status === 409 || status === 422 ? 'validation'
            : 'server';

export interface JobCard {
  _id: string;
  title: string;
  status: string;
  priority?: string;
  dueDate?: string;
  customerName?: string;
  customerId?: { _id?: string; name?: string; company?: string } | null;
  printSpecs?: { paperType?: string; quantity?: number; printSize?: string };
}

export interface CreditNoteLine { invoiceLineRef: string; itemName: string; quantity: number; taxableValue: number; gstRate: number; total: number }
export interface CreditNoteRecord {
  _id: string;
  noteType: 'credit' | 'debit';
  noteNumber: string;
  status: 'draft' | 'issued' | 'cancelled';
  noteDate: string;
  invoiceId: string;
  invoiceNumber: string;
  totalAmount: number;
  appliedToInvoice?: number;
  unappliedAmount?: number;
  items: CreditNoteLine[];
}
export interface CreditableLine {
  invoiceLineRef: string; itemName: string; unit?: string; gstRate: number; quantity: number;
  taxableValue: number; creditableValue: number; creditableQuantity: number;
}

export interface JobBoard {
  counts: Record<string, number>;
  totals: {
    all: number; open: number; preProduction: number; inProduction: number; readyForDispatch: number;
    delivered: number; cancelled: number; overdue: number; dueToday: number; rush: number;
  };
  jobs: JobCard[];
  truncated: boolean;
}

/** Ordinary requests give up after this long; PDFs have their own, longer limit. */
export const REQUEST_TIMEOUT_MS = 30_000;

class ApiClient {
  private baseURL: string;
  private token: string | null = null;
  private inflight = new Map<string, Promise<unknown>>();

  constructor(baseURL: string = BASE_URL) {
    this.baseURL = baseURL;
    this.token = localStorage.getItem('token');
  }

  private async request<T>(
    endpoint: string,
    options: RequestInit = {}
  ): Promise<T> {
    const url = `${this.baseURL}${endpoint}`;
    
    // Always get the latest token from localStorage
    const currentToken = localStorage.getItem('token');

    // Create AbortController for timeout
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    // A caller's own signal (React Query cancels when a page unmounts) aborts too.
    const callerSignal = options.signal;
    if (callerSignal) {
      if (callerSignal.aborted) controller.abort();
      else callerSignal.addEventListener('abort', () => controller.abort(), { once: true });
    }

    // Caller options first, so the merged headers (with the token) and the
    // timeout signal are not replaced by a caller's own `headers`.
    const config: RequestInit = {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(currentToken && { Authorization: `Bearer ${currentToken}` }),
        ...options.headers,
      },
      signal: controller.signal,
    };

    try {
      const response = await fetch(url, config);
      clearTimeout(timeoutId);

      // A proxy error page or an empty reply is not JSON; report it plainly.
      let data: ApiResponse<T>;
      try {
        data = await response.json();
      } catch {
        if (!response.ok) throw new Error(response.status >= 500 ? 'The server is not responding. Please try again in a moment.' : `Request failed (${response.status})`);
        data = {} as ApiResponse<T>;
      }

      if (!response.ok) {
        if (response.status === 402 && (data as any).code === 'SUBSCRIPTION_EXPIRED') {
          window.dispatchEvent(new Event('subscription:expired'));
        }
        // The session ended (token expired or the login was removed): sign out
        // everywhere instead of failing every request with the same error.
        if (response.status === 401 && currentToken && !endpoint.startsWith('/auth/') && !endpoint.startsWith('/portal/')) {
          this.clearToken();
          window.dispatchEvent(new CustomEvent('auth:expired'));
        }
        const err = new Error(data.message || 'API request failed') as any;
        err.status = response.status;
        err.kind = errorKindForStatus(response.status);
        err.details = (data as any).details;
        err.stockCheck = (data as any).stockCheck;
        err.code = (data as any).code;
        err.fieldErrors = Array.isArray((data as any).errors) ? (data as any).errors : undefined;
        throw err;
      }

      // Anything that changed data tells mounted screens to refresh (lib/dataEvents.ts).
      if (options.method && options.method !== 'GET' && !endpoint.startsWith('/auth/')) emitDataChanged(endpoint);

      // If the API returns data directly, return it
      // For auth endpoints, return the full response to preserve token
      if (endpoint.includes('/auth/')) {
        return data as unknown as T;
      }
      return data.data || (data as unknown as T);
    } catch (error: any) {
      clearTimeout(timeoutId);
      if (error.name === 'AbortError') {
        // Aborted by the caller (page left, newer search) rather than by the timeout.
        if (options.signal?.aborted) {
          const cancelled = new Error('Request cancelled') as ApiError;
          cancelled.kind = 'cancelled';
          throw cancelled;
        }
        const timeout = new Error('The server took too long to answer. Please try again.') as ApiError;
        timeout.kind = 'timeout';
        throw timeout;
      }
      if (!error.kind) {
        // fetch itself failed: offline, DNS, CORS or the connection dropped.
        if (error instanceof TypeError) {
          const network = new Error('Could not reach the server. Check your connection and try again.') as ApiError;
          network.kind = 'network';
          console.error(`API Error (${endpoint}):`, error);
          throw network;
        }
        error.kind = 'server';
      }
      console.error(`API Error (${endpoint}):`, error);
      throw error;
    }
  }

  // Authentication methods
  async login(email: string, password: string) {
    const response = await this.request<{ user: any; token: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    
    
    // The backend returns token at root level, not in response.token
    if (response && typeof response === 'object' && 'token' in response) {
      this.setToken(response.token);
      return {
        user: (response as any).data?.user || (response as any).user,
        token: response.token
      };
    }
    
    return response;
  }

  /** Emails a 6-digit reset code. Answers the same whether or not the address has an account. */
  async requestPasswordReset(email: string) {
    return this.post<{ message: string; data?: { expiresIn: number; resendIn: number } }>('/auth/forgot-password', { email });
  }

  async resetPassword(email: string, otp: string, newPassword: string) {
    return this.post<{ message: string }>('/auth/reset-password', { email, otp, newPassword });
  }

  async register(email: string, password: string, fullName: string, phone?: string, companyName?: string) {
    const response = await this.request<{ user: any; token: string }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password, fullName, phone, companyName }),
    });
    
    
    // The backend returns token at root level, not in response.token
    if (response && typeof response === 'object' && 'token' in response) {
      this.setToken(response.token);
      return {
        user: (response as any).data?.user || (response as any).user,
        token: response.token
      };
    }
    
    return response;
  }

  async logout() {
    await this.request('/auth/logout', { method: 'POST' });
    this.clearToken();
  }

  async getCurrentUser() {
    const response = await this.request<any>('/auth/me');
    // Extract user from the response data structure
    return response?.data?.user || response?.user || response;
  }

  // Utility methods
  setToken(token: string) {
    this.token = token;
    localStorage.setItem('token', token);
  }

  clearToken() {
    this.token = null;
    localStorage.removeItem('token');
  }

  // Generic CRUD methods
  async get<T>(endpoint: string, params?: Record<string, any>): Promise<T> {
    // Leave out empty values instead of sending "undefined" or "null".
    const clean = params ? Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)])) : {};
    const searchParams = new URLSearchParams(clean).toString();
    const url = searchParams ? `${endpoint}${endpoint.includes('?') ? '&' : '?'}${searchParams}` : endpoint;

    // Identical GETs already in flight share one request: several components
    // asking for the same list on the same render cause one network call.
    const key = `${localStorage.getItem('token') || ''}|${url}`;
    const pending = this.inflight.get(key);
    if (pending) return pending as Promise<T>;
    const promise = this.request<T>(url).finally(() => this.inflight.delete(key));
    this.inflight.set(key, promise);
    return promise;
  }

  /** A GET that the caller can cancel (React Query passes its signal). Not deduplicated. */
  async getWithSignal<T>(endpoint: string, params: Record<string, any> | undefined, signal?: AbortSignal): Promise<T> {
    const clean = params ? Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)])) : {};
    const searchParams = new URLSearchParams(clean).toString();
    const url = searchParams ? `${endpoint}${endpoint.includes('?') ? '&' : '?'}${searchParams}` : endpoint;
    return this.request<T>(url, { signal });
  }

  /**
   * Every record of a paged list endpoint, fetched 100 at a time — for pickers
   * and exports, which must not stop at the first page. `key` names the array
   * in the response (e.g. "customers"); endpoints that answer with a bare
   * array need no key.
   */
  async listAll<T = any>(endpoint: string, key?: string, params: Record<string, any> = {}, max = 5000): Promise<T[]> {
    const pageSize = 100;
    const rowsOf = (res: any): T[] => (Array.isArray(res) ? res : (key ? res?.[key] : null) || []);
    const first: any = await this.get(endpoint, { ...params, page: 1, limit: pageSize });
    const all: T[] = rowsOf(first);
    if (all.length < pageSize) return all;

    // When the endpoint reports its page count, fetch the remaining pages a few
    // at a time instead of one after another (each page is a round trip).
    // `pages` where an endpoint reports it; otherwise these list endpoints use `total` for the page count.
    const pages = Number(first?.pagination?.pages ?? first?.pagination?.total);
    if (Number.isFinite(pages) && pages > 1) {
      const last = Math.min(pages, Math.ceil(max / pageSize));
      for (let start = 2; start <= last; start += 4) {
        const batch = await Promise.all(
          Array.from({ length: Math.min(4, last - start + 1) }, (_, i) => this.get(endpoint, { ...params, page: start + i, limit: pageSize }))
        );
        for (const res of batch) all.push(...rowsOf(res));
      }
      return all.slice(0, max);
    }

    for (let page = 2; all.length < max; page++) {
      const rows = rowsOf(await this.get(endpoint, { ...params, page, limit: pageSize }));
      all.push(...rows);
      if (rows.length < pageSize) break;
    }
    return all;
  }

  async post<T>(endpoint: string, data?: any): Promise<T> {
    return this.request<T>(endpoint, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async put<T>(endpoint: string, data?: any): Promise<T> {
    return this.request<T>(endpoint, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  }

  async delete<T>(endpoint: string): Promise<T> {
    return this.request<T>(endpoint, {
      method: 'DELETE',
    });
  }

  async patch<T>(endpoint: string, data?: any): Promise<T> {
    return this.request<T>(endpoint, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  // Business entity methods
  // Customers

   

  async getCustomer(params?: { status?: string; search?: string; page?: number; limit?: number }) {
    return this.get(`/customers`, params);
  }

  async createCustomer(data: any) {
    return this.post('/customers', data);
  }

  async updateCustomer(id: string, data: any) {
    return this.put(`/customers/${id}`, data);
  }

  /** Deactivates the customer (history is kept). */
  async deleteCustomer(id: string) {
    return this.delete(`/customers/${id}`);
  }

  async reactivateCustomer(id: string) {
    return this.patch(`/customers/${id}/reactivate`);
  }

  /** Permanent delete; the server refuses when the customer has invoices, jobs, quotations or payments. */
  async deleteCustomerPermanently(id: string) {
    return this.delete(`/customers/${id}?permanent=true`);
  }

  // Jobs
  async getJobs(params?: { status?: string; priority?: string; search?: string; page?: number; limit?: number }) {
    return this.get('/jobs', params);
  }

  async getJob(id: string) {
    return this.get(`/jobs/${id}`);
  }

  /** Stage counts, every open job as a light card, and the latest deliveries (one request). */
  async getJobBoard(signal?: AbortSignal) {
    return this.getWithSignal<JobBoard>('/jobs/board', undefined, signal);
  }

  async createJob(data: any) {
    return this.post('/jobs', data);
  }

  async updateJob(id: string, data: any) {
    return this.put(`/jobs/${id}`, data);
  }

  async deleteJob(id: string) {
    return this.delete(`/jobs/${id}`);
  }

  async updateJobStatus(id: string, status: string, remarks?: string, exemption?: { reason: string }) {
    return this.post(`/jobs/${id}/update-status`, { status, remarks, ...(exemption ? { skipProof: true, skipProofReason: exemption.reason } : {}) });
  }
  async getJobProofStatus(id: string) {
    return this.get<JobProofStatus>(`/jobs/${id}/proof-status`);
  }

  async assignJob(id: string, operatorId: string, operatorName: string) {
    return this.post(`/jobs/${id}/assign`, { operatorId, operatorName });
  }

  async updateFlowStage(id: string, stage: string, remarks?: string) {
    return this.post(`/jobs/${id}/update-flow-stage`, { stage, remarks });
  }

  async getJobStats() {
    return this.get('/jobs/stats/dashboard');
  }

  async getCalendarJobStatus(year: number, month: number) {
    return this.get(`/jobs/calendar-status?year=${year}&month=${month}`);
  }

  async getDashboardStats() {
    return this.get('/dashboard/stats');
  }

  // Inventory Management
  async getInventory(params?: any) {
    return this.get('/inventory', params);
  }

  async getInventoryStats() {
    return this.get('/inventory/stats');
  }

  async createInventoryItem(data: any) {
    return this.post('/inventory', data);
  }
  async updateInventoryItem(id: string, data: any) {
    return this.put(`/inventory/${id}`, data);
  }

  async deleteInventoryItem(id: string) {
    return this.delete(`/inventory/${id}`);
  }

  /** Set the counted quantity of a stock item (recorded as a stock movement). */
  async adjustInventory(id: string, quantity: number, reason?: string, notes?: string) {
    return this.post(`/inventory/${id}/adjust`, { quantity, reason, notes });
  }

  /** Add (+) or take out (−) stock, recorded as a movement of the given type. */
  async moveStock(id: string, data: { change: number; type: 'purchase' | 'adjustment' | 'return' | 'damage' | 'sale'; reason?: string; reference?: string; notes?: string }) {
    return this.post(`/inventory/${id}/adjust`, data);
  }

  async updateStaff(id: string, data: any) {
    return this.put(`/users/${id}`, data);
  }

  // Staff Email and Password Management
  async changeStaffEmail(staffId: string, newEmail: string) {
    return this.put(`/staff/${staffId}/email`, { newEmail });
  }

  async changeStaffPassword(staffId: string, newPassword: string) {
    return this.put(`/staff/${staffId}/password`, { newPassword });
  }

  async getStaffList(params?: { search?: string; isActive?: boolean }) {
    const searchParams = params ? new URLSearchParams() : new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null) {
          searchParams.append(key, value.toString());
        }
      });
    }
    const queryString = searchParams ? '?' + searchParams.toString() : '';
    return this.get(`/staff/list${queryString}`);
  }

  // Schedule Management
  async getStaffSchedule(staffId: string, params?: any) {
    const queryString = params ? '?' + new URLSearchParams(params).toString() : '';
    return this.get(`/staff/${staffId}/schedule${queryString}`);
  }

  async saveStaffSchedule(staffId: string, schedules: any[]) {
    return this.post(`/staff/${staffId}/schedule`, { schedules });
  }

  async updateStaffSchedule(staffId: string, scheduleId: string, data: any) {
    return this.put(`/staff/${staffId}/schedule/${scheduleId}`, data);
  }

  async deleteStaffSchedule(staffId: string, scheduleId: string) {
    return this.delete(`/staff/${staffId}/schedule/${scheduleId}`);
  }

  async getScheduleOverview(params?: any) {
    const queryString = params ? '?' + new URLSearchParams(params).toString() : '';
    return this.get(`/staff/schedule/overview${queryString}`);
  }

  // Tasks
  async getTasks(params?: any) {
    return this.get('/tasks', params);
  }

  async getTaskAssignees() {
    return this.get<Array<{ _id: string; fullName: string; role?: string }>>('/tasks/assignees');
  }

  async getTask(taskId: string) {
    return this.get(`/tasks/${taskId}`);
  }

  async getTaskStats() {
    return this.get('/tasks/stats');
  }

  async getTaskAnalytics() {
    return this.get('/tasks/analytics');
  }

  async getOverdueTasks() {
    return this.get('/tasks/overdue');
  }

  async getTasksByPriority(priority: string) {
    return this.get(`/tasks/by-priority/${priority}`);
  }

  async getTasksByStaff(staffId: string) {
    return this.get(`/tasks/by-staff/${staffId}`);
  }

  async createTask(data: any) {
    return this.post('/tasks', data);
  }

  async updateTask(taskId: string, data: any) {
    return this.put(`/tasks/${taskId}`, data);
  }

  async deleteTask(id: string) {
    return this.delete(`/tasks/${id}`);
  }

  async updateTaskStatus(id: string, status: string, notes?: string) {
    return this.put(`/tasks/${id}/status`, { status, notes });
  }

  async addComment(taskId: string, text: string) {
    return this.post(`/tasks/${taskId}/comments`, { text });
  }

  async updateTaskProgress(id: string, progress: number, actualHours?: number) {
    return this.put(`/tasks/${id}/progress`, { progress, actualHours });
  }

  async addTaskComment(id: string, text: string) {
    return this.post(`/tasks/${id}/comments`, { text });
  }

  // Reports
  async getRevenueReports(params?: any) {
    return this.get('/reports/revenue', params);
  }

  async getCustomerReport(month: string) {
    return this.get('/reports/customers', { month });
  }

  async getCustomerReportInvoices(customerId: string, month: string, page = 1) {
    return this.get(`/reports/customers/${customerId}/invoices`, { month, page: String(page) });
  }

  async getVendorReport(month: string) {
    return this.get('/reports/vendors', { month });
  }

  async getVendorReportBills(vendorId: string, month: string, page = 1) {
    return this.get(`/reports/vendors/${vendorId}/bills`, { month, page: String(page) });
  }

  /** Design charges per month of a year, from issued invoices and from quotations (kept apart). */
  async getEmployeeDesignCharges(year: number, month?: number) {
    return this.get('/reports/design-charges/employees', { year: String(year), ...(month ? { month: String(month) } : {}) });
  }

  async getDesignChargeReport(year: number) {
    return this.get('/reports/design-charges', { year: String(year) });
  }

  /** Email the monthly summary (built on the server, CSV attached). */
  async emailRevenueReport(data: { month: string; email: string; subject?: string; message?: string; notes?: string }) {
    return this.request<{ messageId: string }>('/reports/revenue/email', { method: 'POST', body: JSON.stringify(data) });
  }

  // HSN Code Management
  async getHsnCodes(params?: any) {
    const queryString = params ? '?' + new URLSearchParams(params).toString() : '';
    return this.get(`/hsn-codes${queryString}`);
  }

  async getHsnCode(id: string) {
    return this.get(`/hsn-codes/${id}`);
  }

  async createHsnCode(data: any) {
    return this.post('/hsn-codes', data);
  }

  async updateHsnCode(id: string, data: any) {
    return this.put(`/hsn-codes/${id}`, data);
  }

  async deleteHsnCode(id: string) {
    return this.delete(`/hsn-codes/${id}`);
  }

  async getHsnCategories() {
    return this.get('/hsn-codes/categories/list');
  }

  async getHsnGstRatesSummary() {
    return this.get('/hsn-codes/gst-rates/summary');
  }

  async bulkImportHsnCodes(data: any) {
    return this.post('/hsn-codes/bulk-import', { hsnCodes: data });
  }

  // SAC Code Management
  async getSacCodes(params?: any) {
    const queryString = params ? '?' + new URLSearchParams(params).toString() : '';
    return this.get(`/sac-codes${queryString}`);
  }

  async getSacCode(id: string) {
    return this.get(`/sac-codes/${id}`);
  }

  async createSacCode(data: any) {
    return this.post('/sac-codes', data);
  }

  async updateSacCode(id: string, data: any) {
    return this.put(`/sac-codes/${id}`, data);
  }

  async deleteSacCode(id: string) {
    return this.delete(`/sac-codes/${id}`);
  }

  async getSacCategories() {
    return this.get('/sac-codes/categories/list');
  }

  async getSacGstRatesSummary() {
    return this.get('/sac-codes/gst-rates/summary');
  }

  async bulkImportSacCodes(data: any) {
    return this.post('/sac-codes/bulk-import', { sacCodes: data });
  }

  // Vendor Management
  async getVendors(params?: any) {
    const queryString = params ? '?' + new URLSearchParams(params).toString() : '';
    return this.get(`/vendors${queryString}`);
  }

  async getVendor(id: string) {
    return this.get(`/vendors/${id}`);
  }

  async createVendor(data: any) {
    return this.post('/vendors', data);
  }

  async updateVendor(id: string, data: any) {
    return this.put(`/vendors/${id}`, data);
  }

  /** Permanent delete; the server refuses when the supplier has purchase history. */
  async deleteVendor(id: string) {
    return this.delete(`/vendors/${id}`);
  }

  async deactivateVendor(id: string) {
    return this.patch(`/vendors/${id}/deactivate`);
  }

  async reactivateVendor(id: string) {
    return this.patch(`/vendors/${id}/reactivate`);
  }

  async getVendorStats() {
    return this.get('/vendors/stats/summary');
  }

  // Purchase Bills
  async getPurchaseBills(params?: any) {
    const queryString = params ? '?' + new URLSearchParams(params).toString() : '';
    return this.get(`/purchase-bills${queryString}`);
  }

  async getPurchaseBill(id: string) {
    return this.get(`/purchase-bills/${id}`);
  }

  async createPurchaseBill(data: any) {
    return this.post('/purchase-bills', data);
  }

  async updatePurchaseBill(id: string, data: any) {
    return this.put(`/purchase-bills/${id}`, data);
  }

  async deletePurchaseBill(id: string) {
    return this.delete(`/purchase-bills/${id}`);
  }

  async getPurchaseBillStats() {
    return this.get('/purchase-bills/stats/summary');
  }

  /** Approved (ordered) purchase orders that have no bill yet. */
  async getBillableOrders() {
    return this.get('/purchase-bills/from-orders');
  }

  /** Generate the bills of approved purchase orders: these ones, or all that are waiting. */
  async generatePurchaseBills(purchaseOrderIds?: string[]) {
    return this.post('/purchase-bills/generate', purchaseOrderIds ? { purchaseOrderIds } : {});
  }

  /**
   * A server-made PDF (invoice, quotation, purchase bill), fetched fresh so it
   * always shows the document as last saved. `what` names it in errors.
   */
  /** Downloads any file the API returns (Excel, CSV, XML) and saves it, with the server's file name. */
  /** Downloads a generated file. With a body the request is a JSON POST. */
  async downloadExport(path: string, fallbackName: string, body?: unknown): Promise<void> {
    const token = localStorage.getItem('token');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PDF_TIMEOUT_MS);
    try {
      const response = await fetch(`${this.baseURL}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal
      });
      if (!response.ok) {
        let message = `Download failed (${response.status})`;
        try { message = (await response.json()).message || message; } catch { /* not JSON */ }
        const err = new Error(message) as ApiError;
        err.status = response.status;
        err.kind = errorKindForStatus(response.status);
        throw err;
      }
      const disposition = response.headers.get('content-disposition') || '';
      const named = /filename="?([^";]+)"?/i.exec(disposition)?.[1];
      saveFile({ blob: await response.blob(), filename: named || fallbackName } as PdfFile);
    } catch (error) {
      if (controller.signal.aborted) throw new Error('The download took too long. Try again.');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  private async fetchPdfFile(path: string, fallbackName: string, what: string, signal?: AbortSignal): Promise<PdfFile> {
    const token = localStorage.getItem('token');
    // A stalled connection must not leave a Print or Download spinning forever.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new DOMException('timeout', 'TimeoutError')), PDF_TIMEOUT_MS);
    const onAbort = () => controller.abort(signal?.reason);
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
    try {
      return await this.readPdfResponse(
        await fetch(`${this.baseURL}${path}`, {
          method: 'GET',
          headers: { 'Authorization': `Bearer ${token}` },
          signal: controller.signal,
        }),
        fallbackName,
        what
      );
    } catch (error) {
      if (signal?.aborted) throw new DOMException(`The ${what} PDF was cancelled`, 'AbortError');
      if (controller.signal.aborted) throw new Error(`The ${what} PDF took too long to arrive. Check the connection and try again.`);
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  private async readPdfResponse(response: Response, fallbackName: string, what: string): Promise<PdfFile> {
    if (!response.ok) {
      const contentType = response.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        const errorData = await response.json();
        throw new Error(errorData.message || `Failed to get the ${what} PDF: ${response.status}`);
      }
      throw new Error(`Failed to get the ${what} PDF: ${response.status} ${response.statusText}`);
    }
    const blob = await response.blob();
    if (blob.size === 0) throw new Error('PDF is empty - generation may have failed');
    // The server names the file after the document number, when the header is readable.
    const match = response.headers.get('content-disposition')?.match(/filename="(.+)"/);
    return { blob, filename: match?.[1] || fallbackName };
  }

  getPurchaseBillPdfFile(billId: string, billNumber?: string, signal?: AbortSignal): Promise<PdfFile> {
    return this.fetchPdfFile(`/purchase-bills/${billId}/pdf`, `PurchaseBill_${billNumber || billId}.pdf`, 'purchase bill', signal);
  }

  /** Saves the purchase bill PDF. Only ever called from an explicit Download action. */
  async downloadPurchaseBillPDF(billId: string, billNumber?: string) {
    saveFile(await this.getPurchaseBillPdfFile(billId, billNumber));
  }

  /** Opens the print dialog on the purchase bill PDF. Call it directly from a click handler (see printPdf). */
  printPurchaseBillPDF(billId: string, billNumber?: string): Promise<PrintOutcome> {
    return printPdf(() => this.getPurchaseBillPdfFile(billId, billNumber));
  }


  // Product rate master and sales orders. Prices come from the server (see lib/salesOrders.ts).
  async listProductRates(params?: Record<string, any>) { return this.get<{ products: any[]; pagination: { total: number; pages: number } }>('/product-rates', params); }
  async getProductRate(id: string) { return this.get<{ product: any }>(`/product-rates/${id}`); }
  async productRateMaterialTypes() { return this.get<{ materialTypes: string[] }>('/product-rates/material-types'); }
  async saveProductRate(id: string | null, data: any) { return id ? this.put(`/product-rates/${id}`, data) : this.post('/product-rates', data); }
  async deactivateProductRate(id: string) { return this.delete(`/product-rates/${id}`); }
  async priceOrder(data: any) { return this.post<{ lines: any[]; totals: any; partyType?: string; isInterState: boolean; customerState?: string }>('/product-rates/price', data); }
  async listSalesOrders(params?: Record<string, any>) { return this.get<{ orders: any[]; pagination: { total: number; pages: number }; counts: Record<string, number> }>('/sales-orders', params); }
  async getSalesOrder(id: string) { return this.get<{ order: import('./salesOrders').SalesOrderRecord }>(`/sales-orders/${id}`); }
  async salesOrderFromQuotation(id: string) { return this.get<{ quotationId: string; customerId?: string; customer?: { name: string; phone?: string; address?: string; gstNumber?: string }; existingOrder: string | null; lines: import('./salesOrders').QuotationLine[] }>(`/sales-orders/from-quotation/${id}`); }
  async saveSalesOrder(id: string | null, data: any) { return id ? this.put(`/sales-orders/${id}`, data) : this.post('/sales-orders', data); }
  async approveSalesOrder(id: string, note?: string) { return this.post(`/sales-orders/${id}/approve`, { note }); }
  async cancelSalesOrder(id: string, reason: string) { return this.post(`/sales-orders/${id}/cancel`, { reason }); }
  async deleteSalesOrder(id: string) { return this.delete(`/sales-orders/${id}`); }
  async salesOrderStage(id: string, stage: string, action: 'start' | 'complete' | 'skip', extra?: { reason?: string; assigneeId?: string }) { return this.post(`/sales-orders/${id}/stages/${stage}`, { action, ...extra }); }
  async invoiceSalesOrder(id: string) { return this.post<{ invoice: any }>(`/sales-orders/${id}/invoice`, {}); }

  // Purchase order documents. Nothing here downloads by itself: only the explicit actions do.
  getPurchaseOrderPdfFile(id: string, poNumber?: string, signal?: AbortSignal): Promise<PdfFile> {
    return this.fetchPdfFile(`/purchase-orders/${id}/pdf`, `PurchaseOrder_${poNumber || id}.pdf`, 'purchase order', signal);
  }

  async downloadPurchaseOrderPDF(id: string, poNumber?: string) {
    saveFile(await this.getPurchaseOrderPdfFile(id, poNumber));
  }

  printPurchaseOrderPDF(id: string, poNumber?: string): Promise<PrintOutcome> {
    return printPdf(() => this.getPurchaseOrderPdfFile(id, poNumber));
  }

  async sendPurchaseOrderEmail(id: string, recipientEmail?: string, message?: string) {
    return this.post(`/purchase-orders/${id}/send-email`, { recipientEmail: recipientEmail || undefined, message: message || undefined });
  }

  /** A purchase return: takes one received delivery back out of stock. */
  async returnPurchaseOrderDelivery(id: string, receiptId: string, reason: string) {
    return this.post(`/purchase-orders/${id}/receipts/${receiptId}/reverse`, { reason });
  }

  // Payment receipts (preview opens the PDF in a tab, print opens the print dialog, download saves it).
  getPaymentReceiptPdfFile(id: string, receiptNumber?: string, signal?: AbortSignal): Promise<PdfFile> {
    return this.fetchPdfFile(`/payments/${id}/receipt`, `Receipt_${receiptNumber || id}.pdf`, 'payment receipt', signal);
  }

  async downloadPaymentReceiptPDF(id: string, receiptNumber?: string) {
    saveFile(await this.getPaymentReceiptPdfFile(id, receiptNumber));
  }

  printPaymentReceiptPDF(id: string, receiptNumber?: string): Promise<PrintOutcome> {
    return printPdf(() => this.getPaymentReceiptPdfFile(id, receiptNumber));
  }

  // ---- Printing-team bill review (backend routes/invoiceApprovals.js)
  getApprovalQueue(params: { status?: 'pending' | 'rejected' | 'approved'; search?: string; page?: number; limit?: number }) {
    return this.get<{ invoices: ApprovalQueueRow[]; pagination: { page: number; limit: number; total: number } }>('/invoice-approvals/queue', params);
  }
  approveInvoice(id: string, note?: string) {
    return this.post<{ approval: InvoiceApproval }>(`/invoice-approvals/${id}/approve`, { note });
  }
  rejectInvoice(id: string, reason: string) {
    return this.post<{ approval: InvoiceApproval }>(`/invoice-approvals/${id}/reject`, { reason });
  }
  reopenInvoice(id: string, reason: string) {
    return this.post<{ approval: InvoiceApproval }>(`/invoice-approvals/${id}/reopen`, { reason });
  }
  getApprovalHistory(id: string) {
    return this.get<{ invoiceNumber: string; status: ApprovalStatus; approval: InvoiceApproval | null }>(`/invoice-approvals/${id}/history`);
  }
  getApprovalStats(params?: { from?: string; to?: string }) {
    return this.get<ApprovalCounts>('/invoice-approvals/stats', params);
  }
  getMyBillCounts(params?: { from?: string; to?: string }) {
    return this.get<ApprovalCounts>('/invoice-approvals/mine', params);
  }

  // ---- Remarks on jobs and bills (backend routes/remarks.js)
  getRemarks(entityType: 'job' | 'invoice', entityId: string, includeJob = false) {
    return this.get<{ remarks: RemarkRecord[]; canWrite: boolean }>('/remarks', { entityType, entityId, includeJob: includeJob ? '1' : undefined });
  }
  addRemark(data: { entityType: 'job' | 'invoice'; entityId: string; kind: RemarkKind; text: string }) {
    return this.post<{ remark: RemarkRecord }>('/remarks', data);
  }
  resolveRemark(id: string, resolved: boolean) {
    return this.patch<{ remark: RemarkRecord }>(`/remarks/${id}`, { resolved });
  }

  // ---- Job tickets: print, billing hold, customer notification
  getJobTicketPdfFile(id: string, title?: string, opts: { prices?: boolean } = {}): Promise<PdfFile> {
    return this.fetchPdfFile(`/jobs/${id}/pdf${opts.prices === false ? '?prices=0' : ''}`, `Job_ticket_${(title || id).replace(/[^\w-]+/g, '_')}.pdf`, 'job ticket');
  }
  async downloadJobTicketPDF(id: string, title?: string, opts: { prices?: boolean } = {}) {
    saveFile(await this.getJobTicketPdfFile(id, title, opts));
  }
  printJobTicketPDF(id: string, title?: string, opts: { prices?: boolean } = {}): Promise<PrintOutcome> {
    return printPdf(() => this.getJobTicketPdfFile(id, title, opts));
  }
  setJobBillingHold(id: string, hold: boolean, reason?: string) {
    return this.post<{ billingHold: JobBillingHold }>(`/jobs/${id}/billing-hold`, { hold, reason });
  }
  notifyJobReady(id: string, channels: ('whatsapp' | 'email')[], message?: string) {
    return this.post<{ results: Record<string, JobReadyResult> }>(`/jobs/${id}/notify-ready`, { channels, message });
  }
  /** Whether WhatsApp will send an approved template or free text, and earlier notices with their delivery status. */
  getJobNotifyOptions(id: string) {
    return this.get<JobNotifyOptions>(`/jobs/${id}/notify-ready`);
  }

  // ---- End-of-day collection verification (backend routes/paymentAccounts.js)
  verifyCollectionDay(accountId: string, data: { day: string; counted: number; note: string; adjust?: boolean }) {
    return this.post<{ verification: CollectionVerificationRecord }>(`/payment-accounts/${accountId}/verify-day`, data);
  }
  getCollectionVerifications(params: { from?: string; to?: string; accountId?: string }) {
    return this.get<{ verifications: CollectionVerificationRecord[] }>('/payment-accounts/verifications', params);
  }

  // Payment Management
  async getPayments(params?: any) {
    const queryString = params ? '?' + new URLSearchParams(params).toString() : '';
    return this.get(`/payments${queryString}`);
  }

  async getPayment(id: string) {
    return this.get(`/payments/${id}`);
  }

  async createPayment(data: any) {
    return this.post('/payments', data);
  }

  async updatePayment(id: string, data: any) {
    return this.put(`/payments/${id}`, data);
  }

  /**
   * Sets which invoices a payment pays. The list replaces the current one (an
   * invoice left out goes back on account); `version` is the payment's __v as
   * loaded, so a change made meanwhile by someone else is refused.
   */
  async setPaymentAllocations(id: string, allocations: { invoiceId: string; amount: number }[], version?: number) {
    return this.put(`/payments/${id}/allocations`, { allocations, version });
  }

  async deletePayment(id: string) {
    return this.delete(`/payments/${id}`);
  }

  async getPaymentStats() {
    return this.get('/payments/stats/summary');
  }

  async createCost(data: any) {
    return this.post('/costs', data);
  }

  async updateCost(id: string, data: any) {
    return this.put(`/costs/${id}`, data);
  }

  async deleteCost(id: string) {
    return this.delete(`/costs/${id}`);
  }

  // Quotation Management
  getQuotationPdfFile(id: string, quotationNumber?: string, signal?: AbortSignal): Promise<PdfFile> {
    return this.fetchPdfFile(`/quotations/${id}/pdf`, `Quotation_${quotationNumber || id}.pdf`, 'quotation', signal);
  }

  /** Saves the quotation PDF. Only ever called from an explicit Download action. */
  async downloadQuotationPDF(id: string, quotationNumber?: string) {
    saveFile(await this.getQuotationPdfFile(id, quotationNumber));
  }

  /** Opens the print dialog on the quotation PDF. Call it directly from a click handler (see printPdf). */
  printQuotationPDF(id: string, quotationNumber?: string): Promise<PrintOutcome> {
    return printPdf(() => this.getQuotationPdfFile(id, quotationNumber));
  }

  async getQuotations(params?: any) {
    const queryString = params ? '?' + new URLSearchParams(params).toString() : '';
    return this.get(`/quotations${queryString}`);
  }

  async getQuotation(id: string) {
    return this.get(`/quotations/${id}`);
  }

  async createQuotation(data: any) {
    return this.post('/quotations', data);
  }

  async updateQuotation(id: string, data: any) {
    return this.put(`/quotations/${id}`, data);
  }

  async updateQuotationStatus(id: string, status: string) {
    return this.patch(`/quotations/${id}/status`, { status });
  }

  async convertQuotationToInvoice(id: string) {
    return this.post(`/quotations/${id}/convert-to-invoice`, {});
  }

  async deleteQuotation(id: string) {
    return this.delete(`/quotations/${id}`);
  }

  async sendQuotationEmail(id: string, recipientEmail: string, message?: string) {
    return this.post(`/quotations/${id}/send-email`, { recipientEmail, message });
  }

  async sendQuotationWhatsApp(
    id: string,
    phone: string,
    metaTemplateName: string,
    templateVariableMapping?: Record<string, string>,
    metaTemplateLanguage?: string
  ) {
    return this.post(`/quotations/${id}/send-whatsapp`, {
      phone,
      metaTemplateName,
      metaTemplateLanguage,
      templateVariableMapping
    });
  }

  // Invoice Management
  async getInvoices(params?: any) {
    const queryString = params ? '?' + new URLSearchParams(params).toString() : '';
    return this.get(`/invoices${queryString}`);
  }

  async getJobsAwaitingInvoice(params?: { page?: number; limit?: number; search?: string }) {
    return this.get<{ jobs: any[]; pagination: { current: number; totalJobs: number } }>('/invoices/pending-jobs', params);
  }

  async getInvoice(id: string) {
    return this.get(`/invoices/${id}`);
  }

  async createInvoice(data: any) {
    // An idempotency key (one per form submission) makes a repeated submit
    // — a double click or Enter pressed twice — return the same invoice.
    const { idempotencyKey, ...body } = data || {};
    return this.request('/invoices', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: idempotencyKey ? { 'Idempotency-Key': String(idempotencyKey) } : undefined,
    });
  }

  async updateInvoice(id: string, data: any) {
    return this.put(`/invoices/${id}`, data);
  }

  async issueInvoice(id: string) {
    return this.patch<{ invoice: { invoiceNumber: string } }>(`/invoices/${id}/issue`, {});
  }

  // GST credit and debit notes (backend routes/creditNotes.js)
  getCreditNotes(params: { invoiceId?: string; customerId?: string; noteType?: string; status?: string; page?: number; limit?: number }) {
    return this.get<{ notes: CreditNoteRecord[]; pagination: { totalNotes: number } }>('/credit-notes', params);
  }

  getCreditableLines(invoiceId: string) {
    return this.get<{ invoice: { isInterState?: boolean; invoiceNumber: string; balanceAmount: number }; lines: CreditableLine[] }>(`/credit-notes/invoice/${invoiceId}/lines`);
  }

  createCreditNote(data: Record<string, unknown>) {
    return this.request<{ note: CreditNoteRecord; duplicate: boolean }>('/credit-notes', {
      method: 'POST',
      body: JSON.stringify(data),
      headers: data.idempotencyKey ? { 'Idempotency-Key': String(data.idempotencyKey) } : undefined,
    });
  }

  issueCreditNote(id: string) {
    return this.patch<{ note: CreditNoteRecord; invoice: { balanceAmount: number } }>(`/credit-notes/${id}/issue`, {});
  }

  cancelCreditNote(id: string, reason: string) {
    return this.patch<{ note: CreditNoteRecord }>(`/credit-notes/${id}/cancel`, { reason });
  }

  deleteCreditNote(id: string) {
    return this.delete(`/credit-notes/${id}`);
  }

  async downloadCreditNotePdf(id: string, noteNumber: string) {
    saveFile(await this.fetchPdfFile(`/credit-notes/${id}/pdf`, `${noteNumber}.pdf`, 'note'));
  }

  async deleteInvoice(id: string) {
    return this.delete(`/invoices/${id}`);
  }

  async getInvoiceStats() {
    return this.get('/invoices/stats/summary');
  }

  /** Counts and amounts for the invoice list's views (all / unpaid / overdue…). */
  async getInvoiceViewStats() {
    return this.get<{ stats: Record<string, number> }>('/invoices/stats/views');
  }

  async cancelInvoice(invoiceId: string, reason?: string) {
    return this.patch(`/invoices/${invoiceId}/cancel`, { reason });
  }

  async getInvoiceMovements(invoiceId: string) {
    return this.get(`/invoices/${invoiceId}/movements`);
  }

  /** Stock in/out history: { movements, pagination }. */
  async getInventoryMovements(filters?: { item?: string; type?: string; from?: string; to?: string; page?: number; limit?: number }) {
    return this.get(`/inventory/movements`, filters);
  }

  // Inventory Analytics
  async getInventoryAnalytics() {
    return this.get('/inventory/analytics');
  }

  async getLowStockReport() {
    return this.get('/inventory/reports/low-stock');
  }

  async getCriticalStockReport() {
    return this.get('/inventory/reports/critical-stock');
  }

  async getInventoryValuationReport(category?: string) {
    const params = new URLSearchParams();
    if (category) params.append('category', category);
    return this.get(`/inventory/reports/valuation?${params.toString()}`);
  }

  async getInventoryMovementSummaryReport(days?: number) {
    const params = new URLSearchParams();
    if (days) params.append('days', days.toString());
    return this.get(`/inventory/reports/movement-summary?${params.toString()}`);
  }

  async updatePurchaseOrderStatus(id: string, status: string, notes?: string) {
    return this.patch(`/purchase-orders/${id}/status`, { status, notes });
  }

  async deletePurchaseOrder(id: string) {
    return this.delete(`/purchase-orders/${id}`);
  }

  // Invoice PDF: one file, from the server, for download, print and sending.
  getInvoicePdfFile(invoiceId: string, signal?: AbortSignal): Promise<PdfFile> {
    return this.fetchPdfFile(`/invoices/${invoiceId}/pdf`, `Invoice_${invoiceId}.pdf`, 'invoice', signal);
  }

  async downloadInvoicePDF(invoiceId: string) {
    saveFile(await this.getInvoicePdfFile(invoiceId));
  }

  /**
   * Opens the browser's print dialog on the invoice PDF — the same file Download
   * saves. Call it directly from a click handler (see printPdf).
   */
  printInvoicePDF(invoiceId: string): Promise<PrintOutcome> {
    return printPdf(() => this.getInvoicePdfFile(invoiceId));
  }

  async sendInvoiceEmail(invoiceId: string, email: string, message?: string) {
    return this.post(`/invoices/${invoiceId}/send-email`, { email, message });
  }

  async sendInvoiceWhatsApp(
    invoiceId: string,
    phone: string,
    metaTemplateName: string,
    templateVariableMapping?: Record<string, string>,
    metaTemplateLanguage?: string
  ) {
    return this.post(`/invoices/${invoiceId}/send-whatsapp`, {
      phone,
      metaTemplateName,
      metaTemplateLanguage,
      templateVariableMapping
    });
  }

  async getInvoicePrintData(invoiceId: string) {
    return this.get(`/invoices/${invoiceId}/print-data`);
  }

  /**
   * Balance correction: sets the amount recorded straight on an invoice,
   * outside payments (money received before Carbon). Needs Invoicing: Correct
   * Balance and a reason; it is written to the Activity Log. Money received now
   * is recorded with createPayment instead.
   */
  async correctInvoiceBalance(invoiceId: string, data: { manualPaidAmount: number; reason: string }) {
    return this.patch(`/invoices/${invoiceId}/payment-status`, data);
  }

  // WhatsApp Integration
  /** Sends an approved Meta template; variables are {{1}}, {{2}}… by number. */
  async sendWhatsAppMessage(phoneNumber: string, templateId: string, variables: Record<string, string>, language?: string, customerId?: string) {
    return this.post('/whatsapp/send', { phoneNumber, templateId, variables, language, customerId });
  }

  // Meta WhatsApp API Integration
  async getWhatsAppSettings() {
    return this.get('/whatsapp/settings');
  }

  async setupWhatsApp(data: { enabled: boolean; wabaId: string; phoneNumberId: string; accessToken: string }) {
    return this.post('/whatsapp/settings', data);
  }

  async getMetaTemplates() {
    return this.get('/whatsapp/meta-templates');
  }

  async createMetaTemplate(data: { name: string; language: string; category: string; components: any[] }) {
    return this.post('/whatsapp/meta-templates', data);
  }

  async deleteMetaTemplate(name: string) {
    return this.delete(`/whatsapp/meta-templates/${encodeURIComponent(name)}`);
  }

  /** The connected number as Meta reports it; fails with Meta's own message when the token or IDs are wrong. */
  async getWhatsAppAccount() {
    return this.get<any>('/whatsapp/account');
  }

  /** The templates the ERP's invoice, quotation and reminder sends are written for. */
  async getWhatsAppStarterTemplates() {
    return this.get<any>('/whatsapp/starter-templates');
  }

  // The approved template "your job is ready" notices use (null = free text, 24-hour window only)
  getJobReadyTemplate() {
    return this.get<{ template: JobReadyTemplate | null; starterName: string; contextKeys: string[] }>('/whatsapp/settings/job-ready-template');
  }
  setJobReadyTemplate(data: { metaTemplateName: string; metaTemplateLanguage?: string; templateVariableMapping?: Record<string, string> }) {
    return this.post<{ template: JobReadyTemplate | null }>('/whatsapp/settings/job-ready-template', data);
  }

  // WhatsApp Embedded Signup
  async exchangeWhatsAppToken(code: string, wabaId: string, phoneNumberId: string) {
    return this.post<any>('/embedded-signup/exchange-token', {
      code,
      waba_id: wabaId,
      phone_number_id: phoneNumberId
    });
  }

  async getEmbeddedSignupStatus() {
    return this.get<any>('/embedded-signup/status');
  }

  async resetEmbeddedSignupConfiguration() {
    return this.delete<any>('/embedded-signup/reset');
  }

  // Payment Reminders
  async getPaymentReminderStats() {
    return this.get('/payment-reminders/stats');
  }

  async getOverdueInvoices() {
    return this.get('/payment-reminders/overdue-invoices');
  }

  async getPaymentReminders(params?: { status?: string; customerId?: string; startDate?: string; endDate?: string; page?: number; limit?: number }) {
    return this.get('/payment-reminders', params);
  }

  async sendPaymentReminder(invoiceId: string, templateOverride?: { metaTemplateName?: string; metaTemplateLanguage?: string; templateVariableMapping?: Record<string, string> }) {
    return this.post(`/payment-reminders/send/${invoiceId}`, templateOverride || {});
  }

  async sendBulkPaymentReminders() {
    return this.post('/payment-reminders/send-bulk');
  }

  async getPaymentReminderSettings() {
    return this.get('/payment-reminders/settings');
  }

  async updatePaymentReminderSettings(data: any) {
    return this.put('/payment-reminders/settings', data);
  }

  // Accounts Management
  async getAccountTransactions(params?: any) {
    const queryString = params ? '?' + new URLSearchParams(params).toString() : '';
    return this.get(`/accounts/transactions${queryString}`);
  }

  async getAccountBalances() {
    return this.get('/accounts/balances');
  }

  async getBankReconciliation(params?: { accountName?: string; statementDate?: string }) {
    return this.get('/accounts/reconciliation', params);
  }

  async getBankReconciliationDetail(id: string) {
    return this.get(`/accounts/reconciliation/${id}`);
  }

  async saveBankReconciliation(data: { accountName: string; statementDate: string; closingBalance: number; transactionIds: string[] }) {
    return this.post('/accounts/reconciliation', data);
  }

  async getCheques(params?: any) {
    const queryString = params ? '?' + new URLSearchParams(params).toString() : '';
    return this.get(`/accounts/cheques${queryString}`);
  }

  async createAccountTransaction(data: any) {
    return this.post('/accounts/transactions', data);
  }

  async updateAccountTransaction(id: string, data: any) {
    return this.put(`/accounts/transactions/${id}`, data);
  }

  async deleteAccountTransaction(id: string) {
    return this.delete(`/accounts/transactions/${id}`);
  }

  async getAccountStats() {
    return this.get('/accounts/stats/summary');
  }

  /** Income, expense and net of completed entries dated in [startDate, endDate). */
  async getAccountPeriodTotals(params: { startDate: string; endDate: string }) {
    return this.get(`/accounts/stats/period?${new URLSearchParams(params).toString()}`);
  }

  async getAccountReportSummary(period: string = 'month') {
    return this.get(`/accounts/reports/summary?period=${period}`);
  }

  async getAccountLedger(params?: any) {
    const queryString = params ? '?' + new URLSearchParams(params).toString() : '';
    return this.get(`/accounts/ledger${queryString}`);
  }

  async downloadAccountReport(params?: any) {
    const queryString = params ? '?' + new URLSearchParams(params).toString() : '';
    const url = `${this.baseURL}/accounts/reports/export${queryString}`;

    // Get the current token
    const currentToken = localStorage.getItem('token');

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          ...(currentToken && { Authorization: `Bearer ${currentToken}` }),
        },
      });

      if (!response.ok) {
        throw new Error('Failed to download report');
      }

      // Get the filename from Content-Disposition header or use default
      const contentDisposition = response.headers.get('Content-Disposition');
      let filename = 'transactions-report.xlsx';
      if (contentDisposition) {
        const filenameMatch = contentDisposition.match(/filename="?(.+)"?/);
        if (filenameMatch) {
          filename = filenameMatch[1];
        }
      }

      // Create blob and download
      const blob = await response.blob();
      const downloadUrl = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(downloadUrl);

      return { status: 'success', message: 'Report downloaded successfully' };
    } catch (error) {
      console.error('Download report error:', error);
      throw error;
    }
  }

  // Files

  // Calendar & Events - Complete Implementation
  async getEvents(params?: any) {
    const queryString = params ? '?' + new URLSearchParams(params).toString() : '';
    return this.get(`/calendar/events${queryString}`);
  }

  async getEvent(id: string) {
    return this.get(`/calendar/events/${id}`);
  }

  async createEvent(data: any) {
    return this.post('/calendar/events', data);
  }

  async updateEvent(id: string, data: any) {
    return this.put(`/calendar/events/${id}`, data);
  }

  async deleteEvent(id: string) {
    return this.delete(`/calendar/events/${id}`);
  }

  async getEventsInRange(startDate: string, endDate: string) {
    return this.get(`/calendar/events/range/${startDate}/${endDate}`);
  }

  async getUpcomingEvents(limit?: number) {
    const queryString = limit ? `?limit=${limit}` : '';
    return this.get(`/calendar/events/upcoming${queryString}`);
  }

  async getOverdueEvents() {
    return this.get('/calendar/events/overdue');
  }

  async updateEventStatus(id: string, status: string) {
    return this.put(`/calendar/events/${id}/status`, { status });
  }

  async getCalendarStats() {
    return this.get('/calendar/stats/summary');
  }

  async setDiscountRuleActive(id: string, isActive: boolean) {
    return this.patch(`/discounts/rules/${id}/active`, { isActive });
  }

  /** Best discount for a customer and order amount: { discountAmount, appliedRule: { name, label } | null }. */
  async calculateDiscount(customerId: string, amount: number) {
    return this.post('/discounts/calculate', { customerId, amount });
  }

  // Customer Portal — staff side (issue / list / revoke personal links)
  async createPortalAccess(data: { customerId: string; expiresInDays?: number; sendEmail?: boolean }) {
    return this.post('/portal/access', data);
  }

  async getPortalAccessLinks(params?: { customerId?: string }) {
    return this.get('/portal/access', params);
  }

  async revokePortalAccess(id: string) {
    return this.delete(`/portal/access/${id}`);
  }

  // Customer Portal — customer side. These run without a staff login: the
  // session token from POST /portal/session goes in X-Portal-Session.
  private async portalFetch<T>(endpoint: string, sessionToken: string | null, init: RequestInit = {}): Promise<T> {
    const headers: Record<string, string> = {};
    if (!(init.body instanceof FormData)) headers['Content-Type'] = 'application/json';
    if (sessionToken) headers['X-Portal-Session'] = sessionToken;
    const response = await fetch(`${this.baseURL}${endpoint}`, { ...init, headers: { ...headers, ...(init.headers as Record<string, string>) } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const err = new Error(data.message || 'Portal request failed') as Error & { status?: number; code?: string };
      err.status = response.status;
      err.code = data.code;
      throw err;
    }
    return (data.data ?? data) as T;
  }

  async openPortalSession(linkToken: string) {
    return this.portalFetch<{
      sessionToken: string;
      expiresAt: string;
      customer: { name: string; email?: string; phone?: string; company?: string };
      business: { name: string | null };
    }>('/portal/session', null, { method: 'POST', body: JSON.stringify({ token: linkToken }) });
  }

  async portalLogout(sessionToken: string) {
    return this.portalFetch('/portal/logout', sessionToken, { method: 'POST' });
  }

  async getPortalCustomerData(sessionToken: string) {
    return this.portalFetch<{ customer: unknown; sessionExpiresAt: string }>('/portal/customer-data', sessionToken);
  }

  async getPortalOrders(sessionToken: string) {
    return this.portalFetch<{ jobs: unknown[] }>('/portal/orders?limit=50', sessionToken);
  }

  async getPortalInvoices(sessionToken: string) {
    return this.portalFetch<{ invoices: unknown[] }>('/portal/invoices?limit=50', sessionToken);
  }

  async getPortalDeliveries(sessionToken: string) {
    return this.portalFetch<{ deliveries: unknown[] }>('/portal/deliveries?limit=50', sessionToken);
  }

  async getPortalFiles(sessionToken: string) {
    return this.portalFetch<{ files: unknown[] }>('/portal/files?limit=50', sessionToken);
  }

  async getPortalStats(sessionToken: string) {
    return this.portalFetch<{ stats: { totalOrders: number; openOrders: number; unpaidInvoices: number; outstandingBalance: number } }>('/portal/stats/summary', sessionToken);
  }

  async uploadPortalFile(sessionToken: string, file: File, category?: string, description?: string, jobId?: string) {
    const formData = new FormData();
    formData.append('file', file);
    if (category) formData.append('category', category);
    if (description) formData.append('description', description);
    if (jobId) formData.append('jobId', jobId);
    return this.portalFetch<{ file: unknown }>('/portal/upload-file', sessionToken, { method: 'POST', body: formData });
  }

  /** Download a portal file as a Blob (the session token cannot go in a link). */
  async downloadPortalFile(sessionToken: string, fileId: string) {
    const response = await fetch(`${this.baseURL}/portal/files/${fileId}/download`, { headers: { 'X-Portal-Session': sessionToken } });
    if (!response.ok) throw new Error('The file could not be downloaded');
    return response.blob();
  }

  // Notifications
  async getNotifications() {
    return this.get<{ items: unknown[]; unreadCount: number; alerts: unknown[] }>('/notifications');
  }

  async markNotificationRead(id: string) {
    return this.post(`/notifications/${id}/read`);
  }

  async markAllNotificationsRead() {
    return this.post('/notifications/read-all');
  }

  // Team workload and evaluation (admin, or managers who see all staff data)
  async getTeamOverview(days = 30, team?: string) {
    return this.get<unknown>('/team/overview', team ? { days, team } : { days });
  }

  async getTeamMember(userId: string, days = 30) {
    return this.get<unknown>(`/team/members/${userId}`, { days });
  }

  // Jobs the current login handles or has tasks on
  async getMyJobs() {
    return this.get<{ jobs: unknown[] }>('/jobs/mine');
  }

  // Activity Log - Complete Implementation
  async getActivityLog(params?: any) {
    const queryString = params ? '?' + new URLSearchParams(params).toString() : '';
    return this.get(`/activity-log${queryString}`);
  }

  async getActivityLogEntry(id: string) {
    return this.get(`/activity-log/${id}`);
  }

  async getEntityActivity(entityType: string, entityId: string, params?: any) {
    const queryString = params ? '?' + new URLSearchParams(params).toString() : '';
    return this.get(`/activity-log/entity/${entityType}/${entityId}${queryString}`);
  }

  async getUserActivity(userId: string, params?: any) {
    const queryString = params ? '?' + new URLSearchParams(params).toString() : '';
    return this.get(`/activity-log/user/${userId}${queryString}`);
  }

  async getActivityStats(days?: number) {
    const queryString = days ? `?days=${days}` : '';
    return this.get(`/activity-log/stats/summary${queryString}`);
  }

  async getRecentActivity(limit?: number) {
    const queryString = limit ? `?limit=${limit}` : '';
    return this.get(`/activity-log/recent${queryString}`);
  }

  async getCriticalActivity(params?: any) {
    const queryString = params ? '?' + new URLSearchParams(params).toString() : '';
    return this.get(`/activity-log/critical${queryString}`);
  }

  async deleteActivityLogEntry(id: string) {
    return this.delete(`/activity-log/${id}`);
  }

  async downloadActivityLog(params?: any) {
    const queryString = params ? '?' + new URLSearchParams(params).toString() : '';
    const url = `${this.baseURL}/activity-log/export${queryString}`;

    const currentToken = localStorage.getItem('token');

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          ...(currentToken && { Authorization: `Bearer ${currentToken}` }),
        },
      });

      if (!response.ok) {
        throw new Error('Failed to export activity log');
      }

      const contentDisposition = response.headers.get('Content-Disposition');
      let filename = 'activity-log.xlsx';
      if (contentDisposition) {
        const filenameMatch = contentDisposition.match(/filename="?(.+)"?/);
        if (filenameMatch) {
          filename = filenameMatch[1];
        }
      }

      const blob = await response.blob();
      const downloadUrl = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(downloadUrl);

      return { status: 'success', message: 'Activity log exported successfully' };
    } catch (error) {
      console.error('Export activity log error:', error);
      throw error;
    }
  }

  // User Management - Complete Implementation
  async getUsers(params?: any) {
    const queryString = params ? '?' + new URLSearchParams(params).toString() : '';
    return this.get(`/users${queryString}`);
  }

  async getUser(id: string) {
    return this.get(`/users/${id}`);
  }

  async createUser(data: any) {
    return this.post('/users', data);
  }

  async resendInvitation(id: string) {
    return this.post(`/users/${id}/resend-invitation`, {});
  }

  // Invitation acceptance is public — the one-time token in the URL is the
  // only credential, so these calls must not carry (or need) a session.
  async getInvitation(token: string) {
    return this.get<any>(`/auth/invitation/${token}`);
  }

  async acceptInvitation(token: string, password: string) {
    return this.post<any>(`/auth/invitation/${token}/accept`, { password });
  }

  async updateUser(id: string, data: any) {
    return this.put(`/users/${id}`, data);
  }

  async deleteUser(id: string) {
    return this.delete(`/users/${id}`);
  }

  /** The owner deletes their own account, closing the whole business. */
  async deleteOwnAccount(password: string) {
    return this.post<unknown>('/users/me/delete-account', { password, confirmText: 'DELETE' });
  }

  async changeUserPassword(id: string, currentPassword: string, newPassword: string) {
    return this.put(`/users/${id}/password`, { currentPassword, newPassword });
  }

  async toggleUserStatus(id: string) {
    return this.put(`/users/${id}/toggle-status`);
  }

  async getUserStats() {
    return this.get('/users/stats/summary');
  }

  // Carbon platform owner (backend/src/routes/owner.js): read-only, cross-business, owner login only.
  async getOwnerOverview() {
    return this.get<OwnerOverview>('/owner/overview');
  }
  async getOwnerBusinesses(params: OwnerListParams) {
    return this.get<OwnerPage<OwnerBusiness> & { filters: { plans: string[] } }>('/owner/businesses', params);
  }
  async getOwnerBusiness(id: string) {
    return this.get<OwnerBusinessDetail>(`/owner/businesses/${encodeURIComponent(id)}`);
  }
  async getOwnerUsers(params: OwnerListParams) {
    return this.get<OwnerPage<OwnerUser>>('/owner/users', params);
  }
  async getOwnerSubscriptions(params: OwnerListParams) {
    return this.get<OwnerPage<OwnerSubscriptionRow> & { summary: OwnerSubscriptionSummary }>('/owner/subscriptions', params);
  }
  async getOwnerActivity(params: OwnerListParams) {
    return this.get<OwnerPage<OwnerAuditEvent | OwnerUser> & { kind: 'audit' | 'usage'; range: { from: string; to: string }; daily?: { date: string; actions: number; people: number }[] }>('/owner/activity', params);
  }

  // Roles: named permission sets (backend/src/routes/accessRoles.js)
  async getAccessRoles() {
    return this.get<unknown>('/access-roles');
  }

  async createAccessRole(data: unknown) {
    return this.post<unknown>('/access-roles', data);
  }

  async updateAccessRole(id: string, data: unknown) {
    return this.put<unknown>(`/access-roles/${id}`, data);
  }

  async deleteAccessRole(id: string) {
    return this.delete<unknown>(`/access-roles/${id}`);
  }

  // Teams (backend/src/routes/teams.js)
  async getTeams() {
    return this.get<{ teams: unknown[] }>('/teams');
  }

  async createTeam(data: unknown) {
    return this.post<unknown>('/teams', data);
  }

  async updateTeam(id: string, data: unknown) {
    return this.put<unknown>(`/teams/${id}`, data);
  }

  async deleteTeam(id: string) {
    return this.delete<unknown>(`/teams/${id}`);
  }

  // Settings - Complete Implementation
  async getSettings() {
    return this.get('/settings');
  }

  async updateSettings(data: any) {
    return this.put('/settings', data);
  }

  async updateCompanySettings(data: any) {
    return this.put('/settings/company', data);
  }

  async updateBusinessSettings(data: any) {
    return this.put('/settings/business', data);
  }

  async updateNotificationSettings(data: any) {
    return this.put('/settings/notifications', data);
  }

  async updateSecuritySettings(data: any) {
    return this.put('/settings/security', data);
  }

  async updateIntegrationSettings(data: any) {
    return this.put('/settings/integrations', data);
  }

  async updateCustomFields(data: any) {
    return this.put('/settings/custom-fields', data);
  }

  async updateThemeSettings(data: any) {
    return this.put('/settings/theme', data);
  }

  async resetSettings(section?: string) {
    return this.post('/settings/reset', { section });
  }

  // Files Management - Complete Implementation
  async getFiles(params?: any) {
    const queryString = params ? '?' + new URLSearchParams(params).toString() : '';
    return this.get(`/files${queryString}`);
  }

  async getFile(id: string) {
    return this.get(`/files/${id}`);
  }

  async uploadFile(file: File, metadata?: any) {
    const formData = new FormData();
    formData.append('file', file);
    if (metadata) {
      Object.keys(metadata).forEach(key => {
        if (metadata[key] !== undefined) {
          formData.append(key, metadata[key]);
        }
      });
    }
    
    return this.request('/files/upload', { 
      method: 'POST',
      body: formData
    });
  }

  async updateFile(id: string, data: any) {
    return this.put(`/files/${id}`, data);
  }

  async downloadFile(id: string) {
    return this.get(`/files/${id}/download`);
  }

  async deleteFile(id: string) {
    return this.delete(`/files/${id}`);
  }

  async getFileStats() {
    return this.get('/files/stats/summary');
  }

  // Email Management
  async sendEmail(emailData: {
    to: string | string[];
    subject: string;
    template: string;
    data: any;
  }) {
    return this.post('/email/send', emailData);
  }

  async testEmail(to: string) {
    return this.post('/email/test', { to });
  }

  // ==================== HR & PAYROLL ====================

  // --- Employees ---
  async getEmployees(params?: any) {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return this.get(`/hr/employees${qs}`);
  }
  async getEmployee(id: string) {
    return this.get(`/hr/employees/${id}`);
  }
  async getEmployeeStats() {
    return this.get('/hr/employees/stats/summary');
  }
  async createEmployee(data: any) {
    return this.post('/hr/employees', data);
  }
  async updateEmployee(id: string, data: any) {
    return this.put(`/hr/employees/${id}`, data);
  }
  async deleteEmployee(id: string) {
    return this.delete(`/hr/employees/${id}`);
  }

  // --- Attendance ---
  async getAttendance(params?: any) {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return this.get(`/hr/attendance${qs}`);
  }
  async getAttendanceSummary(month: number, year: number) {
    return this.get(`/hr/attendance/summary?month=${month}&year=${year}`);
  }
  async markAttendance(data: any) {
    return this.post('/hr/attendance', data);
  }
  async markAttendanceBulk(date: string, records: any[]) {
    return this.post('/hr/attendance/bulk', { date, records });
  }
  async deleteAttendance(id: string) {
    return this.delete(`/hr/attendance/${id}`);
  }

  // --- Leaves ---
  async getLeaves(params?: any) {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return this.get(`/hr/leaves${qs}`);
  }
  async createLeave(data: any) {
    return this.post('/hr/leaves', data);
  }
  async updateLeaveStatus(id: string, status: string, rejectionReason?: string) {
    return this.patch(`/hr/leaves/${id}/status`, { status, rejectionReason });
  }
  async deleteLeave(id: string) {
    return this.delete(`/hr/leaves/${id}`);
  }

  // --- Payroll ---
  async getPayroll(params?: any) {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return this.get(`/hr/payroll${qs}`);
  }
  async getPayrollSummary(month: number, year: number) {
    return this.get(`/hr/payroll/stats/summary?month=${month}&year=${year}`);
  }
  /** `employeeIds` limits payroll to those employees; leave it out for all active ones. */
  async generatePayroll(month: number, year: number, employeeIds?: string[]) {
    return this.post('/hr/payroll/generate', { month, year, ...(employeeIds?.length ? { employeeIds } : {}) });
  }
  async updatePayslip(id: string, data: any) {
    return this.put(`/hr/payroll/${id}`, data);
  }
  async decidePayslipDesignCharge(id: string, decision: 'applied' | 'rejected' | 'pending') {
    return this.patch(`/hr/payroll/${id}/design-charge`, { decision });
  }
  async bulkDecideDesignCharge(ids: string[], decision: 'applied' | 'rejected' | 'pending') {
    return this.post('/hr/payroll/design-charge/bulk', { ids, decision });
  }
  async markPayslipPaid(id: string, data?: any) {
    return this.patch(`/hr/payroll/${id}/pay`, data || {});
  }
  async deletePayslip(id: string) {
    return this.delete(`/hr/payroll/${id}`);
  }
  async downloadPayslipPDF(id: string): Promise<Blob> {
    const token = localStorage.getItem('token');
    const response = await fetch(`${this.baseURL}/hr/payroll/${id}/payslip`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!response.ok) {
      const err = await response.json().catch(() => ({ message: 'Failed to download payslip' }));
      throw new Error(err.message || 'Failed to download payslip');
    }
    return response.blob();
  }
}

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';
export interface InvoiceApproval {
  status?: ApprovalStatus;
  decidedByName?: string;
  decidedAt?: string;
  note?: string;
  legacy?: boolean;
  history?: { action: string; byName?: string; at: string; note?: string }[];
}
export interface ApprovalQueueRow {
  _id: string;
  invoiceNumber: string;
  customerName?: string;
  jobTitle?: string;
  invoiceDate?: string;
  totalAmount: number;
  status: string;
  paymentStatus?: string;
  approval?: InvoiceApproval;
  userId?: { fullName?: string } | string;
  createdAt: string;
}
export interface ApprovalCounts { generated: number; approved: number; pending: number; rejected: number }
export type RemarkKind = 'remark' | 'doubt' | 'edit';
export interface RemarkRecord {
  _id: string;
  entityType: 'job' | 'invoice';
  entityId: string;
  kind: RemarkKind;
  text: string;
  authorName?: string;
  authorId: string;
  resolved: boolean;
  resolvedByName?: string;
  resolvedAt?: string;
  createdAt: string;
}
export interface JobBillingHold { active?: boolean; reason?: string; setByName?: string; setAt?: string; clearedByName?: string; clearedAt?: string }
/**
 * One channel's outcome from POST /jobs/:id/notify-ready. "accepted" means
 * WhatsApp took a free-text message but delivery is not known yet: Meta
 * delivers free text only within 24 hours of the customer's last message.
 */
export interface JobReadyResult { status: 'sent' | 'accepted' | 'not_configured' | 'no_contact' | 'failed'; message?: string; note?: string; via?: 'template' | 'text'; template?: string }
export interface JobReadyNotice { via?: 'template' | 'text'; template?: string; status: 'accepted' | 'sent' | 'delivered' | 'read' | 'failed'; failureCode?: string; failureReason?: string; at?: string; updatedAt?: string; byName?: string }
export interface JobReadyTemplate { name: string; language: string; mapping?: Record<string, string> }
export interface JobNotifyOptions { whatsapp: { connected: boolean; mode: 'template' | 'text'; template: JobReadyTemplate | null }; notices: JobReadyNotice[] }
export interface CollectionVerificationRecord {
  _id: string;
  paymentAccountId: string;
  accountName: string;
  accountKind?: string;
  day: string;
  expected: number;
  counted: number;
  variance: number;
  note: string;
  adjustmentEntryId?: string;
  verifiedByName?: string;
  verifiedAt: string;
}

// Create singleton instance
const apiClient = new ApiClient();

export default apiClient;
export type { ApiResponse };

export interface JobProofStatus {
  proof: { exists: boolean; proofId: string | null; proofNumber: string | null; status: string | null; version: number | null; hasArtwork: boolean; approved: boolean; approvedAt: string | null; approvedByName: string | null; reason: string | null };
  exemption: { reason: string; byName?: string; at?: string } | null;
  canExempt: boolean;
  gateApplies: boolean;
}
