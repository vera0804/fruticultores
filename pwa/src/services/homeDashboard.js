import { apiRequest } from './api.js';

export function getHomeDashboard() {
  return apiRequest('/api/home-dashboard');
}
