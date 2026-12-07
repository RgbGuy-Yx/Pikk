const express = require('express');
const { getPool, query } = require('../services/db');
const { sendWhatsAppMessage } = require('../services/whatsapp');

const router = express.Router();

// Get all orders with customer details and line items
router.get('/', async (req, res, next) => {
  try {
    if (!getPool()) {
      return res.status(500).json({ error: 'Database unavailable' });
    }

    const { rows } = await query(`
      SELECT
        o.*,
        cm.delivery_address AS delivery_address,
        json_build_object(
          'name', c.name,
          'phone', c.phone,
          'delivery_address', cm.delivery_address,
          'preferences', COALESCE(cm.preferences, '{}'::jsonb)
        ) AS customers,
        COALESCE(
          (
            SELECT json_agg(
              json_build_object(
                'id', oi.id,
                'order_id', oi.order_id,
                'product_id', oi.product_id,
                'quantity', oi.quantity,
                'unit_price', oi.unit_price,
                'created_at', oi.created_at,
                'products', row_to_json(p.*)
              )
              ORDER BY oi.id ASC
            )
            FROM order_items oi
            JOIN products p ON p.id = oi.product_id
            WHERE oi.order_id = o.id
          ),
          '[]'::json
        ) AS order_items
      FROM orders o
      JOIN customers c ON c.phone = o.customer_phone
      LEFT JOIN customer_memories cm ON cm.customer_phone = o.customer_phone
      ORDER BY o.created_at DESC
    `);

    res.json(rows);
  } catch (err) {
    next(err);
  }
});

// Update order status and notify customer
router.put('/:id/status', async (req, res, next) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!status) {
      return res.status(400).json({ error: 'Status is required' });
    }

    if (!getPool()) {
      return res.status(500).json({ error: 'Database unavailable' });
    }

    const orderRes = await query(
      `SELECT o.*, c.name AS customer_name, c.phone AS customer_phone_ref
       FROM orders o
       LEFT JOIN customers c ON c.phone = o.customer_phone
       WHERE o.id = $1`,
      [Number(id)]
    );
    const existingOrder = orderRes.rows[0];

    if (!existingOrder) {
      return res.status(404).json({ error: 'Order not found' });
    }

    const { rows } = await query(
      'UPDATE orders SET status = $1 WHERE id = $2 RETURNING *',
      [status, Number(id)]
    );

    if (existingOrder.customer_phone_ref) {
      const phone = existingOrder.customer_phone_ref;
      const name = existingOrder.customer_name || 'there';
      const orderId = existingOrder.id;

      const messages = {
        pending: `Hi ${name}! Your order #${orderId} has been received and is pending.`,
        confirmed: `Hi ${name}! Your order #${orderId} has been confirmed. We're preparing it now.`,
        packaged: `Hi ${name}! Your order #${orderId} has been packaged and is ready for delivery.`,
        shipped: `Hi ${name}! Your order #${orderId} has been shipped and is on its way to you.`,
        delivered: `Hi ${name}! Your order #${orderId} has been delivered. Thank you for shopping with us!`,
        cancelled: `Hi ${name}, your order #${orderId} has been cancelled. Please contact us if you have any questions.`,
      };

      const msg = messages[status];
      if (msg) {
        await sendWhatsAppMessage(phone, msg);
      }
    }

    res.json(rows[0]);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
