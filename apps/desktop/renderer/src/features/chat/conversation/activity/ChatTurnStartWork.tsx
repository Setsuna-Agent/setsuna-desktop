import type { RuntimeMessage } from '@setsuna-desktop/contracts';
import { RuntimePluginUses } from '../../plugin-usage/RuntimePluginUses.js';
import type { RuntimePluginUse } from '../../plugin-usage/runtimePluginUsage.js';
import { RuntimeHookRuns } from '../../tool-runs/RuntimeHookRunDetails.js';
import type { RuntimeHookUse } from './runtimeHookUsage.js';
import { ActiveWorkPlaceholder, WorkHistoryDetails, WorkHistoryPanel } from '../ChatWorkHistory.js';

/** Keep pre-response activity visible even when a Hook stops the turn before sampling. */
export function ChatTurnStartWork({
  active,
  hookUses,
  pluginUses,
  segments,
  showWaiting,
}: {
  active: boolean;
  hookUses: RuntimeHookUse[];
  pluginUses: RuntimePluginUse[];
  segments: RuntimeMessage[];
  showWaiting: boolean;
}) {
  const records = pluginUses.length || hookUses.length ? <>
    <RuntimePluginUses plugins={pluginUses} />
    <RuntimeHookRuns runs={hookUses.map(({ run }) => run)} />
  </> : null;
  if (active) {
    if (!records && !showWaiting) return null;
    return <ActiveWorkPlaceholder segments={segments} showWaiting={showWaiting}>{records}</ActiveWorkPlaceholder>;
  }
  return <WorkHistoryPanel active={false} defaultExpanded hasDetails><WorkHistoryDetails>{records}</WorkHistoryDetails></WorkHistoryPanel>;
}
