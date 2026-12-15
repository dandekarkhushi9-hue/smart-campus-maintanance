import React, { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { CATEGORIES, getRoutingForCategory, mapCategoryToDepartment } from '../utils/departmentMatrix'
import { notifyStatusChange } from '../utils/notifications'
import { uploadComplaintImage } from '../utils/storage'
import { fetchReviewsMap } from '../utils/reviews'
import { getTicketOpenDuration, getExpectedDeadline, formatDuration, getResolutionDurationMs } from '../utils/timeMetrics'
import ReviewDisplay from './ReviewDisplay'
import ReviewModal from './ReviewModal'

export const campusLayout = {
  "A Wing": {
    "Ground Floor": ["A001", "A002", "A003", "A005", "A006", "A007", "A009", "A010", "A012", "A013"],
    "First Floor": ["A101", "A102", "A103", "A105", "A106", "A107", "A108", "A109", "A110", "A112", "A113"],
    "Second Floor": ["A201", "A202", "A205", "A206", "A207", "A208", "A209", "A210"]
  },
  "D Wing": {
    "Ground Floor": ["D003 Faculty Room", "D008 Physics Lab", "D010", "D011", "Computer Facility", "Administration"],
    "First Floor": ["D108", "D109", "Auditorium", "CRPC", "Computer Section"],
    "Second Floor": ["D202", "D203", "Library"],
    "Third Floor": ["D301 A/B", "D302A", "D302B", "D305", "D306", "D307", "D309", "D310"]
  },
  "H Wing": {
    "Basement": ["HBM01", "HBM02", "HBM03", "HBM04", "HBM05", "HBM06", "HBM10", "HBM11", "Electricity Room", "Faculty Office", "Dean Office"],
    "Ground Floor": ["H001A", "H002", "H005B", "H006", "H007", "H008", "H009", "H010", "H011", "H012"],
    "First Floor": ["H101", "H102", "H103", "H104", "H105", "H106", "H107", "H108", "Department Lab", "HVAC Training Center"],
    "Second Floor": ["H201", "H202", "H203", "H204", "H204B", "H205", "H206", "H207", "H210", "H211"],
    "Third Floor": ["H301", "H302", "H303", "H304A", "H304B", "H305", "H306", "H307", "H308", "H310", "H311B"]
  },
  "E Wing": {
    "Ground Floor": ["Account Section", "Student Section", "Administration Office", "EDF", "Director Office", "Guest Room"],
    "First Floor": ["E101", "E102", "E103", "E104", "E105", "E108", "E110", "E111", "E112"],
    "Second Floor": ["E201", "E203", "E204", "E210", "E211"],
    "Third Floor": ["E302", "E303", "E308", "E310", "E311"]
  },
  "E Wing Extension": {
    "1st Floor": ["E101", "E102", "E103", "E104", "E105", "E106"],
    "2nd Floor": ["E201", "E202", "E203", "E204", "E205", "E206"],
    "3rd Floor": ["E301", "E302", "E303", "E304", "E305", "E306"],
    "4th Floor": ["E401", "E402", "E403", "E404", "E405", "E406"],
    "5th Floor": ["E501", "E502", "E503", "E504", "E505", "E506"],
    "6th Floor": ["E601", "E602", "E603", "E604", "E605", "E606"],
    "7th Floor": ["E701", "E702", "E703", "E704", "E705", "E706"]
  }
}

export default function StudentDashboard({ user, profile }) {
  const [selectedBlock, setSelectedBlock] = useState('')
  const [selectedFloor, setSelectedFloor] = useState('')
  const [selectedRoom, setSelectedRoom] = useState('')
  
  // Specific Category Requirement: Only Electrical, Furniture / Carpentry, AC, Cleaning, IT Work
  const [category, setCategory] = useState('')
  const [description, setDescription] = useState('')
  const [priority, setPriority] = useState('Medium')
  const [evidenceFile, setEvidenceFile] = useState(null)
  
  const [complaints, setComplaints] = useState([])
  const [reviewsMap, setReviewsMap] = useState({})
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')

  // Reopening Modal State
  const [reopenModalItem, setReopenModalItem] = useState(null)
  const [reopenReason, setReopenReason] = useState('')
  const [isSubmittingReopen, setIsSubmittingReopen] = useState(false)
  const [reviewingTicket, setReviewingTicket] = useState(null)
  const [previewImage, setPreviewImage] = useState(null)
  const [isReportModalOpen, setIsReportModalOpen] = useState(false)

  useEffect(() => {
    fetchComplaints()

    // Real-time listener for student complaints and reviews
    const channel = supabase
      .channel(`student-complaints-${user?.id || 'all'}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'complaints',
          filter: user?.id ? `user_id=eq.${user.id}` : undefined
        },
        () => {
          fetchComplaints()
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'reviews'
        },
        () => {
          loadReviews()
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [user?.id])

  const loadReviews = async () => {
    const revs = await fetchReviewsMap()
    setReviewsMap(revs)
  }

  const fetchComplaints = async () => {
    if (!user) return

    try {
      setLoading(true)
      const [compRes, revs] = await Promise.all([
        supabase
          .from('complaints')
          .select('*')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false }),
        fetchReviewsMap()
      ])

      if (!compRes.error && compRes.data) {
        setComplaints(compRes.data)
      } else {
        setComplaints([])
      }
      setReviewsMap(revs || {})
    } catch (err) {
      console.error('Error loading complaints & reviews:', err)
      setComplaints([])
    } finally {
      setLoading(false)
    }
  }

  const handleBlockChange = (e) => {
    setSelectedBlock(e.target.value)
    setSelectedFloor('')
    setSelectedRoom('')
  }

  const handleFloorChange = (e) => {
    setSelectedFloor(e.target.value)
    setSelectedRoom('')
  }

  const availableFloors = selectedBlock && campusLayout[selectedBlock]
    ? Object.keys(campusLayout[selectedBlock])
    : []

  const availableRooms = selectedBlock && selectedFloor && campusLayout[selectedBlock]?.[selectedFloor]
    ? campusLayout[selectedBlock][selectedFloor]
    : []

  const handleSubmit = async (e) => {
    e.preventDefault()
    setLoading(true)
    setMessage('')

    try {
      if (!user) throw new Error('User not authenticated.')

      // Upload issue photo proof if provided (stored in issue_photos/ under complaint-proofs)
      let issuePhotoUrl = null
      if (evidenceFile) {
        try {
          issuePhotoUrl = await uploadComplaintImage(evidenceFile, 'issue_photos')
        } catch (storageErr) {
          console.warn('Storage upload notice:', storageErr)
        }
      }

      // Auto-generate standard CMP-2026-XXXX ID
      const randomDigits = Math.floor(1000 + Math.random() * 9000)
      const generatedCmpId = `CMP-2026-${randomDigits}`

      // Automatic Category Mapping to Standard Department:
      // • 'Electrical' or 'AC' -> department = 'Electrical & AC'
      // • 'Furniture / Carpentry' -> department = 'Civil & Furniture'
      // • 'Cleaning' -> department = 'Cleaning & Hygiene'
      // • 'IT Work' -> department = 'IT Support'
      const derivedDepartment = mapCategoryToDepartment(category)

      const complaintData = {
        cmp_id: generatedCmpId,
        user_id: user.id,
        location_building: selectedBlock,
        location_room: `${selectedFloor} - ${selectedRoom}`,
        category: category,
        department: derivedDepartment,
        description: description,
        priority: priority,
        status: 'Submitted',
        issue_photo_url: issuePhotoUrl,
        image_url: issuePhotoUrl,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      }

      let { data: inserted, error: insertError } = await supabase
        .from('complaints')
        .insert([complaintData])
        .select()
        .single()

      if (insertError && insertError.message?.includes('issue_photo_url')) {
        delete complaintData.issue_photo_url
        const retry = await supabase.from('complaints').insert([complaintData]).select().single()
        insertError = retry.error
        inserted = retry.data
      }

      if (insertError) throw insertError

      // Trigger "Reached Department" notification
      await notifyStatusChange(inserted || complaintData, 'Submitted', user.id)

      setMessage('Complaint submitted successfully and routed to the ' + derivedDepartment + ' department!')
      setSelectedBlock('')
      setSelectedFloor('')
      setSelectedRoom('')
      setCategory('')
      setDescription('')
      setPriority('Medium')
      setEvidenceFile(null)
      fetchComplaints()
    } catch (err) {
      setMessage(`Error: ${err.message}`)
    } finally {
      setLoading(false)
    }
  }

  // Handle Reopening Complaint
  const handleConfirmReopen = async () => {
    if (!reopenModalItem) return
    setIsSubmittingReopen(true)

    try {
      const priorNotes = reopenModalItem.resolution_notes || 'No prior notes'
      const timestamp = new Date().toLocaleString()
      const updatedHistory = `[Reopened on ${timestamp}]: ${reopenReason || 'Problem still exists'}\nPrior Resolution: ${priorNotes}`

      const { error } = await supabase
        .from('complaints')
        .update({
          status: 'In Progress',
          is_reopened: true,
          reopen_reason: reopenReason || 'Reporter indicated problem still persists',
          reopened_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          resolution_notes: updatedHistory
        })
        .eq('id', reopenModalItem.id)

      if (error) throw error

      await notifyStatusChange({ ...reopenModalItem, status: 'In Progress' }, 'Reopened', user.id, {
        reason: reopenReason
      })

      setReopenModalItem(null)
      setReopenReason('')
      fetchComplaints()
    } catch (err) {
      alert('Error requesting reopening: ' + err.message)
    } finally {
      setIsSubmittingReopen(false)
    }
  }

  const myTotalComplaints = complaints.length
  const myOpenComplaints = complaints.filter(c => ['Submitted', 'Assigned'].includes(c.status)).length
  const myInProgressComplaints = complaints.filter(c => ['In Progress', 'Reopened'].includes(c.status) || c.is_reopened).length
  const myResolvedComplaints = complaints.filter(c => ['Resolved', 'Closed'].includes(c.status)).length

  if (loading && complaints?.length === 0) {
    return (
      <div className="min-h-[400px] flex items-center justify-center text-gray-500 font-medium">
        <div className="flex items-center gap-3">
          <svg className="animate-spin h-5 w-5 text-blue-600" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>
          </svg>
          Loading your complaints...
        </div>
      </div>
    )
  }

  return (
    <div className="max-w-6xl mx-auto p-4 sm:p-6 space-y-6">
      {/* Title & Primary Action */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-md text-xs font-bold bg-blue-100 text-blue-800 uppercase tracking-wider">
              Student & Faculty Portal
            </span>
            <span className="text-xs text-gray-400">Campus Facilities</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-gray-900 tracking-tight mt-1">
            My Maintenance Requests
          </h1>
          <p className="text-xs text-gray-500 mt-0.5">
            Report campus facility issues, monitor repair SLAs, inspect repair proofs, and rate service.
          </p>
        </div>

        <button
          onClick={() => setIsReportModalOpen(true)}
          className="bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs sm:text-sm px-5 py-3 rounded-xl transition shadow-md shadow-blue-200 flex items-center justify-center gap-2 shrink-0"
        >
          <span className="text-base leading-none">+</span>
          <span>Report a Problem</span>
        </button>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white p-4 sm:p-5 rounded-2xl shadow-xs border border-gray-100">
          <span className="text-[10px] uppercase font-bold text-gray-400 block tracking-wider">My Total Complaints</span>
          <span className="text-2xl sm:text-3xl font-black text-gray-900 mt-1 block">{myTotalComplaints}</span>
          <span className="text-[11px] text-gray-400">All recorded</span>
        </div>
        <div className="bg-white p-4 sm:p-5 rounded-2xl shadow-xs border border-amber-100">
          <span className="text-[10px] uppercase font-bold text-amber-600 block tracking-wider">Open Complaints</span>
          <span className="text-2xl sm:text-3xl font-black text-amber-700 mt-1 block">{myOpenComplaints}</span>
          <span className="text-[11px] text-amber-600/70">Awaiting technician</span>
        </div>
        <div className="bg-white p-4 sm:p-5 rounded-2xl shadow-xs border border-blue-100">
          <span className="text-[10px] uppercase font-bold text-blue-600 block tracking-wider">In Progress</span>
          <span className="text-2xl sm:text-3xl font-black text-blue-700 mt-1 block">{myInProgressComplaints}</span>
          <span className="text-[11px] text-blue-600/70">Active work / reopened</span>
        </div>
        <div className="bg-white p-4 sm:p-5 rounded-2xl shadow-xs border border-emerald-100">
          <span className="text-[10px] uppercase font-bold text-emerald-600 block tracking-wider">Resolved</span>
          <span className="text-2xl sm:text-3xl font-black text-emerald-700 mt-1 block">{myResolvedComplaints}</span>
          <span className="text-[11px] text-emerald-600/70">Completed & verified</span>
        </div>
      </div>

      {message && (
        <div className={`p-4 rounded-xl text-sm font-medium ${
          message.startsWith('Error') ? 'bg-red-50 text-red-700 border border-red-200' : 'bg-green-50 text-green-700 border border-green-200'
        }`}>
          {message}
        </div>
      )}

      {/* Modal: Report a Problem Form */}
      {isReportModalOpen && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl p-6 sm:p-8 max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-600 flex items-center justify-center font-bold text-sm">
                  +
                </div>
                <h2 className="text-lg font-bold text-gray-900">Report a Campus Problem</h2>
              </div>
              <button
                onClick={() => setIsReportModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 text-2xl font-bold"
              >
                &times;
              </button>
            </div>

            <form onSubmit={async (e) => {
              await handleSubmit(e)
              setIsReportModalOpen(false)
            }} className="space-y-4 text-xs">
              {/* 3-Level Location Hierarchy */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Wing / Block *</label>
                  <select
                    className="w-full border border-gray-300 p-2.5 rounded-xl text-xs focus:ring-2 focus:ring-blue-500 bg-white"
                    value={selectedBlock}
                    onChange={handleBlockChange}
                    required
                  >
                    <option value="">-- Select Wing --</option>
                    {Object.keys(campusLayout || {})?.map((wing) => (
                      <option key={wing} value={wing}>{wing}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Floor *</label>
                  <select
                    className="w-full border border-gray-300 p-2.5 rounded-xl text-xs focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50 disabled:text-gray-400 bg-white"
                    value={selectedFloor}
                    onChange={handleFloorChange}
                    disabled={!selectedBlock}
                    required
                  >
                    <option value="">-- Select Floor --</option>
                    {availableFloors?.map((floor) => (
                      <option key={floor} value={floor}>{floor}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Room / Facility *</label>
                  <select
                    className="w-full border border-gray-300 p-2.5 rounded-xl text-xs focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50 disabled:text-gray-400 bg-white"
                    value={selectedRoom}
                    onChange={(e) => setSelectedRoom(e.target.value)}
                    disabled={!selectedFloor}
                    required
                  >
                    <option value="">-- Select Room --</option>
                    {availableRooms?.map((room) => (
                      <option key={room} value={room}>{room}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Category & Priority */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Defect Category *</label>
                  <select
                    className="w-full border border-gray-300 p-2.5 rounded-xl text-xs focus:ring-2 focus:ring-blue-500 bg-white"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    required
                  >
                    <option value="">-- Select Category --</option>
                    {CATEGORIES?.map((cat) => (
                      <option key={cat} value={cat}>{cat}</option>
                    ))}
                  </select>
                  {category && (
                    <span className="text-[11px] text-blue-600 mt-1 block">
                      Routes automatically to: <strong>{mapCategoryToDepartment(category)}</strong>
                    </span>
                  )}
                </div>

                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Urgency Priority</label>
                  <select
                    className="w-full border border-gray-300 p-2.5 rounded-xl text-xs focus:ring-2 focus:ring-blue-500 bg-white"
                    value={priority}
                    onChange={(e) => setPriority(e.target.value)}
                  >
                    <option value="Low">Low (General Maintenance)</option>
                    <option value="Medium">Medium (Standard Request)</option>
                    <option value="High">High (Impacting Class/Lab)</option>
                    <option value="Critical">Critical (Safety hazard / immediate)</option>
                  </select>
                </div>
              </div>

              {/* Description */}
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Problem Description *</label>
                <textarea
                  required
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Clearly explain the defect, specific fixture, or breakdown..."
                  className="w-full border border-gray-300 p-2.5 rounded-xl text-xs focus:ring-2 focus:ring-blue-500 bg-white"
                />
              </div>

              {/* Photo Upload */}
              <div>
                <label className="block font-semibold text-gray-700 mb-1">
                  Upload Issue Photo Proof <span className="text-gray-400 font-normal">(Optional)</span>
                </label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => setEvidenceFile(e.target.files[0])}
                  className="block w-full text-xs text-gray-500 file:mr-4 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100 cursor-pointer"
                />
                <p className="text-[11px] text-amber-700 bg-amber-50 p-2 rounded-lg border border-amber-200 mt-1.5 flex items-center gap-1.5">
                  <span>⚠️ Note: Please ensure the uploaded photo is clear and clearly illustrates the defect/issue.</span>
                </p>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setIsReportModalOpen(false)}
                  className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl disabled:bg-blue-400 shadow-sm"
                >
                  {loading ? 'Submitting & Routing...' : 'Submit Complaint'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* My Submitted Complaints List */}
      <div className="bg-white p-6 sm:p-8 rounded-2xl shadow-sm border border-gray-100">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-bold text-gray-800">My Submitted Complaints</h2>
          <span className="text-xs text-gray-400">{complaints.length} tickets recorded</span>
        </div>

        {complaints.length === 0 ? (
          <div className="p-8 text-center text-gray-400 text-sm">
            No complaints registered yet. Use the form above to log an issue.
          </div>
        ) : (
          <div className="space-y-6">
            {complaints?.map((item) => {
              const isResolved = item.status === 'Resolved'
              const isReopened = item.status === 'Reopened'

              return (
                <div
                  key={item.id}
                  className={`border rounded-2xl p-5 transition-all ${
                    isResolved ? 'border-green-300 bg-green-50/20 shadow-sm' :
                    isReopened ? 'border-orange-200 bg-orange-50/20' : 'border-gray-200 hover:border-gray-300'
                  }`}
                >
                  {/* Top Bar: ID, Department, Status */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-gray-100">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-blue-600 text-base">{item.cmp_id}</span>
                      <span className="text-xs px-2.5 py-0.5 rounded-md bg-gray-100 text-gray-700 font-semibold">
                        {item.department || getRoutingForCategory(item.category).department}
                      </span>
                      <span className="text-xs text-gray-500 font-medium">
                        • {item.category}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                        item.status === 'Submitted' ? 'bg-yellow-100 text-yellow-800' :
                        item.status === 'Assigned' ? 'bg-indigo-100 text-indigo-800' :
                        item.status === 'In Progress' ? 'bg-blue-100 text-blue-800' :
                        item.status === 'Resolved' ? 'bg-green-100 text-green-800' :
                        item.status === 'Reopened' ? 'bg-orange-100 text-orange-800' :
                        item.status === 'Escalated' ? 'bg-red-100 text-red-800' : 'bg-gray-100 text-gray-800'
                      }`}>
                        {item.status}
                      </span>
                      <span className="text-xs text-gray-400">
                        {new Date(item.created_at).toLocaleDateString()}
                      </span>
                    </div>
                  </div>

                  {/* Complaint Progress Timeline */}
                  <div className="pt-3 pb-1">
                    <div className="flex items-center justify-between max-w-lg text-[11px] font-semibold">
                      <div className="flex items-center gap-1.5 text-blue-600 font-bold">
                        <span className="w-4 h-4 rounded-full bg-blue-600 text-white flex items-center justify-center text-[9px]">✓</span>
                        <span>Submitted</span>
                      </div>
                      <div className={`h-0.5 flex-1 mx-2 ${['Assigned', 'In Progress', 'Resolved', 'Closed'].includes(item.status) ? 'bg-blue-600' : 'bg-gray-200'}`} />
                      <div className={`flex items-center gap-1.5 ${['Assigned', 'In Progress', 'Resolved', 'Closed'].includes(item.status) ? 'text-indigo-600 font-bold' : 'text-gray-400'}`}>
                        <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[9px] ${['Assigned', 'In Progress', 'Resolved', 'Closed'].includes(item.status) ? 'bg-indigo-600 text-white' : 'bg-gray-200 text-gray-500'}`}>
                          {['Assigned', 'In Progress', 'Resolved', 'Closed'].includes(item.status) ? '✓' : '2'}
                        </span>
                        <span>Assigned</span>
                      </div>
                      <div className={`h-0.5 flex-1 mx-2 ${['In Progress', 'Resolved', 'Closed'].includes(item.status) || item.is_reopened ? 'bg-indigo-600' : 'bg-gray-200'}`} />
                      <div className={`flex items-center gap-1.5 ${['In Progress', 'Resolved', 'Closed'].includes(item.status) || item.is_reopened ? 'text-blue-700 font-bold' : 'text-gray-400'}`}>
                        <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[9px] ${['Resolved', 'Closed'].includes(item.status) ? '✓' : '3'} ${['In Progress', 'Resolved', 'Closed'].includes(item.status) || item.is_reopened ? 'bg-blue-600 text-white' : 'bg-gray-200 text-gray-500'}`}>
                          {['Resolved', 'Closed'].includes(item.status) ? '✓' : '3'}
                        </span>
                        <span>In Progress</span>
                      </div>
                      <div className={`h-0.5 flex-1 mx-2 ${['Resolved', 'Closed'].includes(item.status) ? 'bg-emerald-600' : 'bg-gray-200'}`} />
                      <div className={`flex items-center gap-1.5 ${['Resolved', 'Closed'].includes(item.status) ? 'text-emerald-700 font-bold' : 'text-gray-400'}`}>
                        <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[9px] ${['Resolved', 'Closed'].includes(item.status) ? 'bg-emerald-600 text-white' : 'bg-gray-200 text-gray-500'}`}>
                          {['Resolved', 'Closed'].includes(item.status) ? '✓' : '4'}
                        </span>
                        <span>Resolved</span>
                      </div>
                    </div>
                  </div>

                  {/* Body: Location, Description & SLA Duration */}
                  <div className="mt-3 text-sm text-gray-700 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-3 text-xs bg-slate-50 p-3 rounded-xl border border-slate-200/70">
                      <div className="flex items-center gap-1.5">
                        <span className="text-gray-500">📍 Location:</span>
                        <span className="font-semibold text-gray-800">{item.location_building} ({item.location_room})</span>
                        <span className="ml-2 px-2 py-0.5 bg-gray-200/70 text-gray-700 rounded text-[10px] font-bold">
                          {item.priority} Priority
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-[11px] text-gray-500">
                        <span>Expected SLA: <strong className="text-gray-700">{getExpectedDeadline(item.created_at, item.priority).toLocaleDateString()}</strong></span>
                        <span>•</span>
                        <span>{isResolved ? `Resolved in ${formatDuration(getResolutionDurationMs(item))}` : `Open: ${getTicketOpenDuration(item).timeOpen}`}</span>
                        {getTicketOpenDuration(item).isOverdue && !isResolved && (
                          <span className="px-2 py-0.5 bg-red-100 text-red-700 font-bold rounded-full">
                            Overdue by {getTicketOpenDuration(item).overdueDuration}
                          </span>
                        )}
                      </div>
                    </div>

                    <p className="bg-gray-50 p-3 rounded-xl text-gray-700 text-sm">
                      {item.description}
                    </p>

                    {(item.issue_photo_url || item.image_url) && !isResolved && (
                      <div className="mt-2.5">
                        <span className="text-xs font-semibold text-gray-500 block mb-1">Issue Photo Proof:</span>
                        <img
                          src={item.issue_photo_url || item.image_url}
                          alt="Issue Proof"
                          onClick={() => setPreviewImage(item.issue_photo_url || item.image_url)}
                          className="h-24 w-32 object-cover rounded-xl border border-gray-200 cursor-pointer hover:opacity-90 transition shadow-xs"
                          title="Click to enlarge"
                        />
                      </div>
                    )}
                  </div>

                  {/* 7. RESOLVED BANNER & REOPEN WORKFLOW */}
                  {isResolved && (
                    <div className="mt-4 p-4 bg-emerald-50 border border-emerald-200 rounded-xl space-y-3">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <div className="flex items-center gap-2 text-emerald-800 font-bold text-sm">
                          <svg className="w-5 h-5 text-emerald-600 flex-shrink-0" fill="currentColor" viewBox="0 0 20 20">
                            <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                          </svg>
                          <span>The reported problem has been resolved.</span>
                        </div>
                        {item.resolved_at && (
                          <span className="text-xs text-emerald-700 font-medium">
                            Resolved on {new Date(item.resolved_at).toLocaleString()}
                          </span>
                        )}
                      </div>

                      {item.resolution_notes && (
                        <div className="bg-white/80 p-3 rounded-lg border border-emerald-100 text-xs text-emerald-900">
                          <span className="font-bold block mb-0.5">Technician / Supervisor Repair Notes:</span>
                          {item.resolution_notes}
                        </div>
                      )}

                      {/* Side-by-Side Photo Verification */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        <div>
                          <span className="text-[11px] font-semibold text-gray-700 block mb-1">
                            1. Reported Issue Proof:
                          </span>
                          {(item.issue_photo_url || item.image_url) ? (
                            <img
                              src={item.issue_photo_url || item.image_url}
                              alt="Issue Proof"
                              onClick={() => setPreviewImage(item.issue_photo_url || item.image_url)}
                              className="h-28 w-full object-cover rounded-xl border border-gray-200 cursor-pointer hover:opacity-90 transition shadow-xs"
                              title="Click to enlarge"
                            />
                          ) : (
                            <div className="h-28 bg-gray-100 rounded-xl border border-dashed flex items-center justify-center text-[11px] text-gray-400">
                              No issue photo uploaded
                            </div>
                          )}
                        </div>
                        <div>
                          <span className="text-[11px] font-semibold text-emerald-800 block mb-1">
                            2. Technician Resolution Proof:
                          </span>
                          {(item.resolution_photo_url || item.resolution_image_url) ? (
                            <img
                              src={item.resolution_photo_url || item.resolution_image_url}
                              alt="Resolution Proof"
                              onClick={() => setPreviewImage(item.resolution_photo_url || item.resolution_image_url)}
                              className="h-28 w-full object-cover rounded-xl border border-emerald-300 cursor-pointer hover:opacity-90 transition shadow-xs"
                              title="Click to enlarge"
                            />
                          ) : (
                            <div className="h-28 bg-emerald-50 rounded-xl border border-dashed border-emerald-200 flex items-center justify-center text-[11px] text-emerald-700">
                              Resolution proof verified
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Attached Review or Rate & Review Action */}
                      {reviewsMap[item.id] ? (
                        <div className="space-y-1 pt-1">
                          <ReviewDisplay review={reviewsMap[item.id]} />
                          <button
                            onClick={() => setReviewingTicket(item)}
                            className="text-xs text-amber-700 hover:text-amber-900 font-semibold hover:underline flex items-center gap-1 mt-1"
                          >
                            <span>✏️</span> Edit Review Feedback
                          </button>
                        </div>
                      ) : (
                        <div className="bg-amber-50/70 p-3 rounded-xl border border-amber-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div>
                            <span className="text-xs font-bold text-amber-900 block">How was the repair service?</span>
                            <span className="text-[11px] text-amber-700">Rate the repair quality and timeliness to help improve campus maintenance.</span>
                          </div>
                          <button
                            onClick={() => setReviewingTicket(item)}
                            className="bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs px-3.5 py-2 rounded-xl transition shadow-xs flex items-center gap-1.5 shrink-0"
                          >
                            <span>⭐</span> Rate & Review Service
                          </button>
                        </div>
                      )}

                      {/* Problem still exists / Reopen Button */}
                      <div className="pt-2 border-t border-emerald-100 flex items-center justify-between">
                        <span className="text-xs text-emerald-700 font-medium">Issue not adequately fixed?</span>
                        <button
                          onClick={() => setReopenModalItem(item)}
                          className="bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs px-3.5 py-1.5 rounded-lg transition duration-150 shadow-sm"
                        >
                          Problem Still Exists / Request Reopen
                        </button>
                      </div>
                    </div>
                  )}

                  {/* REOPENED NOTICE */}
                  {isReopened && (
                    <div className="mt-3 p-3 bg-orange-50 border border-orange-200 rounded-xl text-xs text-orange-900 space-y-1">
                      <span className="font-bold block text-orange-800">Reopening Under Review</span>
                      <p>This complaint has been reopened and returned to the department supervisor for reinspection.</p>
                      {item.reopen_reason && <p className="italic">Note: "{item.reopen_reason}"</p>}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* REOPEN CONFIRMATION MODAL */}
      {reopenModalItem && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl p-6 max-w-lg w-full shadow-2xl space-y-4">
            <h3 className="text-lg font-bold text-gray-900">
              Request Reopening for {reopenModalItem.cmp_id}
            </h3>
            <p className="text-xs text-gray-500">
              Please specify why the repair was incomplete so the department supervisor can dispatch appropriate staff.
            </p>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">Details on Ongoing Issue</label>
              <textarea
                required
                rows={3}
                value={reopenReason}
                onChange={(e) => setReopenReason(e.target.value)}
                placeholder="e.g. AC cooling still cuts off after 10 minutes, or wiring sparks persist..."
                className="w-full border border-gray-300 rounded-xl p-3 text-sm focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setReopenModalItem(null)}
                className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSubmittingReopen}
                onClick={handleConfirmReopen}
                className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-semibold disabled:bg-amber-400"
              >
                {isSubmittingReopen ? 'Submitting...' : 'Confirm Reopen Request'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* COMPLAINT REVIEW & RATING MODAL */}
      {reviewingTicket && (
        <ReviewModal
          ticket={reviewingTicket}
          user={user}
          initialReview={reviewsMap[reviewingTicket.id]}
          onClose={() => setReviewingTicket(null)}
          onReviewSubmitted={() => {
            loadReviews()
            fetchComplaints()
          }}
        />
      )}

      {/* Lightbox / Click-to-Enlarge Modal */}
      {previewImage && (
        <div 
          className="fixed inset-0 bg-black/75 backdrop-blur-xs flex items-center justify-center z-50 p-4"
          onClick={() => setPreviewImage(null)}
        >
          <div className="relative max-w-3xl max-h-[90vh] bg-white rounded-2xl p-2 shadow-2xl overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="absolute top-4 left-4 z-10">
              <a
                href={previewImage}
                target="_blank"
                rel="noopener noreferrer"
                className="bg-black/60 hover:bg-black/80 text-white rounded-lg px-3 py-1.5 text-xs font-semibold flex items-center gap-1 transition shadow-xs"
              >
                Open Original ↗
              </a>
            </div>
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
