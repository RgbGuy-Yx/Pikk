const axios = require('axios');
const fs = require('fs');
const path = require('path');
const FormData = require('form-data');

/**
 * Creates an authorized axios client for the Meta WhatsApp Cloud API.
 */
function createWhatsAppClient(phoneNumberId, accessToken) {
  return axios.create({
    baseURL: phoneNumberId
      ? `https://graph.facebook.com/v19.0/${phoneNumberId}`
      : 'https://graph.facebook.com/v19.0',
    headers: {
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      'Content-Type': 'application/json',
    },
    timeout: 15000,
  });
}

function getWhatsAppCredentials() {
  return {
    accessToken: process.env.WHATSAPP_ACCESS_TOKEN,
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID,
  };
}

async function postMessagesPayload(payload, mockLabel, mockDetails) {
  const { accessToken, phoneNumberId } = getWhatsAppCredentials();
  const recipient = payload.to || 'Unknown';

  if (!accessToken || !phoneNumberId) {
    console.log('\n========================================');
    console.log(`[WhatsApp MOCK ${mockLabel}]`);
    console.log(`To: ${recipient}`);
    console.log(mockDetails);
    console.log('========================================\n');
    return { ok: true, mocked: true, recipient };
  }

  try {
    console.log(`[WhatsApp] Sending ${mockLabel} to ${recipient}...`);
    const client = createWhatsAppClient(phoneNumberId, accessToken);
    const response = await client.post('/messages', payload);
    const messageId = response.data?.messages?.[0]?.id;
    console.log(`[WhatsApp] ${mockLabel} sent! Message ID: ${messageId}`);
    return { ok: true, mocked: false, messageId };
  } catch (error) {
    console.error(
      `[WhatsApp] Failed to send ${mockLabel} to ${recipient}:`,
      error.response?.data || error.message
    );
    return { ok: false, error: error.response?.data || error.message };
  }
}

/**
 * Sends a text message to a WhatsApp number.
 */
async function sendWhatsAppMessage(toOrPayload, text) {
  let payload;
  let messageText;

  if (typeof toOrPayload === 'object' && toOrPayload !== null) {
    payload = toOrPayload;
    messageText = payload.text?.body || JSON.stringify(payload);
  } else {
    messageText = text || '';
    payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: toOrPayload,
      type: 'text',
      text: {
        preview_url: false,
        body: messageText,
      },
    };
  }

  return postMessagesPayload(payload, 'Send', `Message:\n${messageText}`);
}

/**
 * Sends a WhatsApp interactive reply-button message (max 3 buttons, titles <= 20 chars).
 */
async function sendWhatsAppButtons(to, bodyText, buttons, footerText = '') {
  const sanitizedButtons = (buttons || []).slice(0, 3).map((btn, idx) => ({
    type: 'reply',
    reply: {
      id: String(btn.id || `btn_${idx}`).slice(0, 256),
      title: String(btn.title || 'Option').slice(0, 20),
    },
  }));

  if (sanitizedButtons.length === 0) {
    return sendWhatsAppMessage(to, bodyText);
  }

  const interactive = {
    type: 'button',
    body: { text: String(bodyText || '').slice(0, 1024) },
    action: { buttons: sanitizedButtons },
  };
  if (footerText) {
    interactive.footer = { text: String(footerText).slice(0, 60) };
  }

  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'interactive',
    interactive,
  };

  const labels = sanitizedButtons.map((b) => `[${b.reply.title}]`).join(' ');
  return postMessagesPayload(payload, 'Buttons', `Body:\n${bodyText}\nButtons: ${labels}`);
}

/**
 * Sends a WhatsApp interactive list message (menu drawer, max 10 rows total).
 */
