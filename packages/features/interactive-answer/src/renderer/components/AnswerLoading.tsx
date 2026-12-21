import { Skeleton } from '@setsuna-desktop/renderer-ui';
import { useState, type CSSProperties } from 'react';
import './answer-loading.css';

export function AnswerLoading({ locale, startedAt }: { locale: string; startedAt: number }) {
  // Suspense remounts this placeholder when the module is ready but the first view is still streaming.
  const [offset] = useState(() => startedAt - performance.now());
  return <div className="setsuna-answer-loading" role="status" aria-busy="true"
    style={{ '--answer-loading-offset': `${offset}ms` } as CSSProperties}
    aria-label={locale === 'zh-CN' ? '正在加载组件' : 'Loading component'}>
    <span className="answer-loading-tiles" aria-hidden="true">
      <span /><span /><span /><span />
    </span>
    <Skeleton className="answer-loading-title" />
    <Skeleton className="answer-loading-line" />
  </div>;
}
