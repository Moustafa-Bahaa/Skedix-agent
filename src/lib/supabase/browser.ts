"use client";

import { createBrowserClient } from "@supabase/ssr";
import { publicSupabase } from "@/config/public";

export function browserClient() {
  const { url, key } = publicSupabase();
  return createBrowserClient(url, key);
}
