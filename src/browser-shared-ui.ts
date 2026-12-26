/// <reference lib="dom" />
import type { AppPath, BrowserInitialState } from "./browser-foundation.ts";
interface SharedPorts {
  esc(value: unknown): string;
  avatarColor(value: unknown): string;
  priorityLabel(value: unknown): string;
  statusLabel(value: unknown): string;
  appPath: AppPath;
}
export function createSharedUi(
  state: BrowserInitialState,
  doc: Document,
  p: SharedPorts,
) {
  const { esc, avatarColor, priorityLabel, statusLabel, appPath } = p;
  function projectHref(view = "overview") {
    return appPath(state.projectId, view);
  }
  function ticketHref(ticket: { id: string }) {
    return appPath(state.projectId, "list-ticket", ticket.id);
  }
  function flash(text: string, kind = "") {
    let el = doc.getElementById("flag");
    if (!el) {
      el = doc.createElement("div");
      el.id = "flag";
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      doc.body.append(el);
    }
    el.className = "flag" +
      (kind === "error"
        ? " flag-error"
        : kind === "warning"
        ? " flag-warning"
        : "");
    el.textContent = text;
    el.hidden = false;
    clearTimeout(state.flagTimer);
    state.flagTimer = Number(setTimeout(() => {
      el.hidden = true;
    }, kind === "error" ? 7000 : 3500));
  }
  function avatarHtml(name: unknown) {
    if (!name) {
      return '<span class="avatar avatar-empty" title="Unassigned" aria-label="Unassigned"></span>';
    }
    const initials =
      String(name).split(/[^A-Za-z0-9]+/).filter(Boolean).map((x) => x[0]).join(
        "",
      ).slice(0, 2).toUpperCase() || "?";
    return '<span class="avatar" style="background:' + avatarColor(name) +
      '" title="' + esc(name) + '" aria-label="Assignee ' + esc(name) + '">' +
      esc(initials) + "</span>";
  }
  const UI_ICONS: Record<string, string> = {
    "chevron-right": '<path d="m6 3.5 4.5 4.5L6 12.5"/>',
    "chevron-down": '<path d="M3.5 6 8 10.5 12.5 6"/>',
    close: '<path d="m4 4 8 8M12 4l-8 8"/>',
    comment: '<path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z"/>',
    document:
      '<path d="M4 1.5h5.5L12.5 4.5v10h-8.5zM9.5 1.5v3h3M6 8h4.5M6 11h4.5"/>',
    link:
      '<path d="M6.5 9.5 9.5 6.5M7 4.5l1.3-1.3a2.6 2.6 0 0 1 3.7 3.7L10.7 8.2M9 11.5l-1.3 1.3a2.6 2.6 0 0 1-3.7-3.7L5.3 7.8"/>',
  };
  function uiIcon(name: string) {
    return '<svg class="ui-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">' +
      (Object.hasOwn(UI_ICONS, name) ? UI_ICONS[name] : "") + "</svg>";
  }
  function typeIcon(kind: unknown) {
    const k = typeof kind === "string" &&
        ["task", "feature", "bug", "decision", "option"].includes(kind)
      ? kind
      : "task";
    const label = k === "feature" ? "Feature" : k === "bug" ? "Bug" : "Task";
    const body = k === "bug"
      ? '<circle cx="8" cy="8" r="3.2" fill="#fff"/>'
      : k === "feature"
      ? '<path d="M5 3.5h6v9l-3-2.2-3 2.2z" fill="#fff"/>'
      : '<path d="m4.6 8.2 2.2 2.2 4.6-4.8" stroke="#fff" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>';
    return '<svg class="type-icon type-' + k +
      '" viewBox="0 0 16 16" role="img" aria-label="' + label + '"><title>' +
      label + '</title><rect width="16" height="16" rx="3"/>' + body + "</svg>";
  }
  function priorityIcon(priority: unknown) {
    const pr = typeof priority === "string" &&
        ["urgent", "high", "normal", "low"].includes(priority)
      ? priority
      : "normal";
    const d = pr === "urgent"
      ? "M3 9l5-5 5 5M3 13l5-5 5 5"
      : pr === "high"
      ? "M3 11l5-5 5 5"
      : pr === "low"
      ? "M3 6l5 5 5-5"
      : "M3 6.5h10M3 10.5h10";
    return '<svg class="priority-icon priority-' + pr +
      '" viewBox="0 0 16 16" role="img" aria-label="Priority ' +
      esc(priorityLabel(pr)) + '"><title>Priority: ' + esc(priorityLabel(pr)) +
      '</title><path d="' + d +
      '" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }
  function lozenge(status: unknown) {
    const s = status || "todo";
    const cls = s === "done"
      ? "lz-done"
      : s === "in_planning"
      ? "lz-planning"
      : s === "in_progress"
      ? "lz-progress"
      : s === "cancelled"
      ? "lz-cancelled"
      : s === "blocked"
      ? "lz-blocked"
      : "lz-todo";
    return '<span class="lozenge ' + cls + '">' + esc(statusLabel(s)) +
      "</span>";
  }
  function announce(text: string) {
    const el = doc.getElementById("announcer");
    if (!el) return;
    el.textContent = "";
    const generation = state.projectGeneration;
    setTimeout(() => {
      if (generation === state.projectGeneration) el.textContent = text;
    }, 30);
  }
  return {
    flash,
    avatarHtml,
    uiIcon,
    typeIcon,
    priorityIcon,
    lozenge,
    announce,
    projectHref,
    ticketHref,
  };
}
export function browserSharedUiScript() {
  return createSharedUi.toString();
}
