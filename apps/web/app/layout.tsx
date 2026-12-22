import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'AtlasPay — Go places. Stay in control.',
  description:
    'Meet AtlasPay: a travel wallet demo with clear payment routes, private readiness and recovery guidance. Explore the interactive journey before trying the app.',
};
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
