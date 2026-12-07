const express = require('express');
const { getPool, query } = require('../services/db');

const router = express.Router();

// Get all customers with saved delivery address, preferences, and order summary
router.get('/', async (req, res, next) => {
  try {
    if (!getPool()) {
      return res.status(500).json({ error: 'Database unavailable' });
    }

    const { rows } = await query(`
      SELECT
        c.id,
        c.name,
        c.phone,
        c.created_at,
        cm.delivery_address,
        COALESCE(cm.preferences, '{}'::jsonb) AS preferences,
        COUNT(o.id)::int AS "totalOrders",
        COALESCE(SUM(CASE WHEN o.status <> 'cancelled' THEN o.total_amount ELSE 0 END), 0)::float8 AS "totalSpent",
        COALESCE(MIN(o.created_at), c.created_at) AS "firstOrder"
      FROM customers c
      LEFT JOIN customer_memories cm ON cm.customer_phone = c.phone
      LEFT JOIN orders o ON o.customer_phone = c.phone
      GROUP BY c.id, c.name, c.phone, c.created_at, cm.delivery_address, cm.preferences
      ORDER BY "totalOrders" DESC, c.created_at DESC
    `);

    res.json(rows);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
