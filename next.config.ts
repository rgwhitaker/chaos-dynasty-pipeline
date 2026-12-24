import type { NextConfig } from "next";

const STEALTH_HEADERS = [
  { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
  { key: "Cache-Control", value: "no-store, private" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Frame-Options", value: "DENY" },
];

const nextConfig: NextConfig = {
  serverExternalPackages: [
    "discord.js",
    "@discordjs/rest",
    "@discordjs/ws",
    "undici",
    "node-fetch",
    "fluent-ffmpeg",
    "ffmpeg-static",
    "ffprobe-static",
    "fontkit",
  ],
  async headers() {
    return [
      { source: "/admin/:path*", headers: STEALTH_HEADERS },
      { source: "/api/admin/:path*", headers: STEALTH_HEADERS },
      { source: "/commissioner", headers: STEALTH_HEADERS },
      { source: "/commissioner/:path*", headers: STEALTH_HEADERS },
      { source: "/api/commissioner/:path*", headers: STEALTH_HEADERS },
      { source: "/api/auth/:path*", headers: STEALTH_HEADERS },
      { source: "/depth-chart", headers: STEALTH_HEADERS },
      { source: "/depth-chart/:path*", headers: STEALTH_HEADERS },
      { source: "/api/depth-chart/:path*", headers: STEALTH_HEADERS },
    ];
  },
};

export default nextConfig;
