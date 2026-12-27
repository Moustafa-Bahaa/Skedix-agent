import { z } from "zod";
import { hideComment as hide } from "@/modules/approvals/deliver";
import { defineTool } from "../tool";

/** Tools that change what others wrote. A person always decides; no agent task holds the permission. */

export const hideComment = defineTool({
  name: "hide_comment",
  description: "Hides a comment on the platform, so only its writer and their friends see it, and closes it in the inbox.",
  input: z.strictObject({}),
  output: z.object({ hidden: z.literal(true) }),
  permissions: ["content:moderate"],
  risk: "high",
  action: "moderate",
  approval: "always",
  unfit: ({ conv }) => (conv.kind === "comment" ? null : "only a comment can be hidden"),
  async run({ ws, channel, conv, msg, approval }) {
    await hide({ ws, channel, conv, target: msg, actor: approval?.by ?? null });
    return { output: { hidden: true as const }, detail: "hidden" };
  },
});
