// PlantCare - Plant Care Reminders API Module

window.PlantCareReminders = (() => {
  const { apiRequest, isAuthenticated } = window.PlantCareAPI;

  async function fetchReminders({ plantId = '', isCompleted = '' } = {}) {
    if (!isAuthenticated()) return [];
    const params = new URLSearchParams();
    if (plantId) params.set('plant', plantId);
    if (isCompleted !== '') params.set('is_completed', isCompleted);
    const query = params.toString() ? `?${params.toString()}` : '';
    return apiRequest(`/api/reminders/${query}`, { method: 'GET' });
  }

  async function createReminder(payload) {
    return apiRequest('/api/reminders/', { method: 'POST', body: payload });
  }

  async function completeReminder(reminderId) {
    return apiRequest(`/api/reminders/${reminderId}/complete/`, { method: 'POST' });
  }

  async function reopenReminder(reminderId) {
    return apiRequest(`/api/reminders/${reminderId}/`, {
      method: 'PATCH',
      body: { is_completed: false },
    });
  }

  async function deleteReminder(reminderId) {
    return apiRequest(`/api/reminders/${reminderId}/`, { method: 'DELETE' });
  }

  return {
    fetchReminders,
    createReminder,
    completeReminder,
    reopenReminder,
    deleteReminder,
  };
})();
