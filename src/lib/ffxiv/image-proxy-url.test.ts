import { describe, it } from "node:test"
import assert from "node:assert/strict"

import { parseAllowedImageUrl } from "./image-proxy-url.ts"

describe("parseAllowedImageUrl", () => {
  it("accepts https URLs on the Lodestone image hosts", () => {
    const url = parseAllowedImageUrl("https://img2.finalfantasyxiv.com/f/abc.jpg")
    assert.equal(url?.hostname, "img2.finalfantasyxiv.com")
  })

  it("rejects plain http, even on an allowed host", () => {
    assert.equal(parseAllowedImageUrl("http://img2.finalfantasyxiv.com/f/abc.jpg"), null)
  })

  it("rejects other hosts, including userinfo tricks", () => {
    assert.equal(parseAllowedImageUrl("https://evil.example/abc.jpg"), null)
    assert.equal(parseAllowedImageUrl("https://img2.finalfantasyxiv.com@evil.example/abc.jpg"), null)
  })

  it("rejects missing and malformed input", () => {
    assert.equal(parseAllowedImageUrl(null), null)
    assert.equal(parseAllowedImageUrl("not a url"), null)
  })
})
