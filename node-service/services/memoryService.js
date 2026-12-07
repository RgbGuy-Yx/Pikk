const { getPool, query } = require('./db');

const MAX_RECENT_MESSAGES = 8; // Last 4 customer-bot turns
const MAX_RECENT_ORDERS = 3;

function emptyMemoryContext() {
  return {
    recent_messages: [],
    preferences: {},
    delivery_address: null,
    draft_cart: [],
    recent_orders: [],
  };
}

/**
 * Fetch short-term chat turns, saved preferences/address, draft cart, and last 3 orders from Neon.
 */
async function getCustomerContext(customerPhone) {
  if (!getPool() || !customerPhone) {
    return emptyMemoryContext();
  }

  try {
    const [memRes, ordersRes] = await Promise.all([
      query(
        `SELECT recent_messages, preferences, delivery_address, draft_cart
         FROM customer_memories
         WHERE customer_phone = $1
         LIMIT 1`,
        [customerPhone]
      ),
      query(
        `SELECT
           o.id,
           o.status,
           o.total_amount,
           o.created_at,
           COALESCE(
             (
               SELECT json_agg(
                 json_build_object(
                   'item', p.name,
                   'qty', oi.quantity,
                   'unit', p.unit
                 )
                 ORDER BY oi.id ASC
               )
               FROM order_items oi
               JOIN products p ON p.id = oi.product_id
               WHERE oi.order_id = o.id
             ),
             '[]'::json
           ) AS items
         FROM orders o
         WHERE o.customer_phone = $1
         ORDER BY o.created_at DESC
         LIMIT $2`,
        [customerPhone, MAX_RECENT_ORDERS]
      ),
    ]);

    const memRow = memRes.rows[0] || {};
    const recentMessages = Array.isArray(memRow.recent_messages)
      ? memRow.recent_messages.slice(-MAX_RECENT_MESSAGES)
      : [];
    const preferences =
      memRow.preferences && typeof memRow.preferences === 'object' && !Array.isArray(memRow.preferences)
        ? memRow.preferences
        : {};
    const draftCart = Array.isArray(memRow.draft_cart) ? memRow.draft_cart : [];

    return {
      recent_messages: recentMessages,
      preferences,
      delivery_address: memRow.delivery_address || null,
      draft_cart: draftCart,
      recent_orders: ordersRes.rows || [],
    };
  } catch (err) {
    console.warn('[MemoryService] Failed to fetch customer context:', err.message);
    return emptyMemoryContext();
  }
}

/**
 * Persist the latest conversation turn, draft cart, and newly extracted long-term memory updates.
 */
async function saveCustomerMemory(
  customerPhone,
  customerName,
  { userText, assistantReply, memoryUpdates, draftCart } = {}
) {
  if (!getPool() || !customerPhone) {
    return;
  }

  try {
    await query(
      `INSERT INTO customers (phone, name)
       VALUES ($1, $2)
       ON CONFLICT (phone) DO NOTHING`,
      [customerPhone, customerName || 'Customer']
    );

    const existingRes = await query(
      `SELECT recent_messages, preferences, delivery_address, draft_cart
       FROM customer_memories
       WHERE customer_phone = $1
       LIMIT 1`,
      [customerPhone]
    );

    const existing = existingRes.rows[0] || {};
    const history = Array.isArray(existing.recent_messages) ? [...existing.recent_messages] : [];

    if (userText && String(userText).trim()) {
      history.push({ role: 'user', content: String(userText).trim() });
    }
    if (assistantReply && String(assistantReply).trim()) {
      history.push({ role: 'assistant', content: String(assistantReply).trim() });
    }

    const trimmedHistory = history.slice(-MAX_RECENT_MESSAGES);

    const existingPrefs =
      existing.preferences && typeof existing.preferences === 'object' && !Array.isArray(existing.preferences)
        ? existing.preferences
        : {};
    const newPrefs =
      memoryUpdates?.preferences && typeof memoryUpdates.preferences === 'object' && !Array.isArray(memoryUpdates.preferences)
        ? memoryUpdates.preferences
        : {};
    const mergedPrefs = { ...existingPrefs, ...newPrefs };

    const nextAddress =
      typeof memoryUpdates?.delivery_address === 'string' && memoryUpdates.delivery_address.trim()
        ? memoryUpdates.delivery_address.trim()
        : existing.delivery_address || null;

    const nextCart =
      draftCart !== undefined
        ? (Array.isArray(draftCart) ? draftCart : [])
        : (Array.isArray(existing.draft_cart) ? existing.draft_cart : []);

    await query(
      `INSERT INTO customer_memories (customer_phone, recent_messages, preferences, delivery_address, draft_cart, updated_at)
       VALUES ($1, $2::jsonb, $3::jsonb, $4, $5::jsonb, NOW())
       ON CONFLICT (customer_phone) DO UPDATE SET
         recent_messages = EXCLUDED.recent_messages,
         preferences = EXCLUDED.preferences,
         delivery_address = EXCLUDED.delivery_address,
         draft_cart = EXCLUDED.draft_cart,
         updated_at = NOW()`,
      [
        customerPhone,
        JSON.stringify(trimmedHistory),
        JSON.stringify(mergedPrefs),
        nextAddress,
        JSON.stringify(nextCart),
      ]
    );
  } catch (err) {
    console.warn('[MemoryService] Failed to save customer memory:', err.message);
  }
}

module.exports = {
  getCustomerContext,
  saveCustomerMemory,
};
