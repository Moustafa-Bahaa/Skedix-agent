import type { SimulationInput } from "@/modules/simulation/input";

/**
 * Carries a question and the facts found for it from the Knowledge Tester to the playground, inside this browser
 * tab, right away, and only to the same person in the same workspace. Nothing goes to the server until someone
 * presses the playground's own button. Read once, then gone.
 */
export type Trial = Pick<SimulationInput, "message" | "knowledge" | "history">;
const KEY = "skx_trial";
const GOOD_FOR_MS = 60_000;

export function handOver(trial: Trial, scope: string): boolean {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ scope, at: Date.now(), trial }));
    return true;
  } catch {
    return false; // a browser that keeps nothing
  }
}
export function takeOver(scope: string): Trial | null {
  try {
    const kept = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    const { trial, ...from } = (kept ? JSON.parse(kept) : {}) as { scope?: string; at?: number; trial?: Trial };
    // Somebody else signed in, another workspace was picked, or it was left lying: it is dropped, not shown.
    if (from.scope !== scope || !(Date.now() - (from.at ?? 0) < GOOD_FOR_MS)) return null;
    return trial && typeof trial.message === "string" && Array.isArray(trial.knowledge) && Array.isArray(trial.history) ? trial : null;
  } catch {
    return null;
  }
}
