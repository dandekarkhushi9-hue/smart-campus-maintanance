/**
 * CampusCare Time Metrics & Duration Helpers
 */

/**
 * Formats a duration in milliseconds to human-readable string (e.g. "2.4 hours", "3 days", "45 mins")
 * @param {number} ms Duration in milliseconds
 * @returns {string}
 */
export function formatDuration(ms) {
  if (ms == null || isNaN(ms) || ms < 0) return '—'
  const seconds = Math.floor(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = (minutes / 60).toFixed(1)
  if (Number(hours) < 24) return `${hours} hrs`
  const days = (minutes / (60 * 24)).toFixed(1)
  return `${days} days`
}

/**
 * Calculates resolution duration strictly as (resolved_at - created_at)
 * @param {Object} complaint
 * @returns {number|null} Duration in ms or null if unresolved
 */
export function getResolutionDurationMs(complaint) {
  if (!complaint) return null
  const resolvedTime = complaint.resolved_at || (complaint.status === 'Resolved' || complaint.status === 'Closed' ? complaint.updated_at : null)
  if (!resolvedTime || !complaint.created_at) return null
  const diff = new Date(resolvedTime) - new Date(complaint.created_at)
  return diff > 0 ? diff : 0
}

/**
 * Calculates closure duration strictly as (closed_at - created_at)
 * @param {Object} complaint
 * @returns {number|null} Duration in ms or null if not closed
 */
export function getClosureDurationMs(complaint) {
  if (!complaint?.closed_at || !complaint?.created_at) return null
  const diff = new Date(complaint.closed_at) - new Date(complaint.created_at)
  return diff > 0 ? diff : 0
}

/**
 * Calculates average resolution time across an array of complaints
 * Only resolved complaints with valid duration are included (unresolved complaints are strictly excluded, never 0)
 * @param {Array} complaints
 * @returns {{ avgMs: number|null, formatted: string, resolvedCount: number, averageHours: string }}
 */
export function calculateAverageResolutionTime(complaints = []) {
  const safeComplaints = Array.isArray(complaints) ? complaints : []
  const resolvedDurations = []

  safeComplaints.forEach(c => {
    // Only consider complaints that have been resolved
    if (c && (['Resolved', 'Closed'].includes(c.status) || c.resolved_at)) {
      const dur = getResolutionDurationMs(c)
      if (dur !== null && dur > 0) {
        resolvedDurations.push(dur)
      }
    }
  })

  if (resolvedDurations.length === 0) {
    return {
      avgMs: null,
      averageHours: '0',
      formatted: 'No resolved tickets',
      resolvedCount: 0
    }
  }

  const totalMs = resolvedDurations.reduce((sum, d) => sum + d, 0)
  const avgMs = totalMs / resolvedDurations.length
  const averageHours = (avgMs / (1000 * 60 * 60)).toFixed(1)

  return {
    avgMs,
    averageHours,
    formatted: `${formatDuration(avgMs)} (${resolvedDurations.length} resolved)`,
    resolvedCount: resolvedDurations.length
  }
}

/**
 * Calculates how long an open ticket has been open, or its overdue duration
 * @param {Object} complaint
 * @returns {{ timeOpen: string, isOverdue: boolean, overdueDuration: string }}
 */
export function getTicketOpenDuration(complaint) {
  if (!complaint?.created_at) {
    return { timeOpen: '—', isOverdue: false, overdueDuration: '—' }
  }

  const now = new Date()
  const created = new Date(complaint.created_at)
  const openMs = Math.max(0, now - created)
  const timeOpen = formatDuration(openMs)

  const isResolved = ['Resolved', 'Closed'].includes(complaint.status)
  let isOverdue = false
  let overdueMs = 0

  if (!isResolved) {
    if (complaint.sla_deadline && new Date(complaint.sla_deadline) < now) {
      isOverdue = true
      overdueMs = now - new Date(complaint.sla_deadline)
    } else if (openMs >= 7 * 24 * 60 * 60 * 1000) {
      isOverdue = true
      overdueMs = openMs - (7 * 24 * 60 * 60 * 1000)
    }
  }

  return {
    timeOpen,
    isOverdue,
    overdueDuration: isOverdue ? formatDuration(overdueMs) : 'Within SLA'
  }
}

/**
 * Expected SLA in hours based on priority
 */
export const SLA_HOURS_BY_PRIORITY = {
  'Critical': 24,
  'High': 48,
  'Medium': 72,
  'Low': 120
}

/**
 * Calculates expected SLA deadline date if none is set
 * @param {string} createdAt
 * @param {string} priority
 * @returns {Date}
 */
export function getExpectedDeadline(createdAt, priority = 'Medium') {
  const created = createdAt ? new Date(createdAt) : new Date()
  const hours = SLA_HOURS_BY_PRIORITY[priority] || 72
  return new Date(created.getTime() + hours * 60 * 60 * 1000)
}

export {
  sortComplaintsByPriority,
  compareComplaintsByPriority,
  getPriorityHints,
  isComplaintOverdue,
  getComplaintDeadline,
  isHighPriorityLocation,
  isFacultyReporter,
  isTerminalStatus
} from './prioritization'

