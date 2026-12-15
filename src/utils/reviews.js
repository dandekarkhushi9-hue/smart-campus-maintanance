import { supabase } from '../lib/supabase'

/**
 * Fetches all reviews and maps them by complaint_id for fast lookup in ticket lists
 * @returns {Promise<Record<string, any>>} Map of complaintId -> review
 */
export async function fetchReviewsMap() {
  try {
    const { data, error } = await supabase
      .from('reviews')
      .select('*')

    if (error) {
      console.warn('Reviews map fetch notice:', error.message)
      return {}
    }

    const map = {}
    data?.forEach(r => {
      if (r.complaint_id) {
        map[r.complaint_id] = r
      }
    })
    return map
  } catch (err) {
    console.warn('Reviews map exception:', err)
    return {}
  }
}

/**
 * Fetches all reviews with joined student and complaint info for analytics
 * @returns {Promise<Array<any>>}
 */
export async function fetchAllReviewsWithDetails() {
  try {
    // Attempt query with relationships
    const { data, error } = await supabase
      .from('reviews')
      .select('*, profiles:user_id(full_name), complaints:complaint_id(cmp_id, department, category, location_building, location_room, description, status)')
      .order('created_at', { ascending: false })

    if (!error && data) {
      return data
    }

    // Fallback if relations differ
    const { data: rawReviews, error: rawErr } = await supabase
      .from('reviews')
      .select('*')
      .order('created_at', { ascending: false })

    if (rawErr) {
      console.warn('Raw reviews fetch notice:', rawErr.message)
      return []
    }

    return rawReviews || []
  } catch (err) {
    console.warn('fetchAllReviewsWithDetails exception:', err)
    return []
  }
}

/**
 * Submits a rating and feedback review for a resolved complaint
 * @param {Object} params
 * @param {string} params.complaintId
 * @param {string} params.userId
 * @param {number} params.rating
 * @param {string} [params.feedback]
 * @returns {Promise<Object>} The inserted review record
 */
export async function submitComplaintReview({ complaintId, userId, rating, feedback = '' }) {
  if (!complaintId) throw new Error('Missing complaint ID.')
  if (!userId) throw new Error('Missing user ID.')
  if (!rating || rating < 1 || rating > 5) {
    throw new Error('Please select a star rating between 1 and 5.')
  }

  const reviewPayload = {
    complaint_id: complaintId,
    user_id: userId,
    rating: Number(rating),
    feedback: feedback?.trim() || null,
    updated_at: new Date().toISOString()
  }

  // Use upsert on complaint_id
  const { data, error } = await supabase
    .from('reviews')
    .upsert([
      {
        ...reviewPayload,
        created_at: new Date().toISOString()
      }
    ], { onConflict: 'complaint_id' })
    .select()
    .single()

  if (error) {
    console.error('Error submitting review:', error)
    throw new Error(error.message || 'Failed to submit review.')
  }

  return data
}

/**
 * Computes average rating and count statistics per department
 * @param {Array} reviews
 * @param {Array} complaints
 */
export function calculateDepartmentRatingStats(reviews = [], complaints = []) {
  const safeReviews = Array.isArray(reviews) ? reviews : []
  const safeComplaints = Array.isArray(complaints) ? complaints : []

  const complaintDeptMap = {}
  safeComplaints.forEach(c => {
    if (c?.id && c?.department) {
      complaintDeptMap[c.id] = c.department
    }
  })

  const deptStats = {
    'Electrical & AC': { totalRating: 0, count: 0 },
    'Civil & Furniture': { totalRating: 0, count: 0 },
    'Cleaning & Hygiene': { totalRating: 0, count: 0 },
    'IT Support': { totalRating: 0, count: 0 }
  }

  let campusTotalRating = 0
  let campusCount = 0

  safeReviews.forEach(r => {
    if (r?.rating == null) return
    const numRating = Number(r.rating)
    if (isNaN(numRating) || numRating < 1 || numRating > 5) return

    const dept = r?.complaints?.department || complaintDeptMap[r?.complaint_id]
    if (dept && deptStats[dept]) {
      deptStats[dept].totalRating += numRating
      deptStats[dept].count += 1
    }
    campusTotalRating += numRating
    campusCount += 1
  })

  const results = {
    overallAverage: campusCount > 0 ? (campusTotalRating / campusCount).toFixed(1) : 'No reviews yet',
    overallAverageRaw: campusCount > 0 ? Number((campusTotalRating / campusCount).toFixed(1)) : null,
    formattedAverage: campusCount > 0 ? `${(campusTotalRating / campusCount).toFixed(1)} / 5 — based on ${campusCount} ${campusCount === 1 ? 'review' : 'reviews'}` : 'No reviews yet',
    totalReviews: campusCount,
    departments: {}
  }

  Object.keys(deptStats).forEach(dept => {
    const s = deptStats[dept]
    results.departments[dept] = {
      average: s.count > 0 ? (s.totalRating / s.count).toFixed(1) : '—',
      count: s.count,
      formatted: s.count > 0 ? `${(s.totalRating / s.count).toFixed(1)} / 5 (${s.count})` : 'No reviews yet'
    }
  })

  return results
}

/**
 * Detailed Review Analytics including response rate, rating distribution, and low-rating feed
 * @param {Array} reviews
 * @param {Array} complaints
 */
export function calculateReviewAnalytics(reviews = [], complaints = []) {
  const safeReviews = Array.isArray(reviews) ? reviews : []
  const safeComplaints = Array.isArray(complaints) ? complaints : []

  const resolvedEligible = safeComplaints.filter(c => ['Resolved', 'Closed'].includes(c?.status))
  const resolvedCount = resolvedEligible.length

  const initialDistribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
  const ratingCounts = { ...initialDistribution }
  let totalRatingSum = 0
  let validReviewCount = 0

  safeReviews.forEach(r => {
    if (r?.rating == null) return
    const numRating = Number(r.rating)
    if (isNaN(numRating) || numRating < 1 || numRating > 5) return
    const rate = Math.round(numRating)
    if (rate >= 1 && rate <= 5) {
      ratingCounts[rate] = (ratingCounts[rate] || 0) + 1
      totalRatingSum += numRating
      validReviewCount += 1
    }
  })

  const totalReviews = validReviewCount
  const avgRating = totalReviews > 0 ? (totalRatingSum / totalReviews).toFixed(1) : null
  const formattedAverage = avgRating ? `${avgRating} / 5 — based on ${totalReviews} ${totalReviews === 1 ? 'review' : 'reviews'}` : 'No reviews yet'
  
  const responseRate = resolvedCount > 0 ? Math.min(100, Math.round((totalReviews / resolvedCount) * 100)) : 0

  const lowRatingReviews = safeReviews.filter(r => r?.rating != null && !isNaN(Number(r.rating)) && Number(r.rating) <= 2)

  return {
    totalReviews,
    resolvedEligibleCount: resolvedCount,
    averageRating: avgRating,
    formattedAverage,
    responseRate,
    distribution: ratingCounts,
    ratingDistribution: ratingCounts,
    ratingCounts,
    lowRatingReviews
  }
}
