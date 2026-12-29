/** Reads a text file somebody picked, in the browser. Its name is all we go by to know what it is, and its bytes to know that it is so. */

export const ACCEPT = ".txt,.md,.markdown,text/plain,text/markdown";
const MAX_BYTES = 200_000; // 50,000 characters of Arabic take about half of this
export type FileProblem = "type" | "unreadable" | "size" | "empty";
export type ReadFile = { ok: true; text: string; title: string; /** It wasn't UTF-8: the words need a look. */ old: boolean } | { ok: false; why: FileProblem; type: string };

export async function readTextFile(file: Pick<File, "name" | "size" | "arrayBuffer">): Promise<ReadFile> {
  const type = file.name.includes(".") ? file.name.split(".").at(-1)!.toLowerCase().slice(0, 10) : "";
  const no = (why: FileProblem): ReadFile => ({ ok: false, why, type: type.toUpperCase() });
  if (!["txt", "md", "markdown"].includes(type)) return no("type");
  if (file.size > MAX_BYTES) return no("size");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text: string;
  let old = false;
  try {
    const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
    text = new TextDecoder(utf16 ? (bytes[0] === 0xff ? "utf-16le" : "utf-16be") : "utf-8", { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder("windows-1256").decode(bytes); // how older Windows programs save Arabic
    old = true;
  }
  // A picture or a Word file somebody renamed.
  const strange = text.match(/[\u0000-\u0008\u000e-\u001f\ufffd]/g)?.length ?? 0;
  if (strange) return no("unreadable");
  if (!text.trim()) return no("empty");
  if (text.trim().length > 50_000) return no("size");
  return { ok: true, text: text.trim(), title: file.name.replace(/\.[^.]+$/, "").slice(0, 200), old };
}
