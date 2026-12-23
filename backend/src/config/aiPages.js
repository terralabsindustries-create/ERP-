/*
  Pages the AI assistant may open, with the permission each needs. Mirrors the
  sidebar in client/src/components/layout/navigation.ts — keep the two in step.
  A page is offered to the model, and accepted from it, only when the caller's
  login holds the permission (userCan), so the assistant never opens more than
  the sidebar would show.
*/
const PAGES = [
  { href: '/', title: 'Dashboard', permission: 'Dashboard', about: 'business overview, today\'s numbers' },
  { href: '/production', title: 'Production Board', permission: 'Jobs', about: 'kanban of jobs on the press floor' },
  { href: '/calendar', title: 'Calendar', permission: 'Calendar', about: 'schedule and deadlines' },
  { href: '/customers', title: 'Customers', permission: 'Customers', about: 'customer list' },
  { href: '/estimator', title: 'Print Estimator', permission: 'Quotations', about: 'price a print job' },
  { href: '/quotations', title: 'Quotations', permission: 'Quotations', about: 'quotes sent to customers' },
  { href: '/sales-orders', title: 'Sales Orders', permission: 'Sales Orders', about: 'confirmed orders' },
  { href: '/product-rates', title: 'Product & Pricing', permission: ['Product Rates', 'Pricing Master'], about: 'rate cards and products' },
  { href: '/discounts', title: 'Discounts', permission: 'Discounts', about: 'discount rules' },
  { href: '/portal', title: 'Customer Portal', permission: 'Customer Portal', about: 'customer share links' },
  { href: '/emergency-orders', title: 'Rush Orders', permission: 'Emergency Orders', about: 'urgent orders' },
  { href: '/jobs', title: 'Job Tickets', permission: 'Jobs', about: 'job cards' },
  { href: '/walk-in-jobs', title: 'Counter Jobs', permission: 'Walk-In Jobs', about: 'walk-in counter work' },
  { href: '/proofing', title: 'Proofing', permission: 'Job Proofing', about: 'artwork proofs and approvals' },
  { href: '/designer-timer', title: 'Design Time', permission: 'Designer Timer', about: 'designer hours' },
  { href: '/delivery', title: 'Dispatch', permission: 'Delivery', about: 'deliveries and courier' },
  { href: '/invoices', title: 'Invoices', permission: 'Invoicing', about: 'sales bills' },
  { href: '/recurring-invoices', title: 'Recurring Invoices', permission: 'Invoicing', about: 'repeating bills' },
  { href: '/bill-review', title: 'Bill Review', permission: 'Invoicing: Approve', about: 'approve invoices' },
  { href: '/payments', title: 'Payments', permission: 'Payments', about: 'payments received' },
  { href: '/payment-collections', title: 'Payment Collection', permission: 'Accounts', about: 'cash collection' },
  { href: '/collection-verification', title: 'Day-end Verification', permission: 'Accounts', about: 'verify the day\'s collections' },
  { href: '/payment-reminders', title: 'Payment Reminders', permission: 'Payment Reminders', about: 'dues and reminders' },
  { href: '/accounts', title: 'Accounts', permission: 'Accounts', about: 'ledger and balances' },
  { href: '/account-reconciliation', title: 'Account Reconciliation', permission: 'Reconciliation', about: 'bank reconciliation' },
  { href: '/gstin-audit', title: 'GSTIN Audit', permission: 'Customers', about: 'check customer GST numbers' },
  { href: '/tally', title: 'Tally Export', permission: 'Accounts', about: 'export to Tally' },
  { href: '/costs', title: 'Cost & Profit', permission: 'Cost & Profit', about: 'margins' },
  { href: '/reports', title: 'Reports', permission: 'Reports', about: 'business reports' },
  { href: '/gst-reports', title: 'GST Returns', permission: ['Reports', 'Accounts'], about: 'GSTR reports' },
  { href: '/inventory', title: 'Paper & Stock', permission: 'Inventory', about: 'stock levels' },
  { href: '/vendors', title: 'Suppliers', permission: 'Vendors', about: 'vendors' },
  { href: '/purchase-orders', title: 'Purchase Orders', permission: ['Inventory', 'Purchase Bills', 'Vendors'], about: 'orders to suppliers' },
  { href: '/purchase-bills', title: 'Purchase Bills', permission: 'Purchase Bills', about: 'supplier bills' },
  { href: '/team', title: 'Team Overview', permission: 'Staff & Tasks', about: 'whole team (managers only)' },
  { href: '/staff', title: 'Staff & Tasks', permission: 'Staff & Tasks', about: 'tasks' },
  { href: '/employees', title: 'Employees', permission: 'Human Resources', about: 'HR records' },
  { href: '/attendance', title: 'Attendance', permission: ['Human Resources', 'Attendance'], about: 'attendance' },
  { href: '/leaves', title: 'Leave Requests', permission: 'Human Resources', about: 'leave' },
  { href: '/payroll', title: 'Payroll', permission: 'Payroll', about: 'salaries' },
  { href: '/users', title: 'Users & Roles', permission: 'User Management', about: 'logins and roles' },
  { href: '/whatsapp', title: 'WhatsApp', permission: 'WhatsApp', about: 'WhatsApp messages' },
  { href: '/hsn-codes', title: 'HSN Codes', permission: 'HSN Codes', about: 'HSN codes' },
  { href: '/sac-codes', title: 'SAC Codes', permission: 'SAC Codes', about: 'SAC codes' },
  { href: '/settings', title: 'Settings', permission: 'Settings', about: 'company settings' },
  { href: '/activity-log', title: 'Activity Log', permission: 'Activity Log', about: 'audit trail' }
];

module.exports = { PAGES };
