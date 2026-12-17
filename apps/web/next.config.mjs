/** @type {import('next').NextConfig} */
const API_ORIGIN = process.env.API_ORIGIN || 'http://127.0.0.1:4010';

const nextConfig = {
  reactStrictMode: true,
  // Browser code only ever calls same-origin relative URLs; the Next server
  // proxies them to the Explorer API (never exposes localhost to the browser).
  async rewrites() {
    return [
      { source: '/api/stream', destination: `${API_ORIGIN}/api/stream` },
      { source: '/api/:path*', destination: `${API_ORIGIN}/api/:path*` },
    ];
  },
};

export default nextConfig;
