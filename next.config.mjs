/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // pdfjs-dist legacy build запускается нативно в Node.js без бандлинга
  serverExternalPackages: ['pdfjs-dist', 'better-sqlite3', '7zip-bin', 'node-7z'],
  // Suppress "Invalid source map / sourceMapURL could not be parsed" warnings
  // (known Turbopack issue on Windows with Next.js 16)
  serverSourceMaps: false,
};

export default nextConfig;
