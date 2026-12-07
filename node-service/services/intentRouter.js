const { getPool, query } = require('./db');
const { createPythonServiceClient } = require('./pythonClient');
const {
  sendWhatsAppMessage,
  sendWhatsAppButtons,
  sendWhatsAppList,
} = require('./whatsapp');
const orderService = require('./orderService');
const memoryService = require('./memoryService');

const pythonClient = createPythonServiceClient();

const CATALOG_QUERY_REGEX = /\b(menu|catalog|catalogue|list|all\s+items|what\s+do\s+you\s+have|available\s+items|view\s+menu)\b/i;

class IntentRouterService {
  async processIncomingMessage(text, customerPhone, customerName, meta = {}) {
    if (!text || !text.trim()) {
      return { success: false, reason: 'Empty message text' };
    }

    const cleanPhone = customerPhone || '919876543210';
    const cleanName = customerName || 'Customer';
    const interactiveId = meta.interactiveId || '';

    console.log('\n========================================');
    console.log('[IntentRouter] Processing Message');
    console.log(`  From:   ${cleanName} (${cleanPhone})`);
    console.log(`  Text:   "${text}"${interactiveId ? ` [btn:${interactiveId}]` : ''}`);
    console.log('========================================');

    // 1. Load short-term turns, long-term preferences, draft_cart, and recent orders from Neon
    const memoryContext = await memoryService.getCustomerContext(cleanPhone);
    const hasDraftCart = Array.isArray(memoryContext.draft_cart) && memoryContext.draft_cart.length > 0;

    // 2. Fast-path interactive button taps (no extra LLM round trip needed)
    if (interactiveId === 'confirm_draft_cart' && hasDraftCart) {
      await memoryService.saveCustomerMemory(cleanPhone, cleanName, {
        userText: text,
        assistantReply: 'Confirmed order from cart.',
        draftCart: [],
      });
      return orderService.processIncomingOrder(memoryContext.draft_cart, cleanPhone, cleanName);
    }

    if (interactiveId === 'cancel_draft_cart' && hasDraftCart) {
      const cancelMsg = 'No problem! I cleared your cart. Tell me anytime if you want to order something else! 😊';
      await memoryService.saveCustomerMemory(cleanPhone, cleanName, {
        userText: text,
        assistantReply: cancelMsg,
        draftCart: [],
      });
      await sendWhatsAppMessage(cleanPhone, cancelMsg);
      return { success: true, intent: 'cart_cleared' };
    }

    if (interactiveId === 'view_menu') {
      const sent = await this.sendCatalogList(cleanPhone, cleanName, text);
      if (sent) return { success: true, intent: 'product_query' };
    }

    if (interactiveId === 'track_order') {
      return this.handleOrderStatus(cleanPhone, cleanName, text);
    }

    // 3. Call Python AI pipeline with memory context
    const result = await pythonClient.parseIntent(text, cleanPhone, memoryContext);
    console.log('[IntentRouter] Result:', JSON.stringify(result, null, 2));

    const intent = result.intent || 'greeting';
    const reply = result.reply || 'Sorry, I had trouble understanding that. Please try again.';
    const items = result.items || [];

    // 4. Handle order confirmation of an existing draft cart
    if (intent === 'confirm_order') {
      if (hasDraftCart) {
        await memoryService.saveCustomerMemory(cleanPhone, cleanName, {
          userText: text,
          assistantReply: 'Order confirmed! Generating your bill now.',
          memoryUpdates: result.memory_updates,
          draftCart: [],
        });
        return orderService.processIncomingOrder(memoryContext.draft_cart, cleanPhone, cleanName);
      }
      const emptyCartMsg = "Your cart is currently empty! Tell me what groceries you'd like to order (for example: *2kg atta and 1 litre oil*). 🛒";
      await sendWhatsAppMessage(cleanPhone, emptyCartMsg);
      return { success: true, intent: 'confirm_order' };
    }

    // 5. Handle cancellation (draft cart first, otherwise latest pending order)
    if (intent === 'cancel_order') {
      if (hasDraftCart) {
        const clearedMsg = 'No problem! I cleared your draft cart. Let me know whenever you want to order! 😊';
        await memoryService.saveCustomerMemory(cleanPhone, cleanName, {
          userText: text,
          assistantReply: clearedMsg,
          memoryUpdates: result.memory_updates,
          draftCart: [],
        });
        await sendWhatsAppMessage(cleanPhone, clearedMsg);
        return { success: true, intent: 'cart_cleared' };
      }
      await memoryService.saveCustomerMemory(cleanPhone, cleanName, {
        userText: text,
        assistantReply: 'Requested cancellation of latest order.',
        memoryUpdates: result.memory_updates,
      });
      return orderService.cancelLatestOrder(cleanPhone);
    }

    // 6. Save turn + update draft_cart if placing an order
    const nextDraftCart = intent === 'place_order' && items.length > 0 ? items : undefined;
    if (result.guardrail_passed !== false) {
      await memoryService.saveCustomerMemory(cleanPhone, cleanName, {
        userText: text,
        assistantReply: reply,
        memoryUpdates: result.memory_updates,
        draftCart: nextDraftCart,
      });
    }

    // 7. Send rich interactive WhatsApp responses based on intent
    if (intent === 'place_order' && items.length > 0) {
      await sendWhatsAppButtons(
        cleanPhone,
        reply,
        [
          { id: 'confirm_draft_cart', title: '✅ Confirm Order' },
          { id: 'cancel_draft_cart', title: '❌ Cancel' },
        ],
        'Tap Confirm to place your order'
      );
      return { success: true, intent: 'draft_cart_updated', itemsCount: items.length };
    }

    if (intent === 'greeting' || (intent === 'faq' && reply.includes('Welcome to *pikk*'))) {
      await sendWhatsAppButtons(
        cleanPhone,
        reply,
        [
          { id: 'view_menu', title: '🛒 View Menu' },
          { id: 'track_order', title: '📦 Track Order' },
          { id: 'store_info', title: '🕒 Store Info' },
        ]
      );
      return { success: true, intent: 'greeting' };
    }

    if (intent === 'product_query' && CATALOG_QUERY_REGEX.test(text)) {
      const sentList = await this.sendCatalogList(cleanPhone, cleanName, text, reply);
      if (sentList) return { success: true, intent };
    }

    if (reply) {
      await sendWhatsAppMessage(cleanPhone, reply);
    }

    if (intent === 'order_status') {
      return this.handleOrderStatus(cleanPhone, cleanName, text, false);
    }

    return { success: true, intent };
  }

