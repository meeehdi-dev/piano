export const useChatConn = () => useState<'ready' | 'idle' | 'connecting' | null>('chat-conn', () => null)
