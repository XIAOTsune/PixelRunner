export function isTaskTerminalStatus(status) {
  const normalized = String(status || "").trim().toLowerCase();
  return ["succeeded", "success", "done", "failed", "error", "cancelled", "canceled", "placement-failed", "query-paused"].includes(normalized);
}

export function isTaskRemoteCompleteStatus(status) {
  return ["downloading", "placing"].includes(String(status || "").trim().toLowerCase());
}

export function isLocalQueuedTask(task) {
  return Boolean(task && String(task.queueMode || "").trim() === "local" && String(task.status || "").trim().toLowerCase() === "queued");
}

export function sortRunningTasks(tasks) {
  return tasks
    .slice()
    .sort((left, right) => {
      const leftActive = isTaskTerminalStatus(left.status) ? 1 : 0;
      const rightActive = isTaskTerminalStatus(right.status) ? 1 : 0;
      if (leftActive !== rightActive) return leftActive - rightActive;
      return Number(right.updatedAt || right.createdAt || 0) - Number(left.updatedAt || left.createdAt || 0);
    });
}

// Keep unfinished work and resumable tasks reachable regardless of the history size.
export function retainTaskHistory(tasks, limit, isRetryable) {
  let completed = 0;
  return sortRunningTasks(tasks).filter(task =>
    !isTaskTerminalStatus(task.status) || task.status === "query-paused" || isRetryable(task) || ++completed <= limit
  );
}

export function createSubmissionQueue() {
  // Map preserves enqueue order even when a batch shares a timestamp.
  const pending = new Map();
  const launching = new Set();
  return {
    enqueue(id, payload, sourceDocument) {
      pending.set(id, { payload, sourceDocument });
    },
    remove(id) {
      pending.delete(id);
      launching.delete(id);
    },
    takeAvailable(limit, activeTasks, queuedTasks) {
      // A reset or cancellation can invalidate entries while a flush is scheduled.
      const eligible = new Set(queuedTasks.map(task => task.taskId));
      for (const id of pending.keys()) {
        if (!eligible.has(id)) pending.delete(id);
      }
      // A local submission can already have an active task before receiving its remote id.
      const occupied = new Set(activeTasks.map(task => task.taskId));
      for (const id of launching) occupied.add(id);
      const ready = [];
      for (const [localTaskId, submission] of pending) {
        if (occupied.size + ready.length >= limit) break;
        pending.delete(localTaskId);
        launching.add(localTaskId);
        ready.push({ localTaskId, ...submission });
      }
      return ready;
    }
  };
}
