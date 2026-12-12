import type { ReactNode } from 'react';
import { usePullRequestsHost } from '../context.js';
import { PullRequestSkeleton } from '../loading/PullRequestSkeleton.js';

export function PullRequestsLayout({ sidebar, sidebarAction, children }: {
  sidebar: ReactNode;
  sidebarAction?: ReactNode;
  children: ReactNode;
}) {
  const { Sidebar } = usePullRequestsHost();
  return <>
    <Sidebar className="pr-sidebar">
      <header className="app-sidebar__page-heading pr-sidebar__header">
        <h2>Pull Request</h2>
        {sidebarAction}
      </header>
      {sidebar}
    </Sidebar>
    <section className="pr-workbench" data-feature-id="pull-requests">{children}</section>
  </>;
}

export function PullRequestListLoading() {
  return <div className="pr-list__content"><PullRequestSkeleton kind="list" /></div>;
}
