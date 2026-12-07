const { getPool, query } = require('./db');
const { createPythonServiceClient } = require('./pythonClient');
const { sendWhatsAppMessage } = require('./whatsapp');
const orderService = require('./orderService');
const memoryService = require('./memoryService');

const pythonClient = createPythonServiceClient();

class IntentRouterService {
  async processIncomingMessage(text, customerPhone, customerName) {
    if (!text || !text.trim()) {
      return { success: false, reason: 'Empty message text' };
    }

    const cleanPhone = customerPhone || '919876543210';
    const cleanName = customerName || 'Customer';

    console.log('\n========================================');
    console.log('[IntentRouter] Processing Message');
    console.log(`  From:   ${cleanName} (${cleanPhone})`);
    console.log(`  Text:   "${text}"`);
    console.log('========================================');

    // 1. Load short-term turns, long-term preferences, and recent orders from Neon
    const memoryContext = await memoryService.getCustomerContext(cleanPhone);

    // 2. Call Python AI pipeline with memory context
    const result = await pythonClient.parseIntent(text, cleanPhone, memoryContext);
    console.log('[IntentRouter] Result:', JSON.stringify(result, null, 2));

    const intent = result.intent || 'greeting';
    const reply = result.reply || 'Sorry, I had trouble understanding that. Please try again.';
    const items = result.items || [];

    // 3. Persist conversation turn and any newly extracted preferences/address
    if (result.guardrail_passed !== false) {
      await memoryService.saveCustomerMemory(cleanPhone, cleanName, {
        userText: text,
        assistantReply: reply,
        memoryUpdates: result.memory_updates,
      });
    }

    // 4. Send reply to customer
    if (reply) {
      await sendWhatsAppMessage(cleanPhone, reply);
    }

    if (intent === 'place_order' && items.length > 0) {
      console.log(`[IntentRouter] place_order with ${items.length} items. Forwarding to OrderService.`);
      return orderService.processIncomingOrder(items, cleanPhone, cleanName);
    }

    if (intent === 'order_status') {
      return this.handleOrderStatus(cleanPhone);
    }

    return { success: true, intent };
  }

  async handleOrderStatus(phone) {
    if (!getPool()) {
      return { success: false, intent: 'order_status', error: 'Database unavailable' };
    }

    const customerRes = await query('SELECT id FROM customers WHERE phone = $1 LIMIT 1', [phone]);
    if (customerRes.rows.length === 0) {
      return { success: true, intent: 'order_status' };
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
    if (latestOrder) {
      const statusIcon = latestOrder.status === 'pending' ? '...' : 'Done';
      const msg = `*Your Latest Order*\n\n*Order ID:* #${latestOrder.id}\n*Status:* ${latestOrder.status.toUpperCase()} ${statusIcon}\n*Amount:* Rs.${latestOrder.total_amount}\n*Placed on:* ${new Date(latestOrder.created_at).toLocaleString()}`;
      await sendWhatsAppMessage(phone, msg);
    }

    return { success: true, intent: 'order_status' };
  }
}

module.exports = new IntentRouterService();
