const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:3001').replace(/\/$/, '');

async function requestJson(path, options) {
  const res = await fetch(`${API_URL}${path}`, options);
  if (!res.ok) {
    throw new Error(`Request failed (${res.status})`);
  }
  return res.json();
}

export const api = {
  checkHealth: () => fetch(`${API_URL}/health`).catch(() => null),
  getOrders: () => requestJson('/orders'),
  getCustomers: () => requestJson('/customers'),
  getInventory: () => requestJson('/inventory'),
  getAnalytics: () => requestJson('/analytics'),
  getNotifications: () => requestJson('/notifications'),
  markNotificationRead: (id) => requestJson(`/notifications/${id}/read`, { method: 'PUT' }),
  clearReadNotifications: () => requestJson('/notifications/read', { method: 'DELETE' }),
  updateOrderStatus: (orderId, status) =>
    requestJson(`/orders/${orderId}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    }),
  createProduct: (product) =>
    requestJson('/inventory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(product),
    }),
  updateProduct: (id, product) =>
    requestJson(`/inventory/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(product),
    }),
  deleteProduct: (id) => requestJson(`/inventory/${id}`, { method: 'DELETE' }),
};
