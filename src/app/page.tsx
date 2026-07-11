import { Dashboard } from '@/components/dashboard';
import { defaultSettings, emptyUsageSummary } from '@/lib/store';

export const dynamic = 'force-dynamic';

export default function Home() {
  // 首页 SSR 不读取本地 store，避免未提供管理 token 时把 Provider、日志、用量渲染给浏览器。
  return (
    <Dashboard
      initialProviders={[]}
      initialLogs={[]}
      initialUsage={emptyUsageSummary()}
      initialSettings={defaultSettings}
      initialAliases={[]}
      initialCosts={[]}
    />
  );
}