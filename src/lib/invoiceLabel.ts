// Job-level invoice labels, e.g. INV-001037-EHG-05.
// The INV number comes from the database unchanged; the job code and the
// per-job sequence (job_seq) are stored alongside it.

// Mirrors public.default_job_code() in the database: one character per word
// (a whole leading number for words like "14" or "30th"), uppercased, max 8.
export function defaultJobCode(location: string | null | undefined): string {
  const code = (location || '')
    .trim()
    .split(/\s+/)
    .map((word) => word.replace(/[^A-Za-z0-9]/g, ''))
    .filter(Boolean)
    .map((word) => (/^[0-9]/.test(word) ? word.match(/^[0-9]+/)![0] : word[0]))
    .join('')
    .toUpperCase()
    .slice(0, 8);
  return code || 'JOB';
}

export function normalizeJobCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

export function formatJobSeq(seq: number): string {
  return String(seq).padStart(2, '0');
}

export function formatInvoiceLabel(
  invoiceNumber: string | null | undefined,
  jobCode: string | null | undefined,
  jobSeq: number | null | undefined
): string {
  if (!invoiceNumber) return '';
  if (!jobCode || !jobSeq) return invoiceNumber;
  return `${invoiceNumber}-${jobCode}-${formatJobSeq(jobSeq)}`;
}