async function sendWhatsAppList(to, headerText, bodyText, buttonLabel, sections, footerText = '') {
  const sanitizedSections = (sections || []).slice(0, 10).map((sec) => ({
    title: String(sec.title || 'Items').slice(0, 24),
    rows: (sec.rows || []).slice(0, 10).map((row, idx) => ({
      id: String(row.id || `row_${idx}`).slice(0, 200),
      title: String(row.title || 'Item').slice(0, 24),
      ...(row.description ? { description: String(row.description).slice(0, 72) } : {}),
    })),
  }));

  const interactive = {
    type: 'list',
    header: { type: 'text', text: String(headerText || 'Menu').slice(0, 60) },
    body: { text: String(bodyText || 'Select an item:').slice(0, 1024) },
    action: {
      button: String(buttonLabel || 'View Menu').slice(0, 20),
      sections: sanitizedSections,
    },
  };
  if (footerText) {
    interactive.footer = { text: String(footerText).slice(0, 60) };
  }

  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'interactive',
    interactive,
  };

  return postMessagesPayload(payload, 'List', `Header: ${headerText}\nBody: ${bodyText}`);
}

/**
 * Sends a Meta WhatsApp Location Request prompt (native "Send Location" button).
 */
async function sendWhatsAppLocationRequest(to, bodyText) {
  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'interactive',
    interactive: {
      type: 'location_request_message',
      body: {
        text: String(bodyText || 'Please share your delivery location.').slice(0, 1024),
      },
      action: {
        name: 'send_location',
      },
    },
  };

  return postMessagesPayload(payload, 'LocationRequest', `Body:\n${bodyText}`);
}

/**
 * Sends a Meta WhatsApp CTA URL button (opens an external https:// link).
 */
async function sendWhatsAppCtaUrl(to, bodyText, displayText, url, headerText = '', footerText = '') {
  const interactive = {
    type: 'cta_url',
    body: { text: String(bodyText || '').slice(0, 1024) },
    action: {
      name: 'cta_url',
      parameters: {
        display_text: String(displayText || 'Open Link').slice(0, 20),
        url,
      },
    },
  };
  if (headerText) {
    interactive.header = { type: 'text', text: String(headerText).slice(0, 60) };
  }
  if (footerText) {
    interactive.footer = { text: String(footerText).slice(0, 60) };
  }

  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'interactive',
    interactive,
  };

  return postMessagesPayload(payload, 'CtaUrl', `Body:\n${bodyText}\nCTA: [${displayText}] -> ${url}`);
}

/**
 * Sends an interactive media carousel (2-10 cards with image link/id and quick-reply/CTA actions).
 */
async function sendWhatsAppCarousel(to, bodyText, cards = []) {
  const formattedCards = cards.slice(0, 10).map((card, idx) => ({
    card_index: idx,
    type: 'cta_url',
    header: {
      type: 'image',
      image: card.imageId ? { id: card.imageId } : { link: card.imageUrl },
    },
    body: {
      text: String(card.body || '').slice(0, 160),
    },
    action: card.url
      ? {
          name: 'cta_url',
          parameters: {
            display_text: String(card.buttonText || 'View').slice(0, 20),
            url: card.url,
          },
        }
      : {
          name: 'quick_reply',
          parameters: {
            id: String(card.id || `card_${idx}`),
            title: String(card.buttonText || 'Select').slice(0, 20),
          },
        },
  }));

  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'interactive',
    interactive: {
      type: 'carousel',
      body: { text: String(bodyText || '').slice(0, 1024) },
      action: { cards: formattedCards },
    },
  };

  return postMessagesPayload(payload, 'Carousel', `Body: ${bodyText}\nCards: ${formattedCards.length}`);
}

/**
 * Marks an incoming WhatsApp message as read (blue ticks).
 */
async function markWhatsAppMessageRead(messageId) {
  const { accessToken, phoneNumberId } = getWhatsAppCredentials();
  if (!accessToken || !phoneNumberId || !messageId) {
    return { ok: true, mocked: true };
  }

  try {
    const client = createWhatsAppClient(phoneNumberId, accessToken);
    await client.post('/messages', {
      messaging_product: 'whatsapp',
      status: 'read',
      message_id: messageId,
    });
    return { ok: true, mocked: false };
  } catch (error) {
    console.warn('[WhatsApp] Failed to mark message read:', error.response?.data || error.message);
    return { ok: false };
  }
}

/**
 * Downloads media from Meta WhatsApp Cloud API by media ID.
 */
