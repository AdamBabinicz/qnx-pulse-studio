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

const SITE_TITLE = "QNX Pulse Studio: Priority, Stress & MCP Workbench";
const SITE_DESCRIPTION =
  "QNX 8.0 SLA workbench (/dev/qnxpulse, ClockCycles): 15.81x Priority Inversion Lab, 0/602 vs 354/602 stress misses, Perfetto, SARIF 2.1.0 & 9-tool MCP.";

const JSON_LD = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "QNX Pulse Studio",
  applicationCategory: "DeveloperApplication",
  operatingSystem: "QNX Neutrino 8.0, Linux, macOS, Windows",
  url: "https://qnxpulse.vercel.app",
  codeRepository: "https://github.com/AdamBabinicz/qnx-pulse-studio",
  description: SITE_DESCRIPTION,
  author: {
    "@type": "Person",
    name: "Adam Babinicz",
  },
  offers: {
    "@type": "Offer",
    price: "0",
    priceCurrency: "USD",
  },
};

export const metadata: Metadata = {
  metadataBase: new URL("https://qnxpulse.vercel.app"),
  alternates: {
    canonical: "/",
  },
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
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(JSON_LD).replace(/</g, "\\u003c"),
          }}
        />
        {children}
      </body>
    </html>
  );
}
