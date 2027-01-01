import type { Schedule, Weekday } from '~/types/space'
import { draft, valueText } from './values'

// When a time trigger fires. See docs/design/actions.md, Time.

// The shortest interval. Windows' own timers are no more exact than this. The same as in runtime/clock.ahk.
export const LEAST_MS = 10

export const WEEKDAYS: Record<Weekday, string> = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' }
const DAYS = Object.keys(WEEKDAYS) as Weekday[]

export function newSchedule(): Schedule {
  return {
    kind: 'every',
    every: { amount: draft('30'), unit: 'seconds' },
    daily: { time: '18:00', weekdays: DAYS },
    once: ''
  }
}

// `Mon to Fri`, or each day by name when they aren't in a row.
function daysText(weekdays: Weekday[]): string {
  const days = DAYS.filter(day => weekdays.includes(day))
  if (days.length === DAYS.length) return 'Every day'
  const [first, last] = [days[0], days.at(-1)]
  if (!first || !last) return ''
  const inRow = DAYS.indexOf(last) - DAYS.indexOf(first) === days.length - 1
  return days.length > 2 && inRow ? `${WEEKDAYS[first]} to ${WEEKDAYS[last]}` : days.map(day => WEEKDAYS[day]).join(', ')
}

export function scheduleText({ kind, every, daily, once }: Schedule): string {
  if (kind === 'every') {
    const amount = valueText(every.amount)
    if (every.unit === 'milliseconds') return amount && `Every ${amount} ms`
    return amount === '1' ? `Every ${every.unit.slice(0, -1)}` : amount && `Every ${amount} ${every.unit}`
  }
  if (kind === 'daily') return [daysText(daily.weekdays), daily.time].filter(Boolean).join(' at ')
  const date = new Date(once)
  return once && !Number.isNaN(date.getTime()) ? date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : ''
}
