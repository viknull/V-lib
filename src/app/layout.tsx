import type { Metadata, Viewport } from "next";
import { getLocalFontsCssUrl } from "@/config/googleFonts";
import PwaBootstrap from "@/components/PwaBootstrap";
import "./globals.css";

export const metadata: Metadata = {
  title: "Book Library",
  description: "Simple e-book library with built-in reader",
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = {
  themeColor: "#3d3427",
};

export const dynamic = "force-dynamic";

const localFontsCssUrl = getLocalFontsCssUrl();
const themeInitScript = `
(function(){
  try {
    var cookieTheme = document.cookie.match(/(?:^|; )book-lib-theme=([^;]+)/);
    var raw = localStorage.getItem('reader-settings');
    var settings = raw ? JSON.parse(raw) : {};
    var theme = cookieTheme ? decodeURIComponent(cookieTheme[1]) : (settings.theme || (settings.globalViewSettings && settings.globalViewSettings.theme) || 'sepia');
    var daisyTheme = theme === 'night' ? 'dim' : theme;
    document.documentElement.setAttribute('data-theme', daisyTheme);
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'sepia');
  } finally {
    document.documentElement.setAttribute('data-theme-ready', '1');
  }
})();
`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" data-theme="sepia" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: themeInitScript,
          }}
        />
        <link rel="stylesheet" href={localFontsCssUrl} />
      </head>
      <body className="antialiased">
        <PwaBootstrap />
        {children}
      </body>
    </html>
  );
}
