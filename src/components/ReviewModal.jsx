import React, { useState } from 'react'
import { submitComplaintReview } from '../utils/reviews'

export default function ReviewModal({ ticket, user, initialReview, onClose, onReviewSubmitted }) {
  const [rating, setRating] = useState(initialReview?.rating || 5)
  const [hoverRating, setHoverRating] = useState(0)
  const [feedback, setFeedback] = useState(initialReview?.feedback || '')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  if (!ticket || !user) return null

  const handleSubmit = async (e) => {
    e.preventDefault()
    setSubmitting(true)
    setError('')

    try {
      await submitComplaintReview({
        complaintId: ticket.id,
        userId: user.id,
        rating: rating,
        feedback: feedback
      })

      if (onReviewSubmitted) {
        onReviewSubmitted()
      }
      onClose()
    } catch (err) {
      setError(err.message || 'Failed to submit review.')
    } finally {
      setSubmitting(false)
    }
  }

  const ratingDescriptions = {
    1: 'Poor - Issue persists or poor quality',
    2: 'Fair - Partially fixed or delayed',
    3: 'Good - Satisfactory repair',
    4: 'Very Good - Quick and neat work',
    5: 'Excellent - Outstanding speed and quality'
  }

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-2xl space-y-4">
        <div className="flex justify-between items-center pb-2 border-b border-gray-100">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-amber-600">
              Service Rating & Feedback
            </span>
            <h3 className="text-lg font-bold text-gray-900">
              Rate Service for {ticket.cmp_id}
            </h3>
          </div>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600 text-2xl font-bold"
          >
            &times;
          </button>
        </div>

        {/* Ticket Context */}
        <div className="bg-slate-50 p-3 rounded-xl border border-slate-200/80 text-xs space-y-1">
          <div className="flex justify-between font-semibold">
            <span className="text-blue-600">{ticket.department}</span>
            <span className="text-gray-700">{ticket.category}</span>
          </div>
          <p className="text-gray-500 line-clamp-1">
            {ticket.description}
          </p>
        </div>

        {error && (
          <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-xl text-xs font-medium">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          {/* Interactive Star Picker */}
          <div>
            <label className="block font-semibold text-gray-800 mb-2">
              Select Your Rating <span className="text-red-500">*</span>
            </label>
            <div className="flex items-center justify-center gap-2 py-3 bg-amber-50/50 rounded-xl border border-amber-100">
              {[1, 2, 3, 4, 5].map((star) => {
                const isFilled = (hoverRating || rating) >= star
                return (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setRating(star)}
                    onMouseEnter={() => setHoverRating(star)}
                    onMouseLeave={() => setHoverRating(0)}
                    className="p-1 focus:outline-none transition-transform hover:scale-125"
                  >
                    <svg
                      className={`w-8 h-8 transition-colors ${
                        isFilled ? 'text-amber-400 fill-amber-400 drop-shadow-xs' : 'text-gray-300 fill-gray-200'
                      }`}
                      viewBox="0 0 20 20"
                      fill="currentColor"
                    >
                      <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                    </svg>
                  </button>
                )
              })}
            </div>
            <div className="text-center mt-1.5 font-semibold text-amber-800 text-xs">
              {ratingDescriptions[hoverRating || rating]}
            </div>
          </div>

          {/* Optional Feedback Textarea */}
          <div>
            <label className="block font-semibold text-gray-800 mb-1">
              Feedback Comments <span className="text-gray-400 font-normal">(Optional)</span>
            </label>
            <textarea
              rows={3}
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              placeholder="Share your feedback on the repair quality / timeliness..."
              className="w-full border border-gray-300 rounded-xl p-3 text-xs focus:ring-2 focus:ring-amber-500 focus:outline-none bg-white text-gray-900"
            />
          </div>

          <div className="flex justify-end gap-3 pt-3 border-t border-gray-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl font-medium transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-xl font-bold disabled:bg-amber-300 shadow-xs transition flex items-center gap-1.5"
            >
              {submitting ? 'Submitting Review...' : (initialReview ? 'Update Rating & Feedback' : 'Submit Rating & Feedback')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
