/** Text from outside without what Postgres can't store: NUL, and halves of a cut-off emoji. */
export const storable = (t: string) => t.replace(/\u0000/g, "").replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "\ufffd");

/** Where to go after signing in: a page of ours, whatever the link says. Browsers read "/\\" and "/<tab>/" as "//", another site. */
export function localPath(next: string | null | undefined, otherwise = "/inbox"): string {
  const here = "http://local.invalid";
  if (!next?.startsWith("/") || !URL.canParse(next, here)) return otherwise;
  const u = new URL(next, here);
  return u.origin === here ? u.pathname + u.search + u.hash : otherwise;
}

/** Ids from a request are checked before they reach the database, which refuses anything else with an error. */
export const isUuid = (t: string) => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(t);
