import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'CC Gateway Lite',
  description: '本地个人自用 AI Provider 管理与 Claude Code 代理网关',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
