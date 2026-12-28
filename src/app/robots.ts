import type { MetadataRoute } from "next";

/** Lets crawlers (Meta's included) read the public home and legal pages. */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/inbox", "/settings", "/reports", "/captions", "/overview", "/agent", "/approvals", "/knowledge", "/accounts", "/more"] } };
}
