import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const SITE_TITLE =
  "QNX Pulse Studio — Active /dev/qnxpulse Kernel Agent, SLA Gate & MCP Workbench";
const SITE_DESCRIPTION =
  "Closed-loop QNX 8.0 microkernel determinism workbench (/dev/qnxpulse + devctl ABI v1 + ClockCycles): 15.81x Priority Inversion Lab, 0/602 vs 354/602 E3 starvation proof, Perfetto & SARIF 2.1.0 CI gates, 9-tool MCP server, and zero-VM Offline Replay.";

export const metadata: Metadata = {
  metadataBase: new URL("https://qnxpulse.vercel.app"),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  openGraph: {
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    url: "https://qnxpulse.vercel.app",
    siteName: "QNX Pulse Studio (Adam Babinicz)",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        {children}
      </body>
    </html>
  );
}
