import { useState } from 'react'
import { supabase } from '../lib/supabase'

export default function PendingApproval({ user, profile, title, message, onRefresh }) {
  const [checking, setChecking] = useState(false)

  const handleRefresh = async () => {
    setChecking(true)
    if (onRefresh) {
      await onRefresh()
    }
    setChecking(false)
  }

  const role = profile?.role || 'Staff'
  const displayTitle = title || 'Account Awaiting Approval / Assignment'
  const displayMessage = message || `Your ${role} account is currently awaiting Admin approval.`

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center p-4">
      <div className="max-w-md w-full bg-white rounded-2xl shadow-xl border border-slate-100 p-8 text-center">
        {/* Animated Icon */}
        <div className="w-16 h-16 bg-amber-50 border border-amber-200 text-amber-600 rounded-full flex items-center justify-center mx-auto mb-5 shadow-sm">
          <svg className="w-8 h-8 animate-pulse" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        </div>

        <h2 className="text-2xl font-bold text-gray-900 mb-2">{displayTitle}</h2>
        
        {/* Exact Actionable Screen Notification Message */}
        <div className="bg-amber-50 border border-amber-200 text-amber-900 text-sm font-semibold p-3.5 rounded-xl mb-6 leading-relaxed">
          {displayMessage}
        </div>

        {/* Profile Details Card */}
        <div className="bg-slate-50 rounded-xl p-4 text-left border border-slate-100 mb-6 space-y-2 text-sm">
          <div className="flex justify-between py-1 border-b border-slate-200/60">
            <span className="text-gray-500">Applicant:</span>
            <span className="font-medium text-gray-900">{profile?.full_name || 'Staff Member'}</span>
          </div>
          <div className="flex justify-between py-1 border-b border-slate-200/60">
            <span className="text-gray-500">Email:</span>
            <span className="font-medium text-gray-900">{user?.email}</span>
          </div>
          <div className="flex justify-between py-1 border-b border-slate-200/60">
            <span className="text-gray-500">Requested Role:</span>
            <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-amber-100 text-amber-800">
              {role}
            </span>
          </div>
          <div className="flex justify-between py-1 border-b border-slate-200/60">
            <span className="text-gray-500">Department:</span>
            <span className={`font-medium ${profile?.department ? 'text-gray-900' : 'text-amber-600 italic'}`}>
              {profile?.department || 'Pending assignment'}
            </span>
          </div>
          {profile?.position && (
            <div className="flex justify-between py-1">
              <span className="text-gray-500">Designated Position:</span>
              <span className="font-medium text-gray-900">{profile.position}</span>
            </div>
          )}
        </div>

        <div className="space-y-3">
          <button
            onClick={handleRefresh}
            disabled={checking}
            className="w-full bg-blue-600 hover:bg-blue-700 text-white font-medium py-2.5 px-4 rounded-xl transition duration-150 disabled:bg-blue-300 flex items-center justify-center gap-2 text-sm"
          >
            {checking ? (
              <>
                <svg className="animate-spin h-4 w-4 text-white" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>
                </svg>
                Checking Status...
              </>
            ) : (
              'Check Status'
            )}
          </button>

          <button
            onClick={() => supabase.auth.signOut()}
            className="w-full bg-white hover:bg-slate-100 text-gray-700 font-medium py-2 px-4 rounded-xl border border-gray-200 transition duration-150 text-sm"
          >
            Sign Out
          </button>
        </div>

        <p className="text-xs text-gray-400 mt-6">
          Access will be activated immediately once an Admin approves your account and department in the Admin Central Directory.
        </p>
      </div>
    </div>
  )
}
