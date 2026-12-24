import { permanentRedirect } from "next/navigation";

export const dynamic = "force-dynamic";

/** Permanent alias: /betting forwards to /sportsbook and keeps the query string. */
export default async function BettingAliasPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const searchParams = await props.searchParams;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    if (Array.isArray(value)) {
      for (const v of value) query.append(key, v);
    } else if (typeof value === "string") {
      query.append(key, value);
    }
  }
  const qs = query.toString();
  permanentRedirect(qs ? "/sportsbook?" + qs : "/sportsbook");
}
