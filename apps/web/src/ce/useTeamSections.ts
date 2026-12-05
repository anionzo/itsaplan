'use client';

import type { Team } from '@/lib/api/endpoints/teams';
import type { Permissions } from '@/lib/api/endpoints/roles';
import type { SectionNavItem } from '@/components/common/page/SectionNav';

// The team settings sections a build adds to the core's AI group. A self-hosted
// instance adds none; the pro build appends the SLP registry there.
export default function useTeamSections(
  _team: Team,
  core: SectionNavItem[],
  _permissions: Permissions | undefined,
): SectionNavItem[] {
  return core;
}
