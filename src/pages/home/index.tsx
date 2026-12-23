import { Button, Card, Flex, Typography } from 'antd';

export default function Home() {
  return <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24, background: '#f5f7fa' }}>
    <Card style={{ width: 'min(100%, 480px)' }}>
      <Flex vertical gap={16}>
        <Typography.Title level={2} style={{ margin: 0 }}>My Home</Typography.Title>
        <Typography.Text type="secondary">Your personal app starts here.</Typography.Text>
        <Button type="primary" href="/editor" target="_top">Open Editor</Button>
      </Flex>
    </Card>
  </main>;
}
