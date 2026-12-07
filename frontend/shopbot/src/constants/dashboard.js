import {
  Clock,
  PackageOpen,
  Truck,
  CircleCheck,
  CircleX,
} from 'lucide-react';

export const STATUS_CONFIG = {
  pending: { icon: Clock, color: '#f5a623', label: 'Pending' },
  packaged: { icon: PackageOpen, color: '#7928ca', label: 'Packaged' },
  shipped: { icon: Truck, color: '#0070f3', label: 'Shipped' },
  delivered: { icon: CircleCheck, color: '#50e3c2', label: 'Delivered' },
  cancelled: { icon: CircleX, color: '#ee0000', label: 'Cancelled' },
};

export const DONUT_COLORS = {
  pending: '#f5a623',
  packaged: '#7928ca',
  shipped: '#0070f3',
  delivered: '#50e3c2',
  cancelled: '#ee0000',
};

export const MOCK_ANALYTICS = {
  summary: { totalRevenue: 2430.0, totalOrders: 12, totalCustomers: 5, lowStockAlerts: 2 },
  statusDistribution: { pending: 3, packaged: 2, shipped: 4, delivered: 2, cancelled: 1 },
  lowStockProducts: [
    { id: 6, name: 'daal', price: 120, stock_quantity: 10.5, reorder_level: 12, unit: 'kg' },
    { id: 7, name: 'bread', price: 40, stock_quantity: 5, reorder_level: 8, unit: 'piece' },
  ],
  popularProducts: [
    { name: 'atta', quantity: 18, revenue: 810 },
    { name: 'oil', quantity: 6, revenue: 900 },
    { name: 'milk', quantity: 8, revenue: 480 },
    { name: 'sugar', quantity: 4, revenue: 160 },
  ],
  salesTimeline: [
    { date: '2026-06-08', revenue: 350 },
    { date: '2026-06-09', revenue: 580 },
    { date: '2026-06-10', revenue: 420 },
    { date: '2026-06-11', revenue: 680 },
    { date: '2026-06-12', revenue: 400 },
  ],
};

export const MOCK_INVENTORY = [
  { id: 1, name: 'atta', price: 45, stock_quantity: 100, reorder_level: 20, unit: 'kg' },
  { id: 2, name: 'oil', price: 150, stock_quantity: 50, reorder_level: 10, unit: 'litre' },
  { id: 3, name: 'milk', price: 60, stock_quantity: 40, reorder_level: 10, unit: 'litre' },
  { id: 4, name: 'sugar', price: 40, stock_quantity: 80, reorder_level: 15, unit: 'kg' },
  { id: 5, name: 'potato', price: 25, stock_quantity: 150, reorder_level: 30, unit: 'kg' },
  { id: 6, name: 'daal', price: 120, stock_quantity: 10.5, reorder_level: 12, unit: 'kg' },
  { id: 7, name: 'bread', price: 40, stock_quantity: 5, reorder_level: 8, unit: 'piece' },
];

export const MOCK_ORDERS = [
  {
    id: 501,
    customer_phone: '919876543210',
    delivery_address: 'Flat 402, Green Park',
    total_amount: 240,
    status: 'pending',
    created_at: '2026-06-12T10:15:30Z',
    customers: { name: 'Yuvraj', phone: '919876543210', delivery_address: 'Flat 402, Green Park' },
    order_items: [
      { quantity: 2, unit_price: 45, products: { name: 'atta', unit: 'kg' } },
      { quantity: 1, unit_price: 150, products: { name: 'oil', unit: 'litre' } },
    ],
  },
  {
    id: 502,
    customer_phone: '918888888888',
    delivery_address: 'Sector 14, Gurgaon',
    total_amount: 200,
    status: 'delivered',
    created_at: '2026-06-11T14:30:22Z',
    customers: { name: 'Aarav Sharma', phone: '918888888888', delivery_address: 'Sector 14, Gurgaon' },
    order_items: [{ quantity: 5, unit_price: 40, products: { name: 'bread', unit: 'piece' } }],
  },
  {
    id: 503,
    customer_phone: '919876543210',
    delivery_address: 'Flat 402, Green Park',
    total_amount: 540,
    status: 'shipped',
    created_at: '2026-06-11T09:12:05Z',
    customers: { name: 'Yuvraj', phone: '919876543210', delivery_address: 'Flat 402, Green Park' },
    order_items: [
      { quantity: 3, unit_price: 120, products: { name: 'daal', unit: 'kg' } },
      { quantity: 3, unit_price: 60, products: { name: 'milk', unit: 'litre' } },
    ],
  },
];
