import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isPublicPath, proxy } from "../src/proxy";
import PrivacyPage from "../src/app/privacy/page";
import TermsPage from "../src/app/terms/page";
import DataDeletionPage from "../src/app/data-deletion/page";

const req = (path: string, headers: Record<string, string> = {}) =>
  new NextRequest(`https://skedix-agent.test${path}`, { headers });

let savedPassword: string | undefined;
beforeAll(() => {
  savedPassword = process.env.DASHBOARD_PASSWORD;
  process.env.DASHBOARD_PASSWORD = "test-password";
});
afterAll(() => {
  if (savedPassword === undefined) delete process.env.DASHBOARD_PASSWORD;
  else process.env.DASHBOARD_PASSWORD = savedPassword;
});

describe("public paths skip the dashboard password", () => {
  for (const path of ["/privacy", "/terms", "/data-deletion", "/privacy/", "/api/webhooks/meta", "/api/health"]) {
    it(`${path} returns 200 without auth`, () => {
      expect(isPublicPath(path)).toBe(true);
      expect(proxy(req(path)).status).toBe(200);
    });
  }

  it("works even when the dashboard password is missing", () => {
    delete process.env.DASHBOARD_PASSWORD;
    expect(proxy(req("/privacy")).status).toBe(200);
    expect(proxy(req("/approvals")).status).toBe(500);
    process.env.DASHBOARD_PASSWORD = "test-password";
  });
});

describe("everything else stays protected", () => {
  for (const path of ["/", "/approvals", "/captions", "/reports", "/api/approvals", "/api/plan", "/privacy-x", "/api/webhooks/other"]) {
    it(`${path} asks for auth`, () => {
      expect(isPublicPath(path)).toBe(false);
      expect(proxy(req(path)).status).toBe(401);
    });
  }

  it("lets the right password in", () => {
    const auth = "Basic " + btoa("admin:test-password");
    expect(proxy(req("/approvals", { authorization: auth })).status).toBe(200);
  });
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
