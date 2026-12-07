const express = require('express');
const store = require('../services/notificationStore');

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    const payload = await store.getNotificationsPayload();
    res.json(payload);
  } catch (err) {
    next(err);
  }
});

router.put('/:id/read', async (req, res, next) => {
  try {
    const notification = await store.markRead(Number(req.params.id));
    if (!notification) {
      return res.status(404).json({ error: 'Notification not found' });
    }
    res.json(notification);
  } catch (err) {
    next(err);
  }
});

router.delete('/read', async (req, res, next) => {
  try {
    const deleted = await store.removeRead();
    res.json({ deleted });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
