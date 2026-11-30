import { authService } from '@/services/auth-service'
import { apiClient } from '@/services/api-client'

function authOptions() {
  return { headers: { authorization: `Bearer ${authService.token()}` } }
}

function queryRole(role) {
  return String(role || '').trim() ? `?role=${encodeURIComponent(role.trim())}` : ''
}

export const companyResearchService = {
  search(company, role) {
    const body = { company }
    if (String(role || '').trim()) body.role = role.trim()
    return apiClient.post('/companies/research', body, authOptions())
  },
  get(companySlug, role) {
    return apiClient.get(`/companies/${encodeURIComponent(companySlug)}/research${queryRole(role)}`, authOptions())
  },
  refresh(companySlug, company, role) {
    const body = { company }
    if (String(role || '').trim()) body.role = role.trim()
    return apiClient.post(`/companies/${encodeURIComponent(companySlug)}/research/refresh`, body, authOptions())
  },
  getProgress(companySlug, role) {
    return apiClient.get(`/companies/${encodeURIComponent(companySlug)}/progress${queryRole(role)}`, authOptions())
  },
  updateProgress(companySlug, role, completedTaskIds) {
    const body = { completedTaskIds }
    if (String(role || '').trim()) body.role = role.trim()
    return apiClient.request(`/companies/${encodeURIComponent(companySlug)}/progress`, {
      ...authOptions(),
      method: 'PUT',
      body: JSON.stringify(body),
    })
  },
}
