'use client';

import { SlpConsolePage } from '@/cloud';
import { useRouteTeam } from '@/features/teams/hooks/useRouteTeam';

export default function Page() {
  const team = useRouteTeam();
  return team && <SlpConsolePage teamId={team.id} />;
}
