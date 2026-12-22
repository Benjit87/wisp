import { useMemo, useState } from 'react';
import { Card, Flex, Input, Select, Table, Tag, Typography } from 'antd';
import type { TableColumnsType } from 'antd';
import './style.css';

type Food = {
  id: string;
  name: string;
  category: string;
  origin: string;
  unit: string;
  price: number;
  stock: number;
};

const foods: Food[] = [
  { id: 'FD-001', name: 'Hass avocado', category: 'Produce', origin: 'Mexico', unit: 'each', price: 2.40, stock: 84 },
  { id: 'FD-002', name: 'Sourdough bread', category: 'Bakery', origin: 'Singapore', unit: 'loaf', price: 7.80, stock: 12 },
  { id: 'FD-003', name: 'Atlantic salmon', category: 'Seafood', origin: 'Norway', unit: '250 g', price: 13.50, stock: 36 },
  { id: 'FD-004', name: 'Greek yoghurt', category: 'Dairy', origin: 'Greece', unit: '500 g', price: 5.90, stock: 0 },
  { id: 'FD-005', name: 'Jasmine rice', category: 'Pantry', origin: 'Thailand', unit: '1 kg', price: 4.60, stock: 120 },
  { id: 'FD-006', name: 'Blueberries', category: 'Produce', origin: 'Peru', unit: '125 g', price: 4.20, stock: 8 },
  { id: 'FD-007', name: 'Free-range eggs', category: 'Dairy', origin: 'Malaysia', unit: '10 pack', price: 5.50, stock: 48 },
  { id: 'FD-008', name: 'Organic tofu', category: 'Pantry', origin: 'Singapore', unit: '300 g', price: 3.10, stock: 26 },
  { id: 'FD-009', name: 'Tiger prawns', category: 'Seafood', origin: 'Vietnam', unit: '500 g', price: 15.90, stock: 9 },
  { id: 'FD-010', name: 'Butter croissant', category: 'Bakery', origin: 'Singapore', unit: 'each', price: 3.20, stock: 18 },
  { id: 'FD-011', name: 'Cherry tomatoes', category: 'Produce', origin: 'Malaysia', unit: '250 g', price: 3.80, stock: 64 },
  { id: 'FD-012', name: 'Extra virgin olive oil', category: 'Pantry', origin: 'Italy', unit: '500 ml', price: 12.80, stock: 0 },
];

const categories = [...new Set(foods.map(food => food.category))].sort();
const money = new Intl.NumberFormat('en-SG', { style: 'currency', currency: 'SGD' });

const columns: TableColumnsType<Food> = [
  {
    title: 'Product',
    dataIndex: 'name',
    sorter: (a, b) => a.name.localeCompare(b.name),
    render: (name: string, food) => <div>
      <Typography.Text strong>{name}</Typography.Text>
      <Typography.Text type="secondary" className="food-code">{food.id}</Typography.Text>
    </div>,
  },
  { title: 'Category', dataIndex: 'category', render: (category: string) => <Tag>{category}</Tag> },
  { title: 'Origin', dataIndex: 'origin' },
  { title: 'Unit', dataIndex: 'unit' },
  { title: 'Unit price', dataIndex: 'price', align: 'right', sorter: (a, b) => a.price - b.price, render: (price: number) => money.format(price) },
  { title: 'Stock', dataIndex: 'stock', align: 'right', sorter: (a, b) => a.stock - b.stock },
  {
    title: 'Availability',
    dataIndex: 'stock',
    render: (stock: number) => {
      if (stock === 0) return <Tag color="red">Out of stock</Tag>;
      if (stock < 15) return <Tag color="gold">Low stock</Tag>;
      return <Tag color="green">In stock</Tag>;
    },
  },
];

export default function Tables() {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<string>();
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return foods.filter(food =>
      (!category || food.category === category) &&
      [food.name, food.category, food.origin, food.id].some(value => value.toLowerCase().includes(query)),
    );
  }, [search, category]);

  return <section className="food-inventory">
    <Flex justify="space-between" align="center" wrap gap={16} className="food-inventory-header">
      <div>
        <Typography.Title level={2}>Food inventory</Typography.Title>
        <Typography.Text type="secondary">{foods.length} products across {categories.length} categories</Typography.Text>
      </div>
      <Typography.Link href="/">Back to Home</Typography.Link>
    </Flex>
    <Card className="food-inventory-card">
      <Flex justify="space-between" align="center" wrap gap={12} className="food-inventory-toolbar">
        <Input.Search
          placeholder="Search products..."
          value={search}
          allowClear
          onChange={event => setSearch(event.target.value)}
          style={{ width: 280, maxWidth: '100%' }}
        />
        <Select
          placeholder="All categories"
          value={category}
          allowClear
          onChange={setCategory}
          options={categories.map(name => ({ label: name, value: name }))}
          style={{ width: 160 }}
        />
      </Flex>
      <Table<Food>
        columns={columns}
        dataSource={filtered}
        rowKey="id"
        scroll={{ x: 800 }}
        pagination={{ pageSize: 8, showSizeChanger: false, showTotal: total => `${total} products` }}
      />
    </Card>
  </section>;
}
