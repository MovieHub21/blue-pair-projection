'use client'

import { useEffect, useState } from 'react'
import { CalendarDays, Loader2 } from 'lucide-react'
import { addDaysISO, todayISO } from '../../lib/format'
import type { Room, RoomType } from '../../data/mock'
import { onAvailabilityChange } from '../../lib/availabilityRealtime'

const COLORS: Record<string, string> = {
  available: 'bg-emerald-500',
  checking: 'bg-slate-300 text-slate-700',
  cleaning_required: 'bg-amber-300 text-navy-950',
  cleaning: 'bg-amber-400 text-navy-950',
  maintenance: 'bg-orange-500',
  taken: 'bg-red-600',
  held: 'bg-amber-400 text-navy-950',
  availableSoon: 'bg-gold-500 text-navy-950',
  available_soon: 'bg-gold-500 text-navy-950',
}

const LABELS: Record<string, string> = {
  available: 'Available',
  checking: 'Checking…',
  cleaning_required: 'Cleaning Required',
  cleaning: 'Cleaning',
  maintenance: 'Maintenance',
  taken: 'Taken',
  held: 'Payment Hold',
  availableSoon: 'Available Soon',
  available_soon: 'Available Soon',
}

function getFloorHeading(floor: string) {
  const value = floor.trim()
  if (!value) return 'Floor not set'
  if (/ground/i.test(value)) return 'Ground Floor'

  const number = value.match(/\d+/)?.[0]
  if (!number) return /floor/i.test(value) ? value : `${value} Floor`

  const n = Number(number)
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] || 'th'
  return `${n}${suffix} Floor`
}

function getFloorGroupKey(floor: string) {
  if (/ground/i.test(floor)) return 'ground'
  const number = floor.match(/\d+/)?.[0]
  return number ? `floor-${Number(number)}` : `other-${floor.trim().toLowerCase()}`
}

function getFloorOrder(key: string) {
  if (key === 'ground') return -1
  const number = key.match(/^floor-(\d+)$/)?.[1]
  return number ? Number(number) : Number.MAX_SAFE_INTEGER
}

