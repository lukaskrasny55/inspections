import type { IncomingMessage, ServerResponse } from 'http'
import { prisma } from '../lib/prisma.js'
import { ensureCalendarSchema, ensureWebInquirySchema } from '../lib/ensure-schema.js'

interface ApiRequest extends IncomingMessage {
  query: Record<string, string | string[] | undefined>
  body: any
}

interface ApiResponse extends ServerResponse {
  status(code: number): ApiResponse
  json(body: unknown): void
}

function clean(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null
}

// Start-of-day (server local time) so the calendar event lands on "today" in
// the Plán day list regardless of what time of day the inquiry came in.
function todayAtMidnight(): Date {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate())
}

function buildNotes(fields: { message: string | null; email: string | null; phone: string | null; address: string | null; source: string | null; channel?: string | null }): string {
  const lines: string[] = []
  if (fields.phone) lines.push(`Telefón: ${fields.phone}`)
  if (fields.email) lines.push(`Email: ${fields.email}`)
  if (fields.address) lines.push(`Adresa: ${fields.address}`)
  if (fields.source) lines.push(`Zdroj: ${fields.source}`)
  if (fields.channel) lines.push(`Kanál: ${fields.channel}`)
  if (fields.message) lines.push('', fields.message)
  return lines.join('\n')
}

// Receives new leads forwarded from tmshydra.com (contact form, price
// calculator, booking). Every inquiry gets: (1) a WebInquiry row so it can
// later be turned into a scheduled Inspection from the app, and (2) a
// same-day CalendarEvent titled "Nový dopyt" so it shows up in Plán —
// including on a phone — the moment it arrives, without anyone having to go
// looking for it.
export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const expectedSecret = process.env.INSPECTIONS_WEBHOOK_SECRET
  if (!expectedSecret) {
    // Fail closed: an unconfigured secret must never mean "accept anything".
    return res.status(500).json({ error: 'Webhook nie je nakonfigurovaný.' })
  }
  const authHeader = req.headers.authorization
  const provided = typeof authHeader === 'string' ? authHeader.replace(/^Bearer\s+/i, '') : ''
  if (provided !== expectedSecret) {
    return res.status(401).json({ error: 'Neplatný token.' })
  }

  const result = await createInquiry(req.body || {})
  return res.status(result.status).json(result.json)
}

// Shared by the website webhook above and the manual "Dopyt z telefónu" form
// in Plán (api-handlers/manual-inquiry.ts), so both create exactly the same
// customer + WebInquiry + "Nový dopyt" calendar card.
export async function createInquiry(body: any): Promise<{ status: number; json: unknown }> {
  const name = clean(body.name)
  if (!name) {
    return { status: 400, json: { error: 'Meno je povinné.' } }
  }
  const email = clean(body.email)
  const phone = clean(body.phone)
  const address = clean(body.address)
  const message = clean(body.message)
  const source = clean(body.source)

  // Best-effort dedupe against an existing customer by phone, then email —
  // avoids piling up duplicate Customer rows every time the same person
  // submits more than one form. No match just means a new customer.
  let customer = null as null | { id: string }
  if (phone) {
    customer = await prisma.customer.findFirst({ where: { phone } })
  }
  if (!customer && email) {
    customer = await prisma.customer.findFirst({ where: { email } })
  }
  if (!customer) {
    customer = await prisma.customer.create({
      data: { name, phone, email, address },
    })
  }

  await ensureWebInquirySchema()

  // Server-side dedupe: the same person sending the same message within 10 min
  // (double click / retry) must not create extra inquiries or calendar events.
  const recent = await prisma.webInquiry.findFirst({
    where: {
      createdAt: { gte: new Date(Date.now() - 10 * 60 * 1000) },
      message,
      ...(phone ? { phone } : { email: email ?? '' }),
    },
    orderBy: { createdAt: 'desc' },
  })
  if (recent) {
    return { status: 200, json: { webInquiryId: recent.id, duplicate: true } }
  }

  const a = body.attribution && typeof body.attribution === 'object' ? body.attribution : {}
  const attr = (k: string) => {
    const v = clean(a[k])
    return v ? v.slice(0, 300) : null
  }

  const inquiry = await prisma.webInquiry.create({
    data: {
      customerId: customer.id,
      name,
      email: email ?? '',
      phone,
      address,
      message,
      source,
      channel: attr('channel'),
      utmSource: attr('utm_source'),
      utmMedium: attr('utm_medium'),
      utmCampaign: attr('utm_campaign'),
      utmTerm: attr('utm_term'),
      gclid: attr('gclid'),
      landingPage: attr('landing_page'),
      referrer: attr('referrer'),
    },
  })

  await ensureCalendarSchema()
  const event = await prisma.calendarEvent.create({
    data: {
      title: `Nový dopyt: ${name}`,
      inquiryStage: 'new',
      webInquiryId: inquiry.id,
      date: todayAtMidnight(),
      notes: buildNotes({ message, email, phone, address, source, channel: inquiry.channel }),
    },
  })

  return { status: 201, json: { webInquiryId: inquiry.id, calendarEventId: event.id } }
}
