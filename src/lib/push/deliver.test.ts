import { describe, it } from "node:test"
import assert from "node:assert/strict"

import { deliverToSubscriptions } from "./deliver.ts"

const sub = (n: number) => ({ endpoint: `https://push.example/${n}`, p256dh: "k", auth: "a" })

function pushError(statusCode: number) {
  return Object.assign(new Error(`push failed ${statusCode}`), { statusCode })
}

describe("deliverToSubscriptions", () => {
  it("counts sent and failed deliveries", async () => {
    const result = await deliverToSubscriptions([sub(1), sub(2)], async (s) => {
      if (s.endpoint.endsWith("/2")) throw pushError(500)
    })
    assert.equal(result.sent, 1)
    assert.equal(result.failed, 1)
  })

  it("reports 404 and 410 endpoints as expired so they can be deleted", async () => {
    const result = await deliverToSubscriptions([sub(1), sub(2), sub(3), sub(4)], async (s) => {
      if (s.endpoint.endsWith("/2")) throw pushError(410)
      if (s.endpoint.endsWith("/3")) throw pushError(404)
      if (s.endpoint.endsWith("/4")) throw pushError(429)
    })
    assert.deepEqual(result.expiredEndpoints, ["https://push.example/2", "https://push.example/3"])
    assert.equal(result.sent, 1)
    assert.equal(result.failed, 3)
  })

  it("does not treat errors without a status code as expired", async () => {
    const result = await deliverToSubscriptions([sub(1)], async () => {
      throw new Error("network down")
    })
    assert.deepEqual(result.expiredEndpoints, [])
  })
})
