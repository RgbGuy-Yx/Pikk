const express = require('express');
const { getPool, query } = require('../services/db');

const router = express.Router();

// Get analytics overview
router.get('/', async (req, res, next) => {
  try {
    if (!getPool()) {
      return res.status(500).json({ error: 'Database unavailable' });
    }

    const [ordersRes, customersRes, productsRes, itemsRes] = await Promise.all([
      query('SELECT id, total_amount, status, created_at FROM orders'),
      query('SELECT COUNT(*)::int AS count FROM customers'),
      query('SELECT * FROM products'),
      query(`
        SELECT oi.quantity, oi.unit_price, p.name AS product_name
        FROM order_items oi
        LEFT JOIN products p ON p.id = oi.product_id
      `),
    ]);

    const orders = ordersRes.rows;
    const customersCount = customersRes.rows[0]?.count || 0;
    const products = productsRes.rows;
    const orderItems = itemsRes.rows;

    let totalRevenue = 0;
    const totalOrders = orders.length;
    const statusCounts = {};
    const salesOverTime = {};

    orders.forEach((order) => {
      statusCounts[order.status] = (statusCounts[order.status] || 0) + 1;

      if (order.status !== 'cancelled') {
        totalRevenue += Number(order.total_amount);
      }

      const dateKey = new Date(order.created_at).toISOString().split('T')[0];
      salesOverTime[dateKey] = (salesOverTime[dateKey] || 0) + Number(order.total_amount);
    });

    const lowStockProducts = products.filter(
      (p) => Number(p.stock_quantity) <= Number(p.reorder_level)
    );

    const itemSales = {};
    orderItems.forEach((item) => {
      const pName = item.product_name || 'Unknown';
      if (!itemSales[pName]) {
        itemSales[pName] = {
          name: pName,
          quantity: 0,
          revenue: 0,
        };
      }
      itemSales[pName].quantity += Number(item.quantity);
      itemSales[pName].revenue += Number(item.quantity) * Number(item.unit_price);
    });

    const popularProducts = Object.values(itemSales)
      .sort((a, b) => b.quantity - a.quantity)
      .slice(0, 5);

    const salesTimeline = Object.keys(salesOverTime)
      .sort()
      .map((date) => ({
        date,
        revenue: salesOverTime[date],
      }));

    res.json({
      summary: {
        totalRevenue,
        totalOrders,
        totalCustomers: customersCount,
        lowStockAlerts: lowStockProducts.length,
      },
      statusDistribution: statusCounts,
      lowStockProducts,
      popularProducts,
      salesTimeline,
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
