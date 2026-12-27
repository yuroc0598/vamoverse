import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";
import { LogInit } from "@/components/LogInit";
import { TimeZoneCookie } from "@/components/time-zone-cookie";
import { NoticeFromLastPage } from "@/components/notice-from-last-page";

const inter = localFont({ src: "../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2", weight: "100 900", display: "swap" });

export const metadata: Metadata = {
  title: "Vamoverse · Tennis lessons, camps, tournaments and paid hitting partners",
  description: "Coaches and paid hitting partners run their schedule, payments, and reminders in one place. Players book from one link, no app needed.",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/favicon-16.png", sizes: "16x16", type: "image/png" },
    ],
    shortcut: "/favicon.ico",
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#124B3D" };

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={`${inter.className} bg-background min-h-screen`}>
        <LogInit />
        <TimeZoneCookie />
        {children}
        <Toaster />
        <NoticeFromLastPage />
      </body>
    </html>
  );
}
