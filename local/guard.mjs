/**
 * Loaded into the local app before anything else (`node --import`). Whatever the code or the
 * settings say, calls to Meta and Telegram end on this computer, and nothing goes to the live
 * database. Only the model may be the real one, when there is a key for it.
 */
const HOME = process.env.LOCAL_BACKEND;
const AI = ["generativelanguage.googleapis.com", "api.anthropic.com"];
const real = globalThis.fetch;

globalThis.fetch = function guarded(input, init) {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const to = (path) => {
    const next = `${HOME}/${path}${url.pathname}${url.search}`;
    return real(input instanceof Request ? new Request(next, input) : next, init);
  };
  if (["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) return real(input, init);
  if (url.hostname === "graph.facebook.com") return to("meta");
  if (url.hostname === "api.telegram.org") return to("telegram");
  if (AI.includes(url.hostname)) return process.env.LOCAL_AI === "real" ? real(input, init) : to("model");
  return Promise.reject(new TypeError(`local: a call to ${url.hostname} was stopped`));
};
