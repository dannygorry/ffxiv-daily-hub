export interface PushSubscriptionRecord {
  endpoint: string
  p256dh: string
  auth: string
}

export interface DeliveryResult {
  sent: number
  failed: number
  /** Endpoints the push service reports as gone (404/410); safe to delete. */
  expiredEndpoints: string[]
}

const EXPIRED_STATUS_CODES = new Set([404, 410])

function statusCodeOf(reason: unknown): number | undefined {
  if (typeof reason === "object" && reason !== null && "statusCode" in reason) {
    const code = (reason as { statusCode: unknown }).statusCode
    return typeof code === "number" ? code : undefined
  }
  return undefined
}

/** Sends to every subscription in parallel and sorts out which ones have expired. */
export async function deliverToSubscriptions(
  subscriptions: PushSubscriptionRecord[],
  send: (subscription: PushSubscriptionRecord) => Promise<unknown>
): Promise<DeliveryResult> {
  const results = await Promise.allSettled(subscriptions.map((s) => send(s)))

  const expiredEndpoints: string[] = []
  results.forEach((result, i) => {
    if (result.status === "rejected" && EXPIRED_STATUS_CODES.has(statusCodeOf(result.reason) ?? 0)) {
      expiredEndpoints.push(subscriptions[i].endpoint)
    }
  })

  const sent = results.filter((r) => r.status === "fulfilled").length
  return { sent, failed: results.length - sent, expiredEndpoints }
}
