import type { Metadata, Viewport } from "next";
import { dirOf } from "@/i18n";
import { LocaleProvider } from "@/i18n/client";
import { getLocale } from "@/i18n/server";
import { BRAND } from "@/ui/brand";
import { inter, plexArabic } from "@/ui/fonts";
import "./globals.css";

export const viewport: Viewport = { themeColor: BRAND.background, width: "device-width", initialScale: 1, viewportFit: "cover" };

export const metadata: Metadata = {
  appleWebApp: { capable: true, title: "Skedix", statusBarStyle: "default" },
  title: "Skedix Agent",
  description: "صندوق وارد واحد لكومنتات ورسايل صفحاتك، مع ردود جاهزة من الذكاء الاصطناعي",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  return (
    <html lang={locale} dir={dirOf(locale)} className={`${inter.variable} ${plexArabic.variable}`}>
      <body>
        <LocaleProvider locale={locale}>{children}</LocaleProvider>
      </body>
    </html>
  );
}
