import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { notifyStatusChange } from '../utils/notifications'
import { uploadComplaintImage } from '../utils/storage'
import { fetchReviewsMap } from '../utils/reviews'
import { getTicketOpenDuration, getExpectedDeadline, formatDuration, getResolutionDurationMs, sortComplaintsByPriority, getPriorityHints } from '../utils/timeMetrics'
import ReviewDisplay, { StarRating } from './ReviewDisplay'

export default function TechnicianDashboard({ user, department, position, profile }) {
  const technicianDepartment = department || profile?.department || 'Electrical & AC'
  const technicianPosition = position || profile?.position || 'Technician'

  const [activeTab, setActiveTab] = useState('active') // 'active' | 'completed'
  const [assignedComplaints, setAssignedComplaints] = useState([])
  const [reviewsMap, setReviewsMap] = useState({})
  const [loading, setLoading] = useState(true)

  // Resolution Modal State
  const [resolvingTicket, setResolvingTicket] = useState(null)
  const [resolutionNotes, setResolutionNotes] = useState('')
  const [resolutionFile, setResolutionFile] = useState(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [previewImage, setPreviewImage] = useState(null)

  // Quick Action Modals
  const [progressNotesTicket, setProgressNotesTicket] = useState(null)
  const [newProgressNote, setNewProgressNote] = useState('')
  const [isSavingProgress, setIsSavingProgress] = useState(false)

  const [awaitingPartsTicket, setAwaitingPartsTicket] = useState(null)
  const [partsNote, setPartsNote] = useState('')
  const [isSavingParts, setIsSavingParts] = useState(false)

  const [escalatingTicket, setEscalatingTicket] = useState(null)
  const [escalationReason, setEscalationReason] = useState('')
  const [isSubmittingEscalation, setIsSubmittingEscalation] = useState(false)

  useEffect(() => {
    fetchAssignedTasks()

    // Realtime changes listener strictly scoped to this technician's assignment
    const channel = supabase
      .channel(`technician-tasks-${user?.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'complaints',
          filter: `assigned_to=eq.${user?.id}`
        },
        () => {
          fetchAssignedTasks()
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [user?.id])

  /**
   * Strictly query complaints assigned to currentUser.id
   * Technicians MUST NOT see unassigned department complaints or global review analytics
   */
  const fetchAssignedTasks = async () => {
    if (!user) return
    try {
      setLoading(true)

      const [taskRes, revsMap] = await Promise.all([
        supabase
          .from('complaints')
          .select('*, profiles!complaints_user_id_fkey(full_name, role)')
          .eq('assigned_to', user.id)
          .order('created_at', { ascending: false }),
        fetchReviewsMap()
      ])

      if (!taskRes.error && taskRes.data) {
        setAssignedComplaints(taskRes.data)
      } else {
        setAssignedComplaints([])
      }
      setReviewsMap(revsMap || {})
    } catch (err) {
      console.error('Error fetching assigned tasks:', err)
      setAssignedComplaints([])
    } finally {
      setLoading(false)
    }
  }

  // Action: Start Work
  const handleStartWork = async (ticket) => {
    try {
      const updateData = {
        status: 'In Progress',
        updated_at: new Date().toISOString()
      }

      const { error } = await supabase
        .from('complaints')
        .update(updateData)
        .eq('id', ticket.id)

      if (error) throw error

      await notifyStatusChange(ticket, 'In Progress', user.id)
      fetchAssignedTasks()
    } catch (err) {
      alert('Error starting work: ' + err.message)
    }
  }

  // Action: Add Progress Notes
  const handleSaveProgressNotes = async (e) => {
    e.preventDefault()
    if (!progressNotesTicket || !newProgressNote.trim()) return
    setIsSavingProgress(true)

    try {
      const timestamp = new Date().toLocaleString()
      const existing = progressNotesTicket.resolution_notes ? `${progressNotesTicket.resolution_notes}\n` : ''
      const updatedNotes = `${existing}[Progress on ${timestamp} - ${technicianPosition}]: ${newProgressNote.trim()}`

      const { error } = await supabase
        .from('complaints')
        .update({
          resolution_notes: updatedNotes,
          updated_at: new Date().toISOString()
        })
        .eq('id', progressNotesTicket.id)

      if (error) throw error

      setProgressNotesTicket(null)
      setNewProgressNote('')
      fetchAssignedTasks()
    } catch (err) {
      alert('Error updating progress notes: ' + err.message)
    } finally {
      setIsSavingProgress(false)
    }
  }

  // Action: Mark Awaiting Parts
  const handleSaveAwaitingParts = async (e) => {
    e.preventDefault()
    if (!awaitingPartsTicket || !partsNote.trim()) return
    setIsSavingParts(true)

    try {
      const timestamp = new Date().toLocaleString()
      const existing = awaitingPartsTicket.resolution_notes ? `${awaitingPartsTicket.resolution_notes}\n` : ''
      const updatedNotes = `${existing}[Awaiting Parts on ${timestamp}]: ${partsNote.trim()}`

      const { error } = await supabase
        .from('complaints')
        .update({
          status: 'In Progress',
          resolution_notes: updatedNotes,
          updated_at: new Date().toISOString()
        })
        .eq('id', awaitingPartsTicket.id)

      if (error) throw error

      setAwaitingPartsTicket(null)
      setPartsNote('')
      fetchAssignedTasks()
    } catch (err) {
      alert('Error logging parts requirement: ' + err.message)
    } finally {
      setIsSavingParts(false)
    }
  }

  // Action: Request Escalation
  const handleConfirmEscalation = async (e) => {
    e.preventDefault()
    if (!escalatingTicket || !escalationReason.trim()) return
    setIsSubmittingEscalation(true)

    try {
      const updateData = {
        status: 'Escalated',
        is_escalated: true,
        priority: 'Critical',
        escalation_reason: escalationReason.trim(),
        escalated_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      }

      const { error } = await supabase
        .from('complaints')
        .update(updateData)
        .eq('id', escalatingTicket.id)

      if (error) throw error

      await notifyStatusChange({ ...escalatingTicket, ...updateData }, 'Escalated', user.id, {
        reason: escalationReason.trim()
      })

      setEscalatingTicket(null)
      setEscalationReason('')
      fetchAssignedTasks()
    } catch (err) {
      alert('Error submitting escalation: ' + err.message)
    } finally {
      setIsSubmittingEscalation(false)
    }
  }

  // Open Resolution Modal
  const openResolveModal = (ticket) => {
    setResolvingTicket(ticket)
    setResolutionNotes(ticket.resolution_notes || '')
    setResolutionFile(null)
    setErrorMessage('')
  }

  // Submit Resolution with Mandatory Proof Photo & Notes
  const handleConfirmResolution = async (e) => {
    e.preventDefault()
    if (!resolvingTicket) return
    setIsSubmitting(true)
    setErrorMessage('')

    try {
      if (!resolutionNotes.trim()) {
        throw new Error('Resolution / Repair Notes are required before completing ticket.')
      }
      if (!resolutionFile && !resolvingTicket.resolution_photo_url && !resolvingTicket.resolution_image_url) {
        throw new Error('Upload Resolution Photo Proof is mandatory.')
      }

      let publicUrl = resolvingTicket.resolution_photo_url || resolvingTicket.resolution_image_url

      if (resolutionFile) {
        publicUrl = await uploadComplaintImage(resolutionFile, 'resolution_photos')
      }

      const updateData = {
        status: 'Resolved',
        resolution_notes: resolutionNotes.trim(),
        resolution_photo_url: publicUrl,
        resolution_image_url: publicUrl,
        resolved_at: new Date().toISOString(),
        resolved_by: user.id,
        updated_at: new Date().toISOString()
      }

      let { error: updateError } = await supabase
        .from('complaints')
        .update(updateData)
        .eq('id', resolvingTicket.id)

      if (updateError && updateError.message?.includes('resolution_photo_url')) {
        delete updateData.resolution_photo_url
        const retry = await supabase.from('complaints').update(updateData).eq('id', resolvingTicket.id)
        updateError = retry.error
      }

      if (updateError) throw updateError

      await notifyStatusChange(
        { ...resolvingTicket, ...updateData },
        'Resolved',
        user.id
      )

      setResolvingTicket(null)
      setResolutionNotes('')
      setResolutionFile(null)
      await fetchAssignedTasks()
      setActiveTab('completed')
    } catch (err) {
      setErrorMessage(err.message)
    } finally {
      setIsSubmitting(false)
    }
  }

  // Metric Categories strictly scoped to technician's assigned tasks
  const rawActiveAssigned = assignedComplaints.filter(c => !['Resolved', 'Closed'].includes(c.status))
  const activeAssigned = sortComplaintsByPriority(rawActiveAssigned)
  const completedAssigned = assignedComplaints
    .filter(c => ['Resolved', 'Closed'].includes(c.status))
    .sort((a, b) => new Date(b.resolved_at || b.created_at) - new Date(a.resolved_at || a.created_at))

  const countAssigned = activeAssigned.filter(c => c.status === 'Assigned').length
  const countInProgress = activeAssigned.filter(c => ['In Progress', 'Reopened'].includes(c.status)).length

  const now = new Date()
  const countDueSoon = activeAssigned.filter(c => {
    const deadline = c.sla_deadline ? new Date(c.sla_deadline) : getExpectedDeadline(c.created_at, c.priority)
    const diff = deadline - now
    return diff > 0 && diff <= 24 * 60 * 60 * 1000
  }).length

  const countOverdue = activeAssigned.filter(c => {
    return getTicketOpenDuration(c).isOverdue
  }).length

  const countResolved = completedAssigned.length

  if (loading && assignedComplaints?.length === 0) {
    return (
      <div className="min-h-[400px] flex items-center justify-center text-gray-500 font-medium">
        <div className="flex items-center gap-3">
          <svg className="animate-spin h-5 w-5 text-emerald-600" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>
          </svg>
          Loading your assigned tasks...
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-md text-xs font-bold bg-emerald-100 text-emerald-800 uppercase tracking-wider">
              {technicianDepartment} Field Technician
            </span>
            <span className="text-xs text-gray-500 font-medium">{technicianPosition}</span>
          </div>
          <h2 className="text-2xl font-extrabold text-gray-900 mt-1">My Task Workbench</h2>
          <p className="text-xs text-gray-500">
            Assigned complaints strictly assigned to your account.
          </p>
        </div>

        {/* Tab Switcher */}
        <div className="inline-flex p-1 bg-white border border-gray-200 rounded-xl shadow-xs">
          <button
            onClick={() => setActiveTab('active')}
            className={`px-4 py-2 text-xs font-semibold rounded-lg transition-all ${
              activeTab === 'active'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            Active Work Queue ({activeAssigned.length})
          </button>
          <button
            onClick={() => setActiveTab('completed')}
            className={`px-4 py-2 text-xs font-semibold rounded-lg transition-all ${
              activeTab === 'completed'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            Completed & Resolved ({countResolved})
          </button>
        </div>
      </div>

      {/* 5 Summary Cards: Assigned, In Progress, Due Soon, Overdue, Resolved */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="bg-white p-4 rounded-xl border border-gray-100 shadow-xs">
          <span className="text-[10px] uppercase font-bold text-gray-400 block tracking-wider">Assigned</span>
          <span className="text-2xl font-black text-gray-800 mt-0.5 block">{countAssigned}</span>
          <span className="text-[11px] text-gray-400">Awaiting start</span>
        </div>
        <div className="bg-white p-4 rounded-xl border border-blue-100 shadow-xs">
          <span className="text-[10px] uppercase font-bold text-blue-600 block tracking-wider">In Progress</span>
          <span className="text-2xl font-black text-blue-700 mt-0.5 block">{countInProgress}</span>
          <span className="text-[11px] text-blue-600/70">Under repair</span>
        </div>
        <div className="bg-white p-4 rounded-xl border border-amber-100 shadow-xs">
          <span className="text-[10px] uppercase font-bold text-amber-600 block tracking-wider">Due Soon</span>
          <span className="text-2xl font-black text-amber-700 mt-0.5 block">{countDueSoon}</span>
          <span className="text-[11px] text-amber-600/70">Within 24 hours</span>
        </div>
        <div className="bg-white p-4 rounded-xl border border-red-100 shadow-xs">
          <span className="text-[10px] uppercase font-bold text-red-600 block tracking-wider">Overdue</span>
          <span className="text-2xl font-black text-red-700 mt-0.5 block">{countOverdue}</span>
          <span className="text-[11px] text-red-600/70">SLA breached</span>
        </div>
        <div className="bg-white p-4 rounded-xl border border-emerald-100 shadow-xs col-span-2 sm:col-span-1">
          <span className="text-[10px] uppercase font-bold text-emerald-600 block tracking-wider">Resolved</span>
          <span className="text-2xl font-black text-emerald-700 mt-0.5 block">{countResolved}</span>
          <span className="text-[11px] text-emerald-600/70">Verified completion</span>
        </div>
      </div>

      {/* TAB 1: ACTIVE WORK QUEUE */}
      {activeTab === 'active' && (
        <div className="space-y-4">
          {activeAssigned.length === 0 ? (
            <div className="bg-white p-12 rounded-2xl shadow-xs border border-gray-100 text-center text-gray-400">
              <svg className="w-12 h-12 mx-auto mb-3 text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <p className="font-semibold text-gray-700">All assigned tasks completed!</p>
              <p className="text-xs text-gray-400 mt-1">No active repairs currently assigned to you.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4">
              {activeAssigned?.map((c) => {
                const openData = getTicketOpenDuration(c)
                const expectedDeadline = c.sla_deadline ? new Date(c.sla_deadline) : getExpectedDeadline(c.created_at, c.priority)
                const priorityHints = getPriorityHints(c)

                return (
                  <div key={c.id} className="bg-white rounded-2xl shadow-xs border border-gray-100 p-5 space-y-4">
                    <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                      {/* Left: Info */}
                      <div className="space-y-2 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-blue-600 text-sm">{c.cmp_id}</span>
                          <span className={`px-2 py-0.5 rounded text-xs font-bold ${
                            c.status === 'Assigned' ? 'bg-indigo-100 text-indigo-800' :
                            c.status === 'In Progress' ? 'bg-blue-100 text-blue-800' :
                            c.status === 'Escalated' ? 'bg-red-100 text-red-800' : 'bg-gray-100 text-gray-800'
                          }`}>
                            {c.status}
                          </span>
                          <span className="text-xs font-semibold px-2 py-0.5 rounded bg-gray-100 text-gray-700">
                            {c.category}
                          </span>
                          <span className={`text-xs font-bold px-2 py-0.5 rounded ${
                            c.priority === 'Critical' ? 'bg-red-50 text-red-700' :
                            c.priority === 'High' ? 'bg-orange-50 text-orange-700' : 'bg-gray-100 text-gray-700'
                          }`}>
                            {c.priority} Priority
                          </span>
                          {openData.isOverdue && (
                            <span className="text-[11px] font-extrabold bg-red-100 text-red-700 px-2 py-0.5 rounded-full">
                              Overdue by {openData.overdueDuration}
                            </span>
                          )}
                          {c.last_nudged_at && (
                            <span className="text-[11px] font-black bg-amber-100 text-amber-900 border border-amber-300 px-2 py-0.5 rounded-full animate-pulse flex items-center gap-1">
                              ⚡ Admin Nudge Received
                            </span>
                          )}
                          {priorityHints?.isLocPriority && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200">
                              🏛️ Auditorium/CRPC
                            </span>
                          )}
                          {priorityHints?.isFaculty && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                              🎓 Faculty Priority
                            </span>
                          )}
                        </div>

                        <h4 className="font-semibold text-gray-900 text-sm">
                          📍 {c.location_building} • {c.location_room}
                        </h4>

                        <p className="text-xs text-gray-600 bg-gray-50 p-3 rounded-xl border border-gray-100">
                          {c.description}
                        </p>

                        <div className="flex items-center gap-4 text-[11px] text-gray-400 flex-wrap">
                          <span>Reporter: <strong>{c.profiles?.full_name || 'Campus Member'}</strong></span>
                          <span>Assigned: {new Date(c.created_at).toLocaleDateString()}</span>
                          <span>Expected SLA: <strong className="text-gray-700">{expectedDeadline.toLocaleDateString()}</strong></span>
                          <span>Open for: <strong className="text-gray-700">{openData.timeOpen}</strong></span>
                        </div>

                        {/* Existing Progress / Repair Notes */}
                        {c.resolution_notes && (
                          <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 text-xs text-slate-700">
                            <span className="font-bold text-slate-900 block text-[11px] mb-0.5">Work / Progress History:</span>
                            <p className="whitespace-pre-line text-[11px]">{c.resolution_notes}</p>
                          </div>
                        )}

                        {/* Issue Photo Proof */}
                        {(c.issue_photo_url || c.image_url) && (
                          <div className="pt-1">
                            <span className="text-[11px] text-gray-500 font-semibold block mb-1">Reporter Issue Proof:</span>
                            <img
                              src={c.issue_photo_url || c.image_url}
                              alt="Issue Proof"
                              onClick={() => setPreviewImage(c.issue_photo_url || c.image_url)}
                              className="h-20 w-28 object-cover rounded-lg border border-gray-200 cursor-pointer hover:opacity-90 transition shadow-2xs"
                              title="Click to enlarge"
                            />
                          </div>
                        )}
                      </div>

                      {/* Right: Actions (Start Work, Add Progress Notes, Mark Awaiting Parts, Request Escalation, Mark as Resolved) */}
                      <div className="flex flex-col gap-2 shrink-0 md:w-56">
                        {c.status === 'Assigned' && (
                          <button
                            onClick={() => handleStartWork(c)}
                            className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold px-3 py-2 rounded-xl text-xs transition shadow-xs"
                          >
                            ▶ Start Work
                          </button>
                        )}

                        <button
                          onClick={() => {
                            setProgressNotesTicket(c)
                            setNewProgressNote('')
                          }}
                          className="w-full bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold px-3 py-2 rounded-xl text-xs transition border border-slate-200"
                        >
                          📝 Add Progress Notes
                        </button>

                        <button
                          onClick={() => {
                            setAwaitingPartsTicket(c)
                            setPartsNote('')
                          }}
                          className="w-full bg-amber-50 hover:bg-amber-100 text-amber-800 font-semibold px-3 py-2 rounded-xl text-xs transition border border-amber-200"
                        >
                          ⚙️ Mark Awaiting Parts
                        </button>

                        <button
                          onClick={() => {
                            setEscalatingTicket(c)
                            setEscalationReason('')
                          }}
                          className="w-full bg-red-50 hover:bg-red-100 text-red-700 font-semibold px-3 py-2 rounded-xl text-xs transition border border-red-200"
                        >
                          ⚠️ Request Escalation
                        </button>

                        <button
                          onClick={() => openResolveModal(c)}
                          className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-3 py-2.5 rounded-xl text-xs transition shadow-xs flex items-center justify-center gap-1.5 mt-1"
                        >
                          <span>✓</span> Mark as Resolved
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: COMPLETED & RESOLVED TASKS */}
      {activeTab === 'completed' && (
        <div className="bg-white rounded-2xl shadow-xs border border-gray-100 overflow-hidden">
          <div className="p-4 border-b border-gray-100 bg-emerald-50/40 flex items-center justify-between">
            <div>
              <h3 className="font-bold text-gray-900 text-sm">Completed & Resolved Tasks</h3>
              <p className="text-xs text-gray-500">Tickets you have successfully resolved with photo proof.</p>
            </div>
            <span className="text-xs bg-emerald-100 text-emerald-800 font-bold px-2.5 py-1 rounded-full">
              {countResolved} Completed
            </span>
          </div>

          {countResolved === 0 ? (
            <div className="p-12 text-center text-gray-400">
              <svg className="w-12 h-12 mx-auto mb-3 text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <p className="font-semibold text-gray-700">No completed tasks recorded yet</p>
              <p className="text-xs text-gray-400 mt-1">
                Completed complaints with verified resolution proofs will appear here immediately after resolution.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-gray-100">
              {completedAssigned?.map((c) => (
                <div key={c.id} className="p-5 hover:bg-gray-50/60 transition-colors">
                  <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                    <div className="space-y-2 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-blue-600 text-sm">{c.cmp_id}</span>
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-green-100 text-green-800">
                          ✓ {c.status}
                        </span>
                        <span className="text-xs font-semibold px-2 py-0.5 rounded bg-gray-100 text-gray-700">
                          {c.category}
                        </span>
                        <span className="text-xs text-gray-500 font-medium">
                          {c.location_building} ({c.location_room})
                        </span>
                      </div>

                      <p className="text-xs text-gray-600 bg-gray-50 p-2.5 rounded-xl border border-gray-100">
                        <span className="font-semibold text-gray-700 block mb-0.5">Problem Description:</span>
                        {c.description}
                      </p>

                      {/* Resolution Notes Box */}
                      <div className="bg-emerald-50/70 p-3 rounded-xl border border-emerald-100 text-xs">
                        <span className="font-bold text-emerald-900 block mb-0.5">
                          Resolution / Repair Notes:
                        </span>
                        <p className="text-emerald-800 leading-relaxed whitespace-pre-line">
                          {c.resolution_notes || 'Marked as completed.'}
                        </p>
                      </div>

                      {/* Side by side image preview if both exist */}
                      <div className="flex flex-wrap gap-4 pt-1">
                        {(c.issue_photo_url || c.image_url) && (
                          <div>
                            <span className="text-[11px] text-gray-500 block mb-1">Issue Proof:</span>
                            <img
                              src={c.issue_photo_url || c.image_url}
                              alt="Issue Proof"
                              onClick={() => setPreviewImage(c.issue_photo_url || c.image_url)}
                              className="h-20 w-28 object-cover rounded-lg border border-gray-200 cursor-pointer hover:opacity-90 transition shadow-2xs"
                              title="Click to enlarge"
                            />
                          </div>
                        )}
                        {(c.resolution_photo_url || c.resolution_image_url) && (
                          <div>
                            <span className="text-[11px] text-emerald-700 font-semibold block mb-1">Uploaded Resolution Proof:</span>
                            <img
                              src={c.resolution_photo_url || c.resolution_image_url}
                              alt="Resolution Proof"
                              onClick={() => setPreviewImage(c.resolution_photo_url || c.resolution_image_url)}
                              className="h-20 w-28 object-cover rounded-lg border border-emerald-300 cursor-pointer hover:opacity-90 transition shadow-2xs"
                              title="Click to enlarge"
                            />
                          </div>
                        )}
                      </div>

                      {/* Attached Review Display */}
                      {reviewsMap[c.id] && (
                        <div className="pt-2">
                          <ReviewDisplay review={reviewsMap[c.id]} />
                        </div>
                      )}
                    </div>

                    <div className="text-right shrink-0 text-xs text-gray-400">
                      <span>Completed: {new Date(c.resolved_at || c.updated_at).toLocaleDateString()}</span>
                      {c.resolved_at && (
                        <span className="block text-[11px] text-gray-500 mt-0.5">
                          Resolution Time: {formatDuration(getResolutionDurationMs(c))}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* RESOLUTION MODAL */}
      {resolvingTicket && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl p-6 max-w-lg w-full shadow-2xl space-y-4">
            <div className="flex justify-between items-center pb-2 border-b border-gray-100">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-600">
                  Verification Required
                </span>
                <h3 className="text-lg font-bold text-gray-900">
                  Complete Repair & Submit Photo Proof
                </h3>
              </div>
              <button
                onClick={() => setResolvingTicket(null)}
                className="text-gray-400 hover:text-gray-600 text-2xl font-bold"
              >
                &times;
              </button>
            </div>

            {errorMessage && (
              <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-xl text-xs font-semibold">
                {errorMessage}
              </div>
            )}

            <form onSubmit={handleConfirmResolution} className="space-y-4 text-xs">
              <div>
                <span className="text-gray-400 block font-medium">Ticket</span>
                <span className="font-bold text-blue-600 text-sm">{resolvingTicket.cmp_id} • {resolvingTicket.category}</span>
                <span className="text-gray-600 block">{resolvingTicket.location_building} ({resolvingTicket.location_room})</span>
              </div>

              <div>
                <label className="block font-semibold text-gray-800 mb-1">
                  Upload Resolution Photo Proof <span className="text-red-500">*</span>
                </label>
                <input
                  type="file"
                  accept="image/*"
                  required={!resolvingTicket.resolution_photo_url && !resolvingTicket.resolution_image_url}
                  onChange={(e) => setResolutionFile(e.target.files[0])}
                  className="block w-full text-xs text-gray-500 file:mr-4 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-emerald-50 file:text-emerald-700 hover:file:bg-emerald-100 cursor-pointer"
                />
                <p className="text-[11px] text-amber-700 bg-amber-50 p-2 rounded-lg border border-amber-200 mt-1.5 flex items-center gap-1.5">
                  <span>⚠️ Note: Please ensure the photo is clear and demonstrates that the repair/cleaning is fully completed.</span>
                </p>
              </div>

              <div>
                <label className="block font-semibold text-gray-800 mb-1">
                  Resolution / Repair Notes <span className="text-red-500">*</span>
                </label>
                <textarea
                  required
                  rows={3}
                  value={resolutionNotes}
                  onChange={(e) => setResolutionNotes(e.target.value)}
                  placeholder="e.g. Replaced faulty MCB switch, calibrated thermostat, and verified live current under load..."
                  className="w-full border border-gray-300 rounded-xl p-3 text-xs focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div className="flex justify-end gap-3 pt-2 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setResolvingTicket(null)}
                  className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold disabled:bg-emerald-300 shadow-xs flex items-center gap-1.5"
                >
                  {isSubmitting ? 'Uploading & Resolving...' : 'Confirm Ticket Resolution'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PROGRESS NOTES MODAL */}
      {progressNotesTicket && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-2xl space-y-4 text-xs">
            <div className="flex justify-between items-center pb-2 border-b border-gray-100">
              <h3 className="text-base font-bold text-gray-900">
                Add Progress Note: {progressNotesTicket.cmp_id}
              </h3>
              <button onClick={() => setProgressNotesTicket(null)} className="text-gray-400 hover:text-gray-600 text-xl font-bold">
                &times;
              </button>
            </div>
            <form onSubmit={handleSaveProgressNotes} className="space-y-3">
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Progress Details *</label>
                <textarea
                  required
                  rows={3}
                  value={newProgressNote}
                  onChange={(e) => setNewProgressNote(e.target.value)}
                  placeholder="e.g. Inspected circuit, diagnosed burnt capacitor, will install replacement in 1 hour..."
                  className="w-full border border-gray-300 rounded-xl p-2.5 text-xs focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setProgressNotesTicket(null)}
                  className="px-4 py-2 bg-gray-100 text-gray-700 rounded-xl font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingProgress}
                  className="px-5 py-2 bg-blue-600 text-white rounded-xl font-bold disabled:bg-blue-300 shadow-xs"
                >
                  {isSavingProgress ? 'Saving...' : 'Save Note'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* AWAITING PARTS MODAL */}
      {awaitingPartsTicket && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-2xl space-y-4 text-xs">
            <div className="flex justify-between items-center pb-2 border-b border-gray-100">
              <h3 className="text-base font-bold text-gray-900">
                Mark Awaiting Parts: {awaitingPartsTicket.cmp_id}
              </h3>
              <button onClick={() => setAwaitingPartsTicket(null)} className="text-gray-400 hover:text-gray-600 text-xl font-bold">
                &times;
              </button>
            </div>
            <form onSubmit={handleSaveAwaitingParts} className="space-y-3">
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Parts Needed / Indent Details *</label>
                <textarea
                  required
                  rows={3}
                  value={partsNote}
                  onChange={(e) => setPartsNote(e.target.value)}
                  placeholder="e.g. 2.5uF Fan motor capacitor ordered from central store indent #402..."
                  className="w-full border border-gray-300 rounded-xl p-2.5 text-xs focus:ring-2 focus:ring-amber-500"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAwaitingPartsTicket(null)}
                  className="px-4 py-2 bg-gray-100 text-gray-700 rounded-xl font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingParts}
                  className="px-5 py-2 bg-amber-600 text-white rounded-xl font-bold disabled:bg-amber-300 shadow-xs"
                >
                  {isSavingParts ? 'Saving...' : 'Mark Awaiting Parts'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ESCALATION REQUEST MODAL */}
      {escalatingTicket && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-2xl space-y-4 text-xs">
            <div className="flex justify-between items-center pb-2 border-b border-gray-100">
              <h3 className="text-base font-bold text-red-700">
                Request Escalation: {escalatingTicket.cmp_id}
              </h3>
              <button onClick={() => setEscalatingTicket(null)} className="text-gray-400 hover:text-gray-600 text-xl font-bold">
                &times;
              </button>
            </div>
            <p className="text-gray-500 text-[11px]">
              This will elevate priority to Critical and alert the department supervisor.
            </p>
            <form onSubmit={handleConfirmEscalation} className="space-y-3">
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Reason for Escalation *</label>
                <textarea
                  required
                  rows={3}
                  value={escalationReason}
                  onChange={(e) => setEscalationReason(e.target.value)}
                  placeholder="e.g. Severe water seepage near main transformer, requires external civil team immediately..."
                  className="w-full border border-gray-300 rounded-xl p-2.5 text-xs focus:ring-2 focus:ring-red-500"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEscalatingTicket(null)}
                  className="px-4 py-2 bg-gray-100 text-gray-700 rounded-xl font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingEscalation}
                  className="px-5 py-2 bg-red-600 text-white rounded-xl font-bold disabled:bg-red-300 shadow-xs"
                >
                  {isSubmittingEscalation ? 'Escalating...' : 'Confirm Escalation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Lightbox / Click-to-Enlarge Modal */}
      {previewImage && (
        <div 
          className="fixed inset-0 bg-black/75 backdrop-blur-xs flex items-center justify-center z-50 p-4"
          onClick={() => setPreviewImage(null)}
        >
          <div className="relative max-w-3xl max-h-[90vh] bg-white rounded-2xl p-2 shadow-2xl overflow-hidden" onClick={e => e.stopPropagation()}>
            <button
              onClick={() => setPreviewImage(null)}
              className="absolute top-4 right-4 bg-black/60 hover:bg-black/80 text-white rounded-full w-8 h-8 flex items-center justify-center font-bold text-lg z-10 transition"
            >
              &times;
            </button>
            <img 
              src={previewImage} 
              alt="Enlarged Proof" 
              className="max-h-[85vh] w-auto object-contain rounded-xl mx-auto" 
            />
          </div>
        </div>
      )}
    </div>
  )
}
