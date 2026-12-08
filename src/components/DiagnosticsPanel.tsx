/**
 * 诊断面板：管理员当场看一眼最近事件，并把一次故障打成可直接复制的文字。
 *
 * 定位（spec:34 / spec:228）：**不是 APM 仪表盘**。只有最近事件列表 + 三个
 * 状态（buildId、心跳、上报开关），刻意没有图表、趋势与聚合统计 —— 出问题时
 * 要的是「快速看一眼然后交出证据」，不是看曲线。
 *
 * 两个入口都在票面验收里：
 * - 快捷键 `Ctrl/Cmd + Shift + D`（开发者顺手）；
 * - 顶部栏可点入口（不依赖键盘；移动端收进账户菜单，避免撑破 40px 的第 4 列）。
 *
 * 隐私边界全在 `diagnostics.ts` 的纯函数里，本文件只负责渲染与点击；
 * 上报文本里装什么由那组函数决定，并有单测守着（spec:18 的禁止清单）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, ClipboardCopy, Send } from 'lucide-react';
import { Modal } from './Common';
import { apiFetch } from '../services/apiClient';
import { pathnameOnly } from '../services/telemetry/event';
import {
  DIAGNOSTICS_HEARTBEAT_STALE_MS,
  DIAGNOSTICS_REPORT_EVENT_LIMIT,
  REPORT_COPIED_ONLY,
  REPORT_EXCLUDED,
  REPORT_INCLUDED,
  buildReportText,
  eventHeadline,
  heartbeatStatus,
  recentEventsForReport,
  reportingStatusLine,
  type DiagnosticsEvent,
  type RecentResponse,
} from './diagnostics';
import './DiagnosticsPanel.css';

/**
 * 当前构建标识。
 *
 * 不能从 `main.tsx` 引：那是入口，import 它会重新执行整套装配（含遥测安装），
 * 而且票 06 独占该文件。这里按 Vite `define` 的同一套探测方式独立取值 ——
 * `typeof` 对未声明标识符安全，注入后被折叠成常量，未注入时不编造。
 */
declare const __BUILD_ID__: string | undefined;

export function readBuildId(): string | undefined {
  return typeof __BUILD_ID__ === 'string' && __BUILD_ID__ ? __BUILD_ID__ : undefined;
}

const RECENT_PATH = '/api/telemetry/recent?limit=50';
const REPORT_PATH = '/api/telemetry';

/**
 * 空事件表。
 *
 * 单独提成模块级常量，是为了让 `events` 的引用在「还没读到数据」时保持稳定 ——
 * 若每次渲染现造 `[]`，下游依赖它的 useMemo 就每次重算，等于没记忆。
 */
const EMPTY_EVENTS: DiagnosticsEvent[] = [];

/** 面板打开/关闭的快捷键。同时接受 Mac 的 meta 与其余平台的 ctrl。 */
export function matchesDiagnosticsHotkey(event: {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}): boolean {
  // alt 参与时不抢：AltGr 在部分键盘布局上会同时置 ctrl+alt。
  if (!event.shiftKey || event.altKey) return false;
  if (!event.ctrlKey && !event.metaKey) return false;
  return event.key.toLowerCase() === 'd';
}

/**
 * 快捷键。只在 `enabled`（管理员）时挂监听，非管理员连键盘都触发不了。
 */
export function useDiagnosticsHotkey(enabled: boolean, onToggle: () => void) {
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!matchesDiagnosticsHotkey(event)) return;
      // 浏览器里 Ctrl+Shift+D 在部分平台是「书签全部」之类的默认动作。
      event.preventDefault();
      onToggle();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled, onToggle]);
}

type LoadState =
  | { phase: 'idle' }
  | { phase: 'loading' }
  | { phase: 'ready'; data: RecentResponse }
  | { phase: 'forbidden' }
  | { phase: 'failed'; message: string };

