import { useState, useEffect, useMemo } from 'react'
import { supabase } from '../lib/supabase'
import { checkAndAutoEscalateComplaints } from '../utils/escalation'
import { notifyStatusChange } from '../utils/notifications'
import { uploadComplaintImage } from '../utils/storage'
import { fetchReviewsMap, fetchAllReviewsWithDetails } from '../utils/reviews'
import { getTicketOpenDuration, getExpectedDeadline, formatDuration, getResolutionDurationMs, sortComplaintsByPriority, getPriorityHints } from '../utils/timeMetrics'
import ReviewDisplay, { StarRating } from './ReviewDisplay'

export default function SupervisorDashboard({ user, department, profile }) {
  const supervisorDepartment = profile?.department || department || 'Electrical & AC'

  const [activeTab, setActiveTab] = useState('complaints') // 'complaints' | 'reviews'
  const [complaints, setComplaints] = useState([])
  const [departmentTechnicians, setDepartmentTechnicians] = useState([])
  const [reviewsMap, setReviewsMap] = useState({})
  const [departmentReviews, setDepartmentReviews] = useState([])
  const [loading, setLoading] = useState(true)

  // Filters
  const [statusFilter, setStatusFilter] = useState('All')
  const [priorityFilter, setPriorityFilter] = useState('All')
  const [wingFilter, setWingFilter] = useState('All')

  // Detail Modal & Resolution
  const [selectedTicket, setSelectedTicket] = useState(null)
  const [newStatus, setNewStatus] = useState('')
  const [resolutionNotes, setResolutionNotes] = useState('')
  const [resolutionFile, setResolutionFile] = useState(null)
  const [isUpdating, setIsUpdating] = useState(false)
  const [actionMessage, setActionMessage] = useState(null)
  const [previewImage, setPreviewImage] = useState(null)

  useEffect(() => {
    fetchDepartmentData()

    // Realtime subscription scoped to supervisor's department
    const channel = supabase
      .channel(`supervisor-${supervisorDepartment}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'complaints' },
        () => {
          fetchDepartmentData()
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [supervisorDepartment])

  const fetchDepartmentData = async () => {
    try {
      // 1. Scoped Complaints: Supervisor ONLY views complaints belonging to their assigned department
      const { data: compData, error: compErr } = await supabase
        .from('complaints')
        .select('*, profiles!complaints_user_id_fkey(full_name, role)')
        .eq('department', supervisorDepartment)
        .order('created_at', { ascending: false })

      // 2. Fetch Technicians & Cleaners belonging to this supervisor's department and approved
      const { data: techData, error: techErr } = await supabase
        .from('profiles')
        .select('id, full_name, position, department, role')
        .in('role', ['Technician', 'Cleaner'])
        .eq('department', supervisorDepartment)
        .eq('is_approved', true)

      if (!compErr && compData) {
        // Run automatic 7-day escalation check
        const escalated = await checkAndAutoEscalateComplaints(compData)
        setComplaints(escalated || [])
      } else {
        setComplaints([])
      }
      if (!techErr && techData) {
        setDepartmentTechnicians(techData || [])
      } else {
        setDepartmentTechnicians([])
      }

      // 3. Load reviews and filter for this department
      const [revsMap, allRevs] = await Promise.all([
        fetchReviewsMap(),
        fetchAllReviewsWithDetails()
      ])
      setReviewsMap(revsMap || {})

      const deptRevs = (allRevs || []).filter(r => {
        return r.complaints?.department === supervisorDepartment ||
          compData?.some(c => c.id === r.complaint_id)
      })
      setDepartmentReviews(deptRevs || [])
    } catch (err) {
      console.error('Error loading supervisor data:', err)
      setComplaints([])
      setDepartmentTechnicians([])
      setDepartmentReviews([])
    } finally {
      setLoading(false)
    }
  }

  const handleUpdatePriority = async (id, priority) => {
    try {
      await supabase.from('complaints').update({ priority, updated_at: new Date().toISOString() }).eq('id', id)
      setComplaints(complaints?.map(c => c.id === id ? { ...c, priority } : c))
    } catch (err) {
      console.error('Priority update error:', err)
    }
  }

  const handleAssignTechnician = async (ticket, technicianId) => {
    try {
      const updateData = {
        assigned_to: technicianId || null,
        status: technicianId ? 'Assigned' : 'Submitted',
        updated_at: new Date().toISOString()
      }

      const { error } = await supabase
        .from('complaints')
        .update(updateData)
        .eq('id', ticket.id)

      if (error) throw error

      if (technicianId) {
        await notifyStatusChange({ ...ticket, assigned_to: technicianId }, 'Assigned', user.id)
      }

      setComplaints(complaints?.map(c => c.id === ticket.id ? { ...c, ...updateData } : c))
    } catch (err) {
      alert('Error assigning technician: ' + err.message)
    }
  }

  // Adjust SLA Priority with Reason Log
  const handleAdjustPriorityWithReason = async (ticket, newPriority) => {
    const reason = window.prompt(`Enter reason for changing priority to ${newPriority}:`, 'Operational urgency adjusted by department supervisor')
    if (reason === null) return // cancelled

    try {
      const timestamp = new Date().toLocaleString()
      const existing = ticket.resolution_notes ? `${ticket.resolution_notes}\n` : ''
      const updatedNotes = `${existing}[SLA Priority Adjusted to ${newPriority} on ${timestamp}]: ${reason}`

      const { error } = await supabase
        .from('complaints')
        .update({
          priority: newPriority,
          resolution_notes: updatedNotes,
          updated_at: new Date().toISOString()
        })
        .eq('id', ticket.id)

      if (error) throw error

      setComplaints(complaints?.map(c => c.id === ticket.id ? { ...c, priority: newPriority, resolution_notes: updatedNotes } : c))
      if (selectedTicket?.id === ticket.id) {
        setSelectedTicket({ ...selectedTicket, priority: newPriority, resolution_notes: updatedNotes })
      }
    } catch (err) {
      alert('Error adjusting priority: ' + err.message)
    }
  }

  // Action: Request Clearer Proof from Technician
  const handleRequestClearerProof = async (ticket) => {
    const reason = window.prompt('Enter instructions for clearer resolution proof:', 'Resolution photo is blurry or does not clearly demonstrate repair completion. Please upload a clear photo of the tested fix.')
    if (reason === null) return

    try {
      const timestamp = new Date().toLocaleString()
      const existing = ticket.resolution_notes ? `${ticket.resolution_notes}\n` : ''
      const updatedNotes = `${existing}[Clearer Proof Requested on ${timestamp} - Supervisor]: ${reason}`

      const { error } = await supabase
        .from('complaints')
        .update({
          status: 'In Progress',
          resolution_notes: updatedNotes,
          updated_at: new Date().toISOString()
        })
        .eq('id', ticket.id)

      if (error) throw error

      await notifyStatusChange(ticket, 'In Progress', user.id, { reason })
      setSelectedTicket(null)
      fetchDepartmentData()
    } catch (err) {
      alert('Error requesting clearer proof: ' + err.message)
    }
  }

  // Action: Approve Closure of Ticket
  const handleApproveClosure = async (ticket) => {
    if (!window.confirm(`Approve final closure for ticket ${ticket.cmp_id}?`)) return

    try {
      const timestamp = new Date().toLocaleString()
      const existing = ticket.resolution_notes ? `${ticket.resolution_notes}\n` : ''
      const updatedNotes = `${existing}[Closed & Verified on ${timestamp}]: Final closure verified by Supervisor ${profile?.full_name || 'Staff'}`

      const { error } = await supabase
        .from('complaints')
        .update({
          status: 'Closed',
          closed_at: new Date().toISOString(),
          resolution_notes: updatedNotes,
          updated_at: new Date().toISOString()
        })
        .eq('id', ticket.id)

      if (error) throw error

      await notifyStatusChange(ticket, 'Closed', user.id)
      setSelectedTicket(null)
      fetchDepartmentData()
    } catch (err) {
      alert('Error approving closure: ' + err.message)
    }
  }

  // Action: Reopen Ticket from Supervisor
  const handleReopenBySupervisor = async (ticket) => {
    const reason = window.prompt('Enter reason for reopening this ticket:', 'Repair verification failed. Defect requires re-dispatch.')
    if (reason === null) return

    try {
      const timestamp = new Date().toLocaleString()
      const existing = ticket.resolution_notes ? `${ticket.resolution_notes}\n` : ''
      const updatedNotes = `${existing}[Reopened on ${timestamp} - Supervisor]: ${reason}`

      const { error } = await supabase
        .from('complaints')
        .update({
          status: 'In Progress',
          is_reopened: true,
          reopened_at: new Date().toISOString(),
          reopen_reason: reason,
          resolution_notes: updatedNotes,
          updated_at: new Date().toISOString()
        })
        .eq('id', ticket.id)

      if (error) throw error

      await notifyStatusChange(ticket, 'Reopened', user.id, { reason })
      setSelectedTicket(null)
      fetchDepartmentData()
    } catch (err) {
      alert('Error reopening ticket: ' + err.message)
    }
  }

  const openModal = (ticket) => {
    setSelectedTicket(ticket)
    setNewStatus(ticket.status)
    setResolutionNotes(ticket.resolution_notes || '')
    setResolutionFile(null)
    setActionMessage(null)
  }

  // Handle Complete Resolution Workflow
  const handleSaveModalChanges = async () => {
    if (!selectedTicket) return
    setIsUpdating(true)
    setActionMessage(null)

    try {
      let resImageUrl = selectedTicket.resolution_image_url

      // If resolving/closing: Check requirements
      if (newStatus === 'Resolved') {
        if (!resolutionNotes.trim()) {
          throw new Error('Resolution notes are required when marking a complaint as Resolved.')
        }
        if (!resolutionFile && !resImageUrl) {
          throw new Error('A Resolution / Repair Proof photo is required when resolving a ticket.')
        }
      }

      // Upload repair proof photo if selected (stored in resolution_photos/ under complaint-proofs)
      if (resolutionFile) {
        resImageUrl = await uploadComplaintImage(resolutionFile, 'resolution_photos')
      }

      const isNowResolved = newStatus === 'Resolved' && selectedTicket.status !== 'Resolved'

      const updateData = {
        status: newStatus,
        resolution_notes: resolutionNotes,
        resolution_photo_url: resImageUrl,
        resolution_image_url: resImageUrl,
        updated_at: new Date().toISOString()
      }

      if (isNowResolved) {
        updateData.resolved_at = new Date().toISOString()
        updateData.resolved_by = user.id
      }

      let { error } = await supabase
        .from('complaints')
        .update(updateData)
        .eq('id', selectedTicket.id)

      if (error && error.message?.includes('resolution_photo_url')) {
        delete updateData.resolution_photo_url
        const retry = await supabase.from('complaints').update(updateData).eq('id', selectedTicket.id)
        error = retry.error
      }

      if (error) throw error

      if (isNowResolved) {
        await notifyStatusChange(
          { ...selectedTicket, ...updateData },
          'Resolved',
          user.id
        )
      } else if (newStatus !== selectedTicket.status) {
        await notifyStatusChange(
          { ...selectedTicket, ...updateData },
          newStatus,
          user.id
        )
      }

      setSelectedTicket(null)
      fetchDepartmentData()
    } catch (err) {
      setActionMessage({ type: 'error', text: err.message })
    } finally {
      setIsUpdating(false)
    }
  }

  // Metrics calculation strictly per specification
  const unassignedComplaints = complaints.filter(c => !c.assigned_to && !['Resolved', 'Closed'].includes(c.status)).length
  const assignedInProgressComplaints = complaints.filter(c => c.assigned_to && ['Assigned', 'In Progress', 'Reopened'].includes(c.status)).length
  const overdueComplaints = complaints.filter(c => !['Resolved', 'Closed'].includes(c.status) && getTicketOpenDuration(c).isOverdue).length
  const escalatedComplaints = complaints.filter(c => c.status === 'Escalated' || c.is_escalated || (!['Resolved', 'Closed'].includes(c.status) && (new Date() - new Date(c.created_at)) >= 7 * 24 * 60 * 60 * 1000)).length
  const awaitingReviewComplaints = complaints.filter(c => c.status === 'Resolved').length

  // Technician Workload calculation
  const techWorkloadMap = {}
  departmentTechnicians.forEach(t => {
    techWorkloadMap[t.id] = {
      name: t.full_name,
      position: t.position || 'Technician',
      assignedCount: complaints.filter(c => c.assigned_to === t.id && !['Resolved', 'Closed'].includes(c.status)).length
    }
  })

  // Low-Rating Feed: Complaints within department receiving <= 2 stars
  const lowRatingReviews = departmentReviews.filter(r => Number(r.rating) <= 2)

  // Filter & sort complaints according to rule-based prioritization
  const filteredComplaints = useMemo(() => {
    const list = (complaints || []).filter(c => {
      if (statusFilter !== 'All' && c.status !== statusFilter) return false
      if (priorityFilter !== 'All' && c.priority !== priorityFilter) return false
      if (wingFilter !== 'All' && !c.location_building?.includes(wingFilter)) return false
      return true
    })
    return sortComplaintsByPriority(list)
  }, [complaints, statusFilter, priorityFilter, wingFilter])

  // Available wings for filter
  const uniqueWings = Array.from(new Set((complaints || [])?.map(c => c.location_building).filter(Boolean)))

  if (loading && complaints?.length === 0) {
    return (
      <div className="min-h-[400px] flex items-center justify-center text-gray-500 font-medium">
        <div className="flex items-center gap-3">
          <svg className="animate-spin h-5 w-5 text-indigo-600" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>
          </svg>
          Loading department workbench...
        </div>
      </div>
    )
  }

  const deptAvgRating = departmentReviews.length > 0
    ? (departmentReviews.reduce((sum, r) => sum + Number(r.rating || 0), 0) / departmentReviews.length).toFixed(1)
    : '5.0'

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-md text-xs font-bold bg-blue-100 text-blue-800 uppercase tracking-wider">
              Department Operations
            </span>
            <span className="text-xs text-gray-400">Supervisor Portal</span>
          </div>
          <h2 className="text-2xl font-extrabold text-gray-900 mt-0.5">
            {supervisorDepartment} Department
          </h2>
          <p className="text-xs text-gray-500">
            Assigned complaints, technician dispatch, and resolution verification for {supervisorDepartment}.
          </p>
        </div>

        {/* Tab Switcher & Staff count */}
        <div className="flex items-center gap-3 flex-wrap">
          <div className="inline-flex p-1 bg-white border border-gray-200 rounded-xl shadow-xs">
            <button
              onClick={() => setActiveTab('complaints')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-all ${
                activeTab === 'complaints'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              Complaints Queue ({complaints.length})
            </button>
            <button
              onClick={() => setActiveTab('reviews')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-all flex items-center gap-1 ${
                activeTab === 'reviews'
                  ? 'bg-amber-500 text-white shadow-xs'
                  : 'text-amber-700 hover:text-amber-900 bg-amber-50/50'
              }`}
            >
              <span>⭐</span> Service Reviews ({departmentReviews.length})
            </button>
          </div>
          <div className="text-right hidden sm:block">
            <span className="text-xs text-gray-500 block">Department Staff</span>
            <span className="text-xs font-bold text-gray-800">{departmentTechnicians.length} Active</span>
          </div>
        </div>
      </div>

      {/* 6 Summary Cards strictly per specification: Unassigned, Assigned & In Progress, Overdue, 7-Day Escalations, Awaiting Review, Technician Workload */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white p-4 rounded-xl shadow-xs border border-amber-200 bg-amber-50/20">
          <p className="text-[10px] font-bold text-amber-700 uppercase tracking-wider">Unassigned</p>
          <p className="text-2xl font-black text-amber-800 mt-1">{unassignedComplaints}</p>
          <span className="text-[11px] text-amber-700/80">Needs dispatch</span>
        </div>
        <div className="bg-white p-4 rounded-xl shadow-xs border border-blue-100">
          <p className="text-[10px] font-bold text-blue-600 uppercase tracking-wider">In Progress</p>
          <p className="text-2xl font-black text-blue-700 mt-1">{assignedInProgressComplaints}</p>
          <span className="text-[11px] text-blue-600/80">Active repairs</span>
        </div>
        <div className="bg-white p-4 rounded-xl shadow-xs border border-purple-100">
          <p className="text-[10px] font-bold text-purple-600 uppercase tracking-wider">Overdue</p>
          <p className="text-2xl font-black text-purple-700 mt-1">{overdueComplaints}</p>
          <span className="text-[11px] text-purple-600/80">Past SLA target</span>
        </div>
        <div className="bg-white p-4 rounded-xl shadow-xs border border-red-100">
          <p className="text-[10px] font-bold text-red-600 uppercase tracking-wider">7-Day Escalations</p>
          <p className="text-2xl font-black text-red-700 mt-1">{escalatedComplaints}</p>
          <span className="text-[11px] text-red-600/80">Critical overdue</span>
        </div>
        <div className="bg-white p-4 rounded-xl shadow-xs border border-emerald-100">
          <p className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider">Awaiting Review</p>
          <p className="text-2xl font-black text-emerald-700 mt-1">{awaitingReviewComplaints}</p>
          <span className="text-[11px] text-emerald-600/80">Resolved proof check</span>
        </div>
        <div className="bg-white p-4 rounded-xl shadow-xs border border-indigo-100">
          <p className="text-[10px] font-bold text-indigo-600 uppercase tracking-wider">Staff Workload</p>
          <p className="text-2xl font-black text-indigo-700 mt-1">{departmentTechnicians.length}</p>
          <span className="text-[11px] text-indigo-600/80">Approved staff</span>
        </div>
      </div>

      {/* TAB 1: COMPLAINTS QUEUE */}
      {activeTab === 'complaints' && (
        <div className="space-y-6">
          {/* Filters Bar */}
      <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-100 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <label className="text-xs font-semibold text-gray-500 mr-2">Status:</label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="border border-gray-300 rounded-lg text-sm px-3 py-1.5 focus:border-blue-500 focus:outline-none"
            >
              <option value="All">All Statuses</option>
              <option value="Submitted">Submitted (Unassigned)</option>
              <option value="Assigned">Assigned</option>
              <option value="In Progress">In Progress</option>
              <option value="Resolved">Resolved</option>
              <option value="Reopened">Reopened</option>
              <option value="Escalated">Escalated</option>
              <option value="Closed">Closed</option>
            </select>
          </div>

          <div>
            <label className="text-xs font-semibold text-gray-500 mr-2">Priority:</label>
            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
              className="border border-gray-300 rounded-lg text-sm px-3 py-1.5 focus:border-blue-500 focus:outline-none"
            >
              <option value="All">All Priorities</option>
              <option value="Critical">Critical</option>
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>
          </div>

          <div>
            <label className="text-xs font-semibold text-gray-500 mr-2">Wing / Block:</label>
            <select
              value={wingFilter}
              onChange={(e) => setWingFilter(e.target.value)}
              className="border border-gray-300 rounded-lg text-sm px-3 py-1.5 focus:border-blue-500 focus:outline-none"
            >
              <option value="All">All Wings</option>
              {uniqueWings?.map(w => (
                <option key={w} value={w}>{w}</option>
              ))}
            </select>
          </div>
        </div>

        <span className="text-xs text-gray-500 font-medium">
          Showing {filteredComplaints.length} of {complaints.length} {supervisorDepartment} complaints
        </span>
      </div>

      {/* Department Complaints Table */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-100 text-sm">
            <thead className="bg-gray-50 text-gray-500 uppercase text-xs font-medium">
              <tr>
                <th className="px-6 py-3.5 text-left">Ticket / Reporter</th>
                <th className="px-6 py-3.5 text-left">Location & Details</th>
                <th className="px-6 py-3.5 text-left">Status</th>
                <th className="px-6 py-3.5 text-left">Priority</th>
                <th className="px-6 py-3.5 text-left">Technician Assignment</th>
                <th className="px-6 py-3.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filteredComplaints.length === 0 ? (
                <tr>
                  <td colSpan="6" className="px-6 py-10 text-center text-gray-400">
                    No complaints matching current filters for {supervisorDepartment}.
                  </td>
                </tr>
              ) : (
                filteredComplaints?.map((c) => {
                  const is7DaysOld = (new Date() - new Date(c.created_at)) >= 7 * 24 * 60 * 60 * 1000 && !['Resolved', 'Closed'].includes(c.status)
                  const priorityHints = getPriorityHints(c)

                  return (
                    <tr key={c.id} className="hover:bg-gray-50/70 transition-colors">
                      {/* Ticket & Reporter */}
                      <td className="px-6 py-4">
                        <div className="font-bold text-blue-600">{c.cmp_id}</div>
                        <div className="text-xs text-gray-500">{c.profiles?.full_name || 'Reporter'}</div>
                        {(c.is_escalated || is7DaysOld) && (
                          <span className="inline-block mt-1 px-2 py-0.5 bg-red-100 text-red-800 text-[10px] font-bold rounded-full">
                            {c.escalation_reason || '7-Day Overdue Escalation'}
                          </span>
                        )}
                        {c.last_nudged_at && (
                          <span className="inline-flex items-center gap-1 mt-1 px-2 py-0.5 bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-black rounded-full animate-pulse">
                            ⚡ Admin Nudge ({new Date(c.last_nudged_at).toLocaleDateString()})
                          </span>
                        )}
                        {priorityHints?.isLocPriority && (
                          <span className="inline-block mt-1 mr-1 px-2 py-0.5 bg-purple-50 text-purple-700 text-[10px] font-bold rounded-full border border-purple-200">
                            🏛️ Auditorium/CRPC
                          </span>
                        )}
                        {priorityHints?.isFaculty && (
                          <span className="inline-block mt-1 px-2 py-0.5 bg-indigo-50 text-indigo-700 text-[10px] font-bold rounded-full border border-indigo-200">
                            🎓 Faculty
                          </span>
                        )}
                        {reviewsMap[c.id] && (
                          <div className="mt-1 flex items-center gap-1">
                            <StarRating rating={reviewsMap[c.id].rating} size="w-3 h-3" />
                            <span className="text-[10px] font-bold text-amber-700">({reviewsMap[c.id].rating}/5)</span>
                          </div>
                        )}
                      </td>

                      {/* Location & Details */}
                      <td className="px-6 py-4">
                        <div className="font-semibold text-gray-900">{c.category}</div>
                        <div className="text-xs text-gray-600">{c.location_building} • {c.location_room}</div>
                        <div className="text-xs text-gray-500 truncate max-w-xs mt-0.5">{c.description}</div>
                        
                        {/* Issue Photo Proof in Table Row */}
                        {(c.issue_photo_url || c.image_url) && (
                          <div className="mt-2 flex items-center gap-2">
                            <img
                              src={c.issue_photo_url || c.image_url}
                              alt="Issue Proof"
                              onClick={() => setPreviewImage(c.issue_photo_url || c.image_url)}
                              className="h-10 w-14 object-cover rounded-md border border-gray-200 cursor-pointer hover:opacity-90 transition shadow-2xs"
                              title="Click to view Issue Photo"
                            />
                            <span className="text-[10px] text-blue-600 font-medium">Issue Photo Attached</span>
                          </div>
                        )}
                        {/* Resolution Proof in Table Row if Resolved */}
                        {(c.resolution_photo_url || c.resolution_image_url) && (
                          <div className="mt-1 flex items-center gap-2">
                            <img
                              src={c.resolution_photo_url || c.resolution_image_url}
                              alt="Resolution Proof"
                              onClick={() => setPreviewImage(c.resolution_photo_url || c.resolution_image_url)}
                              className="h-10 w-14 object-cover rounded-md border border-emerald-200 cursor-pointer hover:opacity-90 transition shadow-2xs"
                              title="Click to view Resolution Proof"
                            />
                            <span className="text-[10px] text-emerald-700 font-medium">Resolution Proof Attached</span>
                          </div>
                        )}
                      </td>

                      {/* Status */}
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                          c.status === 'Submitted' ? 'bg-yellow-100 text-yellow-800' :
                          c.status === 'Assigned' ? 'bg-indigo-100 text-indigo-800' :
                          c.status === 'In Progress' ? 'bg-blue-100 text-blue-800' :
                          c.status === 'Resolved' ? 'bg-green-100 text-green-800' :
                          c.status === 'Reopened' ? 'bg-orange-100 text-orange-800' :
                          c.status === 'Escalated' ? 'bg-red-100 text-red-800' : 'bg-gray-100 text-gray-800'
                        }`}>
                          {c.status}
                        </span>
                      </td>

                      {/* Priority Selector */}
                      <td className="px-6 py-4 whitespace-nowrap">
                        <select
                          value={c.priority || 'Medium'}
                          onChange={(e) => handleUpdatePriority(c.id, e.target.value)}
                          className="text-xs border border-gray-300 rounded-lg p-1.5 focus:border-blue-500 font-medium"
                        >
                          <option value="Low">Low</option>
                          <option value="Medium">Medium</option>
                          <option value="High">High</option>
                          <option value="Critical">Critical</option>
                        </select>
                      </td>

                      {/* Technician Assignment Scoped to Department */}
                      <td className="px-6 py-4 whitespace-nowrap">
                        <select
                          value={c.assigned_to || ''}
                          onChange={(e) => handleAssignTechnician(c, e.target.value)}
                          className={`text-xs border rounded-lg p-1.5 font-medium max-w-[200px] ${
                            !c.assigned_to
                              ? 'border-amber-300 bg-amber-50 text-amber-800 font-semibold'
                              : 'border-gray-300 bg-white text-gray-800'
                          }`}
                        >
                          <option value="">Awaiting technician assignment</option>
                          {departmentTechnicians?.map(t => (
                            <option key={t.id} value={t.id}>
                              {t.full_name} ({t.position || 'Staff'})
                            </option>
                          ))}
                        </select>
                      </td>

                      {/* Actions */}
                      <td className="px-6 py-4 whitespace-nowrap text-right">
                        <button
                          onClick={() => openModal(c)}
                          className="bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold text-xs px-3 py-1.5 rounded-lg transition"
                        >
                          Review & Resolve
                        </button>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
      </div>
      )}

      {/* TAB 2: SERVICE REVIEWS */}
      {activeTab === 'reviews' && (
        <div className="space-y-6">
          <div className="bg-white rounded-2xl shadow-xs border border-gray-100 overflow-hidden">
            <div className="p-6 border-b border-gray-100 bg-amber-50/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700 block">
                  Service Quality & Satisfaction
                </span>
                <h3 className="text-xl font-bold text-gray-900 mt-0.5">
                  {supervisorDepartment} Department Reviews & Feedback
                </h3>
                <p className="text-xs text-gray-500 mt-1">
                  Verified student and faculty reviews submitted upon complaint resolution.
                </p>
              </div>

              <div className="bg-white p-4 rounded-xl border border-amber-200/80 shadow-xs text-center min-w-[160px]">
                <span className="text-[10px] uppercase font-bold text-gray-400 block tracking-wider">Department Average</span>
                <div className="flex items-center justify-center gap-1.5 mt-1">
                  <span className="text-3xl font-black text-amber-500">{deptAvgRating}</span>
                  <span className="text-xs font-bold text-gray-400">/ 5.0</span>
                </div>
                <div className="mt-1 flex justify-center">
                  <StarRating rating={Number(deptAvgRating) || 5} size="w-3.5 h-3.5" />
                </div>
                <span className="text-[11px] text-gray-500 font-medium block mt-1">
                  Based on {departmentReviews.length} reviews
                </span>
              </div>
            </div>

            {/* Low-Rating Feed for Auditing (<= 2 Stars) */}
            {lowRatingReviews.length > 0 && (
              <div className="p-4 bg-red-50/70 border-b border-red-200">
                <div className="flex items-center gap-2 mb-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse"></span>
                  <h4 className="text-xs font-bold text-red-900 uppercase tracking-wider">
                    Attention Required: Low Service Ratings (≤ 2 Stars) — {lowRatingReviews.length} Tickets
                  </h4>
                </div>
                <p className="text-[11px] text-red-700 mb-3">
                  The following resolved complaints received poor ratings from students/faculty. Audit the repair notes and resolution proof to ensure department quality standards.
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {lowRatingReviews?.map(r => (
                    <div key={`low-${r.id}`} className="bg-white p-3 rounded-xl border border-red-200 shadow-2xs space-y-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-blue-600">{r.complaints?.cmp_id || 'Ticket'}</span>
                        <StarRating rating={r.rating} size="w-3.5 h-3.5" />
                      </div>
                      <p className="text-gray-700 italic bg-red-50/50 p-2 rounded-lg border border-red-100">
                        "{r.feedback || 'No written feedback provided'}"
                      </p>
                      <div className="flex justify-between items-center text-[10px] text-gray-500">
                        <span>Reporter: {r.profiles?.full_name || 'Student'}</span>
                        <button
                          onClick={() => {
                            const comp = complaints.find(c => c.id === r.complaint_id)
                            if (comp) openModal(comp)
                          }}
                          className="text-red-700 font-bold hover:underline"
                        >
                          Audit Ticket ↗
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {departmentReviews.length === 0 ? (
              <div className="p-16 text-center text-gray-400">
                <svg className="w-12 h-12 mx-auto mb-3 text-amber-200" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z" />
                </svg>
                <p className="font-semibold text-gray-700">No reviews received yet for {supervisorDepartment}</p>
                <p className="text-xs text-gray-400 mt-1">
                  When students and faculty review resolved complaints in {supervisorDepartment}, ratings and feedback will appear here.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-gray-100">
                {departmentReviews?.map((rev) => (
                  <div key={rev.id} className="p-5 hover:bg-amber-50/20 transition-colors space-y-2">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-gray-900 text-sm">
                          {rev.profiles?.full_name || 'Campus Member'}
                        </span>
                        <span className="text-xs font-semibold text-blue-600 bg-blue-50 px-2 py-0.5 rounded border border-blue-100">
                          {rev.complaints?.cmp_id || 'Ticket'}
                        </span>
                        <span className="text-xs text-gray-500">
                          {rev.complaints?.location_building} ({rev.complaints?.location_room})
                        </span>
                      </div>
                      <span className="text-xs text-gray-400">
                        {new Date(rev.created_at).toLocaleDateString()}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <StarRating rating={rev.rating} size="w-4 h-4" />
                      <span className="text-xs font-bold text-amber-800">
                        {rev.rating === 5 ? 'Excellent' : rev.rating === 4 ? 'Very Good' : rev.rating === 3 ? 'Good' : 'Needs Attention'}
                      </span>
                    </div>

                    {rev.feedback ? (
                      <p className="text-xs text-amber-900 bg-amber-50/70 p-3 rounded-xl border border-amber-200/80 italic">
                        "{rev.feedback}"
                      </p>
                    ) : (
                      <p className="text-xs text-gray-400 italic">No written feedback provided.</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Review & Resolution Modal */}
      {selectedTicket && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl p-6 max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="flex justify-between items-center pb-4 border-b border-gray-100">
              <div>
                <span className="text-xs font-bold text-blue-600 uppercase tracking-wide">{selectedTicket.department} Department</span>
                <h3 className="text-xl font-bold text-gray-900">Complaint Review: {selectedTicket.cmp_id}</h3>
              </div>
              <button
                onClick={() => setSelectedTicket(null)}
                className="text-gray-400 hover:text-gray-600 text-2xl font-bold"
              >
                &times;
              </button>
            </div>

            <div className="mt-4 space-y-4">
              {actionMessage && (
                <div className={`p-3 rounded-xl text-xs font-semibold ${
                  actionMessage.type === 'error' ? 'bg-red-50 text-red-700 border border-red-200' : 'bg-green-50 text-green-700'
                }`}>
                  {actionMessage.text}
                </div>
              )}

              {selectedTicket.last_nudged_at && (
                <div className="p-3 rounded-xl text-xs font-semibold bg-amber-50 text-amber-900 border border-amber-300 flex items-center gap-2">
                  <span className="text-base animate-pulse">⚡</span>
                  <div>
                    <span className="font-bold">Urgent Central Admin Nudge Received:</span> This complaint was flagged by Central Administration for overdue resolution on {new Date(selectedTicket.last_nudged_at).toLocaleString()}.
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-4 text-xs bg-gray-50 p-3.5 rounded-xl">
                <div>
                  <span className="text-gray-400 block">Category</span>
                  <span className="font-semibold text-gray-800 text-sm">{selectedTicket.category}</span>
                </div>
                <div>
                  <span className="text-gray-400 block">Location</span>
                  <span className="font-semibold text-gray-800 text-sm">{selectedTicket.location_building} - {selectedTicket.location_room}</span>
                </div>
                <div>
                  <span className="text-gray-400 block">Current Status</span>
                  <span className="font-bold text-blue-700 text-sm">{selectedTicket.status}</span>
                </div>
                <div>
                  <span className="text-gray-400 block">Reported At</span>
                  <span className="text-gray-700 text-sm">{new Date(selectedTicket.created_at).toLocaleString()}</span>
                </div>
              </div>

              <div>
                <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">Reporter Problem Description</span>
                <p className="mt-1 p-3 bg-gray-50 rounded-xl text-xs text-gray-700">{selectedTicket.description}</p>
              </div>

              {/* Student / Faculty Service Review if available */}
              {reviewsMap[selectedTicket.id] && (
                <div>
                  <span className="text-xs font-bold text-gray-500 uppercase tracking-wider block mb-1">
                    Student / Faculty Service Review
                  </span>
                  <ReviewDisplay review={reviewsMap[selectedTicket.id]} />
                </div>
              )}

              {/* Side-by-Side Photos: Evidence & Resolution Proof */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-xs font-semibold text-gray-700">1. Issue Photo Proof (Reporter)</span>
                    {(selectedTicket.issue_photo_url || selectedTicket.image_url) && (
                      <div className="flex items-center gap-2">
                        <a
                          href={selectedTicket.issue_photo_url || selectedTicket.image_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs font-semibold text-blue-600 hover:text-blue-800 hover:underline"
                        >
                          Open Original ↗
                        </a>
                        <span className="text-[10px] text-blue-600 bg-blue-50 px-2 py-0.5 rounded-full font-bold">Uploaded</span>
                      </div>
                    )}
                  </div>
                  {(selectedTicket.issue_photo_url || selectedTicket.image_url) ? (
                    <div 
                      className="relative group cursor-pointer overflow-hidden rounded-xl border border-gray-200 bg-black/5"
                      onClick={() => setPreviewImage(selectedTicket.issue_photo_url || selectedTicket.image_url)}
                    >
                      <img 
                        src={selectedTicket.issue_photo_url || selectedTicket.image_url} 
                        alt="Evidence" 
                        className="w-full h-44 object-cover rounded-xl transition duration-200 group-hover:scale-105" 
                      />
                      <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white text-xs font-bold gap-1 rounded-xl">
                        🔍 Click to Enlarge
                      </div>
                    </div>
                  ) : (
                    <div className="w-full h-44 bg-gray-100 rounded-xl flex items-center justify-center text-xs text-gray-400 border border-dashed">
                      No issue photo provided
                    </div>
                  )}
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-xs font-semibold text-gray-700">2. Resolution Proof Photo</span>
                    {(selectedTicket.resolution_photo_url || selectedTicket.resolution_image_url) && (
                      <div className="flex items-center gap-2">
                        <a
                          href={selectedTicket.resolution_photo_url || selectedTicket.resolution_image_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs font-semibold text-emerald-600 hover:text-emerald-800 hover:underline"
                        >
                          Open Original ↗
                        </a>
                        <span className="text-[10px] text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full font-bold">Verified</span>
                      </div>
                    )}
                  </div>
                  {(selectedTicket.resolution_photo_url || selectedTicket.resolution_image_url) ? (
                    <div 
                      className="relative group cursor-pointer overflow-hidden rounded-xl border border-gray-200 bg-black/5"
                      onClick={() => setPreviewImage(selectedTicket.resolution_photo_url || selectedTicket.resolution_image_url)}
                    >
                      <img 
                        src={selectedTicket.resolution_photo_url || selectedTicket.resolution_image_url} 
                        alt="Resolution Proof" 
                        className="w-full h-44 object-cover rounded-xl transition duration-200 group-hover:scale-105" 
                      />
                      <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white text-xs font-bold gap-1 rounded-xl">
                        🔍 Click to Enlarge
                      </div>
                    </div>
                  ) : (
                    <div className="w-full h-44 bg-gray-100 rounded-xl flex items-center justify-center text-xs text-gray-400 border border-dashed">
                      Pending repair proof upload
                    </div>
                  )}
                </div>
              </div>

              <hr className="my-2 border-gray-100" />

              {/* 6. RESOLUTION WORKFLOW SECTION */}
              <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    Resolution / Repair Completion
                  </span>
                  <span className="text-[10px] text-gray-400">Supervisor Oversight</span>
                </div>

                <div>
                  <label className="text-xs font-medium text-gray-700 block mb-1">Update Status</label>
                  <select
                    value={newStatus}
                    onChange={(e) => setNewStatus(e.target.value)}
                    className="w-full border border-gray-300 rounded-lg p-2 text-xs font-medium bg-white"
                  >
                    <option value="Submitted">Submitted</option>
                    <option value="Assigned">Assigned</option>
                    <option value="In Progress">In Progress</option>
                    <option value="Resolved">Resolved (Requires notes & photo proof)</option>
                    <option value="Closed">Closed</option>
                    <option value="Escalated">Escalated</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-medium text-gray-700 block mb-1">
                    Repair Completion Notes {newStatus === 'Resolved' && <span className="text-red-500">*</span>}
                  </label>
                  <textarea
                    rows={2}
                    value={resolutionNotes}
                    onChange={(e) => setResolutionNotes(e.target.value)}
                    placeholder="Describe specific repair steps taken, parts replaced, or tests performed..."
                    className="w-full border border-gray-300 rounded-lg p-2 text-xs bg-white focus:ring-1 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-gray-700 block mb-1">
                    Upload Resolution Photo Proof {newStatus === 'Resolved' && !selectedTicket.resolution_photo_url && !selectedTicket.resolution_image_url && <span className="text-red-500">*</span>}
                  </label>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => setResolutionFile(e.target.files[0])}
                    className="block w-full text-xs text-gray-500 file:mr-4 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100 cursor-pointer"
                  />
                  <p className="text-[11px] text-amber-700 bg-amber-50 p-2 rounded-lg border border-amber-200 mt-1.5 flex items-center gap-1.5">
                    <span>⚠️ Note: Please ensure the photo is clear and demonstrates that the repair/cleaning is fully completed.</span>
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-gray-100">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleRequestClearerProof(selectedTicket)}
                  className="px-3 py-2 bg-amber-50 hover:bg-amber-100 text-amber-800 rounded-xl text-xs font-semibold border border-amber-200"
                >
                  📷 Request Clearer Proof
                </button>
                <button
                  type="button"
                  onClick={() => handleReopenBySupervisor(selectedTicket)}
                  className="px-3 py-2 bg-orange-50 hover:bg-orange-100 text-orange-800 rounded-xl text-xs font-semibold border border-orange-200"
                >
                  🔄 Reopen Ticket
                </button>
                {['Resolved', 'In Progress'].includes(selectedTicket.status) && (
                  <button
                    type="button"
                    onClick={() => handleApproveClosure(selectedTicket)}
                    className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-xs"
                  >
                    ✓ Approve Closure
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedTicket(null)}
                  className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isUpdating}
                  onClick={handleSaveModalChanges}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold disabled:bg-blue-300 shadow-sm"
                >
                  {isUpdating ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Lightbox / Click-to-Enlarge Modal */}
      {previewImage && (
        <div 
          className="fixed inset-0 bg-black/75 backdrop-blur-xs flex items-center justify-center z-50 p-4"
          onClick={() => setPreviewImage(null)}
        >
          <div className="relative max-w-4xl max-h-[90vh] bg-white rounded-2xl p-2 shadow-2xl overflow-hidden" onClick={e => e.stopPropagation()}>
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
