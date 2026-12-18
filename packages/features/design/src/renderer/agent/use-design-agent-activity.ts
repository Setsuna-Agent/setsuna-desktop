import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DesignAgent } from '../../contracts/design-task.js';
import type { DesignAgentFocus } from './design-agent-focus.js';
import type { DesignTrialPreview } from './layout/design-edit-trial.js';

const deletionFocusMs = 650;
type Activity = { id: string; targets?: DesignAgentFocus; preview?: DesignTrialPreview };

export function useDesignAgentActivity(fitBoard?: (ids: readonly string[]) => void, revision?: string) {
  const [request, setRequest] = useState<{ sentAt?: number; revision?: string; agents: readonly DesignAgent[] }>();
  const running = !!request;
  const [activities, setActivities] = useState<readonly Activity[]>([]);
  // Participants can stage incompatible edits to the same layer. Show the latest view, never merge drafts.
  const latest = activities[0]?.preview;
  const trial = latest?.revision === revision ? latest : undefined;
  const focus = useMemo(() => {
    const targets = activities.flatMap(item => !item.preview || item.preview === trial ? item.targets ?? [] : []);
    return targets.length ? targets : undefined;
  }, [activities, trial]);

  useEffect(() => {
    setActivities(items => items.some(item => item.preview && item.preview.revision !== revision)
      ? items.filter(item => !item.preview || item.preview.revision === revision) : items);
  }, [revision]);
  const followed = useRef<string>();
  const board = focus?.[0]?.boardId;
  // Follow real command targets across boards, preserving manual zoom between edits to the same board.
  useEffect(() => {
    if (!running) followed.current = undefined;
    else if (fitBoard && board && board !== followed.current) {
      followed.current = board;
      if (trial) return; // The canvas frames temporary IDs locally, without changing the saved view request.
      const group = focus?.filter((target) => target.agent === focus[0].agent).flatMap((target) => target.boardId ?? []);
      fitBoard(group?.length ? group : [board]);
    }
  }, [board, fitBoard, focus, running, trial]);
  const holds = useRef(new Map<string, { timer: number; next?: DesignAgentFocus }>());

  // Presence outlives any one selection or trial. A late completion must not remove a resumed agent.
  const onAgentChange = useCallback((agent: DesignAgent, active: boolean) => {
    setRequest(current => {
      if (!current) return current;
      const agents = current.agents.filter(item => active ? item.threadId !== agent.threadId : item.turnId !== agent.turnId);
      if (active) agents.push(agent);
      return { ...current, agents };
    });
  }, []);

  const publish = useCallback((id: string, targets?: DesignAgentFocus, preview?: DesignTrialPreview) => {
    setActivities(items => {
      const rest = items.filter(item => item.id !== id);
      return targets || preview ? [{ id, targets, preview }, ...rest] : rest;
    });
  }, []);

  const showFocus = useCallback((next: DesignAgentFocus | undefined, deleted = false, agent?: DesignAgent, preview?: DesignTrialPreview) => {
    const id = agent?.turnId ?? '';
    const targets = agent ? next?.map((target) => ({ ...target, agent })) : next;
    const hold = holds.current.get(id);
    if (!preview && !deleted && hold && targets) {
      hold.next = targets;
      return;
    }
    window.clearTimeout(hold?.timer);
    holds.current.delete(id);
    publish(id, targets, preview);
    if (!deleted || !targets) return;
    // Retain a deletion briefly, independently of other agents moving or finishing.
    const timer = window.setTimeout(() => {
      const latest = holds.current.get(id)?.next;
      holds.current.delete(id);
      publish(id, latest);
    }, deletionFocusMs);
    holds.current.set(id, { timer });
  }, [publish]);

  const reset = useCallback(() => {
    for (const hold of holds.current.values()) window.clearTimeout(hold.timer);
    holds.current.clear();
  }, []);
  const setRunning = useCallback((active: boolean, sentAt?: number) => {
    reset();
    setActivities([]);
    setRequest(active ? { sentAt, revision, agents: [] } : undefined);
  }, [reset, revision]);

  useEffect(() => reset, [reset]);
  // A read or automatic focus on the saved draft cannot be the first design result.
  const sentAt = trial || request?.revision !== revision ? request?.sentAt : undefined;
  return { running, agents: request?.agents, focus, trial, sentAt, setRunning, showFocus, onAgentChange };
}
