import {
  AuditOutlined,
  BarChartOutlined,
  BookOutlined,
  CommentOutlined,
  DatabaseOutlined,
  DeleteOutlined,
  ExperimentOutlined,
  FileSearchOutlined,
  HomeOutlined,
  KeyOutlined,
  SearchOutlined,
  SettingOutlined,
} from '@ant-design/icons';
import { ThemeSettingsTrigger } from '@neorvion/theme';
import { Layout, Menu, Space, Tag } from 'antd';
import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { isEmbeddedInWujie } from '@/lib/runtime';

const { Sider, Content } = Layout;

interface KnowledgeLayoutProps {
  children: ReactNode;
}

export function KnowledgeLayout({ children }: KnowledgeLayoutProps) {
  const embedded = isEmbeddedInWujie();
  const navigate = useNavigate();
  const location = useLocation();
  const selectedKey = (
    [
      '/search',
      '/chat',
      '/retrieval-test',
      '/datasets',
      '/experiments/compare',
      '/experiments',
      '/stats',
      '/recycle',
      '/api-keys',
      '/audit',
      '/models',
      '/tasks',
      '/bases',
    ] as const
  ).find((path) => location.pathname === path || location.pathname.startsWith(`${path}/`)) ?? '/workbench';

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-[var(--nv-bg-layout)]">
      {embedded ? null : (
        <header className="flex shrink-0 items-center justify-between px-4 py-3" style={{ background: 'var(--nv-bg-header)' }}>
          <span className="text-sm font-semibold" style={{ color: 'var(--nv-text-header)' }}>
            Neorvion Knowledge · 独立运行
          </span>
          <Space>
            <ThemeSettingsTrigger variant="button" />
            <Tag color="gold">开发调试</Tag>
          </Space>
        </header>
      )}
      <Layout className="min-h-0 flex-1 overflow-hidden">
        <Sider width={200} className="border-r border-[color:var(--nv-border)]">
          <Menu
            mode="inline"
            selectedKeys={[selectedKey]}
            className="h-full border-none pt-3"
            items={[
              { key: '/workbench', icon: <HomeOutlined />, label: '工作台' },
              {
                type: 'group',
                label: '检索与 AI',
                children: [
                  { key: '/search', icon: <SearchOutlined />, label: '智能搜索' },
                  { key: '/chat', icon: <CommentOutlined />, label: '知识问答' },
                  { key: '/retrieval-test', icon: <ExperimentOutlined />, label: '召回调优' },
                  { key: '/bases', icon: <BookOutlined />, label: '知识库' },
                  { key: '/tasks', icon: <DatabaseOutlined />, label: '处理任务' },
                  { key: '/models', icon: <SettingOutlined />, label: '模型配置' },
                ],
              },
              {
                type: 'group',
                label: '质量与运营',
                children: [
                  { key: '/datasets', icon: <FileSearchOutlined />, label: '评测数据集' },
                  { key: '/experiments', icon: <ExperimentOutlined />, label: '检索评测' },
                  { key: '/experiments/compare', icon: <BarChartOutlined />, label: '实验对比' },
                  { key: '/stats', icon: <BarChartOutlined />, label: '使用统计' },
                  { key: '/recycle', icon: <DeleteOutlined />, label: '回收站' },
                  { key: '/api-keys', icon: <KeyOutlined />, label: 'API Key' },
                  { key: '/audit', icon: <AuditOutlined />, label: '操作日志' },
                ],
              },
            ]}
            onClick={({ key }) => navigate(key)}
          />
        </Sider>
        <Content className="min-h-0 min-w-0 flex-1 overflow-hidden bg-[var(--nv-bg-container)] px-5 pb-4 pt-4">
          {children}
        </Content>
      </Layout>
    </div>
  );
}
