import { egressSnapshot } from "@/lib/supabase/egressMeter";

export function SupabaseEgressUsage() {
  const usage = egressSnapshot();
  const started = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(usage.startedAt));
  const n = (value: number) => value.toLocaleString("en-US");
  return (
    <section className="cd-card mt-6 overflow-x-auto p-6">
      <h2 className="font-display text-xl font-bold">Supabase egress since process start</h2>
      <p className="mt-2 text-sm text-[var(--text-secondary)]">
        Since {started} ET. Decoded bytes are measured after decompression and may differ from billed transfer.
      </p>
      <table className="mt-4 w-full text-left text-sm">
        <thead>
          <tr className="text-[var(--text-secondary)]">
            <th className="py-2">Source</th>
            <th className="py-2">Requests</th>
            <th className="py-2">Decoded bytes</th>
            <th className="py-2">Content-Length sum</th>
            <th className="py-2">Content-Encoding</th>
            <th className="py-2">Errors</th>
          </tr>
        </thead>
        <tbody>
          {usage.rows.map((row) => (
            <tr key={row.category} className="border-t border-[var(--border-subtle)]">
              <td className="py-2">{row.category}</td>
              <td className="py-2">{n(row.requests)}</td>
              <td className="py-2">{n(row.decodedBytes)}</td>
              <td className="py-2">
                {n(row.contentLengthSum)} ({n(row.contentLengthResponses)} responses)
              </td>
              <td className="py-2">
                {Object.entries(row.contentEncodings)
                  .map(([encoding, data]) => encoding + ": " + n(data.responses) + " responses, " + n(data.contentLengthSum) + " bytes")
                  .join("; ") || "None reported"}
              </td>
              <td className="py-2">{n(row.errors)}</td>
            </tr>
          ))}
          {usage.rows.length === 0 ? (
            <tr><td className="py-2" colSpan={6}>No Supabase requests recorded.</td></tr>
          ) : null}
        </tbody>
      </table>
      <h3 className="mt-6 font-display text-lg font-bold">Cache activity</h3>
      <table className="mt-2 w-full text-left text-sm">
        <thead>
          <tr className="text-[var(--text-secondary)]">
            <th className="py-2">Cache</th>
            <th className="py-2">Hits</th>
            <th className="py-2">Misses</th>
          </tr>
        </thead>
        <tbody>
          {usage.caches.map((cache) => (
            <tr key={cache.name} className="border-t border-[var(--border-subtle)]">
              <td className="py-2">{cache.name}</td>
              <td className="py-2">{n(cache.hits)}</td>
              <td className="py-2">{n(cache.misses)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
