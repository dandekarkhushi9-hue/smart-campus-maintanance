// Category & Department Routing Matrix based on campus maintenance specifications

export const CATEGORIES = [
  'Electrical',
  'Furniture / Carpentry',
  'AC',
  'Cleaning',
  'IT Work'
]

export const DEPARTMENTS = [
  'Electrical & AC',
  'Civil & Furniture',
  'Cleaning & Hygiene',
  'IT Support'
]

export const DEPARTMENT_POSITIONS = {
  'Electrical & AC': {
    technicianPositions: [
      'Electrical Technician',
      'AC Technician',
      'Senior Technician'
    ],
    supervisorPositions: [
      'Electrical & AC Supervisor'
    ]
  },
  'Civil & Furniture': {
    technicianPositions: [
      'Carpenter / Furniture Technician',
      'Senior Technician'
    ],
    supervisorPositions: [
      'Civil & Furniture Supervisor'
    ]
  },
  'Cleaning & Hygiene': {
    technicianPositions: [
      'Cleaning Staff',
      'Hygiene Supervisor Assistant'
    ],
    supervisorPositions: [
      'Cleaning & Hygiene Supervisor'
    ]
  },
  'IT Support': {
    technicianPositions: [
      'IT Technician',
      'Network Specialist',
      'Hardware Technician'
    ],
    supervisorPositions: [
      'IT Support Supervisor'
    ]
  }
}

export const CATEGORY_ROUTING = {
  'Electrical': {
    department: 'Electrical & AC',
    requiredPosition: 'Electrical Technician',
    escalationTarget: 'Senior Technician & Electrical & AC Supervisor'
  },
  'AC': {
    department: 'Electrical & AC',
    requiredPosition: 'AC Technician',
    escalationTarget: 'Senior Technician & Electrical & AC Supervisor'
  },
  'Furniture / Carpentry': {
    department: 'Civil & Furniture',
    requiredPosition: 'Carpenter / Furniture Technician',
    escalationTarget: 'Civil & Furniture Supervisor'
  },
  'Cleaning': {
    department: 'Cleaning & Hygiene',
    requiredPosition: 'Cleaning Staff',
    escalationTarget: 'Cleaning & Hygiene Supervisor'
  },
  'IT Work': {
    department: 'IT Support',
    requiredPosition: 'IT Technician',
    escalationTarget: 'IT Support Supervisor'
  }
}

/**
 * Standard Mapping from Category to Official Department:
 * • 'Electrical' or 'AC' -> 'Electrical & AC'
 * • 'Furniture / Carpentry' -> 'Civil & Furniture'
 * • 'Cleaning' -> 'Cleaning & Hygiene'
 * • 'IT Work' -> 'IT Support'
 */
export function mapCategoryToDepartment(category) {
  if (!category) return 'Electrical & AC'
  const trimmed = typeof category === 'string' ? category.trim() : ''

  if (trimmed === 'Electrical' || trimmed === 'AC') {
    return 'Electrical & AC'
  }
  if (trimmed === 'Furniture / Carpentry') {
    return 'Civil & Furniture'
  }
  if (trimmed === 'Cleaning') {
    return 'Cleaning & Hygiene'
  }
  if (trimmed === 'IT Work') {
    return 'IT Support'
  }

  // Graceful fallbacks for partial or case-insensitive matching
  const lower = trimmed.toLowerCase()
  if (lower.includes('elect') || lower.includes('ac') || lower.includes('power') || lower.includes('light')) {
    return 'Electrical & AC'
  }
  if (lower.includes('furniture') || lower.includes('carpenter') || lower.includes('civil') || lower.includes('plumb')) {
    return 'Civil & Furniture'
  }
  if (lower.includes('clean') || lower.includes('hygiene') || lower.includes('wash') || lower.includes('trash')) {
    return 'Cleaning & Hygiene'
  }
  if (lower.includes('it') || lower.includes('support') || lower.includes('network') || lower.includes('wifi') || lower.includes('computer')) {
    return 'IT Support'
  }

  return 'Electrical & AC'
}

/**
 * Returns the routing details for a complaint category
 */
export function getRoutingForCategory(category) {
  const department = mapCategoryToDepartment(category)
  if (CATEGORY_ROUTING[category]) {
    return {
      ...CATEGORY_ROUTING[category],
      department
    }
  }

  return {
    department,
    requiredPosition: DEPARTMENT_POSITIONS[department]?.technicianPositions?.[0] || 'Technician',
    escalationTarget: DEPARTMENT_POSITIONS[department]?.supervisorPositions?.[0] || 'Supervisor'
  }
}

