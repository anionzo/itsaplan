'use client';

import { Network } from 'lucide-react';
import type { Team } from '@/lib/api/endpoints/teams';
import type { Permissions } from '@/lib/api/endpoints/roles';
import type { SectionNavItem } from '@/components/common/page/SectionNav';
import { teamSectionPath } from '@/utils/paths';

// The core team sections plus the pro registry settings. Operational SLP and Console
// pages live in the main sidebar; team settings holds hub and console configuration.
export default function useTeamSections(
  team: Team,
  core: SectionNavItem[],
  permissions: Permissions | undefined,
): SectionNavItem[] {
  if (!permissions?.slp_registry?.read) return core;
  return [
    ...core,
    {
      id: 'slp',
      label: 'SLP',
      icon: Network,
      href: teamSectionPath(team.ref, 'slp'),
    },
  ];
}