export default function AvailabilityGrid({
  rooms,
  roomTypes = [],
  onSelect,
  onDateChange,
}: {
  rooms: Room[]
  roomTypes?: RoomType[]
  onSelect?: (roomId: string) => void
  onDateChange?: (date: string) => void
}) {
  const [date, setDate] = useState(todayISO())
  const [live, setLive] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(false)
  const [selectedRoomTypeId, setSelectedRoomTypeId] = useState('all')
  const filteredRooms = selectedRoomTypeId === 'all'
    ? rooms
    : rooms.filter((room) => room.roomTypeId === selectedRoomTypeId)
  const floorGroups = filteredRooms.reduce<{ key: string; heading: string; rooms: Room[] }[]>((groups, room) => {
    const floor = String(room.floor || '').trim()
    const key = getFloorGroupKey(floor)
    let group = groups.find((item) => item.key === key)
    if (!group) {
      group = { key, heading: getFloorHeading(floor), rooms: [] }
      groups.push(group)
    }
    group.rooms.push(room)
    return groups
  }, []).sort((a, b) => getFloorOrder(a.key) - getFloorOrder(b.key) || a.heading.localeCompare(b.heading))

  floorGroups.forEach((group) => group.rooms.sort((a, b) =>
    a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true, sensitivity: 'base' }),
  ))

  useEffect(() => {
    onDateChange?.(date)
  }, [date, onDateChange])

  useEffect(() => {
    if (!date) {
      setLive({})
      return
    }

    let cancelled = false
    let requestVersion = 0
    setLoading(true)
    setLive({})

    const checkOut = addDaysISO(1, date)
    const url = `/api/public/availability?checkin=${encodeURIComponent(date)}&checkout=${encodeURIComponent(checkOut)}`

    const loadAvailability = () => {
      const version = ++requestVersion
      const startedAt = Date.now()
      console.info('[admin-availability][fetch-start]', {
        date,
        url,
        startedAt: new Date(startedAt).toISOString(),
      })

      return fetch(url, { cache: 'no-store' })
        .then(async (response) => {
          const data = await response.json().catch(() => null)
          console.info('[admin-availability][response]', {
            ok: response.ok,
            status: response.status,
            date,
            roomCount: data?.rooms?.length ?? 0,
            error: data?.error ?? null,
            elapsedMs: Date.now() - startedAt,
          })
          return response.ok ? data : null
        })
        .then((data) => {
          if (cancelled || version !== requestVersion) return

          const next: Record<string, string> = {}
          for (const room of data?.rooms || []) {
            next[room.id] = room.admin_status || room.guest_status
          }

          console.info('[admin-availability][mapped]', {
            date,
            states: Object.values(next).reduce(
              (acc: Record<string, number>, state: string) => ({
                ...acc,
                [state]: (acc[state] || 0) + 1,
              }),
              {},
            ),
          })

          setLive(next)
        })
        .catch((error) => {
          console.error('[admin-availability][error]', { date, error })
          if (!cancelled) setLive({})
        })
        .finally(() => {
          if (!cancelled && version === requestVersion) setLoading(false)
        })
    }

    console.info('[admin-availability][request]', {
      url,
      date,
      checkOut,
      roomCount: rooms.length,
    })

    void loadAvailability()

    const refresh = (detail: { table: string | null; operation: string | null }) => {
      if (cancelled) return
      console.info('[admin-availability][realtime-refresh]', {
        date,
        table: detail.table ?? null,
        operation: detail.operation ?? null,
        receivedAt: new Date().toISOString(),
      })
      setLoading(true)
      void loadAvailability()
    }

    const stopListening = onAvailabilityChange(refresh)

    return () => {
      cancelled = true
      stopListening()
      console.info('[admin-availability][effect-cleanup]', { date })
    }
  }, [date, rooms.length])

  return (
    <div>
      <div className="rounded-md bg-cream-100 border border-black/[.06] p-4 mb-5">
        <div className="flex items-center gap-2 mb-3">
          <CalendarDays size={15} className="text-gold-600" />
          <div>
            <p className="text-xs font-semibold">Room status for this day</p>
            <p className="text-[10px] text-navy-400">
              Each room card represents the selected date only.
            </p>
          </div>
          {loading && (
            <Loader2 size={13} className="ml-auto animate-spin text-navy-400" />
          )}
        </div>

        <div>
          <label className="field-label">Date</label>
          <input
            type="date"
            min={todayISO()}
            value={date}
            onChange={(event) => setDate(event.target.value)}
            className="field-input"
          />
        </div>
      </div>

      <div className="flex flex-wrap gap-4 mb-5 text-xs text-navy-500">
        {['available', 'taken', 'cleaning_required', 'cleaning', 'maintenance', 'available_soon'].map(
          (key) => (
            <span key={key} className="flex items-center gap-1.5">
              <i
                className={
                  'w-2.5 h-2.5 rounded-sm inline-block ' + COLORS[key]
                }
              />
              {LABELS[key]}
            </span>
          ),
        )}
      </div>

      {roomTypes.length > 0 && <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 mb-5">
        <div className="w-full sm:max-w-xs">
          <label htmlFor="availability-room-type" className="field-label">Filter by room type</label>
          <select
            id="availability-room-type"
            value={selectedRoomTypeId}
            onChange={(event) => setSelectedRoomTypeId(event.target.value)}
            className="field-input mt-1"
          >
            <option value="all">All room types</option>
            {roomTypes.map((roomType) => (
              <option key={roomType.id} value={roomType.id}>{roomType.name}</option>
            ))}
          </select>
        </div>
        <span className="text-xs text-navy-400">Showing {filteredRooms.length} room{filteredRooms.length === 1 ? '' : 's'}</span>
      </div>}

      <div className="space-y-4">
        {floorGroups.map((group) => (
          <section key={group.key} className="rounded-lg border border-black/[.06] bg-white p-3 sm:p-4">
            <div className="flex items-center justify-between gap-3 mb-3">
              <h3 className="text-sm font-semibold text-navy-900">{group.heading}</h3>
              <span className="text-[11px] text-navy-400">{group.rooms.length} room{group.rooms.length === 1 ? '' : 's'}</span>
            </div>
            <div className="grid grid-cols-3 min-[420px]:grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-2.5">
              {group.rooms.map((room) => {
                const state = live[room.id] || (loading ? 'checking' : room.status)

                return (
                  <button
                    key={room.id}
                    onClick={() => onSelect?.(room.id)}
                    title={`Room ${room.roomNumber} · ${LABELS[state] || state}`}
                    className={
                      'aspect-square rounded-md flex flex-col items-center justify-center text-white font-bold text-xs gap-0.5 hover:brightness-110 transition ' +
                      (COLORS[state] || COLORS.available)
                    }
                  >
                    <span>{room.roomNumber}</span>
                    <span className="text-[8px] font-medium opacity-80">
                      {LABELS[state] || state}
                    </span>
                  </button>
                )
              })}
            </div>
          </section>
        ))}
        {filteredRooms.length === 0 && (
          <p className="rounded-lg border border-dashed border-black/10 px-4 py-8 text-center text-sm text-navy-400">
            No rooms in this room type yet.
          </p>
        )}
      </div>

      <p className="text-[10px] text-navy-400 mt-4">
        Selected date: <b>{date}</b>. Click a room for operational controls.
      </p>
    </div>
  )
}
