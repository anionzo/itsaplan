'use client';

import type { ToolSourceEntry } from '@/features/teams/types/toolSource';
import HttpToolCreateButton from './HttpToolCreateButton';
import HttpToolEditor from './HttpToolEditor';

// This build's tool sources: the team's own HTTP tools, which the core lists, enables
// and deletes like the catalog's once the source is registered here.
export default function useToolSources(): ToolSourceEntry[] {
  return [
    { kind: 'source', key: 'http', CreateButton: HttpToolCreateButton, Editor: HttpToolEditor },
  ];
}
