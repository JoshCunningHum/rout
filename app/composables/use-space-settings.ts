// The space whose settings are open, if any. Shared, so the sidebar can open them too.
export const useSpaceSettings = () => useState<string | null>('space-settings', () => null)
