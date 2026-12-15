/**
 * CampusCare Rule-Based Complaint Prioritization & Task Sorting
 * 
 * Strict Hierarchical Ordering for Active Unresolved Tickets:
 * 1. OVERDUE STATUS: Put overdue complaints before non-overdue complaints.
 * 2. OVERDUE DURATION: Among overdue complaints, sort by longest overdue first (earliest deadline/creation time ascending).
 * 3. DEADLINE PROXIMITY: Among non-overdue complaints with valid deadlines, sort by earliest deadline first.
 * 4. MISSING DEADLINES: Put non-overdue complaints without a deadline after those with valid deadlines.
 * 5. LOCATION TIE-BREAKER: If deadlines/overdue status are tied, prefer complaints located in CRPC or Auditorium (detected via location text strings).
 * 6. REPORTER ROLE TIE-BREAKER: If location is also tied, prefer complaints submitted by Faculty members (verified via reporter profile role).
 * 7. AGE TIE-BREAKER: If still tied, prefer the oldest creation time (created_at ASC).
 * 8. STABLE FALLBACK: Use the unique complaint ID (id) as the final stable tie-breaker.
 * 
 * CRITICAL POLICY RULE: Location and Faculty role are STRICTLY tie-breakers.
 * They must never push a routine complaint ahead of a ticket with an earlier SLA deadline or an overdue status.
 */

export const TERMINAL_STATUSES = new Set(['Resolved', 'Closed', 'Cancelled', 'Rejected'])

/**
 * Checks if a status is terminal
 * @param {string} status
 * @returns {boolean}
 */
export function isTerminalStatus(status) {
  if (!status) return false
  return TERMINAL_STATUSES.has(status)
}

/**
 * Extracts and parses a valid deadline Date object from a complaint record
 * @param {Object} c
 * @returns {Date|null}
 */
export function getComplaintDeadline(c) {
  if (!c) return null
  const raw = c.sla_deadline || c.deadline
  if (!raw) return null
  const d = new Date(raw)
  return isNaN(d.getTime()) ? null : d
}

/**
 * Checks whether an active complaint is overdue
 * @param {Object} c
 * @param {Date} now
 * @returns {boolean}
 */
export function isComplaintOverdue(c, now = new Date()) {
  if (!c || isTerminalStatus(c.status)) return false
  if (c.is_overdue === true) return true
  if (c.status === 'Escalated' || c.is_escalated === true) return true

  const deadline = getComplaintDeadline(c)
  if (deadline) {
    return deadline.getTime() < now.getTime()
  }

  // Institutional 7-day threshold for tickets without an explicit deadline
  if (c.created_at) {
    const created = new Date(c.created_at)
    if (!isNaN(created.getTime())) {
      const openMs = now.getTime() - created.getTime()
      if (openMs >= 7 * 24 * 60 * 60 * 1000) {
        return true
      }
    }
  }

  return false
}

/**
 * Returns overdue duration in milliseconds
 * @param {Object} c
 * @param {Date} now
 * @returns {number}
 */
export function getOverdueDurationMs(c, now = new Date()) {
  if (!isComplaintOverdue(c, now)) return 0
  const deadline = getComplaintDeadline(c)
  if (deadline) {
    return Math.max(0, now.getTime() - deadline.getTime())
  }
  if (c.created_at) {
    const created = new Date(c.created_at)
    if (!isNaN(created.getTime())) {
      const threshold = created.getTime() + (7 * 24 * 60 * 60 * 1000)
      return Math.max(0, now.getTime() - threshold)
    }
  }
  return 0
}

/**
 * Returns the effective overdue baseline timestamp
 * Earlier timestamp = overdue earlier = longer overdue
 * @param {Object} c
 * @returns {number}
 */
export function getOverdueTimestamp(c) {
  const deadline = getComplaintDeadline(c)
  if (deadline) {
    return deadline.getTime()
  }
  if (c?.created_at) {
    const created = new Date(c.created_at).getTime()
    if (!isNaN(created)) {
      return created + (7 * 24 * 60 * 60 * 1000)
    }
  }
  return 0
}

/**
 * Checks if a complaint is located in CRPC or Auditorium (detected via location text strings)
 * @param {Object} c
 * @returns {boolean}
 */
export function isHighPriorityLocation(c) {
  if (!c) return false
  const locParts = [
    c.location_building,
    c.location_room,
    c.location
  ].filter(Boolean).join(' ').toLowerCase()

  return locParts.includes('crpc') || locParts.includes('auditorium')
}

/**
 * Checks if a complaint was submitted by a Faculty member (verified via reporter profile role)
 * @param {Object} c
 * @returns {boolean}
 */
export function isFacultyReporter(c) {
  if (!c) return false
  const role = c.profiles?.role || c.user_role || c.reporter_role || ''
  return String(role).trim().toLowerCase() === 'faculty'
}

