const express = require('express');
const { createPythonServiceClient } = require('../services/pythonClient');
const { downloadWhatsAppMedia } = require('../services/whatsapp');
const intentRouter = require('../services/intentRouter');

const router = express.Router();
const pythonClient = createPythonServiceClient();

// In-memory store to prevent duplicate webhook processing within a 10-minute window
const processedMessageIds = new Set();

router.get('/', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode && token) {
    if (mode === 'subscribe' && token === process.env.VERIFY_TOKEN) {
      console.log('WEBHOOK_VERIFIED');
      return res.status(200).send(challenge);
    }
    console.warn('Webhook verification failed: token mismatch');
    return res.status(403).send('Forbidden');
  }

  return res.json({
    route: 'webhook',
    status: 'ready',
  });
});

async function handleIncomingWebhookEvent({ message, contact, body }) {
  let messageText = '';
  const customerPhone = message?.from || body?.phone || body?.customerPhone;
  const customerName = contact?.profile?.name || body?.name || body?.customerName || 'Customer';

  if (!customerPhone) {
    console.warn('[Webhook] Skipping event without customer phone');
    return;
  }

  console.log('--- Processing Incoming Webhook ---');

  const mediaId = message?.audio?.id || body?.audio_id || body?.audioId;
  if (mediaId) {
    console.log(`[Webhook] Audio message received with ID: ${mediaId}`);
    const { buffer } = await downloadWhatsAppMedia(mediaId);
    const transRes = await pythonClient.transcribeAudio(buffer, 'audio.ogg');

    if (transRes && transRes.ok && transRes.transcript) {
      messageText = transRes.transcript;
      console.log(`[Webhook] Sarvam translate output: "${messageText}"`);
    } else {
      console.error('[Webhook] Transcription failed:', transRes?.error);
      return;
    }
  } else if (message?.text?.body) {
    messageText = message.text.body;
  } else if (body?.text) {
    messageText = body.text;
  }

  if (!messageText || !messageText.trim()) {
    console.log(`[Webhook] Non-text/empty message from ${customerPhone}; skipping.`);
    return;
  }

  console.log(`[Webhook] phone=${customerPhone} | text="${messageText}"`);
  await intentRouter.processIncomingMessage(messageText, customerPhone, customerName);
}

router.post('/', (req, res) => {
  const value = req.body?.entry?.[0]?.changes?.[0]?.value;
  const message = value?.messages?.[0];
  const contact = value?.contacts?.[0];

  const hasDirectTestPayload = Boolean(req.body?.text || req.body?.audio_id || req.body?.audioId);
  if (!message && !hasDirectTestPayload) {
    // Cleanly ignore Meta status updates (sent/delivered/read) or non-message events
    return res.status(200).json({ received: true, status: 'ignored_event' });
  }

  const messageId = message?.id || req.body?.messageId;
  if (messageId) {
    if (processedMessageIds.has(messageId)) {
      console.log(`[Webhook] Duplicate message detected: ${messageId}. Skipping.`);
      return res.status(200).json({ received: true, status: 'duplicate_skipped' });
    }
    processedMessageIds.add(messageId);
    setTimeout(() => processedMessageIds.delete(messageId), 10 * 60 * 1000);
  }

  // Acknowledge immediately so Meta does not retry during AI cold starts
  res.status(200).json({
    received: true,
    status: 'accepted',
  });

  setImmediate(() => {
    handleIncomingWebhookEvent({ message, contact, body: req.body }).catch(error => {
      console.error('[Webhook] Async processing error:', error.message);
    });
  });
});

module.exports = router;
