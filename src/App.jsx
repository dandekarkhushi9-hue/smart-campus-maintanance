import { useState, useEffect, useRef } from 'react'
import { supabase } from './lib/supabase'
import Auth from './components/Auth'
import StudentDashboard from './components/StudentDashboard'
import SupervisorDashboard from './components/SupervisorDashboard'
import TechnicianDashboard from './components/TechnicianDashboard'
import AdminDashboard from './components/AdminDashboard'
import PendingApproval from './components/PendingApproval'
import NotificationBell from './components/NotificationBell'
import GenericDashboard from './components/GenericDashboard'

import ErrorBoundary from './components/ErrorBoundary'

const PROFILE_TIMEOUT_MS = 4000

export default function App() {
  const [session, setSession] = useState(null)
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [profileError, setProfileError] = useState(null)
  const activeUserIdRef = useRef(null)

  useEffect(() => {
    // 1. Initial Session Check
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session)
      if (session?.user) {
        activeUserIdRef.current = session.user.id
        fetchProfileWithTimeout(session.user.id, session.user.user_metadata)
      } else {
        setLoading(false)
      }
    })

    // 2. Auth State Change Listener (Instant Handshake without page reloads)
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, newSession) => {
      setSession(newSession)
      if (newSession?.user) {
        if (activeUserIdRef.current !== newSession.user.id || !profile) {
          activeUserIdRef.current = newSession.user.id
          fetchProfileWithTimeout(newSession.user.id, newSession.user.user_metadata)
        }
      } else {
        activeUserIdRef.current = null
        setProfile(null)
        setProfileError(null)
        setLoading(false)
      }
    })

    return () => subscription.unsubscribe()
  }, [])

  // 3. Real-time Profile Sync (e.g. Admin approves staff account)
  useEffect(() => {
    if (!session?.user?.id) return

    const channel = supabase
      .channel(`profile-live-sync-${session.user.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'profiles',
          filter: `id=eq.${session.user.id}`
        },
        (payload) => {
          if (payload.new) {
            setProfile(payload.new)
            setProfileError(null)
            setLoading(false)
          } else {
            fetchProfileWithTimeout(session.user.id, session.user.user_metadata)
          }
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [session?.user?.id])

  /**
   * Resilient Profile Fetch with a 4-Second Timeout Guard and Fallback Handling
   */
  const fetchProfileWithTimeout = async (userId, userMetadata = null) => {
    setLoading(true)
    setProfileError(null)

    try {
      let timerId
      const timeoutPromise = new Promise((_, reject) => {
        timerId = setTimeout(() => {
          reject(new Error('Profile fetch timeout (exceeded 4s)'))
        }, PROFILE_TIMEOUT_MS)
      })

      const fetchPromise = supabase
        .from('profiles')
        .select('id, role, full_name, department, position, is_approved')
        .eq('id', userId)
        .single()

      const result = await Promise.race([fetchPromise, timeoutPromise])
      clearTimeout(timerId)

      const { data, error } = result

      if (error) {
        console.warn('Profile fetch warning:', error.message)
        handleFallbackProfile(userId, userMetadata, error.message)
        return
      }

      if (data) {
        setProfile(data)
        setProfileError(null)
      } else {
        handleFallbackProfile(userId, userMetadata, 'Profile record returned null')
      }
    } catch (err) {
      console.warn('Profile fetch failed or timed out:', err.message)
      handleFallbackProfile(userId, userMetadata, err.message)
    } finally {
      setLoading(false)
    }
  }

  /**
   * Graceful Fallback Strategy: Resolves role from metadata or default
   */
  const handleFallbackProfile = (userId, userMetadata, reason) => {
    const metaRole = userMetadata?.role
    const metaName = userMetadata?.full_name || session?.user?.email || 'Campus Member'
    const metaDept = userMetadata?.department || null
    const metaPosition = userMetadata?.position || null

    if (metaRole) {
      const isApproved = userMetadata?.is_approved ?? (metaRole === 'Student' || metaRole === 'Faculty')
      const fallback = {
        id: userId,
        role: metaRole,
        full_name: metaName,
        department: metaDept,
        position: metaPosition,
        is_approved: isApproved
      }
      setProfile(fallback)
      setProfileError(null)

      supabase.from('profiles').upsert([fallback]).then()
      return
    }

    const defaultStudent = {
      id: userId,
      role: 'Student',
      full_name: metaName,
      department: null,
      position: null,
      is_approved: true
    }
    setProfile(defaultStudent)
    setProfileError(null)
  }

  // 1. Initial Loading Spinner
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-gray-500 font-medium p-4">
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100 max-w-sm w-full text-center space-y-3">
          <svg className="animate-spin h-6 w-6 text-blue-600 mx-auto" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>
          </svg>
          <h3 className="font-bold text-gray-900 text-sm">Verifying Campus Credentials</h3>
          <p className="text-xs text-gray-400">Loading role permissions and department routing...</p>
          {session?.user && (
            <div className="pt-2 flex justify-center gap-2">
              <button
                onClick={() => handleFallbackProfile(session?.user?.id, session?.user?.user_metadata, 'User requested skip')}
                className="text-xs font-semibold text-blue-600 hover:text-blue-800 bg-blue-50 px-3 py-1.5 rounded-lg transition"
              >
                Continue to Dashboard
              </button>
              <button
                onClick={() => supabase.auth.signOut()}
                className="text-xs font-semibold text-gray-600 hover:text-gray-800 bg-gray-100 px-3 py-1.5 rounded-lg transition"
              >
                Logout
              </button>
            </div>
          )}
        </div>
      </div>
    )
  }

  // 2. Unauthenticated User Flow
  if (!session) {
    return (
      <Auth
        onAuthSuccess={(user, meta) => {
          activeUserIdRef.current = user.id
          fetchProfileWithTimeout(user.id, meta || user.user_metadata)
        }}
      />
    )
  }

  // 3. Fallback Actionable Error View if profile completely failed
  if (!profile && profileError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
        <div className="bg-white p-6 rounded-2xl shadow-xl border border-gray-100 max-w-md w-full text-center space-y-4">
          <div className="w-12 h-12 bg-amber-50 text-amber-600 rounded-full flex items-center justify-center mx-auto border border-amber-200">
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
          </div>
          <h3 className="font-bold text-gray-900 text-lg">Profile Verification Notice</h3>
          <p className="text-xs text-gray-600 leading-relaxed">
            We could not complete database role verification within 4 seconds. You can continue as a Student or sign out.
          </p>
          <div className="space-y-2 pt-2">
            <button
              onClick={() => {
                setProfile({
                  id: session.user.id,
                  role: 'Student',
                  full_name: session.user.email,
                  is_approved: true
                })
                setProfileError(null)
              }}
              className="w-full bg-blue-600 hover:bg-blue-700 text-white font-semibold py-2.5 px-4 rounded-xl text-xs transition"
            >
              Continue to Student Dashboard
            </button>
            <button
              onClick={() => fetchProfileWithTimeout(session.user.id, session.user.user_metadata)}
              className="w-full bg-slate-100 hover:bg-slate-200 text-gray-700 font-semibold py-2 px-4 rounded-xl text-xs transition"
            >
              Retry Verification
            </button>
            <button
              onClick={() => supabase.auth.signOut()}
              className="w-full bg-white hover:bg-slate-50 text-gray-500 font-medium py-2 px-4 rounded-xl border border-gray-200 text-xs transition"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    )
  }

  // 4. Missing profile safety check
  if (!profile) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-gray-500 font-medium p-4">
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100 max-w-sm w-full text-center space-y-3">
          <svg className="animate-spin h-6 w-6 text-blue-600 mx-auto" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>
          </svg>
          <h3 className="font-bold text-gray-900 text-sm">Preparing Your Dashboard</h3>
          <p className="text-xs text-gray-400">Finalizing workspace permissions...</p>
        </div>
      </div>
    )
  }

  const role = profile?.role || 'Student'
  const isApproved = profile?.is_approved ?? (role === 'Student' || role === 'Faculty')
  const isAdminUser = role === 'Admin' || (session?.user?.email?.toLowerCase()?.startsWith('admin'))
  const department = profile?.department
  const position = profile?.position

  // =========================================================================
  // ROLE-BASED ROUTE RESOLUTION
  // =========================================================================

  // 1. SPECIAL ROUTING RULE FOR ADMIN:
  // Admin users (role === 'Admin' or email starts with 'admin') bypass ALL waiting screens and department checks
  if (isAdminUser) {
    const adminProfile = {
      ...profile,
      role: 'Admin',
      department: profile?.department || 'Central Maintenance',
      is_approved: true
    }
    return (
      <DashboardLayout session={session} profile={adminProfile}>
        <AdminDashboard user={session.user} profile={adminProfile} />
      </DashboardLayout>
    )
  }

  // 2. APPROVAL GATEWAY:
  // If user is not an Admin and is_approved is false, display the "Account Awaiting Approval" screen
  if (!isApproved) {
    return (
      <PendingApproval
        user={session.user}
        profile={profile}
        title="Account Awaiting Approval"
        message={`Your ${role} account is currently awaiting Admin approval.`}
        onRefresh={() => fetchProfileWithTimeout(session.user.id, session.user.user_metadata)}
      />
    )
  }

  // 3. Role: Student or Faculty (Route directly without department/position checks)
  if (role === 'Student' || role === 'Faculty') {
    return (
      <DashboardLayout session={session} profile={profile}>
        <StudentDashboard user={session.user} profile={profile} />
      </DashboardLayout>
    )
  }

  // 4. Role: Technician or Cleaner
  if (role === 'Technician' || role === 'Cleaner') {
    const techDept = department || (role === 'Cleaner' ? 'Cleaning & Hygiene' : null)
    if (!techDept) {
      return (
        <PendingApproval
          user={session.user}
          profile={profile}
          title="Account Awaiting Approval / Assignment"
          message="Your account is approved, but your department assignment is currently missing or pending."
          onRefresh={() => fetchProfileWithTimeout(session.user.id, session.user.user_metadata)}
        />
      )
    }

    return (
      <DashboardLayout session={session} profile={profile}>
        <TechnicianDashboard
          user={session.user}
          department={techDept}
          position={position || (role === 'Cleaner' ? 'Cleaning Staff' : 'Technician')}
          profile={profile}
        />
      </DashboardLayout>
    )
  }

  // 5. Role: Supervisor
  if (role === 'Supervisor') {
    if (!department) {
      return (
        <PendingApproval
          user={session.user}
          profile={profile}
          title="Account Awaiting Approval / Assignment"
          message="Your Supervisor account is approved, but your assigned department is currently missing or pending."
          onRefresh={() => fetchProfileWithTimeout(session.user.id, session.user.user_metadata)}
        />
      )
    }

    return (
      <DashboardLayout session={session} profile={profile}>
        <SupervisorDashboard
          user={session.user}
          department={department}
          profile={profile}
        />
      </DashboardLayout>
    )
  }

  // 5. Explicit Unknown Role fallback (Never silently default to Student without indication)
  return (
    <DashboardLayout session={session} profile={profile}>
      <GenericDashboard role={role || 'Unknown'} user={session.user} />
    </DashboardLayout>
  )
}

/**
 * Common Navigation and Dashboard Layout
 */
function DashboardLayout({ session, profile, children }) {
  const role = profile?.role || 'User'
  const department = profile?.department
  const fullName = profile?.full_name || session?.user?.email

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Navigation Bar */}
      <nav className="bg-white border-b border-gray-200/80 sticky top-0 z-40 px-4 sm:px-8 py-3.5 flex justify-between items-center shadow-xs">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center font-extrabold shadow-sm shadow-blue-200">
            SC
          </div>
          <div>
            <h1 className="text-base font-extrabold text-gray-900 leading-tight">
              Smart Campus Maintenance
            </h1>
            <p className="text-[11px] text-gray-400 font-medium hidden sm:block">
              Intelligent Automated Facility Management
            </p>
          </div>
        </div>

        {/* User Info & Actions */}
        <div className="flex items-center gap-3">
          <div className="hidden sm:flex flex-col text-right">
            <span className="text-xs font-bold text-gray-900 leading-none">
              {fullName}
            </span>
            <span className="text-[11px] text-gray-500 mt-0.5">
              {role} {department ? `• ${department}` : ''}
            </span>
          </div>

          <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
            role === 'Admin' ? 'bg-purple-100 text-purple-800' :
            role === 'Supervisor' ? 'bg-indigo-100 text-indigo-800' :
            role === 'Technician' ? 'bg-emerald-100 text-emerald-800' :
            'bg-blue-100 text-blue-800'
          }`}>
            {role}
          </span>

          {session?.user && <NotificationBell user={session.user} />}

          <button
            onClick={() => supabase.auth.signOut()}
            className="text-xs font-semibold bg-gray-100 hover:bg-gray-200 text-gray-700 px-3.5 py-2 rounded-xl transition duration-150"
          >
            Sign Out
          </button>
        </div>
      </nav>

      <main className="max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8 flex-1">
        <ErrorBoundary>
          {children}
        </ErrorBoundary>
      </main>
    </div>
  )
}
