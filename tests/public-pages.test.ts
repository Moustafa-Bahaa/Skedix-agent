import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { isPublicPath, proxy } from "../src/proxy";
import PrivacyPage from "../src/app/(site)/privacy/page";
import TermsPage from "../src/app/(site)/terms/page";
import DataDeletionPage from "../src/app/(site)/data-deletion/page";

const req = (path: string, cookies: Record<string, string> = {}) => {
  const r = new NextRequest(`https://skedix-agent.test${path}`);
  for (const [k, v] of Object.entries(cookies)) r.cookies.set(k, v);
  return r;
};

describe("public paths need no sign-in", () => {
  for (const path of [
    "/privacy",
    "/terms",
    "/data-deletion",
    "/privacy/",
    "/login",
    "/signup",
    "/auth/callback",
    "/api/webhooks/meta",
    "/api/telegram/webhook",
    "/api/health",
    "/",
    "/api/waitlist",
  ]) {
    it(`${path} returns 200 without a session`, async () => {
      expect(isPublicPath(path)).toBe(true);
      expect((await proxy(req(path))).status).toBe(200);
    });
  }
});

describe("everything else needs a session", () => {
  for (const path of ["/inbox", "/settings", "/captions", "/onboarding", "/privacy-x"]) {
    it(`${path} sends a signed-out visitor to /login`, async () => {
      expect(isPublicPath(path)).toBe(false);
      const res = await proxy(req(path));
      expect(res.status).toBe(307);
      const to = new URL(res.headers.get("location")!);
      expect(to.pathname).toBe("/login");
      if (path !== "/") expect(to.searchParams.get("next")).toBe(path);
    });
  }

  for (const path of ["/api/webhooks/other", "/api/conversations/x", "/api/settings", "/api/channels/connect", "/api/captions"]) {
    it(`${path} answers 401 JSON without a session`, async () => {
      const res = await proxy(req(path));
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "Sign in first", code: "sign_in_required" });
    });
  }
});

describe("legal pages render in Arabic and English", () => {
  const pages = { privacy: PrivacyPage, terms: TermsPage, "data-deletion": DataDeletionPage };
  for (const [name, Page] of Object.entries(pages)) {
    it(name, () => {
      const html = renderToStaticMarkup(createElement(Page));
      expect(html).toContain('lang="ar"');
      expect(html).toContain('lang="en"');
      expect(html).toContain("moustafabahaa2060@gmail.com");
    });
  }
});
