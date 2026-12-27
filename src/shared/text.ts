/** Text from outside without what Postgres can't store: NUL, and halves of a cut-off emoji. */
export const storable = (t: string) => t.replace(/\u0000/g, "").replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "\ufffd");
