import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-contained server build for the Docker image (Coolify on our VPS).
  output: "standalone",
  experimental: { serverActions: { bodySizeLimit: "2mb" } },
  // The AI prompts are read from prompts/*.md at runtime; ship them with every server function.
  outputFileTracingIncludes: { "/**/*": ["./prompts/**/*.md", "./rrjedhat/**/*.md"] },
  // The synthetic lab (src/app/lab, a 404 in production) reads its test streams from e2e/ in development only; they are
  // never shipped in the server image.
  outputFileTracingExcludes: { "/lab/**": ["./e2e/**"] },
};

export default nextConfig;
