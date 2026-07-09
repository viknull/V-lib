/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // pdfjs-dist legacy build запускается нативно в Node.js без бандлинга
  serverExternalPackages: ['pdfjs-dist', 'better-sqlite3', '7zip-bin', 'node-7z'],
};

export default nextConfig;
