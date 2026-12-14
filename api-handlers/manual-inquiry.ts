import type { IncomingMessage, ServerResponse } from 'http'
import { createInquiry } from './web-inquiry.js'

interface ApiRequest extends IncomingMessage {
  body: any
}

interface ApiResponse extends ServerResponse {
  status(code: number): ApiResponse
  json(body: unknown): void
}

// Channels the office can pick when a customer calls directly. Must match the
// channel keys used by the website so the "Odkiaľ prišli dopyty" stats line up.
const MANUAL_CHANNELS = ['google_ads', 'google_maps', 'google_organic', 'facebook', 'instagram', 'recommendation', 'other', 'unknown']

// "+ Dopyt z telefónu" in Plán. Protected by the normal login (middleware), not
// by the website webhook secret.
export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' })
  }
  const body = req.body || {}
  const phone = typeof body.phone === 'string' ? body.phone.trim() : ''
  if (!phone) {
    return res.status(400).json({ error: 'Telefón je povinný.' })
  }
  const channel = MANUAL_CHANNELS.includes(body.channel) ? body.channel : 'unknown'
  const result = await createInquiry({
    name: body.name,
    phone,
    email: body.email,
    address: body.address,
    message: body.message,
    source: 'telefon',
    attribution: { channel },
  })
  return res.status(result.status).json(result.json)
}
