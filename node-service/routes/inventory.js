const express = require('express');
const { getPool, query } = require('../services/db');

const router = express.Router();

// Get all products
router.get('/', async (req, res, next) => {
  try {
    if (!getPool()) {
      return res.status(500).json({ error: 'Database unavailable' });
    }
    const { rows } = await query('SELECT * FROM products ORDER BY name ASC');
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

// Create a new product
router.post('/', async (req, res, next) => {
  try {
    const { name, price, stock_quantity, reorder_level, unit } = req.body;

    if (!name || price === undefined || stock_quantity === undefined) {
      return res.status(400).json({ error: 'Name, price and stock_quantity are required' });
    }

    if (!getPool()) {
      return res.status(500).json({ error: 'Database unavailable' });
    }

    const { rows } = await query(
      `INSERT INTO products (name, price, stock_quantity, reorder_level, unit)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [
        name,
        Number(price),
        Number(stock_quantity),
        reorder_level !== undefined ? Number(reorder_level) : 10.0,
        unit || 'piece',
      ]
    );

    res.status(201).json(rows[0]);
  } catch (err) {
    next(err);
  }
});

// Update a product
router.put('/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    const { name, price, stock_quantity, reorder_level, unit } = req.body;

    if (!getPool()) {
      return res.status(500).json({ error: 'Database unavailable' });
    }

    const fields = [];
    const values = [];

    if (name !== undefined) {
      values.push(name);
      fields.push(`name = $${values.length}`);
    }
    if (price !== undefined) {
      values.push(Number(price));
      fields.push(`price = $${values.length}`);
    }
    if (stock_quantity !== undefined) {
      values.push(Number(stock_quantity));
      fields.push(`stock_quantity = $${values.length}`);
    }
    if (reorder_level !== undefined) {
      values.push(Number(reorder_level));
      fields.push(`reorder_level = $${values.length}`);
    }
    if (unit !== undefined) {
      values.push(unit);
      fields.push(`unit = $${values.length}`);
    }

    if (fields.length === 0) {
      return res.status(400).json({ error: 'No fields provided to update' });
    }

    values.push(Number(id));
    const { rows } = await query(
      `UPDATE products SET ${fields.join(', ')} WHERE id = $${values.length} RETURNING *`,
      values
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Product not found' });
    }

    res.json(rows[0]);
  } catch (err) {
    next(err);
  }
});

// Delete a product
router.delete('/:id', async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!getPool()) {
      return res.status(500).json({ error: 'Database unavailable' });
    }

    await query('DELETE FROM products WHERE id = $1', [Number(id)]);
    res.json({ success: true, message: `Product ${id} deleted` });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
