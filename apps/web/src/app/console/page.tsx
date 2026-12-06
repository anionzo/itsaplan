import { Suspense } from 'react';
import { GlobalConsolePage } from '@/cloud';

export default function ConsolePage() {
  return (
    <Suspense>
      <GlobalConsolePage />
    </Suspense>
  );
}
