import type { Metadata, Viewport } from "next";
import "./globals.css";

export const viewport: Viewport = { themeColor: "#f1f3ef", width: "device-width", initialScale: 1, viewportFit: "cover" };

export const metadata: Metadata = {
  appleWebApp: { capable: true, title: "Skedix", statusBarStyle: "default" },
  title: "Skedix Agent",
  description: "صندوق وارد واحد لكومنتات ورسايل صفحاتك، مع ردود جاهزة من الذكاء الاصطناعي",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Readex+Pro:wght@300;400;500;600;700&display=swap"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
