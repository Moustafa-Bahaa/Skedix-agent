import type { SimulationInput } from "@/modules/simulation/input";

/**
 * Carries a question and the facts found for it from the Knowledge Tester to the playground, inside this browser
 * tab: nothing goes to the server until someone presses the playground's own button. Read once, then gone.
 */
export type Trial = Pick<SimulationInput, "message" | "knowledge" | "history">;
const KEY = "skx_trial";

export function handOver(trial: Trial): boolean {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(trial));
    return true;
  } catch {
    return false; // a browser that keeps nothing
  }
}
export function takeOver(): Trial | null {
  try {
    const kept = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    const trial = kept ? (JSON.parse(kept) as Trial) : null;
    return trial && typeof trial.message === "string" && Array.isArray(trial.knowledge) && Array.isArray(trial.history) ? trial : null;
  } catch {
    return null;
  }
}
