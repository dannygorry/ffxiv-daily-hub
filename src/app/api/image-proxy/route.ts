import { NextRequest, NextResponse } from "next/server"
import { parseAllowedImageUrl } from "@/lib/ffxiv/image-proxy-url"

// Lodestone portraits and icons are well under this; anything larger is not an image we want.
const MAX_BYTES = 5 * 1024 * 1024

export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("url")
  if (!raw) return NextResponse.json({ error: "Missing url" }, { status: 400 })

  const parsed = parseAllowedImageUrl(raw)
  if (!parsed) {
    return NextResponse.json({ error: "Forbidden url" }, { status: 403 })
  }

  let res: Response
  try {
    // redirect: "error" stops an allowed host from bouncing us to any other host.
    res = await fetch(parsed.href, {
      redirect: "error",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      },
    })
  } catch {
    return NextResponse.json({ error: "Upstream error" }, { status: 502 })
  }

  if (!res.ok) {
    return NextResponse.json({ error: "Upstream error" }, { status: res.status })
  }

  const declaredLength = Number(res.headers.get("content-length") ?? 0)
  if (declaredLength > MAX_BYTES) {
    return NextResponse.json({ error: "Image too large" }, { status: 413 })
  }

  const rawContentType = res.headers.get("content-type") ?? "image/jpeg"
  const contentType = rawContentType.startsWith("image/") ? rawContentType : "image/jpeg"
  const buffer = await res.arrayBuffer()
  if (buffer.byteLength > MAX_BYTES) {
    return NextResponse.json({ error: "Image too large" }, { status: 413 })
  }

  return new NextResponse(buffer, {
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "public, max-age=86400",
      "Access-Control-Allow-Origin": "*",
    },
  })
}
