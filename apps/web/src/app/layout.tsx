import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { Toaster } from "@/components/ui/sonner";
import { AuthProvider } from "@/components/auth-provider";
import { TelemetryProvider } from "@/components/telemetry-provider";
import "./globals.css";

const metadataBase =
  process.env.NEXT_PUBLIC_SITE_URL != null
    ? new URL(process.env.NEXT_PUBLIC_SITE_URL)
    : new URL("https://www.swatchwatch.app");

const inter = Inter({
  variable: "--font-sans",
  subsets: ["latin"],
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
  display: "swap",
  // Only color codes use it: no page waits for it (40 KB on every first load).
  preload: false,
});

/** What an invitation link shows in a message, and what search results show. */
const DESCRIPTION =
  "Keep track of the nail polish you own, check a bottle before you buy it again, and find the colors that go together.";

export const metadata: Metadata = {
  metadataBase,
  title: {
    default: "SwatchWatch",
    template: "%s | SwatchWatch",
  },
  description: DESCRIPTION,
  openGraph: {
    title: "SwatchWatch",
    description: DESCRIPTION,
    images: [
      { url: "/og-image.png", width: 1200, height: 630, alt: "SwatchWatch" },
    ],
    type: "website",
    siteName: "SwatchWatch",
  },
  twitter: {
    card: "summary_large_image",
    title: "SwatchWatch",
    description: DESCRIPTION,
    images: ["/og-image.png"],
  },
  icons: {
    icon: [
      { url: "/brand/swatchwatch-monogram.svg", type: "image/svg+xml" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: "/apple-touch-icon.png",
  },
  manifest: "/manifest.json",
  other: {
    "theme-color": "#42107e",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              try {
                var p = localStorage.getItem('swatchwatch-theme');
                var d = p === 'dark' || (p === 'system' || !p) && window.matchMedia('(prefers-color-scheme: dark)').matches;
                if (d) document.documentElement.classList.add('dark');
              } catch(e) {}
            `,
          }}
        />
      </head>
      <body
        className={`${inter.variable} ${jetbrainsMono.variable} font-sans antialiased`}
      >
        <AuthProvider>
          <TelemetryProvider>
            {children}
            <Toaster richColors closeButton />
          </TelemetryProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
