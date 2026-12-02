import { useEffect, useMemo, useRef, useState } from 'react';
import { useUpdateProWorkflow } from '../services/workflows.service';
import { layoutFromNodes, type WorkflowCanvasNode } from '../utils/workflowCanvas';

export type WorkflowSaveStatus = 'saved' | 'unsaved' | 'saving' | 'error';

const AUTOSAVE_DELAY = 1200;

// Persist node positions after the last drag. Only the layout goes here: chain and
// step edits are explicit workflow PATCHes, while moving boxes is continuous canvas
// work and follows the notes board's autosave pattern.
export function useWorkflowLayoutAutosave(
  projectKey: string,
  workflowId: number,
  nodes: WorkflowCanvasNode[],
  enabled: boolean,
): WorkflowSaveStatus {
  const save = useUpdateProWorkflow(projectKey);
  const saveRef = useRef(save);
  saveRef.current = save;

  const serialized = useMemo(() => JSON.stringify(layoutFromNodes(nodes)), [nodes]);
  const savedSnapshot = useRef(serialized);
  const [status, setStatus] = useState<WorkflowSaveStatus>('saved');
  const latest = useRef({ serialized, workflowId, enabled });
  latest.current = { serialized, workflowId, enabled };

  useEffect(() => {
    if (!enabled || serialized === savedSnapshot.current) return;
    setStatus('unsaved');
    const timer = setTimeout(() => {
      setStatus('saving');
      saveRef.current.mutate(
        { workflowId, patch: { layout: JSON.parse(serialized) } },
        {
          onSuccess: () => {
            savedSnapshot.current = serialized;
            setStatus('saved');
          },
          onError: () => setStatus('error'),
        },
      );
    }, AUTOSAVE_DELAY);
    return () => clearTimeout(timer);
  }, [serialized, workflowId, enabled]);

  useEffect(() => {
    return () => {
      const { serialized, workflowId, enabled } = latest.current;
      if (enabled && serialized !== savedSnapshot.current) {
        saveRef.current.mutate({ workflowId, patch: { layout: JSON.parse(serialized) } });
      }
    };
  }, []);

  return status;
}
