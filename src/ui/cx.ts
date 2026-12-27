/** Joins class names, leaving out what isn't there. */
export const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(" ");
