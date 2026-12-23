import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { publicSupabase } from "@/config/public";

/**
 * Supabase client that acts as the signed-in person (their session cookie).
 * Used only for authentication. Data access goes through db() with the service
 * role, after the membership checks in lib/auth.ts.
 */
export async function authClient() {
  const { url, key } = publicSupabase();
  const store = await cookies();
  return createServerClient(url, key, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          for (const c of list) store.set(c.name, c.value, c.options);
        } catch {
          // Called from a Server Component: the proxy refreshes the cookies instead.
        }
      },
    },
  });
}
