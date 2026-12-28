export type SessionLostReason = 'archived' | 'missing';

export interface SessionAliveResult {
  readonly alive: boolean;
  readonly sessionId?: string;
  readonly reason?: SessionLostReason;
}

export type SessionAliveProbe = (
  sessionId: string,
) => Promise<SessionAliveResult | boolean> | SessionAliveResult | boolean;

export function normalizeSessionAliveResult(
  result: SessionAliveResult | boolean,
): SessionAliveResult {
  return typeof result === 'boolean' ? { alive: result } : result;
}

/**
 * One notice for every failed jump. Archived and deleted are different states:
 * an archived session can be restored, a deleted one cannot.
 */
export function formatSignalLostNotice(nodeLabel: string, reason?: SessionLostReason): string {
  const cause =
    reason === 'archived'
      ? '原会话已归档'
      : reason === 'missing'
        ? '原会话已删除'
        : '原会话已归档或删除';
  return `SIGNAL LOST // ${cause}，无法跳转（【${nodeLabel}】保留只读检视与笔记）`;
}
