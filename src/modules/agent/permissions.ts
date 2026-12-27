import type { Permission } from "@/modules/tools/tool";
import type { AgentTask } from "./context";

/** What a run may do, by the task it was given. Fixed here: neither the planner nor the model can add to it. */
const GRANTED: Record<AgentTask["type"], readonly Permission[]> = {
  answer_message: ["conversation:read", "conversation:write", "customer:read", "knowledge:read", "memory:read", "reply:draft", "reply:send", "owner:notify"],
};

export function permissionsFor(task: AgentTask): ReadonlySet<Permission> {
  const granted = new Set(GRANTED[task.type]);
  if (task.draftOnly) granted.delete("reply:send");
  return granted;
}
