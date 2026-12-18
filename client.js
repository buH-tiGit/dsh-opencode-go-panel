window.__ModuleLoader__.load({
  id: 'dsh-opencode-go-panel',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useRef, useState } = React;

    const NS = 'opencode-go-panel';
    const API_PATH = '/opencode-go-usage/api/usage';
    const REFRESH_MS = 60_000;
    const TICK_MS = 30_000;
    const WINDOW_KEYS = ['rolling', 'weekly', 'monthly'];

    const ZH = {
      title: 'OpenCode Go',
      loading: '正在读取额度…',
      loadFailed: '读取失败',
      updated: '更新于 {time}',
      refresh: '刷新',
      refreshing: '刷新中…',
      'window.rolling': '5 小时',
      'window.weekly': '每周',
      'window.monthly': '每月',
      used: '已用 {percent}',
      usedAria: 'OpenCode Go {label}已用百分比',
      resetLine: '重置于 {time} · 还有 {duration}',
      resetNow: '重置于 {time} · 已到重置时间',
      resetUnknown: '重置时间未知',
      'duration.days': '{days} 天 {hours} 小时',
      'duration.daysOnly': '{days} 天',
      'duration.hours': '{hours} 小时 {minutes} 分',
      'duration.hoursOnly': '{hours} 小时',
      'duration.minutes': '{minutes} 分钟',
      partial: '部分窗口暂缺',
      stale: '数据可能已过期',
      retry: '重试',
      'error.credential_missing': '未找到 OPENCODE_GO_API_KEY，请先在 DSH 的 OpenCode Go 凭据中配置。',
      'error.unauthorized': 'OpenCode Go 凭据无效或已过期。',
      'error.rate_limited': '请求过于频繁，请稍后再试。',
      'error.upstream_error': 'OpenCode Go 用量服务暂时不可用。',
      'error.network_error': '无法连接 OpenCode Go，请检查网络。',
      'error.timeout': '请求 OpenCode Go 超时。',
      'error.bad_response': 'OpenCode Go 用量响应格式异常。',
      'error.unknown': '读取 OpenCode Go 额度失败。',
    };

    const EN = {
      title: 'OpenCode Go',
      loading: 'Loading usage…',
      loadFailed: 'Could not load usage',
      updated: 'Updated {time}',
      refresh: 'Refresh',
      refreshing: 'Refreshing…',
      'window.rolling': '5 hours',
      'window.weekly': 'Weekly',
      'window.monthly': 'Monthly',
      used: '{percent} used',
      usedAria: 'OpenCode Go {label} used percent',
      resetLine: 'Resets {time} · in {duration}',
      resetNow: 'Resets {time} · reset time reached',
      resetUnknown: 'Reset time unavailable',
      'duration.days': '{days}d {hours}h',
      'duration.daysOnly': '{days}d',
      'duration.hours': '{hours}h {minutes}m',
      'duration.hoursOnly': '{hours}h',
      'duration.minutes': '{minutes}m',
      partial: 'Some windows unavailable',
      stale: 'Data may be stale',
      retry: 'Retry',
      'error.credential_missing': 'OPENCODE_GO_API_KEY is not configured. Add an OpenCode Go credential in DSH, then refresh.',
      'error.unauthorized': 'The OpenCode Go credential is invalid or has expired.',
      'error.rate_limited': 'Too many requests. Please try again later.',
      'error.upstream_error': 'The OpenCode Go usage service is temporarily unavailable.',
      'error.network_error': 'Cannot reach OpenCode Go. Check the network connection.',
      'error.timeout': 'The OpenCode Go request timed out.',
      'error.bad_response': 'The OpenCode Go usage response has an unexpected shape.',
      'error.unknown': 'Could not read OpenCode Go usage.',
    };

    // Mirrors the compact type scale and tokens of dsh-context's
    // `.lc-psec*` session-panel sections: 11-13px type, 3px track, no card.
    const CSS =
      '.ogp{display:flex;flex-direction:column;gap:5px;min-width:0;padding:0 6px 2px;color:var(--dsw-alias-label-primary);container-type:inline-size}' +
      '.ogp-head{display:flex;align-items:baseline;gap:8px;min-width:0;font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary)}' +
      '.ogp-updated{min-width:0;flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}' +
      '.ogp-refresh{appearance:none;flex:none;display:inline-flex;align-items:center;gap:3px;border:0;border-radius:5px;background:0 0;min-height:24px;padding:0 5px;margin:-4px -5px -4px auto;color:var(--dsw-alias-label-secondary);font:inherit;line-height:16px;cursor:pointer;transition:background-color var(--ds-transition-duration,.2s) var(--ds-ease-in-out,ease-in-out),color var(--ds-transition-duration,.2s) var(--ds-ease-in-out,ease-in-out)}' +
      '.ogp-refresh:hover:not([aria-disabled="true"]){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}' +
      '.ogp-refresh[aria-disabled="true"]{cursor:default;opacity:.65}' +
      '.ogp-refresh:focus-visible,.ogp-retry:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}' +
      '.ogp-icon{width:12px;height:12px;flex:none}' +
      '.ogp-spin{animation:ogp-spin 1s linear infinite}' +
      '@keyframes ogp-spin{to{transform:rotate(360deg)}}' +
      '.ogp-window{display:flex;flex-direction:column;gap:4px;min-width:0}' +
      '.ogp-line{display:flex;align-items:baseline;gap:8px;min-width:0;font-size:12px;line-height:17px}' +
      '.ogp-label{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary)}' +
      '.ogp-pct{flex:none;font-size:12px;line-height:17px;font-weight:600;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary)}' +
      '.ogp-track{display:block;height:3px;border-radius:2px;overflow:hidden;background:color-mix(in srgb,var(--dsw-alias-label-secondary) 10%,transparent)}' +
      '.ogp-fill{display:block;height:100%;border-radius:inherit;transition:width var(--ds-transition-duration,.2s) var(--ds-ease-in-out,ease-in-out)}' +
      '.ogp-reset{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}' +
      '.ogp-msg{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}' +
      '.ogp-error{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 6px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}' +
      '.ogp-stale{color:var(--dsw-alias-label-secondary)}' +
      '.ogp-retry{appearance:none;display:inline-flex;align-items:center;border:0;border-radius:4px;background:0 0;min-height:24px;padding:0 5px;margin:-3px -5px;color:inherit;font:inherit;text-decoration:underline;text-underline-offset:2px;cursor:pointer}' +
      '.ogp-retry:hover:not([aria-disabled="true"]){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}' +
      '.ogp-retry[aria-disabled="true"]{opacity:.65;cursor:default}' +
      '@media (prefers-reduced-motion:reduce){.ogp-fill,.ogp-refresh{transition:none}.ogp-spin{animation:none}}';

    function pad2(n) {
      return String(n).padStart(2, '0');
    }

    function fmtClock(value) {
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return '';
      return pad2(date.getHours()) + ':' + pad2(date.getMinutes());
    }

    function fmtReset(value) {
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return '';
      return (
        pad2(date.getMonth() + 1) +
        '-' +
        pad2(date.getDate()) +
        ' ' +
        pad2(date.getHours()) +
        ':' +
        pad2(date.getMinutes())
      );
    }

    function fmtPercent(percent) {
      const value = Math.round(percent * 10) / 10;
      return (Number.isInteger(value) ? String(value) : value.toFixed(1)) + '%';
    }

    function formatDuration(ms, t) {
      const totalMinutes = Math.max(1, Math.ceil(ms / 60_000));
      const days = Math.floor(totalMinutes / 1440);
      const hours = Math.floor((totalMinutes % 1440) / 60);
      const minutes = totalMinutes % 60;
      if (days > 0) {
        return hours > 0 ? t('duration.days', { days, hours }) : t('duration.daysOnly', { days });
      }
      if (hours > 0) {
        return minutes > 0
          ? t('duration.hours', { hours, minutes })
          : t('duration.hoursOnly', { hours });
      }
      return t('duration.minutes', { minutes });
    }

    function fillColor(percent) {
      if (percent >= 90) return 'var(--color-red-500)';
      if (percent >= 70) return 'var(--color-amber-500)';
      return 'var(--color-green-500)';
    }

    function errorText(t, code) {
      const key = 'error.' + (code || 'unknown');
      const text = t(key);
      return text === key ? t('error.unknown') : text;
    }

    function Section(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => key;
      const [state, setState] = useState({ snapshot: null, error: null, busy: false, loaded: false });
      const [, forceTick] = useState(0);
      const seqRef = useRef(0);
      const abortRef = useRef(null);
      const lastFetchRef = useRef(0);
      const lastResetRefreshRef = useRef(0);

      const load = useCallback((force) => {
        const seq = ++seqRef.current;
        if (abortRef.current) abortRef.current.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        setState((prev) => (prev.busy ? prev : { ...prev, busy: true }));

        fetch(API_PATH + (force ? '?force=1' : ''), {
          method: 'GET',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { accept: 'application/json' },
          signal: controller.signal,
        })
          .then(async (response) => {
            let body = null;
            try {
              body = await response.json();
            } catch {
              /* the error path below reports a bad/missing body as unknown */
            }
            if (seq !== seqRef.current) return;
            if (response.ok && body && body.ok === true) {
              lastFetchRef.current = Date.now();
              setState({ snapshot: body, error: null, busy: false, loaded: true });
            } else {
              const code = body && typeof body.code === 'string' ? body.code : 'unknown';
              setState((prev) => ({
                ...prev,
                busy: false,
                loaded: true,
                error: {
                  code,
                  ...(body && Number.isFinite(body.retryAfterSec)
                    ? { retryAfterSec: body.retryAfterSec }
                    : {}),
                },
              }));
            }
          })
          .catch((error) => {
            if (error && error.name === 'AbortError') return;
            if (seq !== seqRef.current) return;
            setState((prev) => ({
              ...prev,
              busy: false,
              loaded: true,
              error: { code: 'network_error' },
            }));
          });
      }, []);

      useEffect(() => {
        load(false);
        if (typeof document === 'undefined') return undefined;

        const timer = setInterval(() => {
          if (document.visibilityState !== 'hidden') load(false);
        }, REFRESH_MS);
        const onVisibility = () => {
          if (document.visibilityState === 'visible' && Date.now() - lastFetchRef.current >= REFRESH_MS) {
            load(false);
          }
        };
        document.addEventListener('visibilitychange', onVisibility);

        return () => {
          clearInterval(timer);
          document.removeEventListener('visibilitychange', onVisibility);
          seqRef.current += 1;
          if (abortRef.current) abortRef.current.abort();
        };
      }, [load]);

      useEffect(() => {
        const timer = setInterval(() => forceTick((value) => (value + 1) % 1_000_000), TICK_MS);
        return () => clearInterval(timer);
      }, []);

      const snapshot = state.snapshot;
      const usage =
        snapshot && snapshot.usage && typeof snapshot.usage === 'object' ? snapshot.usage : null;

      // When a window crosses its reset instant while the section stays open,
      // ask the host once for a fresh snapshot (the host invalidates its cache).
      useEffect(() => {
        if (!usage) return;
        const nowMs = Date.now();
        let anyReset = false;
        for (const key of WINDOW_KEYS) {
          const item = usage[key];
          if (!item || typeof item.resetsAt !== 'string') continue;
          const target = Date.parse(item.resetsAt);
          if (Number.isFinite(target) && target <= nowMs) {
            anyReset = true;
            break;
          }
        }
        if (anyReset && nowMs - lastResetRefreshRef.current >= 15_000) {
          lastResetRefreshRef.current = nowMs;
          load(true);
        }
      });

      const nowMs = Date.now();
      const nodes = [h('style', { key: 'style' }, CSS)];

      nodes.push(
        h(
          'div',
          { className: 'ogp-head', key: 'head' },
          h(
            'span',
            { className: 'ogp-updated' },
            snapshot
              ? t('updated', { time: fmtClock(snapshot.fetchedAt) })
              : state.loaded && state.error
                ? t('loadFailed')
                : t('loading'),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'ogp-refresh',
              'aria-disabled': state.busy || undefined,
              onClick: () => {
                if (!state.busy) load(true);
              },
              'aria-label': t('refresh'),
            },
            h(
              'svg',
              {
                className: state.busy ? 'ogp-icon ogp-spin' : 'ogp-icon',
                viewBox: '0 0 16 16',
                width: 12,
                height: 12,
                'aria-hidden': true,
                focusable: 'false',
              },
              h('path', {
                d: 'M13.5 8a5.5 5.5 0 1 1-1.61-3.89M13.5 2.5v3.2h-3.2',
                fill: 'none',
                stroke: 'currentColor',
                strokeWidth: 1.4,
                strokeLinecap: 'round',
                strokeLinejoin: 'round',
              }),
            ),
            state.busy ? t('refreshing') : t('refresh'),
          ),
        ),
      );

      let missing = 0;
      if (usage) {
        for (const key of WINDOW_KEYS) {
          const item = usage[key];
          if (!item) {
            missing += 1;
            continue;
          }
          const percent =
            typeof item.percent === 'number' && Number.isFinite(item.percent)
              ? Math.min(100, Math.max(0, item.percent))
              : 0;
          const percentText = fmtPercent(percent);
          const label = t('window.' + key);

          let resetLine = null;
          if (typeof item.resetsAt === 'string') {
            const target = Date.parse(item.resetsAt);
            if (Number.isFinite(target)) {
              const remaining = target - nowMs;
              resetLine =
                remaining > 0
                  ? t('resetLine', {
                      time: fmtReset(item.resetsAt),
                      duration: formatDuration(remaining, t),
                    })
                  : t('resetNow', { time: fmtReset(item.resetsAt) });
            }
          }
          if (resetLine === null) resetLine = t('resetUnknown');

          nodes.push(
            h(
              'div',
              { className: 'ogp-window', key },
              h(
                'div',
                { className: 'ogp-line' },
                h('span', { className: 'ogp-label' }, label),
                h('span', { className: 'ogp-pct' }, t('used', { percent: percentText })),
              ),
              h(
                'div',
                {
                  className: 'ogp-track',
                  role: 'progressbar',
                  'aria-label': t('usedAria', { label }),
                  'aria-valuemin': 0,
                  'aria-valuemax': 100,
                  'aria-valuenow': Math.round(percent),
                  'aria-valuetext': t('used', { percent: percentText }),
                },
                h('i', {
                  className: 'ogp-fill',
                  style: {
                    width: percent + '%',
                    minWidth: percent > 0 ? 2 : 0,
                    backgroundColor: fillColor(percent),
                  },
                }),
              ),
              resetLine ? h('div', { className: 'ogp-reset' }, resetLine) : null,
            ),
          );
        }
      }

      if (usage && missing > 0) {
        nodes.push(h('div', { className: 'ogp-msg', key: 'partial' }, t('partial')));
      }

      if (state.error) {
        nodes.push(
          h(
            'div',
            { className: 'ogp-error', key: 'error', role: 'status' },
            snapshot ? h('span', { className: 'ogp-stale' }, t('stale') + ' · ') : null,
            h('span', null, errorText(t, state.error.code)),
              h(
                'button',
                {
                  type: 'button',
                  className: 'ogp-retry',
                  'aria-disabled': state.busy || undefined,
                  onClick: () => {
                    if (!state.busy) load(true);
                  },
                },
                t('retry'),
              ),
          ),
        );
      }

      return h('div', { className: 'ogp', 'data-opencode-go-usage': '' }, nodes);
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        let t;
        try {
          t = ctx.locale.bind(NS);
        } catch {
          t = (key) => key;
        }

        ctx.effect(
          () => ctx.locale.register(NS, { zh: ZH, en: EN }),
          'opencode-go-panel: copy',
        );

        ctx.effect(
          () =>
            ctx.slots.inject('conversation.session.panel.section', () =>
              ctx.slots.register(
                {
                  name: 'conversation.session.panel.section',
                  id: 'opencode-go-usage',
                  order: 12,
                  locale: NS,
                  label: () => t('title'),
                  inject: () => ({ t }),
                },
                Section,
              ),
            ),
          'opencode-go-panel: session panel section',
        );
      },
    };
  },
});
