import { z } from "zod";
import type { AnyTool } from "./tool";

/** The tools that exist. Nothing runs that isn't in here, and a tool that breaks a rule doesn't get in. */
export class ToolRegistry {
  private readonly tools = new Map<string, AnyTool>();

  constructor(tools: readonly AnyTool[] = []) {
    tools.forEach((t) => this.register(t));
  }

  register(t: AnyTool) {
    const bad = (why: string) => new Error(`tool "${t.name}" ${why}`);
    if (!/^[a-z][a-z0-9_]{2,63}$/.test(t.name)) throw bad("needs a name in lower case letters, digits and _");
    if (this.tools.has(t.name)) throw bad("is already registered");
    if (!t.description.trim()) throw bad("needs a description");
    if (!t.permissions.length) throw bad("must say which permissions it needs");
    if (t.risk === "high" && (!t.action || (t.approval as string) === "never")) throw bad("is high risk, so it must say what kind of action it is and can't skip approval");
    if (!isStrict(z.toJSONSchema(t.input, { io: "input" }))) throw bad("must take strict objects only");
    this.tools.set(t.name, Object.freeze({ ...t }));
  }

  get(name: string): AnyTool | null {
    return this.tools.get(name) ?? null;
  }

  /** Everything about the tools except how they work, as plain data. */
  describe() {
    return [...this.tools.values()].map(({ name, description, permissions, risk, approval, input, output }) => ({
      name, description, permissions: [...permissions], risk, approval, input: z.toJSONSchema(input, { io: "input" }), output: z.toJSONSchema(output),
    }));
  }
}

/** The input is an object (or a choice of objects), and no object in it takes unknown fields. */
function isStrict(schema: unknown): boolean {
  const s = schema as { type?: string; anyOf?: unknown[]; oneOf?: unknown[] };
  const options = s.anyOf ?? s.oneOf;
  if (options) return options.every(isStrict);
  return s.type === "object" && closed(schema);
}
function closed(node: unknown): boolean {
  if (Array.isArray(node)) return node.every(closed);
  if (!node || typeof node !== "object") return true;
  const o = node as Record<string, unknown>;
  if (o.type === "object" && o.additionalProperties !== false) return false;
  return Object.values(o).every(closed);
}
