import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  createCalendarEvent,
  deleteCalendarEvent,
  fetchPlan,
  scheduleInquiryVisit,
  updateCalendarEvent,
  updateInspection,
  updateQuoteAlternative,
} from '../lib/api'
import { INQUIRY_STAGE_LABELS } from '../types'
import type { InquiryStage, PlanEvent } from '../types'
import PhoneInquiryCard from '../components/PhoneInquiryCard'

type Mode = 'week' | 'month'

const DAY_NAMES = ['Nedeľa', 'Pondelok', 'Utorok', 'Streda', 'Štvrtok', 'Piatok', 'Sobota']
const MONTH_NAMES = [
  'január', 'február', 'marec', 'apríl', 'máj', 'jún',
  'júl', 'august', 'september', 'október', 'november', 'december',
]

const TYPE_LABEL: Record<PlanEvent['type'], string> = {
  obhliadka: 'Obhliadka',
  realizacia: 'Realizácia',
  ine: 'Iné',
}

const TYPE_BADGE: Record<PlanEvent['type'], string> = {
  obhliadka: 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300',
  realizacia: 'bg-brand-100 dark:bg-slate-700 text-brand-700 dark:text-slate-200',
  ine: 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300',
}

// Colour per stage of a web inquiry: orange = waiting for a reply, blue = replied
// / quote sent, green = order received, grey = declined, teal = job done.
const STAGE_ORDER: InquiryStage[] = ['new', 'handled', 'ordered', 'declined', 'completed']

const STAGE_BADGE: Record<InquiryStage, string> = {
  new: 'bg-orange-100 dark:bg-orange-950 text-orange-800 dark:text-orange-300',
  handled: 'bg-sky-100 dark:bg-sky-950 text-sky-800 dark:text-sky-300',
  ordered: 'bg-green-100 dark:bg-green-950 text-green-800 dark:text-green-300',
  declined: 'bg-slate-200 dark:bg-slate-700 text-slate-500 dark:text-slate-400',
  completed: 'bg-teal-100 dark:bg-teal-950 text-teal-800 dark:text-teal-300',
}

const STAGE_BORDER: Record<InquiryStage, string> = {
  new: 'border-l-4 border-l-orange-400',
  handled: 'border-l-4 border-l-sky-400',
  ordered: 'border-l-4 border-l-green-500',
  declined: 'border-l-4 border-l-slate-300 dark:border-l-slate-600 opacity-60',
  completed: 'border-l-4 border-l-teal-500',
}

function toISODate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function startOfWeek(d: Date): Date {
  const date = new Date(d)
  const day = date.getDay()
  const diff = day === 0 ? -6 : 1 - day
  date.setDate(date.getDate() + diff)
  date.setHours(0, 0, 0, 0)
  return date
}

function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1)
}

function endOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth() + 1, 0)
}

function addDays(d: Date, n: number): Date {
  const date = new Date(d)
  date.setDate(date.getDate() + n)
  return date
}

function rangeForMode(mode: Mode, anchor: Date): { from: Date; to: Date } {
  if (mode === 'week') {
    const from = startOfWeek(anchor)
    return { from, to: addDays(from, 6) }
  }
  return { from: startOfMonth(anchor), to: endOfMonth(anchor) }
}

function formatRangeLabel(mode: Mode, from: Date, to: Date): string {
  if (mode === 'month') {
    return `${MONTH_NAMES[from.getMonth()]} ${from.getFullYear()}`
  }
  const sameMonth = from.getMonth() === to.getMonth()
  const fromLabel = `${from.getDate()}.${sameMonth ? '' : ` ${from.getMonth() + 1}.`}`
  const toLabel = `${to.getDate()}. ${to.getMonth() + 1}. ${to.getFullYear()}`
  return `${fromLabel} – ${toLabel}`
}

// Plan events carry a composite id like "ine-<cuid>" — strip the "<type>-" prefix to get the underlying record id.
function rawId(ev: PlanEvent): string {
  return ev.id.slice(ev.type.length + 1)
}

const EMPTY_FORM = { title: '', date: '', startTime: '', endTime: '', location: '', notes: '' }

