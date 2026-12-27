import { metaConfig } from "@/config";
import { PlatformError } from "@/shared/errors";
import { callMeta, graph } from "./graph";

/**
 * "Connect Facebook" flow: the owner signs in with Facebook and picks Pages.
 * We keep a Page token for each Page (never-expiring when it comes from a
 * long-lived user token) and the Instagram account linked to it.
 */

/** Short-lived cookie holding "<state>.<workspace id>" during the login dialog. */
export const OAUTH_COOKIE = "skx_fb_state";

export function loginUrl(redirectUri: string, state: string): string {
  const c = metaConfig();
  const url = new URL(`https://www.facebook.com/${c.graphVersion}/dialog/oauth`);
  url.searchParams.set("client_id", c.appId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", state);
  url.searchParams.set("response_type", "code");
  if (c.loginConfigId) url.searchParams.set("config_id", c.loginConfigId);
  else url.searchParams.set("scope", c.loginScopes);
  return url.toString();
}

async function oauthToken(params: Record<string, string>): Promise<string> {
  const c = metaConfig();
  const url = new URL(`https://graph.facebook.com/${c.graphVersion}/oauth/access_token`);
  for (const [k, v] of Object.entries({ client_id: c.appId, client_secret: c.appSecret, ...params })) {
    url.searchParams.set(k, v);
  }
  const res = await callMeta("oauth/access_token", url);
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; error?: { message: string } };
  if (!res.ok || !body.access_token) throw new PlatformError(body.error?.message ?? "Facebook login failed");
  return body.access_token;
}

/** Code from the login dialog -> long-lived user token. */
export async function exchangeCode(code: string, redirectUri: string): Promise<string> {
  const short = await oauthToken({ code, redirect_uri: redirectUri });
  return oauthToken({ grant_type: "fb_exchange_token", fb_exchange_token: short });
}

export interface ManagedPage {
  id: string;
  name: string;
  accessToken: string;
  instagram: { id: string; username: string | null; name: string | null } | null;
}

interface AccountsResponse {
  data: {
    id: string;
    name: string;
    access_token: string;
    instagram_business_account?: { id: string; username?: string; name?: string };
  }[];
  paging?: { next?: string };
}

/** Pages the person manages and allowed, each with its Page token and linked Instagram account. */
export async function listManagedPages(userToken: string): Promise<ManagedPage[]> {
  const res = await graph<AccountsResponse>("me/accounts", userToken, {
    params: { fields: "id,name,access_token,instagram_business_account{id,username,name}", limit: "100" },
  });
  return res.data.map((p) => ({
    id: p.id,
    name: p.name,
    accessToken: p.access_token,
    instagram: p.instagram_business_account
      ? {
          id: p.instagram_business_account.id,
          username: p.instagram_business_account.username ?? null,
          name: p.instagram_business_account.name ?? null,
        }
      : null,
  }));
}