async function downloadWhatsAppMedia(mediaId) {
  const { accessToken } = getWhatsAppCredentials();

  if (!accessToken || String(mediaId).startsWith('mock_')) {
    console.log(`[WhatsApp] Mock download for media ID: ${mediaId}`);
    return {
      buffer: Buffer.from('mock audio content'),
      mimeType: 'audio/ogg',
    };
  }

  try {
    console.log(`[WhatsApp] Fetching media metadata for ID: ${mediaId}...`);
    const metadataResponse = await axios.get(`https://graph.facebook.com/v19.0/${mediaId}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      timeout: 15000,
    });

    const mediaUrl = metadataResponse.data?.url;
    const mimeType = metadataResponse.data?.mime_type || 'audio/ogg';

    if (!mediaUrl) {
      throw new Error(`Failed to retrieve media URL for ID: ${mediaId}`);
    }

    console.log('[WhatsApp] Downloading media binary...');
    const mediaResponse = await axios.get(mediaUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
      responseType: 'arraybuffer',
      timeout: 20000,
    });

    return {
      buffer: Buffer.from(mediaResponse.data),
      mimeType,
    };
  } catch (error) {
    console.error(`[WhatsApp] Failed to download media ${mediaId}:`, error.response?.data || error.message);
    throw error;
  }
}

/**
 * Uploads an image buffer (PNG/JPEG) to WhatsApp media API and sends it.
 */
async function sendWhatsAppImageBuffer(to, imageBuffer, mimeType, filename, caption) {
  const { accessToken, phoneNumberId } = getWhatsAppCredentials();

  if (!accessToken || !phoneNumberId) {
    console.log('\n========================================');
    console.log('[WhatsApp MOCK Image Send]');
    console.log(`To:      ${to}`);
    console.log(`File:    ${filename} (${imageBuffer.length} bytes)`);
    console.log(`Caption: ${caption || ''}`);
    console.log('========================================\n');
    return { ok: true, mocked: true, recipient: to, filename };
  }

  try {
    const form = new FormData();
    form.append('file', imageBuffer, { filename, contentType: mimeType });
    form.append('messaging_product', 'whatsapp');
    form.append('type', mimeType);

    const uploadResponse = await axios.post(
      `https://graph.facebook.com/v19.0/${phoneNumberId}/media`,
      form,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          ...form.getHeaders(),
        },
        timeout: 30000,
      }
    );

    const mediaId = uploadResponse.data?.id;
    if (!mediaId) {
      throw new Error('Media upload did not return an ID');
    }

    const client = createWhatsAppClient(phoneNumberId, accessToken);
    const response = await client.post('/messages', {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'image',
      image: {
        id: mediaId,
        caption: caption || '',
      },
    });

    const sentId = response.data?.messages?.[0]?.id;
    console.log(`[WhatsApp] Image sent to ${to}. Message ID: ${sentId}`);
    return { ok: true, mocked: false, messageId: sentId };
  } catch (error) {
    console.error(`[WhatsApp] Failed to send image to ${to}:`, error.response?.data || error.message);
    return { ok: false, error: error.response?.data || error.message };
  }
}

/**
 * Sends a local image file as a WhatsApp image message.
 */
async function sendWhatsAppImageFromFile(to, filePath, caption) {
  if (!fs.existsSync(filePath)) {
    console.error(`[WhatsApp] Image file not found: ${filePath}`);
    return { ok: false, error: 'Image file not found' };
  }

  const fileBuffer = fs.readFileSync(filePath);
  const filename = path.basename(filePath);
  const mimeType = filename.endsWith('.png') ? 'image/png' : 'image/jpeg';
  return sendWhatsAppImageBuffer(to, fileBuffer, mimeType, filename, caption);
}

module.exports = {
  sendWhatsAppMessage,
  sendWhatsAppButtons,
  sendWhatsAppList,
  sendWhatsAppLocationRequest,
  sendWhatsAppCtaUrl,
  sendWhatsAppCarousel,
  markWhatsAppMessageRead,
  sendWhatsAppImageBuffer,
  sendWhatsAppImageFromFile,
  downloadWhatsAppMedia,
};
