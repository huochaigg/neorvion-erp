import {
  AppstoreOutlined,
  BookOutlined,
  RobotOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  TeamOutlined,
  SafetyCertificateOutlined,
  UserOutlined,
} from '@ant-design/icons';
import {
  currentUserQueryKey,
  ERP_APP_NAME,
  IAM_APP_NAME,
  KNOWLEDGE_APP_NAME,
  COPILOT_APP_NAME,
  SHELL_ROUTES,
} from '@neorvion/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Avatar, Button, Dropdown, Layout, Menu, Space, Spin, Tag } from 'antd';
import type { ReactNode } from 'react';
import { useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { fetchCurrentUser, logoutAccount } from '@/api/auth';
import { invalidatePendingRefresh } from '@/api/client';
import { fetchMyPermissions, myPermissionsQueryKey } from '@/api/permissions';
import { ThemeSettingsTrigger } from '@neorvion/theme';
import { TenantSwitcher } from '@/components/TenantSwitcher';
import { AppLogo } from '@/components/AppLogo';
import { getMicroApp, getMicroAppEntryHref } from '@/micro/apps';
import { getLastMicroHref } from '@/micro/last-location';
import { destroyAllMicroApps } from '@/micro/lifecycle';
import { MicroTenantRouteReset } from '@/micro/MicroTenantRouteReset';
import { useAuthStore } from '@/stores/auth-store';
import { useShellStore } from '@/stores/shell-store';
import { useTenantStore } from '@/stores/tenant-store';

const { Header, Sider, Content } = Layout;

interface ShellLayoutProps {
  children: ReactNode;
}

export function ShellLayout({ children }: ShellLayoutProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const siderCollapsed = useShellStore((state) => state.siderCollapsed);
  const toggleSider = useShellStore((state) => state.toggleSider);
  const accessToken = useAuthStore((state) => state.accessToken);
  const resetAuth = useAuthStore((state) => state.reset);
  const resetTenant = useTenantStore((state) => state.reset);
  const isSwitching = useTenantStore((state) => state.isSwitching);
  const currentTenantId = useTenantStore((state) => state.currentTenantId);

  const { data: currentUser } = useQuery({
    queryKey: currentUserQueryKey(),
    queryFn: fetchCurrentUser,
    enabled: Boolean(accessToken),
  });
  const { data: myPermissions } = useQuery({
    queryKey: myPermissionsQueryKey(currentTenantId),
    queryFn: ({ signal }) => fetchMyPermissions(signal),
    enabled: Boolean(accessToken && currentTenantId && !isSwitching),
  });

  const selectedKey = location.pathname.startsWith(SHELL_ROUTES.erp)
    ? SHELL_ROUTES.erp
    : location.pathname.startsWith(SHELL_ROUTES.knowledge)
      ? SHELL_ROUTES.knowledge
      : location.pathname.startsWith(SHELL_ROUTES.copilot)
        ? SHELL_ROUTES.copilot
      : location.pathname.startsWith(SHELL_ROUTES.iam)
        ? SHELL_ROUTES.iam
        : location.pathname.startsWith(SHELL_ROUTES.workspaces)
          ? SHELL_ROUTES.workspaces
          : SHELL_ROUTES.home;

  const menuItems = useMemo(
    () => [
      { key: SHELL_ROUTES.home, icon: <AppstoreOutlined />, label: '工作台' },
      { key: SHELL_ROUTES.workspaces, icon: <TeamOutlined />, label: '工作空间' },
      { key: SHELL_ROUTES.erp, icon: <TeamOutlined />, label: 'ERP 业务' },
      { key: SHELL_ROUTES.knowledge, icon: <BookOutlined />, label: 'AI 知识库' },
      ...(myPermissions?.permissions.includes('copilot:use')
        ? [{ key: SHELL_ROUTES.copilot, icon: <RobotOutlined />, label: 'ERP Copilot' }]
        : []),
      { key: SHELL_ROUTES.iam, icon: <SafetyCertificateOutlined />, label: '权限中心' },
    ],
    [myPermissions?.permissions],
  );

  const onLogout = async () => {
    invalidatePendingRefresh();
    try {
      await logoutAccount();
    } finally {
      resetTenant();
      resetAuth();
      queryClient.clear();
      destroyAllMicroApps();
      navigate(SHELL_ROUTES.login, { replace: true });
    }
  };

  return (
    <Layout className="min-h-screen">
      <MicroTenantRouteReset />
      <Header className="flex items-center justify-between px-4">
        <div className="flex items-center gap-4">
          <AppLogo compact={siderCollapsed} />
          <Tag color="processing">V2.2.4</Tag>
        </div>
        <Space size={12}>
          <TenantSwitcher />
          <ThemeSettingsTrigger className="!text-[color:var(--nv-text-header)]" />
          <Dropdown
            menu={{
              items: [
                {
                  key: 'logout',
                  icon: <LogoutOutlined />,
                  label: '退出登录',
                  onClick: () => {
                    void onLogout();
                  },
                },
              ],
            }}
          >
            <Space className="cursor-pointer" style={{ color: 'var(--nv-text-header)' }}>
              <Avatar size={32} icon={<UserOutlined />} />
              <span className="text-sm">{currentUser?.display_name ?? '已登录'}</span>
            </Space>
          </Dropdown>
        </Space>
      </Header>
      <Layout className="h-[calc(100vh-56px)]">
        <Sider
          collapsible
          collapsed={siderCollapsed}
          trigger={null}
          width={220}
          className="border-r border-[color:var(--nv-border)]"
        >
          <div className="flex h-full flex-col">
            <Menu
              mode="inline"
              selectedKeys={[selectedKey]}
              items={menuItems}
              className="flex-1 border-none pt-2"
              onClick={({ key }) => {
                if (key === SHELL_ROUTES.erp) {
                  const app = getMicroApp(ERP_APP_NAME);
                  navigate(getMicroAppEntryHref(app, getLastMicroHref(app.name)));
                  return;
                }
                if (key === SHELL_ROUTES.knowledge) {
                  const app = getMicroApp(KNOWLEDGE_APP_NAME);
                  navigate(getMicroAppEntryHref(app, getLastMicroHref(app.name)));
                  return;
                }
                if (key === SHELL_ROUTES.iam) {
                  const app = getMicroApp(IAM_APP_NAME);
                  navigate(getMicroAppEntryHref(app, getLastMicroHref(app.name)));
                  return;
                }
                if (key === SHELL_ROUTES.copilot) {
                  const app = getMicroApp(COPILOT_APP_NAME);
                  navigate(getMicroAppEntryHref(app, getLastMicroHref(app.name)));
                  return;
                }
                navigate(key);
              }}
            />
            <div className="border-t border-[color:var(--nv-border)] p-2">
              <Button
                type="text"
                block
                icon={siderCollapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
                onClick={toggleSider}
              >
                {siderCollapsed ? '' : '收起菜单'}
              </Button>
            </div>
          </div>
        </Sider>
        <Content className="relative h-full min-h-0 min-w-0 overflow-auto">
          {isSwitching ? (
            <div className="absolute inset-0 z-10 flex items-center justify-center text-sm text-[color:var(--nv-text-secondary)]" style={{ background: 'var(--nv-overlay)' }}>
              <Spin />
              <span className="ml-3">正在切换企业…</span>
            </div>
          ) : null}
          {children}
        </Content>
      </Layout>
    </Layout>
  );
}
