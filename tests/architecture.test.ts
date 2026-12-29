import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** The dependency rules in docs/ARCHITECTURE.md, checked on the real imports. */

const SRC = path.join(process.cwd(), "src");
const files = (readdirSync(SRC, { recursive: true }) as string[])
  .map((f) => f.split(path.sep).join("/"))
  .filter((f) => /\.tsx?$/.test(f));
const text = new Map(files.map((f) => [f, readFileSync(path.join(SRC, f), "utf8")]));

interface Import { from: string; to: string; typeOnly: boolean }

/** "@/x" and "./x" become a file inside src; packages stay as they are. */
function resolve(from: string, spec: string): string {
  if (!spec.startsWith(".") && !spec.startsWith("@/")) return spec;
  const base = spec.startsWith("@/") ? spec.slice(2) : path.posix.join(path.posix.dirname(from), spec);
  return [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((f) => text.has(f)) ?? base;
}

const imports: Import[] = files.flatMap((from) =>
  [...text.get(from)!.matchAll(/^\s*(?:import|export)\s+(type\s)?(?:[^;"']*?\sfrom\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/gm)].map((m) => ({
    from,
    to: resolve(from, m[2] ?? m[3]),
    typeOnly: Boolean(m[1]),
  })),
);

/** Imports that break a rule, as "a -> b". */
const broken = (bad: (i: Import) => boolean) => imports.filter(bad).map((i) => `${i.from} -> ${i.to}`);
const inside = (f: string, ...dirs: string[]) => dirs.some((d) => f === d || f.startsWith(d.endsWith("/") ? d : `${d}/`));

describe("dependency boundaries", () => {
  it("reads the imports (so the rules below really check something)", () => {
    expect(imports.length).toBeGreaterThan(150);
    expect(broken((i) => i.from === "lib/outbound.ts" && i.to === "modules/integrations/index.ts")).toHaveLength(1);
    expect(broken((i) => i.from === "lib/meta/index.ts" && i.to === "lib/meta/graph.ts")).toHaveLength(1);
    expect(broken((i) => /^\.|^@\//.test(i.to))).toEqual([]);
  });

  it("shared/ depends on nothing in the project", () => {
    expect(broken((i) => inside(i.from, "shared") && text.has(i.to) && !inside(i.to, "shared"))).toEqual([]);
  });

  it("the conversation rules stay pure: only shared/, the names of things, each other, and zod", () => {
    expect(broken((i) => inside(i.from, "modules/conversations") && !inside(i.to, "shared", "modules/conversations", "i18n/text/common.ts") && i.to !== "zod")).toEqual([]);
  });

  it("the code under lib/, modules/, config/ and shared/ never imports a screen or a route", () => {
    expect(broken((i) => !inside(i.from, "app") && inside(i.to, "app"))).toEqual([]);
  });

  it("an API route never imports a screen", () => {
    expect(broken((i) => inside(i.from, "app/api") && inside(i.to, "app") && !inside(i.to, "app/api"))).toEqual([]);
  });

  it("only the adapters know the Graph API; login and webhook routes are Meta's own doors", () => {
    const doors = ["lib/meta", "modules/integrations/index.ts", "app/api/channels", "app/api/webhooks/meta"];
    expect(broken((i) => inside(i.to, "lib/meta") && !inside(i.from, ...doors))).toEqual([]);
    expect(files.filter((f) => text.get(f)!.includes("graph.facebook.com") && !inside(f, "lib/meta"))).toEqual([]);
  });

  it("only the providers know the model SDKs, and nobody picks a provider by hand", () => {
    expect(broken((i) => /^(@(anthropic-ai|google)\/|openai$)/.test(i.to) && !inside(i.from, "lib/llm"))).toEqual([]);
    expect(broken((i) => ["lib/llm/claude.ts", "lib/llm/gemini.ts", "lib/llm/openai.ts"].includes(i.to) && !inside(i.from, "lib/llm"))).toEqual([]);
  });

  it("only lib/db.ts opens the database with the service key", () => {
    expect(broken((i) => i.to === "@supabase/supabase-js")).toEqual(["lib/db.ts -> @supabase/supabase-js"]);
    expect(files.filter((f) => /\bserviceRoleKey\b/.test(text.get(f)!))).toEqual(expect.arrayContaining(["config/index.ts", "lib/db.ts"]));
    expect(files.filter((f) => /\bserviceRoleKey\b/.test(text.get(f)!))).toHaveLength(2);
  });

  it("API routes look things up inside the workspace, never by a bare id", () => {
    const bare = files.filter((f) => inside(f, "app/api") && /\b(getConversation|getChannel|getDraft|getWorkspace)\b/.test(text.get(f)!));
    expect(bare).toEqual([]);
  });

  it("a reply leaves only through lib/outbound.ts", () => {
    const calls = files.filter((f) => /\b(replyToComment|sendPrivateMessage)\b/.test(text.get(f)!));
    expect(calls.sort()).toEqual(["lib/meta/graph.ts", "lib/meta/index.ts", "lib/outbound.ts", "modules/integrations/platform.ts"]);
  });

  it("observe mode is checked at every door, and only a person's own action is sent as one", () => {
    const starts = (f: string, fn: string, check: string) => expect(text.get(f)!.split(fn)[1]?.split("{\n").slice(1).join("{\n").trimStart().startsWith(check), f).toBe(true);
    starts("lib/llm/index.ts", "async function call<", "requireAi();");
    starts("lib/outbound.ts", "export async function sendOnce(", "requirePerson(");
    starts("lib/moderation.ts", "export async function hideOnce(", "requirePerson(");
    // A private reply with versions has no door of its own, and in observe mode no message gets as far as the agent.
    expect(files.filter((f) => /\bsendVersioned\b/.test(text.get(f)!))).toEqual(["lib/outbound.ts"]);
    expect(text.get("lib/outbound.ts")!.match(/(?<!\w)(export )?(async function |return )?sendVersioned\(/g)).toEqual(["return sendVersioned(", "async function sendVersioned("]);
    const run = text.get("lib/agent.ts")!.split("export async function processConversation(")[1].split("\n}\n")[0];
    const [stop, ...work] = ["if (observing())", "captureWork(", "beforeAgent(", "runAgent("].map((x) => run.indexOf(x));
    expect(stop).toBeGreaterThan(0);
    for (const at of work) expect(at).toBeGreaterThan(stop);
    expect(files.filter((f) => /kind: "owner_reply"/.test(text.get(f)!))).toEqual(["modules/approvals/deliver.ts"]);
    expect(files.filter((f) => /\bsendDecidedReply\(/.test(text.get(f)!)).sort()).toEqual(["modules/approvals/deliver.ts", "modules/approvals/owner-actions.ts", "modules/tools/catalog/replies.ts"]);
    expect(files.filter((f) => /\bhideComment\(ch|\.hideComment\(/.test(text.get(f)!)).sort()).toEqual(["lib/meta/graph.ts", "lib/moderation.ts", "modules/integrations/platform.ts"]);
  });

  it("every event comes in through modules/events/engine.ts, which never sends", () => {
    const only = (names: RegExp, ...where: string[]) => expect(files.filter((f) => names.test(text.get(f)!) && !where.includes(f)).sort()).toEqual([]);
    only(/\b(takeEvent|linkEvent|recordRejected)\b/, "lib/event-log.ts", "modules/events/engine.ts");
    only(/\b(recordInbound|getOrCreateConversation)\b/, "lib/db.ts", "modules/events/engine.ts");
    only(/\bprocessInbound\b/, "lib/agent.ts", "modules/events/engine.ts");
    expect(broken((i) => inside(i.from, "modules/events") && (i.to === "lib/outbound.ts" || inside(i.to, "lib/llm", "lib/ai", "lib/meta")))).toEqual([]);
  });

  it("the agent reaches the outside only through tools, and the model only through its thoughts", () => {
    const agent = (i: Import) => inside(i.from, "modules/agent") && !i.typeOnly;
    expect(broken((i) => agent(i) && inside(i.to, "lib/outbound.ts", "lib/telegram.ts", "modules/integrations", "lib/meta"))).toEqual([]);
    expect(broken((i) => agent(i) && inside(i.to, "lib/ai", "lib/llm") && i.from !== "modules/agent/thoughts.ts")).toEqual([]);
    // Of the tools, the agent takes the registry and the engine, never a tool itself.
    expect(broken((i) => agent(i) && inside(i.to, "modules/tools/catalog") && i.to !== "modules/tools/catalog/index.ts")).toEqual([]);
    expect(broken((i) => i.to === "lib/ai/comments.ts" && !i.typeOnly && !["modules/agent/thoughts.ts", "modules/tools/catalog/reading.ts"].includes(i.from))).toEqual([]);
  });

  it("a tool runs only through the engine, and the core knows no tool by name", () => {
    expect(files.filter((f) => /\bexecuteTool\(/.test(text.get(f)!)).sort()).toEqual(["modules/agent/runtime.ts", "modules/approvals/decisions.ts", "modules/tools/engine.ts"]);
    const core = ["modules/agent/runtime.ts", "modules/agent/state.ts", "modules/tools/engine.ts", "modules/tools/registry.ts", "modules/tools/tool.ts"];
    const called = [...["reading", "replies", "inbox", "moderation"].map((f) => text.get(`modules/tools/catalog/${f}.ts`)!).join("").matchAll(/(?:name: |replyTool\()"(\w+)"/g)].map((m) => m[1]);
    expect(called).toHaveLength(14);
    expect(core.filter((f) => called.some((n) => text.get(f)!.includes(n)))).toEqual([]);
  });

  it("the policy engine is pure, and every tool call passes through it", () => {
    expect(broken((i) => inside(i.from, "modules/policy") && !i.typeOnly && !inside(i.to, "modules/policy", "modules/conversations", "shared", "lib/words.ts", "i18n/text/common.ts") && i.to !== "zod")).toEqual([]);
    expect(files.filter((f) => /\bevaluate\(/.test(text.get(f)!)).sort()).toEqual(["lib/policy.ts", "modules/policy/engine.ts", "modules/tools/gate.ts"]);
    expect(broken((i) => i.to === "modules/tools/gate.ts")).toEqual(["modules/tools/engine.ts -> modules/tools/gate.ts"]);
    expect(text.get("modules/policy/engine.ts")!).not.toMatch(/Date\.|Math\.random|await |async /);
  });

  it("only modules/approvals decides, and only it hands an approval to the tool engine", () => {
    expect(files.filter((f) => /\bapprovalId:/.test(text.get(f)!) && !inside(f, "modules/approvals", "modules/jobs/job.ts")).sort()).toEqual([]);
    expect(broken((i) => i.to === "modules/approvals/decisions.ts" && !inside(i.from, "app/api", "modules/approvals", "modules/jobs/handlers.ts"))).toEqual([]);
    expect(broken((i) => inside(i.from, "modules/agent") && inside(i.to, "modules/approvals"))).toEqual([]);
    expect(broken((i) => i.to === "lib/approval-store.ts" && !i.typeOnly && !inside(i.from, "modules/approvals")).sort()).toEqual(["lib/drafts.ts -> lib/approval-store.ts", "lib/outbound.ts -> lib/approval-store.ts"]);
    expect(files.filter((f) => /\b(insertDraftRow|rejectPendingDrafts)\b/.test(text.get(f)!)).sort()).toEqual(["lib/db.ts", "lib/drafts.ts"]);
  });

  it("knowledge and memory stay apart, and neither knows the model, the platforms or the agent", () => {
    expect(broken((i) => inside(i.from, "modules/knowledge") && (inside(i.to, "modules/memory") || i.to === "lib/memory-store.ts"))).toEqual([]);
    expect(broken((i) => inside(i.from, "modules/memory") && (inside(i.to, "modules/knowledge") || i.to === "lib/knowledge-store.ts"))).toEqual([]);
    expect(broken((i) => inside(i.from, "modules/knowledge", "modules/memory") && inside(i.to, "lib/ai", "lib/llm", "lib/meta", "modules/agent", "modules/tools", "modules/integrations"))).toEqual([]);
    expect(files.filter((f) => /knowledge_items|knowledge_documents|save_knowledge_document/.test(text.get(f)!.replace(/^\s*(\*|\/\*).*$/gm, "")))).toEqual(["lib/knowledge-store.ts"]);
  });

  it("only people write knowledge and memory: no tool or agent code can", () => {
    const writers = ["modules/knowledge/manage.ts", "modules/memory/notes.ts"];
    expect(broken((i) => i.to === writers[0] && !inside(i.from, "app"))).toEqual([]); // routes, and the page people read it on
    expect(files.filter((f) => /\b(addNote|removeNote|insertMemory|deleteMemory)\b/.test(text.get(f)!) && !inside(f, "app/api") && f !== writers[1]).sort()).toEqual(["lib/memory-store.ts"]);
    expect(files.filter((f) => /\b(insertKnowledge|updateKnowledgeRow|saveDocumentRow|deleteKnowledgeRow|deleteKnowledgeDocument)\b/.test(text.get(f)!) && f !== writers[0])).toEqual(["lib/knowledge-store.ts"]);
  });

  it("every change to knowledge and memory needs an owner or an admin", () => {
    for (const f of files.filter((x) => inside(x, "app/api/knowledge", "app/api/memory"))) {
      const handlers = text.get(f)!.split(/(?=export async function )/).slice(1);
      expect(handlers.length, f).toBeGreaterThan(0);
      for (const h of handlers) expect(h, f).toContain(/^export async function GET/.test(h) ? "requireApi()" : "requireApi({ admin: true })");
    }
  });

  it("changing the policy needs an admin, and approvals are decided by whoever is signed in", () => {
    const put = text.get("app/api/policy/route.ts")!.split("export async function PUT")[1];
    expect(put).toContain("requireApi({ admin: true })");
    expect(text.get("app/api/approvals/[id]/route.ts")!).toMatch(/const \{ ws, user, role \} = await requireApi\(\)/);
  });

  it("anyone may add a job, only the scheduler's routes run them, and the queue lives in the database", () => {
    expect(broken((i) => ["modules/jobs/worker.ts", "modules/jobs/tick.ts", "modules/jobs/handlers.ts"].includes(i.to) && !inside(i.from, "modules/jobs", "app/api/cron"))).toEqual([]);
    expect(files.filter((f) => /from\("jobs"\)|enqueue_jobs|claim_jobs/.test(text.get(f)!) && f !== "lib/job-store.ts" && f !== "modules/jobs/job.ts")).toEqual([]);
    expect(broken((i) => i.from === "modules/jobs/job.ts" && !i.typeOnly && !inside(i.to, "shared", "modules/events/failures.ts") && i.to !== "zod")).toEqual([]);
    expect(text.get("app/api/jobs/[id]/route.ts")!).toContain("requireApi({ admin: true })");
  });

  it("everything that is logged goes through shared/log.ts, which hides secrets, and never with what people wrote", () => {
    expect(files.filter((f) => /\bconsole\./.test(text.get(f)!) && f !== "shared/log.ts")).toEqual([]);
    const lines = files.flatMap((f) => [...text.get(f)!.matchAll(/log\.(?:info|warn|error)\([^\n]*/g)].map((m) => `${f}: ${m[0]}`));
    expect(lines.length).toBeGreaterThan(60);
    expect(lines.filter((l) => /\.text\b|content|prompt|token\b|author_name|contact_name|email\b(?! not read)/.test(l))).toEqual([]);
  });

  it("no two files differ only in the case of a name: on a Mac an import finds the wrong one", () => {
    const names = files.map((f) => f.replace(/\.tsx?$/, "").toLowerCase());
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
  });

  it("requests to other services have a time limit and a line in the log", () => {
    expect(files.filter((f) => /\bfetch\(/.test(text.get(f)!) && !inside(f, "app"))).toEqual(["lib/db.ts", "lib/external.ts", "ui/request.ts"]); // ui/request.ts: the browser, to our own API
    expect(text.get("lib/db.ts")).toContain("AbortSignal.timeout(DB_TIMEOUT_MS)");
  });

  it("whoever costs money is counted: every route that asks the model has a limit", () => {
    const asks = files.filter((f) => inside(f, "app/api") && /draftCaptions|draftWeeklyPlan|generateWeeklyReport|assist\(|redraft\(/.test(text.get(f)!));
    expect(asks).toHaveLength(4);
    expect(asks.filter((f) => !text.get(f)!.includes("limitRate("))).toEqual([]);
  });

  it("every table is closed to browsers, and every function to anyone but the server", () => {
    const dir = path.join(process.cwd(), "supabase/migrations");
    const sql = readdirSync(dir).map((f) => readFileSync(path.join(dir, f), "utf8")).join("\n");
    const tables = [...sql.matchAll(/create table if not exists (\w+)/g)].map((m) => m[1]);
    expect(tables.length).toBeGreaterThan(18);
    expect(tables.filter((t) => !new RegExp(`alter table ${t}\\s+enable row level security`).test(sql))).toEqual([]);
    expect(sql).not.toMatch(/create policy|to anon|to authenticated/i);
    const functions = [...sql.matchAll(/create or replace function (\w+)/g)].map((m) => m[1]);
    expect(functions.length).toBeGreaterThan(4);
    expect(functions.filter((f) => !new RegExp(`revoke all on function ${f}\\(`).test(sql))).toEqual([]);
  });

  it("the scheduler's route stays the only one, and nothing adds a schedule of its own", () => {
    expect(readFileSync(path.join(process.cwd(), "vercel.json"), "utf8").match(/"schedule"/g)).toHaveLength(1);
    expect(files.filter((f) => /setInterval\(/.test(text.get(f)!) && !inside(f, "app/(app)", "app/(site)"))).toEqual([]);
  });

  it("tools have no open door: no raw database, no network, no code from text", () => {
    const own = files.filter((f) => inside(f, "modules/tools"));
    expect(own.filter((f) => /\bfetch\(|\beval\b|new Function|child_process|\.rpc\(|\.from\("/.test(text.get(f)!))).toEqual([]);
    expect(own.filter((f) => /import \{[^}]*\bdb\b[^}]*\} from "@\/lib\/db"/.test(text.get(f)!))).toEqual([]);
    expect(broken((i) => inside(i.from, "modules/tools") && !i.typeOnly && inside(i.to, "lib/meta", "lib/llm", "modules/agent"))).toEqual([]);
  });

  it("automatic replies leave from two places only: the fixed rules and the agent's gated tool", () => {
    const senders = files.filter((f) => /\bsendOnce\(/.test(text.get(f)!) && f !== "lib/outbound.ts");
    expect(senders.sort()).toEqual(["lib/agent.ts", "modules/approvals/deliver.ts", "modules/tools/catalog/replies.ts"]);
    expect(text.get("lib/agent.ts")!.match(/kind: "auto_reply"/)).toBeNull();
  });

  it("a person's reply leaves through one door, which asks whether they may", () => {
    const door = files.filter((f) => /\bsendDecidedReply\(/.test(text.get(f)!) && f !== "modules/approvals/deliver.ts");
    expect(door.sort()).toEqual(["modules/approvals/owner-actions.ts", "modules/tools/catalog/replies.ts"]);
    expect(files.filter((f) => /kind: "owner_reply"/.test(text.get(f)!))).toEqual(["modules/approvals/deliver.ts"]);
    expect(text.get("modules/approvals/deliver.ts")!).toMatch(/!maySend\(/);
  });

  it("private messages have one versioned way in, and nothing goes around it", () => {
    const code = (f: string) => text.get(f)!;
    const calls = (names: RegExp) => files.filter((f) => names.test(code(f))).sort();
    expect(calls(/rpc\("(read_message_work_context|message_work_state|save_versioned_|patch_versioned_|claim_message_reply|permit_message_reply|abandon_message_reply|record_versioned_|resolve_message_reply|settle_message_echo)/)).toEqual(["lib/message-work.ts"]);
    expect(calls(/rpc\("(register_page_message_deletion|apply_message_deletion|defer_message_deletion)|from\("pending_message_deletions"\)/)).toEqual(["modules/events/deletions.ts"]);
    // What writes drafts, requests and replies directly is only for comments: each asks first, and refuses a private chat.
    expect(calls(/\bclaimAction\(/)).toEqual(["lib/db.ts", "lib/outbound.ts"]);
    expect(calls(/\binsertApproval\(/)).toEqual(["lib/approval-store.ts", "modules/approvals/requests.ts"]);
    for (const f of ["lib/outbound.ts", "lib/drafts.ts", "modules/approvals/requests.ts"]) expect(code(f), f).toMatch(/if \(versioned\((r|at)?\.?conv\)\)[^;]*(throw|\{)/);
    expect(calls(/from\("(outbound_actions|drafts)"\)\s*\.insert\(/)).toEqual(["lib/db.ts"]);
    // Messages are read through lib/db.ts, which leaves deleted ones out.
    expect(calls(/from\("messages"\)/)).toEqual(["lib/db.ts"]);
    expect(calls(/withDeleted: true/)).toEqual(["app/(app)/inbox/page.tsx"]);
  });

  it("the SQL for deleted messages is no migration, and is closed like one", () => {
    const dir = path.join(process.cwd(), "supabase");
    const proposal = (f: string) => readFileSync(path.join(dir, "proposals", f), "utf8");
    expect(readdirSync(path.join(dir, "migrations")).filter((f) => /lifecycle|tombstone/.test(f))).toEqual([]);
    const sql = ["message_lifecycle.sql", "message_lifecycle_work.sql", "message_lifecycle_enforce.sql"].map(proposal).join("\n");
    expect(sql).not.toMatch(/create policy|to anon|to authenticated|security definer/i);
    for (const t of [...sql.matchAll(/create table if not exists public\.(\w+)/g)].map((m) => m[1])) expect(sql, t).toContain(`alter table public.${t} enable row level security`);
    const functions = [...new Set([...sql.matchAll(/create or replace function public\.(\w+)/g)].map((m) => m[1]))];
    expect(functions.length).toBeGreaterThan(20);
    expect(functions.filter((f) => !new RegExp(`revoke all on function public\\.${f}\\(|'${f}\\(`).test(sql))).toEqual([]);
    expect(functions.filter((f) => !proposal("message_lifecycle_remove.sql").includes(`'${f}'`))).toEqual([]);
  });

  it("reading private messages back can start nothing, and its database functions have one caller", () => {
    const own = (f: string) => inside(f, "modules/recovery") || f === "lib/recovery-store.ts" || f === "lib/meta/message-recovery.ts";
    // Everything it can reach by itself, through any number of files. platformOf is the adapter, whose sending only lib/outbound.ts may call.
    const reach = new Set(files.filter(own));
    for (const f of reach) for (const i of imports) if (i.from === f && !i.typeOnly && text.has(i.to) && !inside(i.to, "modules/integrations", "lib/meta")) reach.add(i.to);
    expect([...reach].filter((f) => inside(f, "lib/agent.ts", "lib/outbound.ts", "lib/ai", "lib/llm", "lib/telegram.ts", "lib/drafts.ts", "modules/agent", "modules/approvals", "modules/notifications", "modules/tools", "modules/copilot", "modules/events/engine.ts", "modules/jobs/queue.ts"))).toEqual([]);
    expect(files.filter((f) => own(f) && /insertJobs|enqueue|sendPrivateMessage|replyToComment/.test(text.get(f)!))).toEqual([]);
    expect(files.filter((f) => /_recovery(_\w+)?"|recovered_thread|recovery_thread|message_recovery/.test(text.get(f)!.replace(/^\s*(\*|\/\*|\/\/).*$/gm, "")))).toEqual(["lib/recovery-store.ts"]);
    expect(broken((i) => i.to === "modules/recovery/run.ts")).toEqual(["modules/jobs/handlers.ts -> modules/recovery/run.ts"]);
    expect(broken((i) => i.to === "modules/recovery/scan.ts")).toEqual(["modules/recovery/run.ts -> modules/recovery/scan.ts"]);
  });

  it("the playground can reach nothing real: no database, platform, provider, queue, approval or notification", () => {
    const start = ["modules/simulation/input.ts", "modules/simulation/scenarios.ts", "modules/simulation/run.ts", "lib/llm/mock.ts"];
    const reach = new Set(start);
    for (const f of reach) for (const i of imports) if (i.from === f && !i.typeOnly && text.has(i.to)) reach.add(i.to);
    expect(reach.size).toBeGreaterThan(20); // it does share the agent's own code
    expect([...reach]).toEqual(expect.arrayContaining(["modules/agent/planners.ts", "modules/agent/decision.ts", "modules/policy/engine.ts", "lib/ai/requests.ts", "modules/knowledge/rank.ts"]));
    expect([...reach].filter((f) => inside(f, "config", "lib/meta", "lib/supabase", "modules/integrations", "modules/jobs", "modules/approvals", "modules/notifications", "modules/tools/catalog", "modules/tools/engine.ts", "modules/agent/runtime.ts", "app") ||
      ["db", "outbound", "moderation", "telegram", "agent", "agent-log", "tool-log", "llm-log", "event-log", "external", "drafts", "sync", "message-work", "crypto", "job-store", "approval-store", "knowledge-store", "memory-store", "recovery-store", "rate-limit"].some((n) => f === `lib/${n}.ts`) ||
      (inside(f, "lib/llm") && !["lib/llm/mock.ts", "lib/llm/types.ts"].includes(f)))).toEqual([]);
    expect([...reach].filter((f) => /\bfetch\(|from "node:(?:http|https|net|child_process)"/.test(text.get(f)!))).toEqual([]);
  });

  it("the stand-in for the model is only for the playground, and its route asks first whether it is open", () => {
    expect(broken((i) => i.to === "lib/llm/mock.ts" && !i.typeOnly).sort()).toEqual(["app/api/playground/route.ts -> lib/llm/mock.ts", "modules/simulation/input.ts -> lib/llm/mock.ts"]);
    expect(broken((i) => i.to === "modules/simulation/run.ts" && !i.typeOnly)).toEqual(["app/api/playground/route.ts -> modules/simulation/run.ts"]);
    const route = text.get("app/api/playground/route.ts")!;
    const at = ["requireApi({ admin: true })", "if (!playgroundOpen()) throw", "readBody(", "simulate("].map((x) => route.indexOf(x));
    expect(at[0]).toBeGreaterThan(0);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("the SQL for reading back is no migration, is closed, and starts nothing either", () => {
    const dir = path.join(process.cwd(), "supabase");
    const sql = readFileSync(path.join(dir, "proposals/message_recovery.sql"), "utf8");
    const remove = readFileSync(path.join(dir, "proposals/message_recovery_remove.sql"), "utf8");
    expect(readdirSync(path.join(dir, "migrations")).filter((f) => /recover/.test(f))).toEqual([]);
    expect(sql).not.toMatch(/create policy|to anon|to authenticated|security definer/i);
    expect(sql).not.toMatch(/insert into public\.(jobs|inbound_events|drafts|approval_requests|outbound_actions|agent_executions|action_log)|enqueue_jobs|status='new'/);
    const tables = [...sql.matchAll(/create table if not exists public\.(\w+)/g)].map((m) => m[1]);
    expect(tables).toEqual(["message_recovery", "message_recovery_gaps", "message_recovery_exclusions"]);
    for (const t of tables) for (const x of [`alter table public.${t} enable row level security`, `revoke all on public.${t} from public, anon, authenticated, service_role`]) expect(sql).toContain(x);
    const functions = [...new Set([...sql.matchAll(/create or replace function public\.(\w+)/g)].map((m) => m[1]))];
    expect(functions.length).toBe(19);
    const closed = sql.slice(sql.indexOf("do $$\ndeclare f regprocedure"));
    expect(functions.filter((f) => !closed.includes(`'${f}'`) || !remove.includes(`'${f}'`))).toEqual([]);
  });

  it("a comment is hidden in one place, which writes it down first", () => {
    expect(files.filter((f) => /\)\.hideComment\(/.test(text.get(f)!))).toEqual(["lib/moderation.ts"]);
    expect(files.filter((f) => /\bhideOnce\(/.test(text.get(f)!)).sort()).toEqual(["lib/moderation.ts", "modules/approvals/deliver.ts"]);
    expect(files.filter((f) => /from\("comment_actions"\)/.test(text.get(f)!))).toEqual(["lib/db.ts"]);
  });

  it("a page becomes a workspace's in one place, the database's own function", () => {
    expect(files.filter((f) => /rpc\("connect_channel"/.test(text.get(f)!))).toEqual(["lib/db.ts"]);
    expect(files.filter((f) => /from\("channels"\)\s*\.(insert|upsert)\(/.test(text.get(f)!))).toEqual([]);
    // A page looked up without its workspace is how another workspace's token got used.
    expect(files.filter((f) => /\bgetChannel\(/.test(text.get(f)!))).toEqual([]);
  });

  it("the planner and the run state decide without touching anything", () => {
    const pure = ["shared", "modules/conversations", "modules/agent/state.ts", "modules/knowledge/item.ts", "modules/knowledge/evidence.ts", "modules/policy", "modules/agent/decision.ts", "modules/tools/target.ts", "lib/policy.ts", "lib/links.ts"];
    expect(broken((i) => ["modules/agent/planners.ts", "modules/agent/state.ts", "modules/agent/decision.ts"].includes(i.from) && !i.typeOnly && !inside(i.to, ...pure))).toEqual([]);
  });

  it("the event model and failure rules stay pure", () => {
    expect(broken((i) => ["modules/events/event.ts", "modules/events/failures.ts"].includes(i.from) && !inside(i.to, "shared") && i.to !== "zod")).toEqual([]);
  });

  it("environment variables are read in config/ only", () => {
    expect(files.filter((f) => text.get(f)!.includes("process.env") && !inside(f, "config"))).toEqual([]);
  });

  it("browser code takes nothing but types, pure rules and public values from the server side", () => {
    const client = files.filter((f) => /^["']use client["']/.test(text.get(f)!.trimStart()));
    const allowed = ["app", "ui", "i18n", "modules/conversations/rules.ts", "modules/policy/explain.ts", "shared", "config/public.ts", "lib/supabase/browser.ts"];
    expect(client.length).toBeGreaterThan(10);
    expect(broken((i) => client.includes(i.from) && !i.typeOnly && text.has(i.to) && !inside(i.to, ...allowed))).toEqual([]);
  });

  it("the shared parts of the interface know nothing about the product", () => {
    expect(broken((i) => inside(i.from, "ui") && text.has(i.to) && !inside(i.to, "ui", "i18n"))).toEqual([]);
    expect(broken((i) => inside(i.from, "i18n") && !i.typeOnly && text.has(i.to) && !inside(i.to, "i18n"))).toEqual([]);
  });

  it("there are no import cycles", () => {
    const next = new Map<string, string[]>();
    for (const i of imports) if (!i.typeOnly && text.has(i.to)) next.set(i.from, [...(next.get(i.from) ?? []), i.to]);
    const done = new Set<string>();
    const cycles: string[] = [];
    const walk = (f: string, trail: string[]) => {
      if (trail.includes(f)) return void cycles.push([...trail.slice(trail.indexOf(f)), f].join(" -> "));
      if (done.has(f)) return;
      for (const n of next.get(f) ?? []) walk(n, [...trail, f]);
      done.add(f);
    };
    files.forEach((f) => walk(f, []));
    expect(cycles).toEqual([]);
  });
});
