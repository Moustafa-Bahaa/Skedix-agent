import type { Metadata, Viewport } from "next";
import { BRAND } from "@/ui/brand";
import { inter, plexArabic } from "@/ui/fonts";
import "./globals.css";

export const viewport: Viewport = { themeColor: BRAND.background, width: "device-width", initialScale: 1, viewportFit: "cover" };

export const metadata: Metadata = {
  appleWebApp: { capable: true, title: "Skedix", statusBarStyle: "default" },
  title: "Skedix Agent",
  description: "صندوق وارد واحد لكومنتات ورسايل صفحاتك، مع ردود جاهزة من الذكاء الاصطناعي",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl" className={`${inter.variable} ${plexArabic.variable}`}>
      <body>{children}</body>
    </html>
  );
}
