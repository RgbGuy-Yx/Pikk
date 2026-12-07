const { getPool, query } = require('./db');

const memoryNotifications = [];
let nextId = 1;

function addMemoryNotification(type, message, product) {
  const notification = {
    id: nextId++,
    type,
    message,
    product: product || null,
    read: false,
    createdAt: Date.now(),
  };

  memoryNotifications.push(notification);
  if (memoryNotifications.length > 100) {
    memoryNotifications.splice(0, memoryNotifications.length - 100);
  }
  return notification;
}

function formatDbRow(row) {
  return {
    id: row.id,
    type: row.type,
    message: row.message,
    product: row.product || null,
    read: Boolean(row.read),
    createdAt: row.created_at ? new Date(row.created_at).getTime() : Date.now(),
  };
}

async function addNotification(type, message, product) {
  if (getPool()) {
    try {
      const { rows } = await query(
        `INSERT INTO notifications (type, message, product, read)
         VALUES ($1, $2, $3::jsonb, false)
         RETURNING *`,
        [type, message, product ? JSON.stringify(product) : null]
      );
      if (rows[0]) {
        return formatDbRow(rows[0]);
      }
    } catch (err) {
      console.warn('[notifications] DB insert fallback to memory:', err.message);
    }
  }

  return addMemoryNotification(type, message, product);
}

async function getNotificationsPayload() {
  if (getPool()) {
    try {
      const { rows } = await query(
        `SELECT * FROM notifications ORDER BY created_at DESC LIMIT 100`
      );
      const formatted = rows.map(formatDbRow);
      const unreadCount = formatted.filter(n => !n.read).length;
      return { notifications: formatted, unreadCount };
    } catch (err) {
      console.warn('[notifications] DB fetch fallback to memory:', err.message);
    }
  }

  const sorted = [...memoryNotifications].sort((a, b) => b.createdAt - a.createdAt);
  const unreadCount = memoryNotifications.filter(n => !n.read).length;
  return { notifications: sorted, unreadCount };
}

async function markRead(id) {
  if (getPool()) {
    try {
      const { rows } = await query(
        `UPDATE notifications SET read = true WHERE id = $1 RETURNING *`,
        [Number(id)]
      );
      if (rows[0]) {
        return formatDbRow(rows[0]);
      }
      return null;
    } catch (err) {
      console.warn('[notifications] DB markRead fallback to memory:', err.message);
    }
  }

  const notification = memoryNotifications.find(n => n.id === id);
  if (notification) notification.read = true;
  return notification || null;
}

async function removeRead() {
  if (getPool()) {
    try {
      const { rowCount } = await query(`DELETE FROM notifications WHERE read = true`);
      return rowCount || 0;
    } catch (err) {
      console.warn('[notifications] DB removeRead fallback to memory:', err.message);
    }
  }

  let count = 0;
  for (let i = memoryNotifications.length - 1; i >= 0; i--) {
    if (memoryNotifications[i].read) {
      memoryNotifications.splice(i, 1);
      count++;
    }
  }
  return count;
}

module.exports = {
  addNotification,
  getNotificationsPayload,
  markRead,
  removeRead,
};