  async sendCatalogList(phone, name, userText, fallbackReply = '') {
    if (!getPool()) return false;
    try {
      const { rows } = await query(
        `SELECT id, name, price, stock_quantity, unit
         FROM products
         WHERE stock_quantity > 0
         ORDER BY name ASC
         LIMIT 10`
      );
      if (!rows || rows.length === 0) return false;

      const listRows = rows.map((p) => ({
        id: `prod_${p.id}`,
        title: p.name,
        description: `₹${Number(p.price)}/${p.unit} • ${Number(p.stock_quantity)} ${p.unit} in stock`,
      }));

      await sendWhatsAppList(
        phone,
        'pikk Store Catalog 🛒',
        'Tap any item below to check it, or simply type what you need (e.g. "2kg atta and 1 litre oil").',
        'View Items',
        [{ title: 'Available Groceries', rows: listRows }],
        'Open daily 8 AM – 10 PM'
      );

      await memoryService.saveCustomerMemory(phone, name, {
        userText,
        assistantReply: fallbackReply || `Shared ${rows.length} available items from store catalog.`,
      });
      return true;
    } catch (err) {
      console.warn('[IntentRouter] Catalog list send failed:', err.message);
      return false;
    }
  }

  async handleOrderStatus(phone, name = 'Customer', userText = 'Track Order', saveMemory = true) {
    if (!getPool()) {
      return { success: false, intent: 'order_status', error: 'Database unavailable' };
    }

    const orderRes = await query(
      `SELECT id, status, total_amount, created_at
       FROM orders
       WHERE customer_phone = $1
       ORDER BY created_at DESC
       LIMIT 1`,
      [phone]
    );

    const latestOrder = orderRes.rows[0];
    let msg;
    if (latestOrder) {
      const statusIcon = latestOrder.status === 'pending' ? '⏳' : '✅';
      msg = `*Your Latest Order* ${statusIcon}\n\n*Order ID:* #${latestOrder.id}\n*Status:* ${latestOrder.status.toUpperCase()}\n*Amount:* ₹${Number(latestOrder.total_amount).toFixed(2)}\n*Placed on:* ${new Date(latestOrder.created_at).toLocaleString()}`;
    } else {
      msg = "I couldn't find any orders under your number yet. Tap *View Menu* or send your grocery list anytime! 🛒";
    }

    await sendWhatsAppMessage(phone, msg);

    if (saveMemory) {
      await memoryService.saveCustomerMemory(phone, name, {
        userText,
        assistantReply: msg,
      });
    }

    return { success: true, intent: 'order_status' };
  }
}

module.exports = new IntentRouterService();
