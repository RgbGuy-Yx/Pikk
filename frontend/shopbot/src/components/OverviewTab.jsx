import {
  AlertTriangle,
  Bell,
  Boxes,
  IndianRupee,
  Package,
  ShoppingCart,
  TrendingUp,
  UserCheck,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { DONUT_COLORS, STATUS_CONFIG } from '../constants/dashboard';

function ChartTooltip({ active, payload, label, prefix = '' }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tooltip">
      <span className="chart-tooltip-label">{label}</span>
      <span className="chart-tooltip-value">
        {prefix}
        {payload[0].value.toLocaleString()}
      </span>
    </div>
  );
}

export default function OverviewTab({ analytics, inventory, openEditProduct }) {
  const salesData = analytics.salesTimeline.map(d => ({
    date: d.date.slice(5),
    revenue: d.revenue,
  }));

  const statusData = Object.entries(analytics.statusDistribution)
    .filter(([, v]) => v > 0)
    .map(([key, value]) => ({
      name: STATUS_CONFIG[key]?.label || key,
      value,
      color: DONUT_COLORS[key] || '#888',
    }));

  const totalOrders = statusData.reduce((s, d) => s + d.value, 0);

  const productData = analytics.popularProducts.map(p => ({
    name: p.name,
    revenue: p.revenue,
    quantity: p.quantity,
  }));

  const inventoryHealth = inventory.map(p => ({
    name: p.name,
    stock: Number(p.stock_quantity),
    reorder: Number(p.reorder_level),
    isLow: Number(p.stock_quantity) <= Number(p.reorder_level),
  }));

  return (
    <>
      <div className="stats">
        <div className="stat">
          <div className="stat-icon green"><IndianRupee size={18} /></div>
          <div>
            <span className="stat-label">Revenue</span>
            <span className="stat-value">{'₹'}{analytics.summary.totalRevenue.toFixed(0)}</span>
          </div>
        </div>
        <div className="stat">
          <div className="stat-icon blue"><ShoppingCart size={18} /></div>
          <div>
            <span className="stat-label">Orders</span>
            <span className="stat-value">{analytics.summary.totalOrders}</span>
          </div>
        </div>
        <div className="stat">
          <div className="stat-icon purple"><UserCheck size={18} /></div>
          <div>
            <span className="stat-label">Customers</span>
            <span className="stat-value">{analytics.summary.totalCustomers}</span>
          </div>
        </div>
        <div className="stat">
          <div className="stat-icon red"><Bell size={18} /></div>
          <div>
            <span className="stat-label">Low Stock</span>
            <span className="stat-value">{analytics.summary.lowStockAlerts}</span>
          </div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <h3 className="card-title"><TrendingUp size={14} />Sales Timeline</h3>
          <div className="chart-container">
            <ResponsiveContainer width="100%" height={220}>
              <AreaChart data={salesData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <defs>
                  <linearGradient id="salesGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#171717" stopOpacity={0.12} />
                    <stop offset="100%" stopColor="#171717" stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#eaeaea" vertical={false} />
                <XAxis
                  dataKey="date"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 11, fill: '#999', fontFamily: "'JetBrains Mono', monospace" }}
                  dy={8}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 11, fill: '#999', fontFamily: "'JetBrains Mono', monospace" }}
                  tickFormatter={v => `₹${v}`}
                  dx={-4}
                />
                <Tooltip content={<ChartTooltip prefix="₹" />} />
                <Area
                  type="monotone"
                  dataKey="revenue"
                  stroke="#171717"
                  strokeWidth={2}
                  fill="url(#salesGradient)"
                  dot={{ r: 3, fill: '#171717', strokeWidth: 0 }}
                  activeDot={{ r: 5, fill: '#171717', strokeWidth: 2, stroke: '#fff' }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card">
          <h3 className="card-title"><Package size={14} />Order Status</h3>
          <div className="donut-wrapper">
            <div className="donut-chart">
              <ResponsiveContainer width="100%" height={180}>
                <PieChart>
                  <Pie
                    data={statusData}
                    cx="50%"
                    cy="50%"
                    innerRadius={52}
                    outerRadius={76}
                    paddingAngle={3}
                    dataKey="value"
                    stroke="none"
                  >
                    {statusData.map((entry, i) => (
                      <Cell key={i} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      return (
                        <div className="chart-tooltip">
                          <span className="chart-tooltip-label">{payload[0].name}</span>
                          <span className="chart-tooltip-value">{payload[0].value} orders</span>
                        </div>
                      );
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
              <div className="donut-center">
                <span className="donut-total">{totalOrders}</span>
                <span className="donut-label">total</span>
              </div>
            </div>
            <div className="donut-legend">
              {statusData.map((d, i) => (
                <div key={i} className="legend-item">
                  <span className="legend-dot" style={{ background: d.color }} />
                  <span className="legend-name">{d.name}</span>
                  <span className="legend-value">{d.value}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <h3 className="card-title"><TrendingUp size={14} />Top Products</h3>
          <div className="chart-container">
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={productData} layout="vertical" margin={{ top: 4, right: 8, left: 4, bottom: 0 }}>
                <defs>
                  <linearGradient id="barGradient" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="#007cf0" />
                    <stop offset="50%" stopColor="#7928ca" />
                    <stop offset="100%" stopColor="#ff0080" />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#eaeaea" horizontal={false} />
                <XAxis
                  type="number"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 11, fill: '#999', fontFamily: "'JetBrains Mono', monospace" }}
                  tickFormatter={v => `₹${v}`}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 12, fill: '#171717', fontWeight: 500 }}
                  width={48}
                />
                <Tooltip content={<ChartTooltip prefix="₹" />} />
                <Bar dataKey="revenue" fill="url(#barGradient)" radius={[0, 4, 4, 0]} barSize={18} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card">
          <h3 className="card-title"><Boxes size={14} />Inventory Health</h3>
          <div className="chart-container">
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={inventoryHealth} layout="vertical" margin={{ top: 4, right: 8, left: 4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#eaeaea" horizontal={false} />
                <XAxis
                  type="number"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 11, fill: '#999', fontFamily: "'JetBrains Mono', monospace" }}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 12, fill: '#171717', fontWeight: 500 }}
                  width={48}
                />
                <Tooltip
                  content={({ active, payload, label }) => {
                    if (!active || !payload?.length) return null;
                    return (
                      <div className="chart-tooltip">
                        <span className="chart-tooltip-label">{label}</span>
                        {payload.map((p, i) => (
                          <span key={i} className="chart-tooltip-value" style={{ color: p.color }}>
                            {p.name === 'stock' ? 'Stock' : 'Reorder'}: {p.value}
                          </span>
                        ))}
                      </div>
                    );
                  }}
                />
                <Bar dataKey="stock" fill="#171717" radius={[0, 4, 4, 0]} barSize={10} name="stock" />
                <Bar dataKey="reorder" fill="#eaeaea" radius={[0, 4, 4, 0]} barSize={10} name="reorder" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {analytics.lowStockProducts.length > 0 && (
        <div className="card">
          <h3 className="card-title"><AlertTriangle size={14} />Low Stock Alerts</h3>
          <div className="list">
            {analytics.lowStockProducts.map(p => (
              <div key={p.id} className="list-row alert-row">
                <span className="fw-500" style={{ flex: 1 }}>{p.name}</span>
                <span className="text-danger mono">{p.stock_quantity} {p.unit}</span>
                <span className="muted">reorder at {p.reorder_level}</span>
                <button className="btn-sm" onClick={() => openEditProduct(p)}>Restock</button>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
