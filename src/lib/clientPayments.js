import { errorText } from './log.js';
/**
 * Only the recorded payer sees a payment. Legacy invoices without payer
 * attribution fall back to the project's client email; membership alone
 * never grants access to another payer's history.
 * @param {any} admin @param {{ email?: string }} user
 */
export async function loadClientPayments(admin, user) {
 const email = user.email?.trim().toLowerCase();
 if (!email) return [];
 // Escape LIKE wildcards in email addresses; matching stays exact.
 const payerPattern = email.replace(/[\\%_]/g, '\\$&');
 const query = () => admin.from('invoices')
  .select('id, amount_cents, paid_at, projects!inner(project_name)')
  .eq('status', 'paid').order('paid_at', { ascending: false }).limit(20);
 const results = await Promise.all([
  query().ilike('paid_by_email', payerPattern),
  query().is('paid_by_email', null).eq('projects.client_email', email)
 ]);
 const rows = new Map();
 for (const { data, error } of results) {
  if (error) { console.error('Payment history lookup failed:', errorText(error)); throw new Error('Payment history lookup failed.'); }
  for (const row of data ?? []) rows.set(row.id, row);
 }
 return [...rows.values()].sort((a, b) => String(b.paid_at).localeCompare(String(a.paid_at)))
  .slice(0, 20).map((row) => ({
   id: row.id, amount: Number(row.amount_cents), paidAt: row.paid_at,
   projectName: row.projects?.project_name ?? 'Project'
  }))
  // A history row without a numeric amount renders as a date with no
  // amount (audit #3, AC-1) — omit it cleanly instead.
  .filter((row) => Number.isFinite(row.amount));
}
