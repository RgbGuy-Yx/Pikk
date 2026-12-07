const axios = require('axios');
const fs = require('fs');
const path = require('path');
const FormData = require('form-data');

/**
 * Creates an authorized axios client for the Meta WhatsApp Cloud API.
 */
function createWhatsAppClient(phoneNumberId, accessToken) {
  return axios.create({
    baseURL: phoneNumberId ? `https://graph.facebook.com/v19.0/${phoneNumberId}` : 'https://graph.facebook.com/v19.0',
    headers: {
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      'Content-Type': 'application/json',
    },
    timeout: 15000,
  });
}

/**
 * Sends a text message to a WhatsApp number.
 * Supports both clean positional arguments (to, text) and raw payload objects.
 */
async function sendWhatsAppMessage(toOrPayload, text) {
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;

  let recipient = '';
  let messageText = '';
  let payload = null;

  if (typeof toOrPayload === 'object' && toOrPayload !== null) {
    payload = toOrPayload;
    recipient = payload.to || 'Unknown';
    messageText = payload.text?.body || JSON.stringify(payload);
  } else {
    recipient = toOrPayload;
    messageText = text || '';
    payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: recipient,
      type: 'text',
      text: {
        preview_url: false,
        body: messageText,
      },
    };
  }

  if (!accessToken || !phoneNumberId) {
    console.log('\n========================================');
    console.log('[WhatsApp MOCK Send]');
    console.log(`To:      ${recipient}`);
    console.log(`Message: \n${messageText}`);
    console.log('========================================\n');
    return { ok: true, mocked: true, recipient, text: messageText };
  }

  try {
    console.log(`[WhatsApp] Sending real message to ${recipient}...`);
    const client = createWhatsAppClient(phoneNumberId, accessToken);
    const response = await client.post('/messages', payload);
    const messageId = response.data?.messages?.[0]?.id;
    console.log(`[WhatsApp] Real message sent successfully! Message ID: ${messageId}`);
    return { ok: true, mocked: false, messageId };
  } catch (error) {
    console.error(`[WhatsApp] Failed to send message to ${recipient}:`, error.response?.data || error.message);
    return { ok: false, error: error.response?.data || error.message };
  }
}

/**
 * Downloads media from Meta WhatsApp Cloud API by media ID.
 */
async function downloadWhatsAppMedia(mediaId) {
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;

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
 * Sends a local image file as a WhatsApp image message.
 */
async function sendWhatsAppImageFromFile(to, filePath, caption) {
  if (!fs.existsSync(filePath)) {
    console.error(`[WhatsApp] Image file not found: ${filePath}`);
    return { ok: false, error: 'Image file not found' };
  }

  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;

  if (!accessToken || !phoneNumberId) {
    console.log('\n========================================');
    console.log('[WhatsApp MOCK Image Send from File]');
    console.log(`To:      ${to}`);
    console.log(`File:    ${filePath}`);
    console.log(`Caption: ${caption || ''}`);
    console.log('========================================\n');
    return { ok: true, mocked: true, recipient: to, filePath };
  }

  try {
    console.log(`[WhatsApp] Uploading image to media endpoint: ${filePath}`);
    const fileBuffer = fs.readFileSync(filePath);
    const filename = path.basename(filePath);

    const form = new FormData();
    form.append('file', fileBuffer, {
      filename,
      contentType: 'image/jpeg',
    });
    form.append('messaging_product', 'whatsapp');
    form.append('type', 'image/jpeg');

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
    console.log(`[WhatsApp] QR image sent to ${to}. Message ID: ${sentId}`);
    return { ok: true, mocked: false, messageId: sentId };
  } catch (error) {
    console.error(`[WhatsApp] Failed to send image to ${to}:`, error.response?.data || error.message);
    return { ok: false, error: error.response?.data || error.message };
  }
}

module.exports = {
  sendWhatsAppMessage,
  sendWhatsAppImageFromFile,
  downloadWhatsAppMedia,
};
