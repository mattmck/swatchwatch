import type { Metadata, Viewport } from "next";
import { Mona_Sans } from "next/font/google";
import { Toaster } from "@/components/ui/sonner";
import { AuthProvider } from "@/components/auth-provider";
import { BackStepsFirst } from "@/components/back-steps-first";
import { TelemetryProvider } from "@/components/telemetry-provider";
import { TITLE_TEMPLATE } from "@/lib/page-title";
import "./globals.css";

const metadataBase =
  process.env.NEXT_PUBLIC_SITE_URL != null
    ? new URL(process.env.NEXT_PUBLIC_SITE_URL)
    : new URL("https://www.swatchwatch.app");

// One variable file: the width axis gives headings their own voice (expanded) without a second font.
const monaSans = Mona_Sans({
  variable: "--font-sans",
  subsets: ["latin"],
  axes: ["wdth"],
  display: "swap",
});

/** What an invitation link shows in a message, and what search results show. */
const DESCRIPTION =
  "Keep track of the nail polish you own, check a bottle before you buy it again, and find the colors that go together.";

export const metadata: Metadata = {
  metadataBase,
  title: {
    default: "SwatchWatch",
    template: TITLE_TEMPLATE,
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

/**
 * The page reaches the edges of the screen, and iOS reports how much of them the notch and the home bar
 * take (`env(safe-area-inset-*)`, 0 without this). `globals.css` keeps the content out of there.
 */
export const viewport: Viewport = { viewportFit: "cover" };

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
        className={`${monaSans.variable} font-sans antialiased`}
      >
        <BackStepsFirst />
        <AuthProvider>
          <TelemetryProvider>
            {children}
            <Toaster closeButton />
          </TelemetryProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
