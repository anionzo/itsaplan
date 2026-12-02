import { useEffect, useState } from 'react';
import type { WorkflowRunDetail, WorkflowRunSummary } from '@/lib/api/endpoints/proWorkflows';

// The selected run. The newest active run wins until the user picks one; a run
// that disappears from the list is dropped.
export function useWorkflowRunChoice(runs: WorkflowRunSummary[] | undefined) {
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null);

  useEffect(() => {
    if (!runs) return;
    if (selectedRunId != null && runs.some((one) => one.id === selectedRunId)) return;
    setSelectedRunId(runs.find((one) => one.status === 'running')?.id ?? runs[0]?.id ?? null);
  }, [runs, selectedRunId]);

  return { selectedRunId, setSelectedRunId };
}

// The selected canvas step and run execution row. The running execution row wins,
// falling back to the last row. A canvas step id is left in place across the refetch
// that adds it; a deleted step simply finds no row and renders no inspector.
export function useWorkflowStepChoice(run: WorkflowRunDetail | undefined) {
  const [selectedStepId, setSelectedStepId] = useState<number | null>(null);
  const [selectedRunStepId, setSelectedRunStepId] = useState<number | null>(null);

  useEffect(() => {
    const rows = run?.steps;
    if (!rows) {
      setSelectedRunStepId(null);
      return;
    }
    if (selectedRunStepId != null && rows.some((one) => one.id === selectedRunStepId)) return;
    setSelectedRunStepId((rows.find((one) => one.state === 'running') ?? rows.at(-1))?.id ?? null);
  }, [run, selectedRunStepId]);

  return { selectedStepId, selectedRunStepId, setSelectedStepId, setSelectedRunStepId };
}