export default function DiagnosticsPanel({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [state, setState] = useState<LoadState>({ phase: 'idle' });
  /** 上报区是否展开。展开不等于上报：上报必须再点一次「确认上报」。 */
  const [reportOpen, setReportOpen] = useState(false);
  const [description, setDescription] = useState('');
  const [sending, setSending] = useState(false);
  const [sentAt, setSentAt] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [copyHint, setCopyHint] = useState<string | null>(null);
  const reportRef = useRef<HTMLTextAreaElement>(null);

  const load = useCallback(async () => {
    setState({ phase: 'loading' });
    try {
      const response = await apiFetch(RECENT_PATH);
      if (response.status === 403) {
        setState({ phase: 'forbidden' });
        return;
      }
      if (!response.ok) {
        setState({ phase: 'failed', message: `读取失败（HTTP ${response.status}）` });
        return;
      }
      const data = (await response.json()) as RecentResponse;
      setState({
        phase: 'ready',
        data: {
          events: Array.isArray(data.events) ? data.events : [],
          serverTime: typeof data.serverTime === 'string' ? data.serverTime : new Date().toISOString(),
          truncated: Boolean(data.truncated),
        },
      });
    } catch {
      setState({ phase: 'failed', message: '网络异常，读不到最近的诊断事件' });
    }
  }, []);

  // 每次打开都重读：面板的价值就在「当场」，缓存一份十分钟前的列表没有意义。
  useEffect(() => {
    if (!open) return;
    void load();
  }, [open, load]);

  // 关掉面板时复位上报区：不把上一次的描述带到下一次，避免误发。
  useEffect(() => {
    if (open) return;
    setReportOpen(false);
    setDescription('');
    setSentAt(null);
    setSendError(null);
    setCopyHint(null);
  }, [open]);

  // 三处派生值都从 state 里取；events 用 useMemo 固定引用，否则下游两个
  // useMemo 的依赖每次渲染都变，等于没记忆（eslint 的 exhaustive-deps 也这么判）。
  const events = useMemo(
    () => (state.phase === 'ready' ? state.data.events : EMPTY_EVENTS),
    [state],
  );
  const serverTime = state.phase === 'ready' ? state.data.serverTime : new Date().toISOString();
  const buildId = readBuildId();
  const route = pathnameOnly(typeof window === 'undefined' ? '/' : window.location.pathname);

  const heartbeat = useMemo(
    () => heartbeatStatus(events, Date.parse(serverTime)),
    [events, serverTime],
  );

  const reportText = useMemo(
    () =>
      buildReportText({
        description,
        route,
        buildId,
        events,
        reportedAt: sentAt ?? new Date().toISOString(),
      }),
    [description, route, buildId, events, sentAt],
  );

  const copyReport = useCallback(async () => {
    setCopyHint(null);
    try {
      await navigator.clipboard.writeText(reportText);
      setCopyHint('已复制到剪贴板');
    } catch {
      // 剪贴板权限被拒（http 源、企业策略）时退化为「选中让用户自己按 Ctrl+C」。
      reportRef.current?.focus();
      reportRef.current?.select();
      setCopyHint('已选中下面的文字，按 Ctrl/⌘+C 复制');
    }
  }, [reportText]);

  /**
   * 确认上报。这是整个面板**唯一**会往服务端写东西的路径，且必须由用户点击。
   * 只发用户当场看到的现象 —— 日志本来就在服务端记录着，重发一遍既无必要，
   * 也会把这条事件的体量绑到日志多少上。
   */
  const submitReport = useCallback(async () => {
    setSending(true);
    setSendError(null);
    const at = new Date().toISOString();
    try {
      const response = await apiFetch(REPORT_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          events: [
            {
              kind: 'user-report',
              at,
              route,
              message: description.trim().slice(0, 500),
              ...(buildId ? { buildId } : {}),
              meta: { component: 'diagnostics-panel' },
            },
          ],
        }),
      });
      if (response.status !== 204) {
        setSendError(`上报没有成功（HTTP ${response.status}），文字仍可复制后发给开发`);
        return;
      }
      setSentAt(at);
      // 上报成功后重读列表，让用户当场看到自己那条 user-report 已经落地。
      void load();
    } catch {
      setSendError('网络异常，上报没有发出去；文字仍可复制后发给开发');
    } finally {
      setSending(false);
    }
  }, [description, route, buildId, load]);

  if (!open) return null;

  const heartbeatLabel = {
    alive: '心跳：在跳',
    stale: `心跳：停了（超过 ${Math.round(DIAGNOSTICS_HEARTBEAT_STALE_MS / 1000)} 秒没有心跳）`,
    unknown: '心跳：今天还没有心跳记录',
  }[heartbeat.state];

  return (
    <Modal title="诊断面板" onClose={onClose} className="diag-modal">
      <div className="diag-body">
        <section className="diag-status" aria-label="诊断状态">
          <div className="diag-status-item">
            <span>构建标识</span>
            <strong>{buildId ?? '未注入'}</strong>
          </div>
          <div className="diag-status-item">
            <span>当前页面</span>
            <strong>{route}</strong>
          </div>
          <div className="diag-status-item">
            <span>心跳</span>
            <strong className={`diag-heartbeat diag-heartbeat-${heartbeat.state}`}>
              <Activity size={13} aria-hidden />
              {heartbeatLabel}
            </strong>
            {heartbeat.lastAt ? <small>最近一条：{formatClock(heartbeat.lastAt)}</small> : null}
          </div>
          <div className="diag-status-item diag-status-wide">
            <span>上报开关</span>
            <strong>{reportingStatusLine({ autoCollect: true })}</strong>
          </div>
        </section>

        <section className="diag-events" aria-label="最近事件">
          <header className="diag-events-head">
            <h3>最近事件</h3>
            <button type="button" className="secondary-btn" onClick={() => void load()}>
              刷新
            </button>
          </header>
          {state.phase === 'loading' ? <p className="diag-note">正在读取…</p> : null}
          {state.phase === 'forbidden' ? (
            <p className="diag-note diag-note-warn">只有管理员能查看诊断事件。</p>
          ) : null}
          {state.phase === 'failed' ? (
            <p className="diag-note diag-note-warn">{state.message}</p>
          ) : null}
          {state.phase === 'ready' && events.length === 0 ? (
            <p className="diag-note">今天还没有事件记录。</p>
          ) : null}
          {events.length > 0 ? (
            <ul className="diag-event-list">
              {events.map((event, index) => (
                <EventRow key={`${event.recvAt ?? event.at ?? index}-${index}`} event={event} />
              ))}
            </ul>
          ) : null}
          {state.phase === 'ready' && state.data.truncated ? (
            <p className="diag-note">只显示最近的一批，更早的事件没有载入。</p>
          ) : null}
        </section>

        <section className="diag-report" aria-label="报告一个问题">
          {!reportOpen ? (
            <button type="button" className="primary-btn" onClick={() => setReportOpen(true)}>
              报告一个问题
            </button>
          ) : (
            <>
              <label className="diag-field">
                <span>我刚才遇到了什么（用自己的话写，不要写客户名、金额或卡号）</span>
                <textarea
                  value={description}
                  onChange={(event) => setDescription(event.target.value.slice(0, 500))}
                  rows={3}
                  maxLength={500}
                  placeholder="例如：点了保存之后页面没有反应，等了一分钟还在转圈"
                  aria-label="问题描述"
                />
              </label>

              <div className="diag-consent">
                <p className="diag-consent-head">点「确认上报」会把这些发出去：</p>
                <ul>
                  {REPORT_INCLUDED.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
                <p className="diag-consent-head">这些只出现在你复制的文字里，不会随上报发送：</p>
                <ul>
                  {REPORT_COPIED_ONLY.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
                <p className="diag-consent-head">不会包含：</p>
                <ul>
                  {REPORT_EXCLUDED.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>

              <label className="diag-field">
                <span>要复制给开发看的文字（含最近 {DIAGNOSTICS_REPORT_EVENT_LIMIT} 条日志）</span>
                <textarea
                  ref={reportRef}
                  className="diag-report-text"
                  value={reportText}
                  readOnly
                  rows={8}
                  aria-label="可复制的报告文字"
                />
              </label>

              <div className="diag-report-actions">
                <button type="button" className="secondary-btn" onClick={() => void copyReport()}>
                  <ClipboardCopy size={15} aria-hidden />
                  复制这段文字
                </button>
                <button
                  type="button"
                  className="primary-btn"
                  onClick={() => void submitReport()}
                  disabled={sending}
                >
                  <Send size={15} aria-hidden />
                  {sending ? '正在上报…' : '确认上报'}
                </button>
                <button type="button" className="text-btn" onClick={() => setReportOpen(false)}>
                  收起
                </button>
              </div>
              {copyHint ? <p className="diag-note">{copyHint}</p> : null}
              {sentAt ? (
                <p className="diag-note diag-note-ok">已上报（{formatClock(sentAt)}），开发可以在日志里对上这条。</p>
              ) : null}
              {sendError ? <p className="diag-note diag-note-warn">{sendError}</p> : null}
            </>
          )}
        </section>
      </div>
    </Modal>
  );
}

/** 一行事件。只渲染白名单里的展示字段，不 dump 整个对象。 */
function EventRow({ event }: { event: DiagnosticsEvent }) {
  const stamp = event.recvAt ?? event.at;
  return (
    <li className="diag-event" data-kind={event.kind}>
      <time dateTime={stamp}>{formatClock(stamp)}</time>
      <span className="diag-event-kind">{event.kind}</span>
      <span className="diag-event-text">{eventHeadline(event)}</span>
      {event.route ? <small className="diag-event-route">{event.route}</small> : null}
    </li>
  );
}

/** 服务端时间是 ISO，本地时区显示成 HH:MM:SS；解析不出来就原样显示。 */
function formatClock(stamp: string | undefined): string {
  if (!stamp) return '—';
  const ms = Date.parse(stamp);
  if (!Number.isFinite(ms)) return stamp;
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** 面板里上报按钮之外再导出一次，供单测与 E2E 断言文案。 */
export { REPORT_COPIED_ONLY, REPORT_EXCLUDED, REPORT_INCLUDED, recentEventsForReport };