/**
 * Compares two complaints using the strict 8-step hierarchical prioritization policy
 * @param {Object} a
 * @param {Object} b
 * @param {Date} now
 * @returns {number} Negative if a < b (a ranks higher), positive if a > b, 0 if equal
 */
export function compareComplaintsByPriority(a, b, now = new Date()) {
  if (!a && !b) return 0
  if (!a) return 1
  if (!b) return -1

  const isTerminalA = isTerminalStatus(a.status)
  const isTerminalB = isTerminalStatus(b.status)

  // Terminal complaints are excluded from active sorting
  if (isTerminalA && !isTerminalB) return 1
  if (!isTerminalA && isTerminalB) return -1
  if (isTerminalA && isTerminalB) {
    const timeA = new Date(a.resolved_at || a.closed_at || a.created_at || 0).getTime()
    const timeB = new Date(b.resolved_at || b.closed_at || b.created_at || 0).getTime()
    if (timeA !== timeB) return timeB - timeA
    return String(a.id ?? '').localeCompare(String(b.id ?? ''))
  }

  // Active Unresolved Complaints:

  // RULE 1: OVERDUE STATUS
  const overdueA = isComplaintOverdue(a, now)
  const overdueB = isComplaintOverdue(b, now)

  if (overdueA && !overdueB) return -1
  if (!overdueA && overdueB) return 1

  // RULE 2: OVERDUE DURATION (Among overdue complaints)
  // Longest overdue first (earliest deadline/creation time ascending)
  if (overdueA && overdueB) {
    const tsA = getOverdueTimestamp(a)
    const tsB = getOverdueTimestamp(b)
    if (tsA !== tsB) {
      return tsA - tsB
    }
  }

  // If neither is overdue:
  if (!overdueA && !overdueB) {
    const deadlineA = getComplaintDeadline(a)
    const deadlineB = getComplaintDeadline(b)

    // RULE 3 & 4: DEADLINE PROXIMITY & MISSING DEADLINES
    if (deadlineA && deadlineB) {
      const diff = deadlineA.getTime() - deadlineB.getTime()
      if (diff !== 0) return diff
    } else if (deadlineA && !deadlineB) {
      return -1 // A has valid deadline, B missing deadline -> A first
    } else if (!deadlineA && deadlineB) {
      return 1  // B has valid deadline, A missing deadline -> B first
    }
    // Both missing deadlines or same deadline -> proceed to tie-breakers
  }

  // RULE 5: LOCATION TIE-BREAKER (CRPC or Auditorium)
  const locA = isHighPriorityLocation(a)
  const locB = isHighPriorityLocation(b)
  if (locA && !locB) return -1
  if (!locA && locB) return 1

  // RULE 6: REPORTER ROLE TIE-BREAKER (Faculty)
  const facA = isFacultyReporter(a)
  const facB = isFacultyReporter(b)
  if (facA && !facB) return -1
  if (!facA && facB) return 1

  // RULE 7: AGE TIE-BREAKER (Oldest created_at ASC)
  const createdA = a.created_at ? new Date(a.created_at).getTime() : 0
  const createdB = b.created_at ? new Date(b.created_at).getTime() : 0
  if (createdA !== createdB) {
    return createdA - createdB
  }

  // RULE 8: STABLE FALLBACK (Unique ID)
  const idA = String(a.id ?? a.cmp_id ?? '')
  const idB = String(b.id ?? b.cmp_id ?? '')
  return idA.localeCompare(idB)
}

/**
 * Sorts an array of complaints according to the strict prioritization rules
 * @param {Array} complaints
 * @param {Date} now
 * @returns {Array} New sorted array
 */
export function sortComplaintsByPriority(complaints, now = new Date()) {
  if (!Array.isArray(complaints)) return []
  return [...complaints].sort((a, b) => compareComplaintsByPriority(a, b, now))
}

/**
 * Returns optional compact priority badges / hints for UI display
 * @param {Object} c
 * @param {Date} now
 * @returns {Object|null}
 */
export function getPriorityHints(c, now = new Date()) {
  if (!c || isTerminalStatus(c.status)) return null

  const isOverdue = isComplaintOverdue(c, now)
  const deadline = getComplaintDeadline(c)
  const isLocPriority = isHighPriorityLocation(c)
  const isFaculty = isFacultyReporter(c)

  let deadlineHint = null
  if (isOverdue) {
    const overdueMs = getOverdueDurationMs(c, now)
    const days = Math.floor(overdueMs / (24 * 60 * 60 * 1000))
    const hours = Math.floor((overdueMs % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000))
    deadlineHint = days > 0 ? `Overdue by ${days}d` : `Overdue by ${hours || 1}h`
  } else if (deadline) {
    const remainingMs = deadline.getTime() - now.getTime()
    if (remainingMs > 0 && remainingMs <= 24 * 60 * 60 * 1000) {
      const hours = Math.ceil(remainingMs / (60 * 60 * 1000))
      deadlineHint = `Due in ${hours}h`
    }
  }

  return {
    isOverdue,
    deadlineHint,
    isLocPriority,
    isFaculty
  }
}
