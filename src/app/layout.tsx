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
            __html: `(function(){try{var s=JSON.parse(localStorage.getItem('reader-settings')||'{}');var t=s.theme||'sepia';var d=t==='night'?'dim':t;document.documentElement.setAttribute('data-theme',d)}catch(e){}})();`,
          }}
        />
      </head>
      <body className="antialiased">
        {children}
      </body>
    </html>
  );
}
