/**
 * Finds links and contact details in text we are about to publish, and says which ones
 * need a person's approval. Plain rules, no AI: the model cannot talk its way past them.
 */

export interface FoundLink {
  raw: string;
  kind: "web" | "contact" | "unsafe";
}

/** Hosts that open a private chat or call with someone. */
const CONTACT_HOSTS = ["wa.me", "wa.link", "whatsapp.com", "t.me", "telegram.me", "telegram.dog", "m.me", "messenger.com", "discord.com", "ig.me", "signal.me", "viber.com", "line.me", "discord.gg", "snapchat.com", "join.skype.com"];
/** Hosts that hide where a link really goes. */
const SHORTENERS = ["bit.ly", "tinyurl.com", "t.co", "goo.gl", "is.gd", "cutt.ly", "rb.gy", "ow.ly", "buff.ly", "shorturl.at", "rebrand.ly", "s.id", "lnkd.in", "linktr.ee", "bit.do", "tiny.cc", "t.ly", "v.gd", "qr.ae", "adf.ly", "soo.gd", "u.to", "trib.al", "shorte.st", "clck.ru", "short.gy"];
/**
 * Any "name.ending" is a link, whatever the ending: a list of known endings would let new
 * ones through. Only file and library names and bits of code (Node.js, app.tsx, arr.length) are excused, and only
 * without a path. An Arabic ending must be a real one, since people skip the space after a full stop.
 */
const NOT_LINKS = /\.(?:js|ts|jsx|tsx|mjs|cjs|json|css|scss|html|htm|php|java|kt|sql|yml|yaml|xml|toml|ini|env|lock|txt|csv|pdf|docx?|xlsx?|pptx?|png|jpe?g|gif|svg|webp|mp[34]|exe|apk|dmg|vue|svelte|length|log|push|innerHTML)$/i;
const DOMAIN = `(?:[\\p{L}\\p{N}](?:[\\p{L}\\p{N}-]*[\\p{L}\\p{N}])?\\.)+(?:xn--[a-z0-9-]+|[a-z]{2,24}|مصر|السعودية|السعوديه|امارات|قطر|عمان|الاردن|فلسطين|المغرب|تونس|الجزائر|سورية|العراق|شبكة|موقع|بازار|كوم)(?![\\p{L}\\p{N}-])(?!\\.[\\p{L}\\p{N}])`;
const IP = /(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.])(?::\d+)?(?:\/\S*)?/gu;
const SCHEMES = /\b(?:tel|sms|mailto|whatsapp|tg|viber|intent|javascript|data|file|ftp):\/{0,2}[^\s]+/giu;
const EMAIL = new RegExp(`[\\w.+-]+@${DOMAIN}`, "giu");
const URL_LIKE = new RegExp(`(?:(?:www\\.)[^\\s<>"'،؛]+|${DOMAIN}(?::\\d+)?(?:[/?#][^\\s<>"'،؛]*)?)`, "giu");
/** "wa . me", "wa[.]me", "wa dot me". */
const SPLIT_CONTACT = /\b(wa|t|m|ig)\s*(?:[[({]\s*(?:\.|dot)\s*[\])}]|\s\.\s?|\.\s|\sdot\s)\s*(me)\b/giu;

/** Same text with invisible characters, full-width letters and Arabic digits made plain. */
export function plainText(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\u3002\uff0e\uff61]/g, ".")
    .replace(/[\p{Cf}\u034f\u115f\u1160\u3164]/gu, "")
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

const under = (host: string, list: string[]) => list.some((h) => host === h || host.endsWith(`.${h}`));

function parse(raw: string): URL | null {
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
}

function classify(raw: string): FoundLink["kind"] {
  const u = parse(raw);
  if (!u) return "unsafe";
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  if (under(host, CONTACT_HOSTS)) return "contact";
  if (u.protocol !== "https:" || u.username || u.password || u.port) return "unsafe"; // http, user@host tricks, odd ports
  if (!host.includes(".") || host.startsWith("[") || /^\d+(\.\d+){3}$/.test(host) || host.includes("xn--")) return "unsafe";
  if (under(host, SHORTENERS)) return "unsafe";
  return "web";
}

export function findLinks(text: string): FoundLink[] {
  let rest = plainText(text);
  const out: FoundLink[] = [];
  const take = (re: RegExp, kind: (m: string) => FoundLink["kind"]) => {
    rest = rest.replace(re, (m) => {
      const raw = m.replace(/[.,!?؟)\]}]+$/u, "");
      if (NOT_LINKS.test(raw) && !/[/?#@:]/.test(raw)) return " ";
      out.push({ raw, kind: kind(raw) });
      return " ";
    });
  };
  take(/https?:\/\/[^\s<>"'،؛]+/giu, classify);
  take(EMAIL, () => "contact");
  take(SCHEMES, (m) => (/^(?:javascript|data|file|ftp|intent):/i.test(m) ? "unsafe" : "contact"));
  take(SPLIT_CONTACT, () => "contact");
  take(IP, () => "unsafe");
  take(URL_LIKE, classify);
  return out;
}

/** An owner's allowed link covers its host (and subdomains), and its path when one is given. */
function allowed(link: FoundLink, list: string[]): boolean {
  const u = parse(link.raw);
  if (!u || !/^https?:$/.test(u.protocol) || u.username || u.password) return false;
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  return list.some((entry) => {
    const a = entry.trim() ? parse(plainText(entry.trim())) : null;
    if (!a || !a.hostname.includes(".")) return false;
    const path = a.pathname.replace(/\/+$/, "");
    return under(host, [a.hostname.toLowerCase().replace(/^www\./, "")]) && (!path || u.pathname === path || u.pathname.startsWith(`${path}/`));
  });
}

/** The first link in a fixed reply that needs approval: contact links and unsafe ones the owner has not allowed. */
export function restrictedLink(text: string, allowedLinks: string[] = []): FoundLink | null {
  return findLinks(text).find((l) => l.kind !== "web" && !allowed(l, allowedLinks)) ?? null;
}

/** A name with a link or a contact in it is never repeated in public. */
export const publicName = (name: string | null) => (name && findLinks(name).length ? null : name);
