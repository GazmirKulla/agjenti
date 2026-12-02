"use client";
import { useState, type ReactNode } from "react";

/** An image from a link that may stop working (an Instagram photo's address expires): when it fails to load, the
 * fallback shows instead of a broken image or its alternative text. */
export function FallbackImage({ src, alt, fallback, className, width, height }: { src: string; alt: string; fallback: ReactNode; className?: string; width?: number; height?: number }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (failed === src) return <>{fallback}</>;
  // eslint-disable-next-line @next/next/no-img-element -- outside links the image optimizer does not fetch
  return <img src={src} alt={alt} className={className} width={width} height={height} loading="lazy" onError={() => setFailed(src)} />;
}
