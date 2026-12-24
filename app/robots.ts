import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        disallow: ["/admin", "/api/admin", "/commissioner", "/api/commissioner", "/api/auth", "/depth-chart", "/api/depth-chart"],
      },
    ],
  };
}
