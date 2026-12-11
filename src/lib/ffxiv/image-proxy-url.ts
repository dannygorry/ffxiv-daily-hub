/**
 * Lodestone image hosts the image proxy may fetch from. Any new host must also
 * be added to `images.remotePatterns` in next.config.ts.
 */
export const ALLOWED_IMAGE_HOSTNAMES = [
  "img2.finalfantasyxiv.com",
  "img.finalfantasyxiv.com",
  "lds-img.finalfantasyxiv.com",
]

/** Returns the parsed URL when it is https on an allowed host, otherwise null. */
export function parseAllowedImageUrl(raw: string | null): URL | null {
  if (!raw) return null
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return null
  }
  if (parsed.protocol !== "https:") return null
  if (!ALLOWED_IMAGE_HOSTNAMES.includes(parsed.hostname)) return null
  return parsed
}
