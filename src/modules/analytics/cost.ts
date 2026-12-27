/**
 * What a model call costs, in US dollars per million tokens: the providers' public paid prices,
 * read on 27 December 2026 (ai.google.dev/gemini-api/docs/pricing, platform.claude.com/docs/en/about-claude/pricing).
 * An estimate: on Gemini's free plan the bill is zero, and cached input costs less than this says.
 * A model that isn't here has no known price, and is never counted as free.
 */
const PRICES: { model: string; input: number; output: number }[] = [
  { model: "gemini-3.8-flash", input: 1.5, output: 7.5 }, // the price from 1 January 2027; half of it before
  { model: "gemini-3.5-flash-lite", input: 0.3, output: 2.5 },
  { model: "claude-sonnet-5-5", input: 2, output: 10 },
  { model: "claude-haiku-5-5", input: 0.1, output: 0.5 }, // prompts up to 100,000 tokens; ours are far below
];

/** Null when the price isn't known. A dated name ("claude-haiku-5-5-20261001") is the same model; "gemini-3.8-flash-cyber" isn't. */
export function costOf(model: string, input: number, output: number): number | null {
  const p = PRICES.find((x) => model === x.model || (model.startsWith(`${x.model}-`) && /^\d+$/.test(model.slice(x.model.length + 1))));
  return p ? (input * p.input + output * p.output) / 1e6 : null;
}
