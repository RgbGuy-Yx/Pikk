const express = require('express');
const { createPythonServiceClient } = require('../services/pythonClient');
const {
  downloadWhatsAppMedia,
  markWhatsAppMessageRead,
  sendWhatsAppMessage,
} = require('../services/whatsapp');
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
  let interactiveId = '';
  const customerPhone = message?.from || body?.phone || body?.customerPhone;
  const customerName = contact?.profile?.name || body?.name || body?.customerName || 'Customer';

  if (!customerPhone) {
    console.warn('[Webhook] Skipping event without customer phone');
    return;
  }

  // Show blue ticks immediately on real Meta messages
  if (message?.id) {
    markWhatsAppMessageRead(message.id).catch(() => {});
  }

  console.log('--- Processing Incoming Webhook ---');

  const mediaId = message?.audio?.id || body?.audio_id || body?.audioId;
  if (mediaId) {
    console.log(`[Webhook] Audio message received with ID: ${mediaId}`);
    try {
      const { buffer } = await downloadWhatsAppMedia(mediaId);
      const transRes = await pythonClient.transcribeAudio(buffer, 'audio.ogg');

      if (transRes && transRes.ok && transRes.transcript) {
        messageText = transRes.transcript;
        console.log(`[Webhook] Sarvam translate output: "${messageText}"`);
      } else {
        console.error('[Webhook] Transcription failed:', transRes?.error);
        await sendWhatsAppMessage(
          customerPhone,
          "Sorry, I couldn't hear that voice note clearly! 🎤 Could you please send it again or type your grocery list?"
        );
        return;
      }
    } catch (err) {
      console.error('[Webhook] Audio processing error:', err.message);
      await sendWhatsAppMessage(
        customerPhone,
        "Sorry, I had trouble opening that voice note! 🎤 Please try typing your grocery list instead."
      );
      return;
    }
  } else if (message?.interactive?.button_reply) {
    interactiveId = message.interactive.button_reply.id || '';
    messageText = message.interactive.button_reply.title || interactiveId;
  } else if (message?.interactive?.list_reply) {
    interactiveId = message.interactive.list_reply.id || '';
    const title = message.interactive.list_reply.title || '';
    messageText = title ? `Check price and availability of ${title}` : interactiveId;
  } else if (message?.type === 'location' && message?.location) {
    await intentRouter.handleSharedLocation(customerPhone, customerName, message.location);
    return;
  } else if (message?.text?.body) {
    messageText = message.text.body;
  } else if (body?.text) {
    messageText = body.text;
  } else if (message?.type && !['text', 'audio', 'interactive', 'location'].includes(message.type)) {
    console.log(`[Webhook] Unsupported media type "${message.type}" from ${customerPhone}`);
    await sendWhatsAppMessage(
      customerPhone,
      'Namaste! 🙏 I can currently understand *text messages* and *voice notes*. Please type or speak the grocery items you need! 🛒'
    );
    return;
  }

  if (!messageText || !messageText.trim()) {
    console.log(`[Webhook] Empty message from ${customerPhone}; skipping.`);
    return;
  }

  console.log(`[Webhook] phone=${customerPhone} | text="${messageText}"`);
  await intentRouter.processIncomingMessage(messageText, customerPhone, customerName, { interactiveId });
}

router.post('/', (req, res) => {
  const value = req.body?.entry?.[0]?.changes?.[0]?.value;
  const message = value?.messages?.[0];
  const contact = value?.contacts?.[0];

  const hasDirectTestPayload = Boolean(req.body?.text || req.body?.audio_id || req.body?.audioId);
  if (!message && !hasDirectTestPayload) {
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
