import { useState } from 'react'
import { createManualInquiry } from '../lib/api'

const CHANNELS: { value: string; label: string }[] = [
  { value: 'google_ads', label: 'Google reklama' },
  { value: 'google_maps', label: 'Google mapy / firemný profil' },
  { value: 'google_organic', label: 'Google vyhľadávanie' },
  { value: 'recommendation', label: 'Odporúčanie' },
  { value: 'facebook', label: 'Facebook' },
  { value: 'instagram', label: 'Instagram' },
  { value: 'other', label: 'Iné' },
  { value: 'unknown', label: 'Nevie / nezistené' },
]

const EMPTY = { name: '', phone: '', email: '', address: '', message: '', channel: 'unknown' }

const inputCls =
  'w-full px-3 py-2 border border-slate-300 dark:border-slate-600 rounded-md text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-50 focus:outline-none focus:ring-2 focus:ring-brand-500'

// "+ Dopyt z telefónu": a customer who called directly gets the same
// "Nový dopyt" card in Plán as a web inquiry, including where they found us.
export default function PhoneInquiryCard({ onCreated }: { onCreated: () => void }) {
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState(EMPTY)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }))

  const close = () => {
    setOpen(false)
    setForm(EMPTY)
    setError(null)
  }

  const submit = async () => {
    if (saving) return
    if (!form.name.trim() || !form.phone.trim()) {
      setError('Meno a telefón sú povinné.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      await createManualInquiry({
        name: form.name.trim(),
        phone: form.phone.trim(),
        email: form.email.trim() || null,
        address: form.address.trim() || null,
        message: form.message.trim() || null,
        channel: form.channel,
      })
      close()
      onCreated()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nepodarilo sa uložiť dopyt.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-4">
      {!open ? (
        <button
          onClick={() => setOpen(true)}
          className="text-sm font-medium text-brand-600 dark:text-brand-300 hover:text-brand-700 dark:hover:text-brand-200"
        >
          + Dopyt z telefónu
        </button>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300">Nový dopyt z telefónu</h3>
            <button onClick={close} className="text-xs text-slate-400 hover:text-slate-600">
              Zrušiť
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Meno *</label>
              <input type="text" value={form.name} onChange={set('name')} className={inputCls} />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Telefón *</label>
              <input type="tel" value={form.phone} onChange={set('phone')} className={inputCls} />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">E-mail</label>
              <input type="email" value={form.email} onChange={set('email')} className={inputCls} />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Odkiaľ o nás vie</label>
              <select value={form.channel} onChange={set('channel')} className={inputCls}>
                {CHANNELS.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-span-2">
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Adresa stavby</label>
              <input type="text" value={form.address} onChange={set('address')} className={inputCls} />
            </div>
            <div className="col-span-2">
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Poznámka (čo potrebuje, rozmer strechy…)</label>
              <textarea rows={3} value={form.message} onChange={set('message')} className={inputCls} />
            </div>
          </div>
          {error && <div className="text-sm text-red-600 dark:text-red-400">{error}</div>}
          <button
            onClick={submit}
            disabled={saving}
            className="px-4 py-2 rounded-md bg-brand-600 text-white text-sm font-medium hover:bg-brand-700 disabled:opacity-50"
          >
            {saving ? 'Ukladám…' : 'Uložiť dopyt'}
          </button>
        </div>
      )}
    </div>
  )
}
