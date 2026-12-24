import type { NextConfig } from "next";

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
    const adminStealthHeaders = [
      { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
      { key: "Cache-Control", value: "no-store, private" },
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "X-Frame-Options", value: "DENY" },
    ];
    return [
      {
        source: "/admin/:path*",
        headers: adminStealthHeaders,
      },
      {
        source: "/api/admin/:path*",
        headers: adminStealthHeaders,
      },
    ];
  },
};

export default nextConfig;
