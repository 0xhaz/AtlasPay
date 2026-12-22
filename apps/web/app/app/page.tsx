import type { Metadata } from 'next';
import { AtlasApp } from '../../components/atlas-app';

export const metadata: Metadata = {
  title: 'AtlasPay — Explore the travel wallet',
  robots: { index: false, follow: false },
};

export default function AppPage() {
  return <AtlasApp accessRequired={process.env.APP_DEPLOYMENT === 'hosted'} />;
}
