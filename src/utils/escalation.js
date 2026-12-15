import { supabase } from '../lib/supabase'
import { getRoutingForCategory } from './departmentMatrix'
import { createNotification } from './notifications'

const ESCALATION_THRESHOLD_DAYS = 7
const ESCALATION_THRESHOLD_MS = ESCALATION_THRESHOLD_DAYS * 24 * 60 * 60 * 1000

/**
 * Checks a list of complaints for 7-day overdue status and performs automatic escalation.
 * Updates Supabase records and dispatches escalation notifications.
 * Returns the updated array of complaints.
 */
export async function checkAndAutoEscalateComplaints(complaints) {
  if (!complaints || !Array.isArray(complaints)) return []

  const now = new Date()
  const updatedComplaints = [...complaints]

  for (let i = 0; i < updatedComplaints.length; i++) {
    const c = updatedComplaints[i]

    // Only escalate unresolved tickets that haven't been escalated yet for this 7-day rule
    const isResolvedOrClosed = ['Resolved', 'Closed'].includes(c.status)
    if (isResolvedOrClosed) continue

    const createdAt = new Date(c.created_at)
    const ageMs = now - createdAt

    if (ageMs >= ESCALATION_THRESHOLD_MS && !c.is_escalated) {
      const routing = getRoutingForCategory(c.category)
      let escalationTarget = routing.escalationTarget

      // If already assigned to technician or supervised and still overdue
      if (c.status === 'In Progress' || c.assigned_to) {
        escalationTarget = `${routing.escalationTarget} & Admin / Central Authority`
      }

      const escalationData = {
        status: 'Escalated',
        is_escalated: true,
        priority: 'Critical',
        escalated_at: now.toISOString(),
        escalation_reason: 'Unresolved for 7 days',
        escalation_target: escalationTarget,
        updated_at: now.toISOString()
      }

      // Update in Supabase
      try {
        const { error } = await supabase
          .from('complaints')
          .update(escalationData)
          .eq('id', c.id)

        if (!error) {
          // Update local copy
          updatedComplaints[i] = {
            ...c,
            ...escalationData
          }

          // Send notification to reporter
          await createNotification({
            userId: c.user_id,
            complaintId: c.id,
            title: `Complaint Escalated (${c.cmp_id})`,
            message: `Your complaint for ${c.category} has been automatically escalated to ${escalationTarget} because it remained unresolved for 7 days.`,
            type: 'escalation'
          })
        }
      } catch (err) {
        console.error('Error auto-escalating complaint:', c.cmp_id, err)
      }
    }
  }

  return updatedComplaints
}
