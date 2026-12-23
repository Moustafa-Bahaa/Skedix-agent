/** Public values the browser and the auth proxy need. Never secrets. (Written out in full: Next.js replaces them at build time.) */
export function publicSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL ?? "";
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
  return { url, key, ready: Boolean(url && key) };
}
