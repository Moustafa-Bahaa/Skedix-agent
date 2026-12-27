/** Text from outside without what Postgres can't store: NUL, and halves of a cut-off emoji. */
export const storable = (t: string) => t.replace(/\u0000/g, "").replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "\ufffd");

/** Ids from a request are checked before they reach the database, which refuses anything else with an error. */
export const isUuid = (t: string) => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(t);
