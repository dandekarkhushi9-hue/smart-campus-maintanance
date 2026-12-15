import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { DEPARTMENTS, DEPARTMENT_POSITIONS } from '../utils/departmentMatrix'

export default function Auth({ onAuthSuccess }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fullName, setFullName] = useState('')
  const [role, setRole] = useState('Student')
  const [department, setDepartment] = useState('Electrical & AC')
  const [position, setPosition] = useState('')
  const [isSignUp, setIsSignUp] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [message, setMessage] = useState(null)

  // Update positions dynamically when department or role changes
  useEffect(() => {
    if (role === 'Technician') {
      const positions = DEPARTMENT_POSITIONS[department]?.technicianPositions || []
      setPosition(positions[0] || '')
    } else if (role === 'Cleaner') {
      setDepartment('Cleaning & Hygiene')
      setPosition('Cleaning Staff')
    } else if (role === 'Supervisor') {
      const positions = DEPARTMENT_POSITIONS[department]?.supervisorPositions || []
      setPosition(positions[0] || '')
    } else {
      setPosition('')
    }
  }, [role, department])

  const handleRoleChange = (newRole) => {
    setRole(newRole)
    if (newRole === 'Student' || newRole === 'Faculty') {
      setDepartment('')
      setPosition('')
    } else if (newRole === 'Cleaner') {
      setDepartment('Cleaning & Hygiene')
      setPosition('Cleaning Staff')
    } else {
      setDepartment('Electrical & AC')
    }
  }

  const handleAuth = async (e) => {
    e.preventDefault()
    setLoading(true)
    setError(null)
    setMessage(null)

    try {
      if (isSignUp) {
        // Enforce Cleaner default registration department
        let finalDepartment = department
        let finalPosition = position
        if (role === 'Cleaner') {
          finalDepartment = 'Cleaning & Hygiene'
          finalPosition = position || 'Cleaning Staff'
        }

        // Validation: Technicians, Cleaners, and Supervisors must have department & position
        const isStaff = role === 'Technician' || role === 'Cleaner' || role === 'Supervisor' || role === 'Admin'
        if (isStaff && role !== 'Admin') {
          if (!finalDepartment || (!finalPosition && role !== 'Cleaner')) {
            throw new Error(`Please select both a Department and a Position for ${role} registration.`)
          }
        }

        // Rule: is_approved = true ONLY for Students and Faculty
        // Technicians, Cleaners, and Supervisors default to is_approved = false
        const isApproved = role === 'Student' || role === 'Faculty'

        const profileMetadata = {
          full_name: fullName,
          role: role,
          department: isStaff ? finalDepartment : null,
          position: isStaff ? finalPosition : null,
          is_approved: isApproved
        }

        // 1. Sign up with user_metadata in auth options
        const { data: authData, error: authError } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: profileMetadata
          }
        })
        if (authError) throw authError

        if (authData.user) {
          const profileData = {
            id: authData.user.id,
            ...profileMetadata,
            created_at: new Date().toISOString()
          }

          // 2. Insert into profiles table
          try {
            const { error: profileError } = await supabase
              .from('profiles')
              .upsert([profileData])

            if (profileError) {
              console.warn('Profile creation warning:', profileError.message)
            }
          } catch (upsertErr) {
            console.warn('Profile upsert notice:', upsertErr)
          }

          // 3. Immediately trigger handshake if session is active
          if (authData.session && onAuthSuccess) {
            onAuthSuccess(authData.user, profileData)
          }

          if (isApproved) {
            setMessage('Registration successful! You may now sign in to your maintenance portal.')
          } else {
            setMessage('Account registration submitted! Note: Staff accounts (Technician/Cleaner/Supervisor/Admin) require administrator approval before dashboard access is activated. You can sign in once an Admin approves your account.')
          }
          setIsSignUp(false)
        }
      } else {
        // Sign In Flow
        const { data: signInData, error: signInError } = await supabase.auth.signInWithPassword({
          email,
          password,
        })
        if (signInError) throw signInError

        // Immediate Handshake: trigger profile refetch using auth user id
        if (signInData.user && onAuthSuccess) {
          onAuthSuccess(signInData.user, signInData.user.user_metadata)
        }
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const isStaffRole = role === 'Technician' || role === 'Cleaner' || role === 'Supervisor'

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-md w-full space-y-8 bg-white p-8 rounded-2xl shadow-xl border border-slate-100">
        <div className="text-center">
          <div className="w-12 h-12 bg-blue-600 text-white rounded-xl flex items-center justify-center mx-auto mb-3 shadow-md shadow-blue-200">
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
            </svg>
          </div>
          <h2 className="text-2xl font-extrabold text-gray-900 tracking-tight">
            {isSignUp ? 'Create Campus Account' : 'Sign In to Campus Maintenance'}
          </h2>
          <p className="mt-1 text-xs text-gray-500">
            {isSignUp ? 'Select your role and department to get started' : 'Enter your credentials to access your dashboard'}
          </p>
        </div>

        <form className="mt-6 space-y-4" onSubmit={handleAuth}>
          {isSignUp && (
            <>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="appearance-none rounded-xl block w-full px-3.5 py-2.5 border border-gray-300 placeholder-gray-400 text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                  placeholder="e.g. Alex Morgan"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">User Role</label>
                <select
                  value={role}
                  onChange={(e) => handleRoleChange(e.target.value)}
                  className="rounded-xl block w-full px-3.5 py-2.5 border border-gray-300 text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm bg-white"
                >
                  <option value="Student">Student (Instant Access)</option>
                  <option value="Faculty">Faculty (Instant Access)</option>
                  <option value="Technician">Technician (Requires Approval)</option>
                  <option value="Cleaner">Cleaner (Requires Approval)</option>
                  <option value="Supervisor">Supervisor (Requires Approval)</option>
                  <option value="Admin">Admin (Requires Approval)</option>
                </select>
              </div>

              {/* Department & Position (Mandatory for Technicians, Cleaners, and Supervisors) */}
              {isStaffRole && (
                <div className="bg-blue-50/60 p-4 rounded-xl border border-blue-100 space-y-3">
                  <div className="text-xs font-bold text-blue-900 uppercase tracking-wide">
                    Staff Assignment Details
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1">Assigned Department</label>
                    {role === 'Cleaner' ? (
                      <div className="flex items-center justify-between rounded-lg px-3 py-2 border border-blue-200 bg-white text-gray-900 text-sm font-medium">
                        <span>Cleaning & Hygiene</span>
                        <span className="text-[11px] font-semibold text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-100">
                          Default for Cleaners
                        </span>
                      </div>
                    ) : (
                      <select
                        value={department}
                        onChange={(e) => setDepartment(e.target.value)}
                        className="rounded-lg block w-full px-3 py-2 border border-gray-300 text-gray-900 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                        required
                      >
                        {DEPARTMENTS?.map(d => (
                          <option key={d} value={d}>{d}</option>
                        ))}
                      </select>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1">Designated Position</label>
                    {role === 'Cleaner' ? (
                      <input
                        type="text"
                        value={position}
                        onChange={(e) => setPosition(e.target.value)}
                        className="rounded-lg block w-full px-3 py-2 border border-gray-300 text-gray-900 text-sm bg-white"
                        placeholder="e.g. Cleaning Staff"
                        required
                      />
                    ) : (
                      <select
                        value={position}
                        onChange={(e) => setPosition(e.target.value)}
                        className="rounded-lg block w-full px-3 py-2 border border-gray-300 text-gray-900 text-sm bg-white"
                        required
                      >
                        {role === 'Technician' && DEPARTMENT_POSITIONS[department]?.technicianPositions?.map(p => (
                          <option key={p} value={p}>{p}</option>
                        ))}
                        {role === 'Supervisor' && DEPARTMENT_POSITIONS[department]?.supervisorPositions?.map(p => (
                          <option key={p} value={p}>{p}</option>
                        ))}
                      </select>
                    )}
                  </div>

                  <p className="text-[11px] text-amber-700 bg-amber-50 p-2 rounded-lg border border-amber-200">
                    Staff accounts remain in a locked pending state until approved by an administrator.
                  </p>
                </div>
              )}
            </>
          )}

          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Campus Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="appearance-none rounded-xl block w-full px-3.5 py-2.5 border border-gray-300 placeholder-gray-400 text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
              placeholder="user@campus.edu"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Password</label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="appearance-none rounded-xl block w-full px-3.5 py-2.5 border border-gray-300 placeholder-gray-400 text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
              placeholder="••••••••"
            />
          </div>

          {error && (
            <div className="text-red-600 bg-red-50 border border-red-200 text-xs p-3 rounded-xl font-medium">
              {error}
            </div>
          )}

          {message && (
            <div className="text-green-700 bg-green-50 border border-green-200 text-xs p-3 rounded-xl font-medium leading-relaxed">
              {message}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full flex justify-center py-3 px-4 border border-transparent text-sm font-semibold rounded-xl text-white bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 transition duration-150 shadow-md shadow-blue-200 disabled:bg-blue-400"
          >
            {loading ? 'Please wait...' : isSignUp ? 'Create Account' : 'Sign In'}
          </button>
        </form>

        <div className="text-center pt-2 border-t border-gray-100">
          <button
            onClick={() => {
              setIsSignUp(!isSignUp)
              setError(null)
              setMessage(null)
            }}
            className="text-xs font-medium text-blue-600 hover:text-blue-700"
          >
            {isSignUp ? 'Already registered? Sign in here' : "Need a campus account? Register here"}
          </button>
        </div>
      </div>
    </div>
  )
}
