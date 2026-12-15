export default function GenericDashboard({ role, user }) {
  return (
    <div className="bg-white p-8 rounded-lg shadow-sm border text-center">
      <h2 className="text-3xl font-bold mb-4">Welcome, {role}</h2>
      <p className="text-gray-600">
        This is the {role} dashboard. The specific features for this role are under construction.
      </p>
      <p className="mt-4 text-sm text-gray-400">User ID: {user.id}</p>
    </div>
  )
}
