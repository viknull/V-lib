import type { Metadata } from "next";
import { getGoogleFontsUrl } from "@/config/googleFonts";
import "./globals.css";

export const metadata: Metadata = {
  title: "Book Library",
  description: "Simple e-book library with built-in reader",
};

const googleFontsUrl = getGoogleFontsUrl();

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" data-theme="light">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link rel="stylesheet" href={googleFontsUrl} />
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var s=JSON.parse(localStorage.getItem('reader-settings')||'{}');var m=s.themeMode||'auto';var c=s.themeColor||'default';var d=m==='dark'||(m==='auto'&&matchMedia('(prefers-color-scheme:dark)').matches);var t=(c==='sepia'&&!d)?'sepia':d?'dark':'light';document.documentElement.setAttribute('data-theme',t)}catch(e){}})();`,
          }}
        />
      </head>
      <body className="antialiased">
        {children}
      </body>
    </html>
  );
}
