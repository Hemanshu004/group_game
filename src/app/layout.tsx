import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Lilita_One, Nunito } from "next/font/google";
import "./globals.css";

const display = Lilita_One({ weight: "400", subsets: ["latin"], variable: "--font-lilita" });
const body = Nunito({ subsets: ["latin"], variable: "--font-nunito" });

export const metadata: Metadata = {
  title: "Gang Clash",
  description: "A private village & raid game for six friends.",
  applicationName: "Gang Clash",
  appleWebApp: { capable: true, title: "Gang Clash", statusBarStyle: "black" },
  icons: { icon: "/icon.svg", apple: "/icons/icon-192.png" },
};

export const viewport: Viewport = {
  themeColor: "#3b9ad9",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  // "auto" keeps everything inside the safe area: no buttons under the iPhone notch in landscape
  viewportFit: "auto",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={`${display.variable} ${body.variable} h-full antialiased`}>
      <body className="h-full font-sans" suppressHydrationWarning>{children}</body>
    </html>
  );
}