type EditForm = typeof EMPTY_FORM

function planEventToEditForm(ev: PlanEvent): EditForm {
  return {
    title: ev.title ?? '',
    date: toISODate(new Date(ev.date)),
    startTime: ev.time ?? '',
    endTime: ev.endTime ?? '',
    location: ev.location ?? '',
    notes: ev.notes ?? '',
  }
}

export default function PlanPage() {
  const navigate = useNavigate()
  const [mode, setMode] = useState<Mode>('week')
  const [anchor, setAnchor] = useState(new Date())
  const [events, setEvents] = useState<PlanEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState(EMPTY_FORM)
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const [editingEvent, setEditingEvent] = useState<PlanEvent | null>(null)
  const [editForm, setEditForm] = useState<EditForm>(EMPTY_FORM)
  const [editError, setEditError] = useState<string | null>(null)
  const [savingEdit, setSavingEdit] = useState(false)
  const [onlyOpen, setOnlyOpen] = useState(false)

  // Scheduling a site visit straight from an inquiry card.
  const [visitFor, setVisitFor] = useState<PlanEvent | null>(null)
  const [visitForm, setVisitForm] = useState({ date: '', time: '' })
  const [visitError, setVisitError] = useState<string | null>(null)
  const [savingVisit, setSavingVisit] = useState(false)

  const { from, to } = useMemo(() => rangeForMode(mode, anchor), [mode, anchor])

  const loadEvents = useCallback(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    fetchPlan({ from: toISODate(from), to: toISODate(to) })
      .then((data) => {
        if (!cancelled) setEvents(data)
      })
      .catch((err) => {
        if (!cancelled) setError(err.message)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [from, to])

  useEffect(() => loadEvents(), [loadEvents])

  const days = useMemo(() => {
    const list: Date[] = []
    const cursor = new Date(from)
    while (cursor <= to) {
      list.push(new Date(cursor))
      cursor.setDate(cursor.getDate() + 1)
    }
    return list
  }, [from, to])

  const eventsByDay = useMemo(() => {
    const map = new Map<string, PlanEvent[]>()
    for (const ev of events) {
      if (onlyOpen && !(ev.type === 'ine' && ev.inquiryStage === 'new')) continue
      const start = new Date(ev.date)
      const end = ev.endDate ? new Date(ev.endDate) : start
      const cursor = new Date(start)
      cursor.setHours(0, 0, 0, 0)
      const endDay = new Date(end)
      endDay.setHours(0, 0, 0, 0)
      while (cursor <= endDay) {
        const key = toISODate(cursor)
        if (!map.has(key)) map.set(key, [])
        map.get(key)!.push(ev)
        cursor.setDate(cursor.getDate() + 1)
      }
    }
    return map
  }, [events, onlyOpen])

  const summary = useMemo(() => {
    const obhliadky = events.filter((e) => e.type === 'obhliadka').length
    const realizacie = events.filter((e) => e.type === 'realizacia').length
    const ine = events.filter((e) => e.type === 'ine').length
    const openInquiries = events.filter((e) => e.type === 'ine' && e.inquiryStage === 'new').length
    return { obhliadky, realizacie, ine, openInquiries }
  }, [events])

  async function handleSetStage(ev: PlanEvent, stage: InquiryStage) {
    const previous = events
    setEvents((list) => list.map((e) => (e.id === ev.id ? { ...e, inquiryStage: stage } : e)))
    try {
      await updateCalendarEvent(rawId(ev), { inquiryStage: stage })
    } catch (err) {
      setEvents(previous)
      setError(err instanceof Error ? err.message : 'Nepodarilo sa zmeniť stav dopytu.')
    }
  }

  function startVisit(ev: PlanEvent) {
    setVisitFor(ev)
    setEditingEvent(null)
    setVisitError(null)
    setVisitForm({ date: ev.linkedVisit ? toISODate(new Date(ev.linkedVisit.date)) : '', time: ev.linkedVisit?.time ?? '' })
  }

  async function handleSaveVisit() {
    if (!visitFor) return
    if (!visitForm.date) {
      setVisitError('Dátum obhliadky je povinný.')
      return
    }
    setVisitError(null)
    setSavingVisit(true)
    try {
      await scheduleInquiryVisit({ calendarEventId: rawId(visitFor), date: visitForm.date, time: visitForm.time || null })
      setVisitFor(null)
      loadEvents()
    } catch (err) {
      setVisitError(err instanceof Error ? err.message : 'Nepodarilo sa naplánovať obhliadku.')
    } finally {
      setSavingVisit(false)
    }
  }

  function step(delta: number) {
    setAnchor((prev) => (mode === 'week' ? addDays(prev, delta * 7) : new Date(prev.getFullYear(), prev.getMonth() + delta, 1)))
  }

  async function handleCreateEvent() {
    setFormError(null)
    if (!form.title.trim()) {
      setFormError('Názov udalosti je povinný.')
      return
    }
    if (!form.date) {
      setFormError('Dátum je povinný.')
      return
    }
    setSubmitting(true)
    try {
      await createCalendarEvent({
        title: form.title.trim(),
        date: form.date,
        startTime: form.startTime || null,
        endTime: form.endTime || null,
        location: form.location.trim() || null,
        notes: form.notes.trim() || null,
      })
      setForm(EMPTY_FORM)
      setShowForm(false)
      loadEvents()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Nepodarilo sa uložiť udalosť.')
    } finally {
      setSubmitting(false)
    }
  }

  // "Delete" means different things per event kind: a custom event is truly
  // removed, but an obhliadka/realizácia already carries other data (roof
  // measurements, quote line items, photos...) that must survive — deleting
  // it from Plán just clears its schedule so it drops off the calendar
  // without touching that data. It can always be rescheduled again from the
  // zákazka itself.
  async function handleDeleteEvent(ev: PlanEvent) {
    const isUnschedule = ev.type !== 'ine'
    const confirmed = window.confirm(
      isUnschedule
        ? 'Odstrániť túto udalosť z plánu? Samotná zákazka zostane zachovaná, len sa jej zruší naplánovaný termín.'
        : 'Zmazať túto udalosť?',
    )
    if (!confirmed) return

    if (ev.type === 'ine') {
      await deleteCalendarEvent(rawId(ev))
    } else if (ev.type === 'obhliadka') {
      await updateInspection(rawId(ev), { inspectionDate: null, inspectionTime: null })
    } else {
      await updateQuoteAlternative(rawId(ev), {
        realizationStartDate: null,
        realizationEndDate: null,
        realizationStartTime: null,
        realizationEndTime: null,
      })
    }
    loadEvents()
  }

  function startEdit(ev: PlanEvent) {
    setEditingEvent(ev)
    setEditForm(planEventToEditForm(ev))
    setEditError(null)
  }

  function cancelEdit() {
    setEditingEvent(null)
    setEditError(null)
  }

  async function handleSaveEdit() {
    if (!editingEvent) return
    if (editingEvent.type === 'ine' && !editForm.title.trim()) {
      setEditError('Názov udalosti je povinný.')
      return
    }
    if (!editForm.date) {
      setEditError('Dátum je povinný.')
      return
    }
    setEditError(null)
    setSavingEdit(true)
    try {
      if (editingEvent.type === 'ine') {
        await updateCalendarEvent(rawId(editingEvent), {
          title: editForm.title.trim(),
          date: editForm.date,
          startTime: editForm.startTime || null,
          endTime: editForm.endTime || null,
          location: editForm.location.trim() || null,
          notes: editForm.notes.trim() || null,
        })
      } else if (editingEvent.type === 'obhliadka') {
        await updateInspection(rawId(editingEvent), {
          inspectionDate: editForm.date,
          inspectionTime: editForm.startTime || null,
        })
      } else {
        await updateQuoteAlternative(rawId(editingEvent), {
          realizationStartDate: editForm.date,
          realizationEndDate: editForm.date,
          realizationStartTime: editForm.startTime || null,
          realizationEndTime: editForm.endTime || null,
        })
      }
      setEditingEvent(null)
      loadEvents()
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Nepodarilo sa uložiť zmenu.')
    } finally {
      setSavingEdit(false)
    }
  }

  const todayKey = toISODate(new Date())
  const pdfUrl = `/api/generate-plan-document?from=${toISODate(from)}&to=${toISODate(to)}`

  return (
    <div className="min-h-screen overflow-x-hidden bg-slate-50 dark:bg-slate-900">
      <header className="bg-white dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link to="/" className="text-sm text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-white">
            ← Zoznam zákaziek
          </Link>
        </div>
        <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-50">Plán</h1>
        <div className="flex items-center gap-4">
          <Link
            to="/plan/statistika"
            className="text-sm font-medium text-brand-600 dark:text-brand-300 hover:text-brand-700 dark:hover:text-brand-200"
          >
            📊 Štatistika
          </Link>
          <a
            href={pdfUrl}
            className="text-sm font-medium text-brand-600 dark:text-brand-300 hover:text-brand-700 dark:hover:text-brand-200 flex items-center gap-1"
          >
            ⬇ PDF
          </a>
        </div>
      </header>

      <main className="max-w-3xl mx-auto p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-2">
            <button
              onClick={() => setMode('week')}
              className={`px-4 py-2 rounded-full text-sm font-medium transition ${
                mode === 'week' ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900' : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              Týždeň
            </button>
            <button
              onClick={() => setMode('month')}
              className={`px-4 py-2 rounded-full text-sm font-medium transition ${
                mode === 'month' ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900' : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              Mesiac
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => step(-1)}
              className="w-8 h-8 flex items-center justify-center rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              ‹
            </button>
            <span className="text-sm font-medium text-slate-700 dark:text-slate-300 min-w-[11ch] text-center">
              {formatRangeLabel(mode, from, to)}
            </span>
            <button
              onClick={() => step(1)}
              className="w-8 h-8 flex items-center justify-center rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              ›
            </button>
            <button
              onClick={() => setAnchor(new Date())}
              className="ml-1 px-3 py-1.5 rounded-md text-xs font-medium text-brand-600 dark:text-brand-300 hover:bg-brand-50 dark:hover:bg-slate-700"
            >
              Dnes
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
          <div className="min-w-0 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-4 py-3">
            <div className="text-2xl font-semibold text-slate-900 dark:text-slate-50">{summary.obhliadky}</div>
            <div className="text-slate-500 dark:text-slate-400">obhliadok v tomto období</div>
          </div>
          <div className="min-w-0 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-4 py-3">
            <div className="text-2xl font-semibold text-slate-900 dark:text-slate-50">{summary.realizacie}</div>
            <div className="text-slate-500 dark:text-slate-400">realizácií v tomto období</div>
          </div>
          <div className="min-w-0 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-4 py-3">
            <div className="text-2xl font-semibold text-slate-900 dark:text-slate-50">{summary.ine}</div>
            <div className="text-slate-500 dark:text-slate-400">iných udalostí</div>
          </div>
          <button
            onClick={() => setOnlyOpen((v) => !v)}
            className={`min-w-0 text-left border rounded-lg px-4 py-3 ${
              onlyOpen
                ? 'bg-orange-50 dark:bg-orange-950 border-orange-400'
                : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700'
            }`}
            title="Zobraziť len nevybavené dopyty"
          >
            <div className={`text-2xl font-semibold ${summary.openInquiries > 0 ? 'text-orange-600 dark:text-orange-400' : 'text-slate-900 dark:text-slate-50'}`}>
              {summary.openInquiries}
            </div>
            <div className="text-slate-500 dark:text-slate-400">{onlyOpen ? 'len nevybavené dopyty ✕' : 'nevybavených dopytov'}</div>
          </button>
        </div>

        <PhoneInquiryCard onCreated={loadEvents} />

        <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-4">
          {!showForm ? (
            <button
              onClick={() => setShowForm(true)}
              className="text-sm font-medium text-brand-600 dark:text-brand-300 hover:text-brand-700 dark:hover:text-brand-200"
            >
              + Iná udalosť
            </button>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300">Nová udalosť</h3>
                <button
                  onClick={() => {
                    setShowForm(false)
                    setForm(EMPTY_FORM)
                    setFormError(null)
                  }}
                  className="text-xs text-slate-400 hover:text-slate-600"
                >
                  Zrušiť
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2">
                  <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Názov</label>
                  <input
                    type="text"
                    value={form.title}
                    onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-slate-600 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                    placeholder="napr. Nákup materiálu"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Dátum</label>
                  <input
                    type="date"
                    value={form.date}
                    onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-slate-600 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Miesto</label>
                  <input
                    type="text"
                    value={form.location}
                    onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-slate-600 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Čas od</label>
                  <input
                    type="time"
                    value={form.startTime}
                    onChange={(e) => setForm((f) => ({ ...f, startTime: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-slate-600 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Čas do</label>
                  <input
                    type="time"
                    value={form.endTime}
                    onChange={(e) => setForm((f) => ({ ...f, endTime: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-slate-600 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Poznámka</label>
                  <textarea
                    value={form.notes}
                    onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                    rows={2}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-slate-600 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                  />
                </div>
              </div>
              {formError && <div className="text-red-600 dark:text-red-400 text-xs">{formError}</div>}
              <button
                onClick={handleCreateEvent}
                disabled={submitting}
                className="px-4 py-2 rounded-md text-sm font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 disabled:opacity-50"
              >
                {submitting ? 'Ukladám…' : 'Uložiť udalosť'}
              </button>
            </div>
          )}
        </div>

        {error && <div className="text-red-600 dark:text-red-400 text-sm">{error}</div>}

        {loading ? (
          <div className="text-slate-500 dark:text-slate-400 text-sm py-8 text-center">Načítavam…</div>
        ) : (
          <div className="space-y-2">
            {days.map((day) => {
              const key = toISODate(day)
              const dayEvents = eventsByDay.get(key) ?? []
              const isToday = key === todayKey
              const technicianCounts = new Map<string, number>()
              for (const ev of dayEvents) {
                if (ev.technicianName) technicianCounts.set(ev.technicianName, (technicianCounts.get(ev.technicianName) ?? 0) + 1)
              }
              return (
                <div
                  key={key}
                  className={`bg-white dark:bg-slate-800 border rounded-lg overflow-hidden ${isToday ? 'border-brand-400 ring-1 ring-brand-100' : 'border-slate-200 dark:border-slate-700'}`}
                >
                  <div className={`px-4 py-2 text-xs font-medium flex items-center justify-between ${isToday ? 'bg-brand-50 text-brand-700' : 'bg-slate-50 dark:bg-slate-900 text-slate-500 dark:text-slate-400'}`}>
                    <span>
                      {DAY_NAMES[day.getDay()]} {day.getDate()}. {day.getMonth() + 1}.
                    </span>
                    {isToday && <span>dnes</span>}
                  </div>
                  {dayEvents.length === 0 ? (
                    <div className="px-4 py-3 text-sm text-slate-400">—</div>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-700">
                      {dayEvents.map((ev) => {
                        const timeLabel = ev.time ? `${ev.time}${ev.endTime ? `–${ev.endTime}` : ''}` : null
                        const title = ev.customerName || ev.title || ''
                        const isCustom = ev.type === 'ine'
                        const isEditing = editingEvent?.id === ev.id
                        return (
                          <div key={`${key}-${ev.id}`}>
                            <div
                              onClick={() => !isCustom && !isEditing && navigate(`/inspections/${ev.inspectionId}`)}
                              className={`w-full text-left px-4 py-2.5 flex items-center justify-between gap-3 ${
                                isCustom ? '' : 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 transition'
                              } ${ev.inquiryStage ? STAGE_BORDER[ev.inquiryStage] : ''}`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
                                {ev.type === 'ine' && ev.inquiryStage ? (
                                  <select
                                    value={ev.inquiryStage}
                                    onClick={(e) => e.stopPropagation()}
                                    onChange={(e) => handleSetStage(ev, e.target.value as InquiryStage)}
                                    title="Zmeniť stav dopytu"
                                    className={`shrink-0 text-[11px] font-semibold pl-2 pr-1 py-0.5 rounded-full border-0 cursor-pointer focus:outline-none focus:ring-2 focus:ring-brand-500 ${STAGE_BADGE[ev.inquiryStage]}`}
                                  >
                                    {STAGE_ORDER.map((st) => (
                                      <option key={st} value={st}>
                                        {INQUIRY_STAGE_LABELS[st]}
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <span className={`shrink-0 text-[11px] font-medium px-2 py-0.5 rounded-full ${ev.inquiryStage ? STAGE_BADGE[ev.inquiryStage] : TYPE_BADGE[ev.type]}`}>
                                    {ev.inquiryStage && '🔗 '}
                                    {TYPE_LABEL[ev.type]}
                                    {ev.type === 'realizacia' && ev.label ? ` ${ev.label}` : ''}
                                  </span>
                                )}
                                <span className={`truncate text-sm font-medium text-slate-900 dark:text-slate-50 ${ev.inquiryStage === 'declined' ? 'line-through' : ''}`}>{title}</span>
                                {timeLabel && <span className="shrink-0 text-xs text-slate-500 dark:text-slate-400">{timeLabel}</span>}
                                {ev.location && <span className="shrink-0 text-xs text-slate-400">{ev.location}</span>}
                                {ev.referenceNumber && <span className="shrink-0 text-xs text-slate-400">{ev.referenceNumber}</span>}
                                {ev.type === 'obhliadka' && ev.webInquiryId && <span className="shrink-0 text-xs text-slate-400">z webového dopytu</span>}
                                {ev.type === 'ine' && ev.linkedVisit && (
                                  <span className={`shrink-0 text-[11px] font-medium px-2 py-0.5 rounded-full ${ev.inquiryStage ? STAGE_BADGE[ev.inquiryStage] : TYPE_BADGE.obhliadka}`}>
                                    🔗 Obhliadka {new Date(ev.linkedVisit.date).getDate()}. {new Date(ev.linkedVisit.date).getMonth() + 1}.
                                    {ev.linkedVisit.time ? ` ${ev.linkedVisit.time}` : ''}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                {ev.technicianName && (
                                  <span
                                    className={`text-xs flex items-center gap-1 ${
                                      (technicianCounts.get(ev.technicianName) ?? 0) > 1 ? 'text-amber-700 dark:text-amber-300 font-medium' : 'text-slate-500 dark:text-slate-400'
                                    }`}
                                    title={
                                      (technicianCounts.get(ev.technicianName) ?? 0) > 1
                                        ? `${ev.technicianName} má tento deň viac naplánovaných udalostí`
                                        : undefined
                                    }
                                  >
                                    {(technicianCounts.get(ev.technicianName) ?? 0) > 1 && '⚠ '}
                                    {ev.technicianName}
                                  </span>
                                )}
                                {isCustom && ev.webInquiryId && (
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      visitFor?.id === ev.id ? setVisitFor(null) : startVisit(ev)
                                    }}
                                    className="text-xs font-medium text-brand-600 dark:text-brand-300 hover:text-brand-700"
                                    title="Naplánovať obhliadku k tomuto dopytu"
                                  >
                                    📅 {ev.linkedVisit ? 'Zmeniť' : 'Obhliadka'}
                                  </button>
                                )}
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    isEditing ? cancelEdit() : startEdit(ev)
                                  }}
                                  className="text-xs text-slate-400 hover:text-brand-600"
                                  title={isEditing ? 'Zavrieť úpravu' : 'Upraviť termín'}
                                >
                                  {isEditing ? '✕' : '✎'}
                                </button>
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    handleDeleteEvent(ev)
                                  }}
                                  className="text-xs text-slate-400 hover:text-red-600"
                                  title={isCustom ? 'Zmazať udalosť' : 'Odstrániť z plánu'}
                                >
                                  🗑
                                </button>
                              </div>
                            </div>

                            {visitFor?.id === ev.id && (
                              <div className="px-4 py-3 bg-slate-50 dark:bg-slate-900 border-t border-slate-100 dark:border-slate-700 space-y-3">
                                <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                                  {ev.linkedVisit ? 'Zmeniť termín obhliadky' : 'Termín obhliadky'} – zobrazí sa v pláne rovnakou farbou ako tento dopyt
                                </div>
                                <div className="grid grid-cols-2 gap-3">
                                  <div>
                                    <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Dátum</label>
                                    <input
                                      type="date"
                                      value={visitForm.date}
                                      onChange={(e) => setVisitForm((f) => ({ ...f, date: e.target.value }))}
                                      className="w-full px-3 py-2 border border-slate-300 dark:border-slate-600 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Čas</label>
                                    <input
                                      type="time"
                                      value={visitForm.time}
                                      onChange={(e) => setVisitForm((f) => ({ ...f, time: e.target.value }))}
                                      className="w-full px-3 py-2 border border-slate-300 dark:border-slate-600 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                                    />
                                  </div>
                                </div>
                                {visitError && <div className="text-red-600 dark:text-red-400 text-xs">{visitError}</div>}
                                <div className="flex items-center gap-3">
                                  <button
                                    onClick={handleSaveVisit}
                                    disabled={savingVisit}
                                    className="px-4 py-2 rounded-md text-sm font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 disabled:opacity-50"
                                  >
                                    {savingVisit ? 'Ukladám…' : 'Uložiť obhliadku'}
                                  </button>
                                  <button onClick={() => setVisitFor(null)} className="text-sm text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-white">
                                    Zrušiť
                                  </button>
                                </div>
                              </div>
                            )}

                            {isEditing && (
                              <div className="px-4 py-3 bg-slate-50 dark:bg-slate-900 border-t border-slate-100 dark:border-slate-700 space-y-3">
                                {isCustom && (
                                  <div>
                                    <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Názov</label>
                                    <input
                                      type="text"
                                      value={editForm.title}
                                      onChange={(e) => setEditForm((f) => ({ ...f, title: e.target.value }))}
                                      className="w-full px-3 py-2 border border-slate-300 dark:border-slate-600 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                                    />
                                  </div>
                                )}
                                <div className="grid grid-cols-2 gap-3">
                                  <div>
                                    <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Dátum</label>
                                    <input
                                      type="date"
                                      value={editForm.date}
                                      onChange={(e) => setEditForm((f) => ({ ...f, date: e.target.value }))}
                                      className="w-full px-3 py-2 border border-slate-300 dark:border-slate-600 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                                    />
                                  </div>
                                  {isCustom && (
                                    <div>
                                      <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Miesto</label>
                                      <input
                                        type="text"
                                        value={editForm.location}
                                        onChange={(e) => setEditForm((f) => ({ ...f, location: e.target.value }))}
                                        className="w-full px-3 py-2 border border-slate-300 dark:border-slate-600 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                                      />
                                    </div>
                                  )}
                                  <div>
                                    <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Čas od</label>
                                    <input
                                      type="time"
                                      value={editForm.startTime}
                                      onChange={(e) => setEditForm((f) => ({ ...f, startTime: e.target.value }))}
                                      className="w-full px-3 py-2 border border-slate-300 dark:border-slate-600 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Čas do</label>
                                    <input
                                      type="time"
                                      value={editForm.endTime}
                                      onChange={(e) => setEditForm((f) => ({ ...f, endTime: e.target.value }))}
                                      className="w-full px-3 py-2 border border-slate-300 dark:border-slate-600 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                                    />
                                  </div>
                                </div>
                                {isCustom && (
                                  <div>
                                    <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Poznámka</label>
                                    <textarea
                                      value={editForm.notes}
                                      onChange={(e) => setEditForm((f) => ({ ...f, notes: e.target.value }))}
                                      rows={2}
                                      className="w-full px-3 py-2 border border-slate-300 dark:border-slate-600 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                                    />
                                  </div>
                                )}
                                {editError && <div className="text-red-600 dark:text-red-400 text-xs">{editError}</div>}
                                <div className="flex items-center gap-3">
                                  <button
                                    onClick={handleSaveEdit}
                                    disabled={savingEdit}
                                    className="px-4 py-2 rounded-md text-sm font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 disabled:opacity-50"
                                  >
                                    {savingEdit ? 'Ukladám…' : 'Uložiť'}
                                  </button>
                                  <button onClick={cancelEdit} className="text-sm text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-white">
                                    Zrušiť
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </main>
    </div>
  )
}
