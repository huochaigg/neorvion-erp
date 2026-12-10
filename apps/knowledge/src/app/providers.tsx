import { ApiError } from '@neorvion/shared';
import { NeorvionThemeRoot } from '@neorvion/theme';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import { useState, type ReactNode } from 'react';
import { getPopupContainer } from '@/lib/runtime';

dayjs.locale('zh-cn');

interface AppProvidersProps {
  children: ReactNode;
}

export function AppProviders({ children }: AppProvidersProps) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: (failureCount, error) => {
              if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
                return false;
              }
              return failureCount < 1;
            },
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <NeorvionThemeRoot appName="knowledge" getPopupContainer={getPopupContainer}>
        {children}
      </NeorvionThemeRoot>
    </QueryClientProvider>
  );
}
