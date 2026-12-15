import React from 'react'

export function StarRating({ rating = 5, max = 5, size = 'w-4 h-4' }) {
  const numRating = Number(rating) || 0

  return (
    <div className="flex items-center gap-1">
      <div className="flex items-center text-amber-400">
        {Array.from({ length: max }, (_, i) => i + 1).map((star) => (
          <svg
            key={star}
            className={`${size} ${star <= numRating ? 'text-amber-400 fill-amber-400' : 'text-gray-200 fill-gray-200'}`}
            viewBox="0 0 20 20"
            fill="currentColor"
          >
            <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
          </svg>
        ))}
      </div>
      <span className="text-xs font-bold text-amber-900 ml-0.5">
        {numRating}/5
      </span>
    </div>
  )
}

export default function ReviewDisplay({ review, showHeader = true }) {
  if (!review) return null

  return (
    <div className="bg-amber-50/70 border border-amber-200/80 rounded-xl p-3 text-xs space-y-1.5 mt-2">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          {showHeader && (
            <span className="text-[11px] font-bold uppercase tracking-wider text-amber-900">
              Student / Faculty Review:
            </span>
          )}
          <StarRating rating={review.rating} />
        </div>
        {review.created_at && (
          <span className="text-[10px] text-amber-700/80 font-medium">
            {new Date(review.created_at).toLocaleDateString()}
          </span>
        )}
      </div>

      {review.feedback ? (
        <p className="text-gray-800 italic bg-white/70 p-2 rounded-lg border border-amber-100/60 leading-relaxed">
          "{review.feedback}"
        </p>
      ) : (
        <p className="text-gray-400 italic text-[11px]">
          No written comments provided.
        </p>
      )}
    </div>
  )
}
