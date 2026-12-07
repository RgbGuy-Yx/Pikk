import { useState, useEffect, useCallback } from 'react';
import {
  LayoutDashboard,
  Package,
  ShoppingCart,
  Users,
  RefreshCw,
  Search,
  Plus,
  Pencil,
  Trash2,
  AlertTriangle,
  Boxes,
  Bell,
  ChevronRight,
  CircleCheck,
  CircleX,
  Clock,
  Loader2,
  CircleAlert,
} from 'lucide-react';
import OverviewTab from './components/OverviewTab';
import OrderModal from './components/OrderModal';
import ProductModal from './components/ProductModal';
import AddressText from './components/AddressText';
import {
  MOCK_ANALYTICS,
  MOCK_INVENTORY,
  MOCK_ORDERS,
  STATUS_CONFIG,
} from './constants/dashboard';
import { api } from './services/api';
import './App.css';

const EMPTY_PRODUCT = { name: '', price: '', stock_quantity: '', reorder_level: '', unit: 'piece' };

function App() {
  const [activeTab, setActiveTab] = useState('overview');
  const [orders, setOrders] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [inventory, setInventory] = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [connectionMode, setConnectionMode] = useState('Checking...');
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [isProductModalOpen, setIsProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);
  const [newProduct, setNewProduct] = useState(EMPTY_PRODUCT);
  const [orderFilter, setOrderFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [showNotifications, setShowNotifications] = useState(false);

  const fetchNotifications = useCallback(async () => {
    try {
      const data = await api.getNotifications();
      setNotifications(data.notifications);
      setUnreadCount(data.unreadCount);
    } catch {
      // Notifications unavailable in offline mode
    }
  }, []);

  const markNotificationRead = async (id) => {
    try {
      await api.markNotificationRead(id);
      setNotifications(prev => prev.map(n => (n.id === id ? { ...n, read: true } : n)));
      setUnreadCount(prev => Math.max(0, prev - 1));
    } catch {
      // Ignore errors
    }
  };

  const clearReadNotifications = async () => {
    try {
      await api.clearReadNotifications();
      setNotifications(prev => prev.filter(n => !n.read));
    } catch {
      // Ignore errors
    }
  };

  const loadDashboard = useCallback(async () => {
    try {
      const healthRes = await api.checkHealth();
      if (healthRes && healthRes.ok) {
        setConnectionMode('Live');
        const [ordersData, inventoryData, analyticsData, customersData] = await Promise.all([
          api.getOrders(),
          api.getInventory(),
          api.getAnalytics(),
          api.getCustomers().catch(() => null),
        ]);
        setOrders(ordersData);
        setInventory(inventoryData);
        setAnalytics(analyticsData);
        setCustomers(Array.isArray(customersData) ? customersData : []);
        fetchNotifications();
      } else {
        setConnectionMode('Offline');
        setOrders(MOCK_ORDERS);
        setInventory(MOCK_INVENTORY);
        setAnalytics(MOCK_ANALYTICS);
        setCustomers([]);
      }
    } catch {
      setConnectionMode('Offline');
      setOrders(MOCK_ORDERS);
      setInventory(MOCK_INVENTORY);
      setAnalytics(MOCK_ANALYTICS);
      setCustomers([]);
    } finally {
      setLoading(false);
    }
  }, [fetchNotifications]);

  const fetchData = () => {
    setLoading(true);
    loadDashboard();
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadDashboard();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadDashboard]);

  useEffect(() => {
    if (!showNotifications) return;
    const handler = (e) => {
      if (!e.target.closest('.notification-wrapper')) {
        setShowNotifications(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showNotifications]);

  const handleUpdateStatus = async (orderId, newStatus) => {
    try {
      if (connectionMode === 'Live') {
        await api.updateOrderStatus(orderId, newStatus);
      }
      setOrders(prev => prev.map(o => (o.id === orderId ? { ...o, status: newStatus } : o)));
      if (selectedOrder?.id === orderId) {
        setSelectedOrder(prev => ({ ...prev, status: newStatus }));
      }
      if (connectionMode === 'Live') {
        api.getAnalytics().then(setAnalytics).catch(() => {});
      }
    } catch (err) {
      alert(`Error: ${err.message}`);
    }
  };

  const handleProductSubmit = async (e) => {
    e.preventDefault();
    try {
      if (editingProduct) {
        if (connectionMode === 'Live') {
          const updated = await api.updateProduct(editingProduct.id, newProduct);
          setInventory(prev => prev.map(p => (p.id === editingProduct.id ? updated : p)));
        } else {
          setInventory(prev =>
            prev.map(p =>
              p.id === editingProduct.id
                ? {
                    ...p,
                    ...newProduct,
                    price: Number(newProduct.price),
                    stock_quantity: Number(newProduct.stock_quantity),
                    reorder_level: Number(newProduct.reorder_level),
                  }
                : p
            )
          );
        }
      } else if (connectionMode === 'Live') {
        const created = await api.createProduct(newProduct);
        setInventory(prev => [...prev, created]);
      } else {
        setInventory(prev => [
          ...prev,
          {
            id: Date.now(),
            ...newProduct,
            price: Number(newProduct.price),
            stock_quantity: Number(newProduct.stock_quantity),
            reorder_level: Number(newProduct.reorder_level),
          },
        ]);
      }
      setIsProductModalOpen(false);
      setEditingProduct(null);
      setNewProduct(EMPTY_PRODUCT);
    } catch (err) {
      alert(`Error: ${err.message}`);
    }
  };

  const handleDeleteProduct = async (id) => {
    if (!confirm('Delete this product?')) return;
    if (connectionMode === 'Live') await api.deleteProduct(id);
    setInventory(prev => prev.filter(p => p.id !== id));
  };

  const getCustomersList = () => {
    if (customers.length > 0) {
      return customers;
    }
    const list = {};
    orders.forEach(o => {
      const p = o.customer_phone;
      const n = o.customers?.name || 'Customer';
      const addr = o.delivery_address || o.customers?.delivery_address || null;
      if (!list[p]) {
        list[p] = { name: n, phone: p, delivery_address: addr, totalOrders: 0, totalSpent: 0, firstOrder: o.created_at };
      }
      if (!list[p].delivery_address && addr) list[p].delivery_address = addr;
      list[p].totalOrders++;
      list[p].totalSpent += Number(o.total_amount);
      if (new Date(o.created_at) < new Date(list[p].firstOrder)) list[p].firstOrder = o.created_at;
    });
    return Object.values(list);
  };

  const filteredOrders = orders.filter(o => {
    const statusMatch = orderFilter === 'all' || o.status === orderFilter;
    const q = searchQuery.toLowerCase();
    const addr = (o.delivery_address || o.customers?.delivery_address || '').toLowerCase();
    return (
      statusMatch &&
      ((o.customers?.name || '').toLowerCase().includes(q) ||
        (o.customer_phone || '').includes(q) ||
        addr.includes(q) ||
        String(o.id).includes(q))
    );
  });

  const filteredInventory = inventory.filter(p => p.name.toLowerCase().includes(searchQuery.toLowerCase()));
  const filteredCustomers = getCustomersList().filter(
    c =>
      (c.name || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (c.phone || '').includes(searchQuery) ||
      (c.delivery_address || '').toLowerCase().includes(searchQuery.toLowerCase())
  );

  const pendingCount = orders.filter(o => o.status === 'pending').length;
  const lowStockCount = inventory.filter(p => Number(p.stock_quantity) <= Number(p.reorder_level)).length;

  const tabs = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'orders', label: 'Orders', icon: Package, badge: pendingCount },
    { id: 'inventory', label: 'Inventory', icon: Boxes, badge: lowStockCount, badgeType: 'warning' },
    { id: 'customers', label: 'Customers', icon: Users },
  ];

  const openEditProduct = (p) => {
    setEditingProduct(p);
    setNewProduct({
      name: p.name,
      price: p.price,
      stock_quantity: p.stock_quantity,
      reorder_level: p.reorder_level,
      unit: p.unit,
    });
    setIsProductModalOpen(true);
  };

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <div className="brand-icon"><ShoppingCart size={16} /></div>
          <span className="brand-name">pikk</span>
        </div>
        <nav className="sidebar-nav">
          {tabs.map(item => (
            <button
              key={item.id}
              className={`nav-btn ${activeTab === item.id ? 'active' : ''}`}
              onClick={() => {
                setActiveTab(item.id);
                setSearchQuery('');
              }}
            >
              <item.icon size={16} />
              <span>{item.label}</span>
              {item.badge > 0 && <span className={`nav-badge ${item.badgeType || ''}`}>{item.badge}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className={`conn-dot ${connectionMode === 'Live' ? 'live' : ''}`} />
          <span>{connectionMode}</span>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <h1 className="page-title">{activeTab.charAt(0).toUpperCase() + activeTab.slice(1)}</h1>
          <div className="topbar-actions">
            <div className="notification-wrapper">
              <button className="btn-icon" onClick={() => setShowNotifications(prev => !prev)} title="Notifications">
                <Bell size={14} />
                {unreadCount > 0 && <span className="notif-badge">{unreadCount}</span>}
              </button>
              {showNotifications && (
                <div className="notif-panel">
                  <div className="notif-header">
                    <span className="notif-title">Notifications</span>
                    {notifications.some(n => n.read) && (
                      <button className="notif-clear" onClick={clearReadNotifications}>Clear read</button>
                    )}
                  </div>
                  <div className="notif-list">
                    {notifications.length === 0 ? (
                      <div className="notif-empty">No notifications</div>
                    ) : (
                      notifications.map(n => (
                        <div
                          key={n.id}
                          className={`notif-item ${n.read ? '' : 'unread'} ${n.type}`}
                          onClick={() => !n.read && markNotificationRead(n.id)}
                        >
                          <div className="notif-icon">
                            {n.type === 'out_of_stock' && <CircleX size={14} />}
                            {n.type === 'low_stock' && <AlertTriangle size={14} />}
                            {n.type === 'order_alert' && <CircleAlert size={14} />}
                          </div>
                          <div className="notif-content">
                            <span className="notif-msg">{n.message}</span>
                            <span className="notif-time">{new Date(n.createdAt).toLocaleTimeString()}</span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
            <button className="btn-icon" onClick={fetchData} title="Refresh"><RefreshCw size={14} /></button>
          </div>
        </header>

        {loading ? (
          <div className="loader"><Loader2 size={24} className="spin" /><span>Loading…</span></div>
        ) : (
          <div className="content">
            {activeTab === 'overview' && analytics && (
              <OverviewTab analytics={analytics} inventory={inventory} openEditProduct={openEditProduct} />
            )}

            {activeTab === 'orders' && (
              <>
                <div className="toolbar">
                  <div className="search">
                    <Search size={14} />
                    <input placeholder="Search orders…" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
                  </div>
                  <div className="pills">
                    {['all', 'pending', 'packaged', 'shipped', 'delivered', 'cancelled'].map(s => (
                      <button
                        key={s}
                        className={`pill ${orderFilter === s ? 'active' : ''}`}
                        onClick={() => setOrderFilter(s)}
                      >
                        {s === 'all' ? 'All' : STATUS_CONFIG[s]?.label || s}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="table-card">
                  <table>
                    <thead>
                      <tr><th>ID</th><th>Customer</th><th>Delivery Address</th><th>Items</th><th>Total</th><th>Date</th><th>Status</th><th /></tr>
                    </thead>
                    <tbody>
                      {filteredOrders.length === 0 ? (
                        <tr><td colSpan={8} className="empty">No orders found</td></tr>
                      ) : (
                        filteredOrders.map(o => {
                          const items = o.order_items?.reduce((s, i) => s + Number(i.quantity), 0) || 0;
                          const St = STATUS_CONFIG[o.status]?.icon || Clock;
                          const addr = o.delivery_address || o.customers?.delivery_address || null;
                          return (
                            <tr key={o.id} onClick={() => setSelectedOrder(o)} className="clickable">
                              <td className="mono">#{o.id}</td>
                              <td>{o.customers?.name || 'Customer'}</td>
                              <td><AddressText address={addr} compact /></td>
                              <td>{items}</td>
                              <td className="mono">{'\u20B9'}{Number(o.total_amount).toFixed(0)}</td>
                              <td className="muted">{new Date(o.created_at).toLocaleDateString()}</td>
                              <td>
                                <span
                                  className="status"
                                  style={{
                                    color: STATUS_CONFIG[o.status]?.color,
                                    background: `${STATUS_CONFIG[o.status]?.color}14`,
                                  }}
                                >
                                  <St size={12} />{STATUS_CONFIG[o.status]?.label}
                                </span>
                              </td>
                              <td><ChevronRight size={14} className="muted" /></td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {activeTab === 'inventory' && (
              <>
                <div className="toolbar">
                  <div className="search">
                    <Search size={14} />
                    <input placeholder="Search products…" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
                  </div>
                  <button
                    className="btn-primary"
                    onClick={() => {
                      setEditingProduct(null);
                      setNewProduct(EMPTY_PRODUCT);
                      setIsProductModalOpen(true);
                    }}
                  >
                    <Plus size={14} />Add Product
                  </button>
                </div>
                <div className="table-card">
                  <table>
                    <thead>
                      <tr><th>Product</th><th>Price</th><th>Stock</th><th>Reorder</th><th>Unit</th><th>Status</th><th>Actions</th></tr>
                    </thead>
                    <tbody>
                      {filteredInventory.length === 0 ? (
                        <tr><td colSpan={7} className="empty">No products found</td></tr>
                      ) : (
                        filteredInventory.map(p => {
                          const low = Number(p.stock_quantity) <= Number(p.reorder_level);
                          return (
                            <tr key={p.id} className={low ? 'low-stock' : ''}>
                              <td className="fw-500">{p.name}</td>
                              <td className="mono">{'\u20B9'}{Number(p.price).toFixed(0)}</td>
                              <td className={low ? 'text-danger' : 'text-success'}>{p.stock_quantity}</td>
                              <td className="muted">{p.reorder_level}</td>
                              <td className="mono">{p.unit}</td>
                              <td>
                                {low ? (
                                  <span className="status" style={{ color: '#ee0000', background: '#ee000014' }}>
                                    <AlertTriangle size={12} />Low
                                  </span>
                                ) : (
                                  <span className="status" style={{ color: '#0070f3', background: '#0070f314' }}>
                                    <CircleCheck size={12} />OK
                                  </span>
                                )}
                              </td>
                              <td>
                                <div className="row-actions">
                                  <button className="btn-icon-sm" onClick={() => openEditProduct(p)}><Pencil size={14} /></button>
                                  <button className="btn-icon-sm danger" onClick={() => handleDeleteProduct(p.id)}><Trash2 size={14} /></button>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {activeTab === 'customers' && (
              <>
                <div className="toolbar">
                  <div className="search">
                    <Search size={14} />
                    <input placeholder="Search customers…" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
                  </div>
                </div>
                <div className="table-card">
                  <table>
                    <thead>
                      <tr><th>Name</th><th>Phone</th><th>Delivery Address</th><th>First Order</th><th>Orders</th><th>Spent</th></tr>
                    </thead>
                    <tbody>
                      {filteredCustomers.length === 0 ? (
                        <tr><td colSpan={6} className="empty">No customers found</td></tr>
                      ) : (
                        filteredCustomers.map((c, i) => (
                          <tr key={i}>
                            <td className="fw-500">{c.name}</td>
                            <td className="mono">{c.phone}</td>
                            <td><AddressText address={c.delivery_address} compact /></td>
                            <td className="muted">{new Date(c.firstOrder).toLocaleDateString()}</td>
                            <td>{c.totalOrders}</td>
                            <td className="mono">{'\u20B9'}{c.totalSpent.toFixed(0)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}
      </main>

      {selectedOrder && (
        <OrderModal order={selectedOrder} onClose={() => setSelectedOrder(null)} onUpdateStatus={handleUpdateStatus} />
      )}
      {isProductModalOpen && (
        <ProductModal
          product={editingProduct}
          newProduct={newProduct}
          setNewProduct={setNewProduct}
          onSubmit={handleProductSubmit}
          onClose={() => {
            setIsProductModalOpen(false);
            setEditingProduct(null);
          }}
        />
      )}
    </div>
  );
}

export default App;
