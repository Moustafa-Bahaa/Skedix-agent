import { processingMode } from "@/config";
import { AppError } from "@/shared/errors";

/**
 * Observe mode: messages and comments still come in, are stored, and are answered by people. No AI
 * provider is asked for anything, and nothing reaches a customer by itself. It is the mode unless
 * PROCESSING_MODE says "full". The two doors check it themselves (lib/llm/index.ts, lib/outbound.ts,
 * and lib/moderation.ts for hiding); the other places that ask only spare work that would end there.
 */
export const observing = () => processingMode() !== "full";

/** Switched off on purpose: neither error is worth trying again (see modules/events/failures.ts). */
export class AiDisabledError extends AppError {
  constructor() {
    super(503, "وضع المراقبة مفعّل، فالذكاء الاصطناعي متوقف مؤقتًا. تقدر تكتب الرد بنفسك.", "ai_disabled");
  }
}
export class AutomationDisabledError extends AppError {
  constructor() {
    super(503, "وضع المراقبة مفعّل، فمفيش حاجة بتتبعت من غير شخص. تقدر ترد بنفسك من صندوق الوارد.", "automation_disabled");
  }
}

export function requireAi() {
  if (observing()) throw new AiDisabledError();
}

/** `byPerson`: someone who is signed in asked for exactly this, now. */
export function requirePerson(byPerson: boolean) {
  if (observing() && !byPerson) throw new AutomationDisabledError();
}
