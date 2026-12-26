/// <reference lib="dom" />
import type {
  AppPath,
  BrowserProject,
  createBrowserApi,
  TicketHistoryOptions,
} from "./browser-foundation.ts";
import type { AppView } from "./ui.ts";

export interface ProjectRegistryState {
  projects: BrowserProject[];
  defaultProjectId: string | null;
  projectsError?: string | null;
}
type BrowserApi = ReturnType<typeof createBrowserApi>;
export function createProjectRegistry(
  state: ProjectRegistryState,
  api: BrowserApi,
) {
  // Validate registry projections before exposing them to the DOM or
  // selecting a project. No path, ID, or status is inferred from bad JSON.
  function decodeEntry(
    value: unknown,
    availableRequired: boolean,
  ): BrowserProject {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("Invalid project entry");
    }
    const e = value as Record<string, unknown>;
    if (
      typeof e.id !== "string" || !/^[a-f0-9]{12}$/.test(e.id) ||
      typeof e.name !== "string" || typeof e.key !== "string" ||
      typeof e.root !== "string" ||
      (availableRequired && typeof e.available !== "boolean")
    ) throw new Error("Invalid project entry");
    if (
      e.statuses !== undefined &&
      (!Array.isArray(e.statuses) ||
        !e.statuses.every((x) => typeof x === "string"))
    ) throw new Error("Invalid project statuses");
    const count = (v: unknown) =>
      typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;
    return {
      id: e.id,
      name: e.name,
      key: e.key,
      root: e.root,
      available: availableRequired ? e.available === true : true,
      statuses: e.statuses,
      tickets: count(e.tickets),
      open: count(e.open),
      inProgress: count(e.inProgress),
      updatedAt: typeof e.updatedAt === "string" &&
          Number.isFinite(Date.parse(e.updatedAt))
        ? e.updatedAt
        : null,
    };
  }
  async function loadProjects(): Promise<BrowserProject[]> {
    try {
      const data = await api("/api/projects");
      if (
        !data || typeof data !== "object" || !("projects" in data) ||
        !Array.isArray(data.projects) || !("defaultProjectId" in data) ||
        (data.defaultProjectId !== null &&
          (typeof data.defaultProjectId !== "string" ||
            !/^[a-f0-9]{12}$/.test(data.defaultProjectId)))
      ) throw new Error("Invalid project registry response");
      const entries = data.projects.map((x) => decodeEntry(x, true));
      state.projects = entries;
      state.defaultProjectId = data.defaultProjectId;
      state.projectsError = null;
      return entries;
    } catch (error) {
      state.projectsError = error instanceof Error
        ? error.message
        : "The server is not reachable";
      throw error;
    }
  }
  function findProject(ref: string | null): BrowserProject | null {
    if (!ref) return null;
    return state.projects.find((x) => x.id === ref) ||
      state.projects.find((x) => x.key.toLowerCase() === ref.toLowerCase()) ||
      null;
  }
  async function addProject(path: string): Promise<BrowserProject> {
    if (!path.trim()) throw new Error("Enter the folder of a project.");
    return decodeEntry(
      await api("/api/projects", {
        method: "POST",
        body: JSON.stringify({ path: path.trim() }),
      }),
      false,
    );
  }
  async function removeProject(id: string): Promise<void> {
    if (!/^[a-f0-9]{12}$/.test(id)) throw new Error("Invalid project ID");
    await api("/api/projects/" + id, { method: "DELETE" });
  }
  return { loadProjects, findProject, addProject, removeProject };
}
export function esc(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (char) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[char] ?? char;
  });
}
export function avatarColor(value: unknown): string {
  const palette = [
    "#0c66e4",
    "#1f845a",
    "#a54800",
    "#6e5dc6",
    "#c9372c",
    "#227d9b",
    "#943d73",
    "#5e4db2",
  ];
  let h = 0;
  for (const ch of String(value)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[h % palette.length];
}
export function relTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = (Date.now() - Date.parse(iso)) / 1000;
  if (d < 60) return "just now";
  if (d < 3600) return Math.round(d / 60) + " min ago";
  if (d < 86400) return Math.round(d / 3600) + " h ago";
  if (d < 86400 * 30) return Math.round(d / 86400) + " d ago";
  return new Date(iso).toLocaleDateString();
}
interface ProjectRenderPorts {
  esc: typeof esc;
  avatarColor: typeof avatarColor;
  relTime: typeof relTime;
  appPath: AppPath;
}
export function renderProjectTable(
  state: ProjectRegistryState,
  query: string,
  p: ProjectRenderPorts,
): string {
  const { esc, avatarColor, relTime, appPath } = p;
  const q = query.trim().toLowerCase(),
    list = state.projects.filter((x) =>
      !q || (x.name + " " + x.key + " " + x.root).toLowerCase().includes(q)
    );
  if (state.projectsError) {
    return '<div class="empty-state" role="alert"><h2>Projects could not be loaded</h2><p>' +
      esc(state.projectsError) +
      '. Is <code>plantool serve</code> still running?</p><button type="button" class="button" id="projects-retry">Try again</button></div>';
  }
  if (!state.projects.length) {
    return '<div class="empty-state"><h2>No projects yet</h2><p>Run <code>plantool init</code> in a repository, or add an existing project folder.</p></div>';
  }
  return '<table class="projects-table"><thead><tr><th scope="col">Name</th><th scope="col">Key</th><th scope="col">Open</th><th scope="col">In progress</th><th scope="col">Updated</th><th scope="col">Folder</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>' +
    list.map((x) =>
      "<tr" + (x.available ? "" : ' class="is-missing"') +
      '><td><span class="project-cell"><span class="project-avatar small" style="background:' +
      avatarColor(x.key || x.name) + '" aria-hidden="true">' +
      esc((x.key || "?").slice(0, 2)) + "</span>" + (x.available
        ? '<a href="' + esc(appPath(x.id, "overview")) +
          '" data-open-project="' + esc(x.id) + '">' + esc(x.name) + "</a>"
        : esc(x.name) + ' <span class="lozenge lz-blocked">missing</span>') +
      "</span></td><td>" + esc(x.key || "") + "</td><td>" +
      (x.available ? (x.open ?? "—") : "—") + "</td><td>" +
      (x.available ? (x.inProgress ?? "—") : "—") + "</td><td>" +
      (x.available ? esc(relTime(x.updatedAt)) : "—") +
      '</td><td class="project-root" title="' + esc(x.root) + '">' +
      esc(x.root) +
      '</td><td><button type="button" class="button button-small button-subtle" data-remove-project="' +
      esc(x.id) + '">Remove</button></td></tr>'
    ).join("") + "</tbody></table>" +
    (list.length
      ? ""
      : '<p class="lead">No projects match “' + esc(q) + "”.</p>");
}
interface ProjectViewPorts extends ProjectRenderPorts {
  renderProjectTable: typeof renderProjectTable;
  registry: ReturnType<typeof createProjectRegistry>;
  selectProject(id: string): Promise<unknown>;
  setView(view: AppView): void;
  updateTicketUrl(
    id: string | null,
    commentId: string | null,
    mode: "push" | "replace",
    extra: TicketHistoryOptions,
  ): void;
}
export function createProjectView(
  state: ProjectRegistryState,
  doc: Document,
  p: ProjectViewPorts,
) {
  function get(id: string): HTMLElement {
    const e = doc.getElementById(id);
    if (!e) throw new Error("Missing UI element: " + id);
    return e;
  }
  function input(id: string): HTMLInputElement {
    const e = get(id);
    if (!(e instanceof HTMLInputElement)) {
      throw new Error("Expected input: " + id);
    }
    return e;
  }
  const message = (error: unknown) =>
    error instanceof Error ? error.message : String(error);
  function renderProjects(): void {
    const host = get("projects-table");
    host.innerHTML = p.renderProjectTable(
      state,
      input("projects-filter").value,
      p,
    );
    host.querySelector("#projects-retry")?.addEventListener(
      "click",
      async () => {
        await p.registry.loadProjects().catch(() => {});
        renderProjects();
      },
    );
    host.querySelectorAll<HTMLAnchorElement>("[data-open-project]").forEach(
      (a) =>
        a.addEventListener("click", async (event) => {
          if (
            event.button !== 0 || event.metaKey || event.ctrlKey ||
            event.shiftKey || event.altKey
          ) return;
          const id = a.dataset.openProject;
          if (!id) return;
          event.preventDefault();
          await p.selectProject(id);
          p.setView("overview");
          p.updateTicketUrl(null, null, "push", { view: "overview" });
        }),
    );
    host.querySelectorAll<HTMLButtonElement>("[data-remove-project]").forEach(
      (b) =>
        b.addEventListener("click", async () => {
          if (b.dataset.armed !== "1") {
            b.dataset.armed = "1";
            b.textContent = "Remove from list?";
            b.classList.add("button-danger");
            return;
          }
          const id = b.dataset.removeProject;
          if (!id) return;
          b.disabled = true;
          try {
            await p.registry.removeProject(id);
            await p.registry.loadProjects();
            renderProjects();
          } catch (error) {
            b.disabled = false;
            b.textContent = "Failed: " + message(error);
          }
        }),
    );
  }
  function install(): void {
    input("projects-filter").addEventListener("input", renderProjects);
    get("project-add-open").addEventListener("click", () => {
      get("project-add-form").hidden = false;
      input("project-add-path").focus();
    });
    get("project-add-cancel").addEventListener("click", () => {
      get("project-add-form").hidden = true;
      get("project-add-status").textContent = "";
    });
    get("project-add-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const status = get("project-add-status"),
        folder = input("project-add-path"),
        path = folder.value.trim();
      if (!path) {
        status.className = "form-status error";
        status.textContent = "Enter the folder of a project.";
        return;
      }
      status.className = "form-status";
      status.textContent = "Adding …";
      try {
        const entry = await p.registry.addProject(path);
        status.className = "form-status success";
        status.textContent = "Added " + entry.name + " (" + entry.key + ").";
        folder.value = "";
        await p.registry.loadProjects();
        renderProjects();
      } catch (error) {
        status.className = "form-status error";
        status.textContent = message(error);
      }
    });
  }
  return { renderProjects, install };
}
export function browserProjectsScript(): string {
  return [
    createProjectRegistry,
    esc,
    avatarColor,
    relTime,
    renderProjectTable,
    createProjectView,
  ].map((fn) => fn.toString()).join("\n");
}
