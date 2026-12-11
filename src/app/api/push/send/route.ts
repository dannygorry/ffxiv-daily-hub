import { NextRequest, NextResponse } from "next/server"
import { createServiceClient } from "@/lib/supabase/service"
import { sendPushNotification } from "@/lib/push/webpush"
import { deliverToSubscriptions } from "@/lib/push/deliver"

const MESSAGES: Record<string, { title: string; body: string }> = {
  mini_cactpot: {
    title: "🌵 Mini Cactpot Reminder",
    body: "Daily reset in 30 minutes — don't forget your 3 Mini Cactpot tickets!",
  },
  jumbo_cactpot: {
    title: "🎰 Jumbo Cactpot Draw Soon",
    body: "The Jumbo Cactpot draws in about 30 minutes. Make sure you have your ticket!",
  },
  daily_reset: {
    title: "🔄 Daily Reset in 15 minutes",
    body: "Your FFXIV daily tasks reset soon. Head to your dashboard to track progress.",
  },
  weekly_reset: {
    title: "📅 Weekly Reset in 15 minutes",
    body: "FFXIV weekly tasks reset soon. Check your dashboard for weekly items.",
  },
}

export async function GET(req: NextRequest) {
  // Verify cron secret to prevent unauthorized calls
  const authHeader = req.headers.get("authorization")
  if (!process.env.CRON_SECRET || authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const type = req.nextUrl.searchParams.get("type")
  if (!type || !(type in MESSAGES)) {
    return NextResponse.json({ error: "Unknown type" }, { status: 400 })
  }

  const message = MESSAGES[type]
  // The cron call carries no user session, so the cookie client would run as
  // `anon` and RLS would hide every row. Reading all users' preferences and
  // subscriptions needs the service role.
  const supabase = createServiceClient()

  const preferenceField = type as keyof typeof MESSAGES

  // Fetch users who opted into this reminder, then their subscriptions
  const { data: optedIn } = await supabase
    .from("notification_preferences")
    .select("user_id")
    .eq(preferenceField, true)

  const userIds = (optedIn ?? []).map((r) => r.user_id)
  if (!userIds.length) return NextResponse.json({ sent: 0 })

  const { data: subscriptions } = await supabase
    .from("push_subscriptions")
    .select("endpoint, p256dh, auth")
    .in("user_id", userIds)

  if (!subscriptions?.length) {
    return NextResponse.json({ sent: 0 })
  }

  const { sent, failed, expiredEndpoints } = await deliverToSubscriptions(subscriptions, (sub) =>
    sendPushNotification(sub, { ...message, url: "/dashboard" })
  )

  // The push service says these browsers unsubscribed; stop sending to them.
  let removed = 0
  if (expiredEndpoints.length) {
    const { error } = await supabase.from("push_subscriptions").delete().in("endpoint", expiredEndpoints)
    if (error) console.error("[push] failed to remove expired subscriptions:", error.message)
    else removed = expiredEndpoints.length
  }

  return NextResponse.json({ sent, failed, removed })
}
