const path = require('path');
const { getPool, query } = require('./db');
const { sendWhatsAppMessage, sendWhatsAppImageFromFile } = require('./whatsapp');
const { addNotification } = require('./notificationStore');

const QR_IMAGE_PATH = path.join(__dirname, '..', 'assets', 'qr_image.png.jpeg');

/**
 * Service to orchestrate business logic for processing user orders via Neon Postgres.
 */
class OrderService {
  async processIncomingOrder(items, customerPhone, customerName) {
    if (!items || items.length === 0) {
      await sendWhatsAppMessage(customerPhone, "Please specify what you want to order. For example: '2kg atta'.");
      return { success: false, reason: 'Empty items' };
    }

    const cleanPhone = customerPhone || '919876543210';
    const cleanName = customerName || 'Customer';

    console.log('\n========================================');
    console.log('[OrderService] Order Pipeline');
    console.log(`From: ${cleanName} (${cleanPhone})`);
    console.log('========================================');

    if (!getPool()) {
      console.error('[OrderService] Neon DB pool is not initialized!');
      return { success: false, error: 'Database unavailable' };
    }

    try {
      const { rows } = await query(
        'SELECT create_order_atomic($1, $2, $3::jsonb) AS result',
        [cleanPhone, cleanName, JSON.stringify(items)]
      );

      const data = rows[0]?.result || {};
      const ok = Boolean(data.ok);
      const orderId = data.order_id;
      const totalAmount = Number(data.total_amount || 0);
      const validItems = data.valid_items || [];
      const outOfStockItems = data.out_of_stock_items || [];
      const notFoundItems = data.not_found_items || [];

      if (!ok || validItems.length === 0) {
        console.log('[OrderService] Order aborted: no items can be supplied.');
        let outOfStockAlerts = '';
        if (outOfStockItems.length > 0) {
          outOfStockAlerts +=
            '\n⚠️ *Out of Stock:*\n' +
            outOfStockItems.map(i => `- ${i.name} (${i.requestedQty} requested, only ${i.availableQty} available)`).join('\n');
        }
        if (notFoundItems.length > 0) {
          outOfStockAlerts +=
            '\n❌ *Not Available:*\n' +
            notFoundItems.map(i => `- ${i.name} (does not exist in our shop)`).join('\n');
        }

        const failureReply = `🛒 *Order Alert - pikk*\n\nSorry, we could not place your order because the items are unavailable:\n${outOfStockAlerts}\n\nPlease try again with different items or quantities! 🙏`;
        await sendWhatsAppMessage(cleanPhone, failureReply);

        return { success: false, reason: 'items_unavailable' };
      }

      await this._emitNotifications(orderId, validItems, outOfStockItems, notFoundItems);

      const itemLinesText = validItems
        .map(i => `- ${Number(i.quantity).toFixed(1)} ${i.unit} *${i.name}* @ ₹${Number(i.unit_price)}/${i.unit} = ₹${Number(i.line_total).toFixed(2)}`)
        .join('\n');

      let alertsText = '';
      if (outOfStockItems.length > 0) {
        alertsText +=
          '\n\n⚠️ *Out of Stock Items (Excluded):*\n' +
          outOfStockItems.map(i => `- ${i.name} (Requested ${i.requestedQty}, only ${i.availableQty} available)`).join('\n');
      }
      if (notFoundItems.length > 0) {
        alertsText +=
          '\n\n❌ *Not Available Items (Excluded):*\n' +
          notFoundItems.map(i => `- ${i.name}`).join('\n');
      }

      const receiptMessage = `🛒 *Order Placed Successfully!*

Dhanyawad! Aapka order receive ho gaya hai.

*Order ID:* #${orderId}
*Status:* Pending (Tayar kiya ja raha hai)

*Items Ordered:*
${itemLinesText}

*Total Amount:* ₹${totalAmount.toFixed(2)}${alertsText}

Ham aapko notify karenge jab order delivery ke liye nikalega! 🛵`;

      await sendWhatsAppMessage(cleanPhone, receiptMessage);

      const qrCaption = `Scan to pay ₹${totalAmount.toFixed(2)} for Order #${orderId}`;
      await sendWhatsAppImageFromFile(cleanPhone, QR_IMAGE_PATH, qrCaption);

      return {
        success: true,
        orderId,
        totalAmount,
        validItemsCount: validItems.length,
      };
    } catch (err) {
      console.error('[OrderService] Transaction flow crashed:', err.message);
      const systemErrorMsg =
        '⚠️ *pikk System Alert*\n\nSorry, we encountered a technical issue while processing your order. Please try again.';
      await sendWhatsAppMessage(cleanPhone, systemErrorMsg);
      return { success: false, error: err.message };
    }
  }

  async _emitNotifications(orderId, validItems, outOfStockItems, notFoundItems) {
    for (const item of validItems) {
      const remaining = Number(item.remaining_stock);
      const reorderLevel = Number(item.reorder_level);

      if (remaining === 0) {
        await addNotification('out_of_stock', `${item.name} is now out of stock`, {
          id: item.product_id,
          name: item.name,
          stock: 0,
          unit: item.unit,
        });
      } else if (remaining <= reorderLevel) {
        await addNotification(
          'low_stock',
          `${item.name} is low on stock: ${remaining} ${item.unit} remaining (reorder at ${reorderLevel})`,
          {
            id: item.product_id,
            name: item.name,
            stock: remaining,
            reorderLevel,
            unit: item.unit,
          }
        );
      }
    }

    if (outOfStockItems.length > 0) {
      const names = outOfStockItems.map(i => i.name).join(', ');
      await addNotification('order_alert', `Order #${orderId}: ${names} excluded — requested quantity exceeds available stock`, null);
    }

    if (notFoundItems.length > 0) {
      const names = notFoundItems.map(i => i.name).join(', ');
      await addNotification('order_alert', `Order #${orderId}: ${names} not found in catalog`, null);
    }
  }
}

module.exports = new OrderService();
