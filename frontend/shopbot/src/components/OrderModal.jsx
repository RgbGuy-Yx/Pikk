import { X } from 'lucide-react';
import { STATUS_CONFIG } from '../constants/dashboard';
import AddressText from './AddressText';

export default function OrderModal({ order, onClose, onUpdateStatus }) {
  const steps = ['pending', 'packaged', 'shipped', 'delivered'];
  const currentIdx = steps.indexOf(order.status === 'cancelled' ? '' : order.status);
  const deliveryAddress = order.delivery_address || order.customers?.delivery_address || null;

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Order #{order.id}</h2>
          <button className="btn-icon" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="modal-body">
          <div className="info-row"><span className="muted">Customer</span><span>{order.customers?.name || 'Customer'}</span></div>
          <div className="info-row"><span className="muted">Phone</span><span className="mono">{order.customer_phone}</span></div>
          <div className="info-row info-row-addr">
            <span className="muted">Delivery Address</span>
            <span className="info-addr-val"><AddressText address={deliveryAddress} /></span>
          </div>
          <div className="info-row"><span className="muted">Date</span><span>{new Date(order.created_at).toLocaleString()}</span></div>
          <div className="info-row"><span className="muted">Total</span><span className="mono fw-500">{'\u20B9'}{Number(order.total_amount).toFixed(2)}</span></div>

          {order.status !== 'cancelled' && currentIdx >= 0 && (
            <div className="progress">
              {steps.map((s, i) => (
                <div key={s} className={`prog-step ${i <= currentIdx ? 'done' : ''}`}>
                  <div className="prog-dot" />
                  <span>{STATUS_CONFIG[s]?.label}</span>
                </div>
              ))}
            </div>
          )}

          <h4 className="section-title">Items</h4>
          <div className="items-list">
            {order.order_items?.map((item, i) => (
              <div key={i} className="item-row">
                <span style={{ flex: 1 }}>{item.products?.name}</span>
                <span className="muted">{item.quantity} {item.products?.unit}</span>
                <span className="mono">{'\u20B9'}{(Number(item.unit_price) * Number(item.quantity)).toFixed(0)}</span>
              </div>
            ))}
          </div>

          <h4 className="section-title">Update Status</h4>
          <div className="status-btns">
            {Object.entries(STATUS_CONFIG).map(([key, cfg]) => (
              <button
                key={key}
                className={`status-btn ${order.status === key ? 'current' : ''}`}
                disabled={order.status === key}
                onClick={() => onUpdateStatus(order.id, key)}
              >
                <cfg.icon size={12} />{cfg.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
