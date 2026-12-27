/** The local database alone, empty and in memory, for running the tests on it (see README). */
import { createServer } from "node:http";
import { openDatabase } from "./database.mjs";
import { createRest } from "./rest.mjs";

const { pg } = await openDatabase();
await pg.exec(`
  alter table workspace_members drop constraint workspace_members_user_id_fkey;
  create function test_reset() returns void language sql as $$ truncate workspaces, waitlist, comments, action_log, rate_limits cascade $$;
`);
const rest = createRest(pg);
createServer(async (req, res) => {
  let text = "";
  for await (const chunk of req.setEncoding("utf8")) text += chunk;
  const url = new URL(req.url, "http://x");
  const out = await rest(req.method, url.pathname.slice(1), url.searchParams, req.headers, text);
  res.writeHead(out.status, { "content-type": "application/json", ...out.headers }).end(out.body);
}).listen(3999, "127.0.0.1", () => console.log("ready on http://127.0.0.1:3999"));
