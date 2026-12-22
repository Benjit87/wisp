import { Card, Empty, Flex, Typography } from 'antd';
import type React from 'react';
import type { PageRoute } from '../../routes';

export function Dashboard({ pages, onNavigate, preview }: {
  pages: PageRoute[];
  onNavigate: (event: React.MouseEvent<HTMLElement>, route: string) => void;
  preview: boolean;
}) {
  return <section className="dashboard">
    {pages.length ? <Flex wrap gap={12} align="stretch" justify="flex-start">
      {pages.map(page => <Card key={page.name} size="small" hoverable className="dashboard-page-card">
        <Typography.Link href={(preview ? '/workspace-preview' : '') + page.route} onClick={event => onNavigate(event, page.route)}>
          {page.name}
        </Typography.Link>
      </Card>)}
    </Flex> : <Empty description="No pages yet" image={Empty.PRESENTED_IMAGE_SIMPLE} />}
  </section>;
}
