import type { DatabaseSync } from 'node:sqlite'

type Route = {
  depart: string; directMinutes: number; toStoreMinutes: number
  unloadMinutes: number; toNextMinutes: number; nextLatest: string
}

export function minute(value: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new Error('FreshLink 时间格式错误')
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3))
}

function clock(m: number) {
  return [Math.floor(m / 60), m % 60].map(n => String(n).padStart(2, '0')).join(':')
}

// Walk back from the last customer. Each departure is the later of the
// scheduled departure and the actual arrival plus unloading time.
function downstreamLimit(db: DatabaseSync, runId: string, position: number) {
  const stops = db.prepare(`
    SELECT a.depart, a.latest_arrival, s.unload_minutes, leg.minutes
    FROM delivery_stops a JOIN stores s ON s.id=a.store_id
    LEFT JOIN delivery_stops b ON b.run_id=a.run_id AND b.position=a.position+1
    LEFT JOIN travel_times leg ON leg.run_id=a.run_id
      AND leg.from_store=a.store_id AND leg.to_store=b.store_id
    WHERE a.run_id=? AND a.position>=? ORDER BY a.position DESC
  `).all(runId, position)
  let limit = Infinity
  for (const stop of stops) {
    const promised = minute(String(stop.latest_arrival))
    if (limit === Infinity) {
      limit = promised
      continue
    }
    if (stop.minutes === null) return null
    const latestDeparture = limit - Number(stop.minutes)
    if (latestDeparture < minute(String(stop.depart))) return null
    limit = Math.min(promised, latestDeparture - Number(stop.unload_minutes))
  }
  return Number.isFinite(limit) && limit >= 0 ? clock(limit) : null
}

// An unscheduled store needs both legs and the original direct trip for the same adjacent stops.
export function routeFacts(db: DatabaseSync, runId: string, storeId: string): Route | null {
  const row = db.prepare(`
    SELECT a.depart, direct.minutes AS directMinutes, inbound.minutes AS toStoreMinutes,
           s.unload_minutes AS unloadMinutes, outbound.minutes AS toNextMinutes,
           b.position AS nextPosition
    FROM delivery_stops a
    JOIN delivery_stops b ON b.run_id=a.run_id AND b.position=a.position+1
    JOIN stores s ON s.id=?
    JOIN travel_times direct ON direct.run_id=a.run_id
      AND direct.from_store=a.store_id AND direct.to_store=b.store_id
    JOIN travel_times inbound ON inbound.run_id=a.run_id
      AND inbound.from_store=a.store_id AND inbound.to_store=s.id
    JOIN travel_times outbound ON outbound.run_id=a.run_id
      AND outbound.from_store=s.id AND outbound.to_store=b.store_id
    WHERE a.run_id=? AND NOT EXISTS (
      SELECT 1 FROM delivery_stops WHERE run_id=a.run_id AND store_id=s.id
    )
    ORDER BY a.position LIMIT 1
  `).get(storeId, runId)
  if (!row) return null
  const { nextPosition, ...leg } = row
  const nextLatest = downstreamLimit(db, runId, Number(nextPosition))
  return nextLatest ? { ...leg, nextLatest } as Route : null
}
