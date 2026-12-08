/**
 * 保存动作的可见反馈（票 02：同步反馈）。
 *
 * 一次保存从点击到落盘要等一次服务端往返，期间按钮必须同时表达两件事：
 * 动作还在飞（禁用重复提交），以及用户此刻在等的是什么（同步，而不是本地保存）。
 * 失败时不能只说「失败了」，要给出下一步能做什么。
 *
 * 这里只放纯投影逻辑，便于在没有 DOM 的单测里直接驱动三个阶段；
 * 弹窗只负责把投影结果渲染成文案与 disabled。
 */
export type SaveFeedbackPhase = 'idle' | 'syncing' | 'failed';

export type SaveFeedback = {
  phase: SaveFeedbackPhase;
  /** 失败时给用户的下一步动作；同步中与空闲时为空串。 */
  message: string;
};

/** 同步中按钮上显示的文案：等的是服务端，不是本地写盘。 */
export const SYNCING_LABEL = '正在同步';

/**
 * 把父层持有的 (saving, error) 投影成三态反馈。
 *
 * saving 优先于 error：重试时上一轮的错误还挂在弹窗上，此时按钮已经在飞，
 * 界面必须说「正在同步」而不是继续展示旧错误。
 */
export function saveFeedback(saving: boolean, error: string): SaveFeedback {
  if (saving) return { phase: 'syncing', message: '' };
  if (error) return { phase: 'failed', message: error };
  return { phase: 'idle', message: '' };
}

/** 按钮文案：同步中压掉空闲文案，其余状态回到空闲文案。 */
export function saveButtonLabel(feedback: SaveFeedback, idleLabel: string): string {
  return feedback.phase === 'syncing' ? SYNCING_LABEL : idleLabel;
}

/** 同步中禁止重复提交。 */
export function saveButtonBlocked(feedback: SaveFeedback): boolean {
  return feedback.phase === 'syncing';
}
