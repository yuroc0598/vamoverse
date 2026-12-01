import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";
import { LogInit } from "@/components/LogInit";
import { TimeZoneCookie } from "@/components/time-zone-cookie";

const inter = Inter({ subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Vamoverse · Tennis lessons, camps, tournaments and paid hitting partners",
  description: "Coaches and paid hitting partners run their schedule, payments, and reminders in one place. Players book from one link, no app needed.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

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
      </body>
    </html>
  );
}
