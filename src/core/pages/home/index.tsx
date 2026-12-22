import { Button, Card, Flex, Typography } from 'antd';
import styles from './style.css';

export default function Home() {
  return <section className="home-page">
    <style>{styles}</style>
    <Card className="home-card">
      <Flex vertical align="center" gap={24}>
        <Typography.Title level={1} style={{ margin: 0 }}>Project Wisp</Typography.Title>
        <Button type="primary" size="large" href="/editor" target="_top">
          Open Editor
        </Button>
      </Flex>
    </Card>
  </section>;
}
