import type { IncomingMessage, ServerResponse } from 'http'
import { prisma } from '../lib/prisma.js'
import { ensureWebInquirySchema } from '../lib/ensure-schema.js'

interface ApiRequest extends IncomingMessage {
  query: Record<string, string | string[] | undefined>
}

interface ApiResponse extends ServerResponse {
  status(code: number): ApiResponse
  json(body: unknown): void
}

function param(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined
}

// Inquiries in a date range grouped by marketing channel, with how many of
// each reached an inspection (obhliadka) — the "which channel brings real work" view.
export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' })
  }
  const from = param(req.query.from)
  const to = param(req.query.to)
  if (!from || !to) {
    return res.status(400).json({ error: 'Chýba parameter from alebo to.' })
  }

  await ensureWebInquirySchema()
  const inquiries = await prisma.webInquiry.findMany({
    where: { createdAt: { gte: new Date(from), lte: new Date(`${to}T23:59:59`) } },
    select: { id: true, source: true, channel: true, utmCampaign: true, inspection: { select: { id: true } } },
  })

  const byChannel = new Map<string, { channel: string; inquiries: number; bookings: number; inspections: number }>()
  for (const q of inquiries) {
    const key = q.channel ?? 'unknown'
    const row = byChannel.get(key) ?? { channel: key, inquiries: 0, bookings: 0, inspections: 0 }
    row.inquiries += 1
    if (q.source === 'booking') row.bookings += 1
    if (q.inspection) row.inspections += 1
    byChannel.set(key, row)
  }

  return res.status(200).json({
    total: inquiries.length,
    channels: [...byChannel.values()].sort((a, b) => b.inquiries - a.inquiries),
  })
}
