export function slpStateKey(state: string) {
  switch (state) {
    case 'running':
    case 'idle':
    case 'closed':
    case 'archived':
    case 'handed_off':
      return `states.${state}` as const;
    default:
      return 'states.unknown' as const;
  }
}
