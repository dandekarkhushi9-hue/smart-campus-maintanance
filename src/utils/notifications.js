import { supabase } from '../lib/supabase'

/**
 * Creates a persistent notification for a user.
 * Silently catches errors if the notifications table does not yet exist.
 */
export async function createNotification({ userId, complaintId, title, message, type = 'status_change' }) {
  if (!userId) return null

  try {
    const { data, error } = await supabase
      .from('notifications')
      .insert([
        {
          user_id: userId,
          complaint_id: complaintId,
          title,
          message,
          type,
          is_read: false,
          created_at: new Date().toISOString()
        }
      ])
      .select()
      .single()

    if (error) {
      console.warn('Notifications table insert notice:', error.message)
      return null
    }

    return data
  } catch (err) {
    console.warn('Notification service error:', err.message)
    return null
  }
}

/**
 * Dispatches notifications to relevant parties when a complaint status changes
 */
export async function notifyStatusChange(complaint, newStatus, currentUserId, extra = {}) {
  if (!complaint) return

  const cmpId = complaint.cmp_id || 'Complaint'
  const reporterId = complaint.user_id

  switch (newStatus) {
    case 'Submitted':
      // Reached department notification
      await createNotification({
        userId: reporterId,
        complaintId: complaint.id,
        title: `Complaint Submitted (${cmpId})`,
        message: `Your complaint for ${complaint.category} has reached the ${complaint.department} department.`,
        type: 'reached_department'
      })
      break

    case 'Assigned':
      // Technician assigned notification
      if (complaint.assigned_to) {
        await createNotification({
          userId: complaint.assigned_to,
          complaintId: complaint.id,
          title: `New Task Assigned (${cmpId})`,
          message: `You have been assigned to repair: ${complaint.category} at ${complaint.location_building} (${complaint.location_room}).`,
          type: 'assignment'
        })
      }
      await createNotification({
        userId: reporterId,
        complaintId: complaint.id,
        title: `Technician Assigned (${cmpId})`,
        message: `A technician from ${complaint.department} has been assigned to your ticket.`,
        type: 'assignment'
      })
      break

    case 'In Progress':
      // Work started
      await createNotification({
        userId: reporterId,
        complaintId: complaint.id,
        title: `Work Started (${cmpId})`,
        message: `A technician has started work on your complaint.`,
        type: 'work_started'
      })
      break

    case 'Resolved':
      // Resolved notification to reporter
      await createNotification({
        userId: reporterId,
        complaintId: complaint.id,
        title: `Complaint Resolved (${cmpId})`,
        message: `The reported problem has been resolved. You can review the repair proof photo and notes in your portal.`,
        type: 'resolved'
      })
      break

    case 'Reopened':
      // Reopened notification to supervisor
      if (extra.supervisorId) {
        await createNotification({
          userId: extra.supervisorId,
          complaintId: complaint.id,
          title: `Complaint Reopened (${cmpId})`,
          message: `The reporter indicated the problem still exists: "${extra.reason || 'Reopening requested'}"`,
          type: 'reopened'
        })
      }
      await createNotification({
        userId: reporterId,
        complaintId: complaint.id,
        title: `Reopening Requested (${cmpId})`,
        message: `Your complaint has been reopened and returned to the ${complaint.department} supervisor.`,
        type: 'reopened'
      })
      break

    case 'Escalated':
      await createNotification({
        userId: reporterId,
        complaintId: complaint.id,
        title: `Ticket Escalated (${cmpId})`,
        message: `Your ticket has been marked as Escalated and sent to the senior authority.`,
        type: 'escalation'
      })
      break

    case 'Closed':
      await createNotification({
        userId: reporterId,
        complaintId: complaint.id,
        title: `Complaint Closed (${cmpId})`,
        message: `This ticket has been officially closed.`,
        type: 'closed'
      })
      break

    default:
      break
  }
}
