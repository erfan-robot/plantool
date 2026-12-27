/// <reference lib="dom" />
import type {
  BrowserBoot,
  ListState,
  TicketHistoryOptions,
} from "./browser-foundation.ts";
import type { AppView } from "./ui.ts";
import { createTicketList } from "./browser-ticket-list.ts";
import { createDocumentEditor } from "./browser-document-editor.ts";
import { createSharedUi } from "./browser-shared-ui.ts";
import { decodeProjectVersion } from "./browser-refresh.ts";
import { createBrowserRefresh } from "./browser-refresh.ts";
import { browserDocumentDecoders } from "./browser-documents.ts";
import { createDocumentReader } from "./browser-documents.ts";
import { ticketPanelDecoders } from "./browser-ticket-panels.ts";
import { createTicketPanels } from "./browser-ticket-panels.ts";
import { browserCreateDecoders } from "./browser-ticket-create.ts";
import { createTicketDialog } from "./browser-ticket-create.ts";
import { ticketDetailDecoders } from "./browser-ticket-detail.ts";
import { saveTicketEdit } from "./browser-ticket-detail.ts";
import { createTicketDetail } from "./browser-ticket-detail.ts";
import { browserSearchDecoders } from "./browser-search.ts";
import { createBrowserSearch } from "./browser-search.ts";
import { statusLabel } from "./browser-workspace.ts";
import { priorityLabel } from "./browser-workspace.ts";
import { createWorkspace } from "./browser-workspace.ts";
import { createRoadmapView } from "./browser-roadmap-view.ts";
import { installRoadmapControls } from "./browser-roadmap-view.ts";
import { roadmapDecoders } from "./browser-roadmap.ts";
import { createRoadmapLoader } from "./browser-roadmap.ts";
import { checklistPanelDecoders } from "./browser-checklist.ts";
import { createChecklistPanel } from "./browser-checklist.ts";
import { createProjectRegistry } from "./browser-projects.ts";
import { esc } from "./browser-projects.ts";
import { avatarColor } from "./browser-projects.ts";
import { relTime } from "./browser-projects.ts";
import { renderProjectTable } from "./browser-projects.ts";
import { createProjectView } from "./browser-projects.ts";
import { createBrowserState } from "./browser-foundation.ts";
import { createBrowserApi } from "./browser-foundation.ts";
import { navigateFromLocation } from "./browser-foundation.ts";
import { updateBrowserHistory } from "./browser-foundation.ts";
import { blueprintPanelDecoders } from "./browser-blueprint-editor.ts";
import { createBlueprintEditor } from "./browser-blueprint-editor.ts";
import { decisionPanelDecoders } from "./browser-decisions.ts";
import { createDecisionPanel } from "./browser-decisions.ts";
import { designPanelDecoders } from "./browser-design.ts";
import { createDesignPanels } from "./browser-design.ts";
import { decodeTreePage } from "./browser-ticket-tree.ts";
import { createTicketTree } from "./browser-ticket-tree.ts";
import { decodeNextTickets } from "./browser-ticket-views.ts";
import { createTicketViews } from "./browser-ticket-views.ts";
import { browserFieldDecoders } from "./browser-ticket-fields.ts";
import { createTicketFields } from "./browser-ticket-fields.ts";
import { parseAppRoute } from "./ui.ts";
import { appPath } from "./ui.ts";
import { renderMarkdown } from "./markdown.ts";
export interface BrowserEntryPorts {
  createTicketList: typeof createTicketList;
  createDocumentEditor: typeof createDocumentEditor;
  createSharedUi: typeof createSharedUi;
  decodeProjectVersion: typeof decodeProjectVersion;
  createBrowserRefresh: typeof createBrowserRefresh;
  browserDocumentDecoders: typeof browserDocumentDecoders;
  createDocumentReader: typeof createDocumentReader;
  ticketPanelDecoders: typeof ticketPanelDecoders;
  createTicketPanels: typeof createTicketPanels;
  browserCreateDecoders: typeof browserCreateDecoders;
  createTicketDialog: typeof createTicketDialog;
  ticketDetailDecoders: typeof ticketDetailDecoders;
  saveTicketEdit: typeof saveTicketEdit;
  createTicketDetail: typeof createTicketDetail;
  browserSearchDecoders: typeof browserSearchDecoders;
  createBrowserSearch: typeof createBrowserSearch;
  statusLabel: typeof statusLabel;
  priorityLabel: typeof priorityLabel;
  createWorkspace: typeof createWorkspace;
  createRoadmapView: typeof createRoadmapView;
  installRoadmapControls: typeof installRoadmapControls;
  roadmapDecoders: typeof roadmapDecoders;
  createRoadmapLoader: typeof createRoadmapLoader;
  checklistPanelDecoders: typeof checklistPanelDecoders;
  createChecklistPanel: typeof createChecklistPanel;
  createProjectRegistry: typeof createProjectRegistry;
  esc: typeof esc;
  avatarColor: typeof avatarColor;
  relTime: typeof relTime;
  renderProjectTable: typeof renderProjectTable;
  createProjectView: typeof createProjectView;
  createBrowserState: typeof createBrowserState;
  createBrowserApi: typeof createBrowserApi;
  navigateFromLocation: typeof navigateFromLocation;
  updateBrowserHistory: typeof updateBrowserHistory;
  blueprintPanelDecoders: typeof blueprintPanelDecoders;
  createBlueprintEditor: typeof createBlueprintEditor;
  decisionPanelDecoders: typeof decisionPanelDecoders;
  createDecisionPanel: typeof createDecisionPanel;
  designPanelDecoders: typeof designPanelDecoders;
  createDesignPanels: typeof createDesignPanels;
  decodeTreePage: typeof decodeTreePage;
  createTicketTree: typeof createTicketTree;
  decodeNextTickets: typeof decodeNextTickets;
  createTicketViews: typeof createTicketViews;
  browserFieldDecoders: typeof browserFieldDecoders;
  createTicketFields: typeof createTicketFields;
  parseAppRoute: typeof parseAppRoute;
  appPath: typeof appPath;
  renderMarkdown: typeof renderMarkdown;
}
// Keep the emitted invocation in lockstep with the checked port contract.
export function browserEntryPortNames(): string {
  const ports: BrowserEntryPorts = {
    createTicketList,
    createDocumentEditor,
    createSharedUi,
    decodeProjectVersion,
    createBrowserRefresh,
    browserDocumentDecoders,
    createDocumentReader,
    ticketPanelDecoders,
    createTicketPanels,
    browserCreateDecoders,
    createTicketDialog,
    ticketDetailDecoders,
    saveTicketEdit,
    createTicketDetail,
    browserSearchDecoders,
    createBrowserSearch,
    statusLabel,
    priorityLabel,
    createWorkspace,
    createRoadmapView,
    installRoadmapControls,
    roadmapDecoders,
    createRoadmapLoader,
    checklistPanelDecoders,
    createChecklistPanel,
    createProjectRegistry,
    esc,
    avatarColor,
    relTime,
    renderProjectTable,
    createProjectView,
    createBrowserState,
    createBrowserApi,
    navigateFromLocation,
    updateBrowserHistory,
    blueprintPanelDecoders,
    createBlueprintEditor,
    decisionPanelDecoders,
    createDecisionPanel,
    designPanelDecoders,
    createDesignPanels,
    decodeTreePage,
    createTicketTree,
    decodeNextTickets,
    createTicketViews,
    browserFieldDecoders,
    createTicketFields,
    parseAppRoute,
    appPath,
    renderMarkdown,
  };
  return Object.keys(ports).join(",");
}
export async function startBrowserApp(boot: BrowserBoot, p: BrowserEntryPorts) {
  const {
    createTicketList,
    createDocumentEditor,
    createSharedUi,
    decodeProjectVersion,
    createBrowserRefresh,
    browserDocumentDecoders,
    createDocumentReader,
    ticketPanelDecoders,
    createTicketPanels,
    browserCreateDecoders,
    createTicketDialog,
    ticketDetailDecoders,
    saveTicketEdit,
    createTicketDetail,
    browserSearchDecoders,
    createBrowserSearch,
    statusLabel,
    priorityLabel,
    createWorkspace,
    createRoadmapView,
    installRoadmapControls,
    roadmapDecoders,
    createRoadmapLoader,
    checklistPanelDecoders,
    createChecklistPanel,
    createProjectRegistry,
    esc,
    avatarColor,
    relTime,
    renderProjectTable,
    createProjectView,
    createBrowserState,
    createBrowserApi,
    navigateFromLocation,
    updateBrowserHistory,
    blueprintPanelDecoders,
    createBlueprintEditor,
    decisionPanelDecoders,
    createDecisionPanel,
    designPanelDecoders,
    createDesignPanels,
    decodeTreePage,
    createTicketTree,
    decodeNextTickets,
    createTicketViews,
    browserFieldDecoders,
    createTicketFields,
    parseAppRoute,
    appPath,
    renderMarkdown,
  } = p;
  function asView(v: unknown): AppView | null {
    switch (v) {
      case "overview":
      case "tickets":
      case "board":
      case "documents":
      case "decisions":
      case "blueprints":
      case "design":
      case "roadmap":
        return v;
      default:
        return null;
    }
  }
  const state = createBrowserState();
  const byId = (id: string) => {
    const e = document.getElementById(id);
    if (!e) throw new Error("Missing UI element: " + id);
    return e;
  };
  const sharedUi = createSharedUi(state, document, {
    esc,
    statusLabel,
    priorityLabel,
    avatarColor,
    appPath,
  });
  const {
    flash,
    avatarHtml,
    uiIcon,
    typeIcon,
    priorityIcon,
    lozenge,
    announce,
    projectHref,
    ticketHref,
  } = sharedUi;
  const api = createBrowserApi(boot, () => state.projectId);
  const registry = createProjectRegistry(state, api);
  const { loadProjects, findProject } = registry;
  const {
    renderRoadmapMode,
    renderRoadmapDeps,
    renderRoadmapGraph,
    renderRoadmapStructure,
    renderRoadmapTimeline,
  }: ReturnType<typeof createRoadmapView> = createRoadmapView(
    state,
    boot,
    document,
    {
      esc,
      statusLabel,
      appPath,
      openTicket: (id, opts) => openTicket(id, opts),
    },
  );
  const { loadRoadmap, loadRoadmapPage, loadRoadmapDeps, loadRoadmapGraph }:
    ReturnType<typeof createRoadmapLoader> = createRoadmapLoader(
      state,
      document,
      {
        api,
        esc,
        renderRoadmapStructure,
        renderRoadmapTimeline,
        renderRoadmapDeps,
        renderRoadmapGraph,
      },
      roadmapDecoders(),
    );
  const {
    loadTree,
    treeIndex,
    ancestorsOf,
    expandTo,
    keyOf,
    statusOptions,
    priorityOptions,
    labelOptions,
    updateCounts,
    listState,
    restoreListState,
  }: ReturnType<typeof createTicketTree> = createTicketTree(
    state,
    boot,
    document,
    {
      api,
      esc,
      statusLabel,
      priorityLabel,
      renderTree: () => renderTree(),
      renderSummary: () => renderSummary(),
      renderBoard: () => renderBoard(),
    },
    decodeTreePage,
  );
  const { renderTree, showTicketList, installList }: ReturnType<
    typeof createTicketList
  > = createTicketList(state, document, {
    esc,
    statusLabel,
    priorityLabel,
    keyOf,
    treeIndex,
    ancestorsOf,
    ui: sharedUi,
    href: () => location.href,
    setView: (view) => setView(view),
    updateTicketUrl,
    openTicket: (id, opts) => openTicket(id, opts),
    loadTree,
  });
  const {
    loadDocuments,
    renderDocumentList,
    resolveEntity,
    updateDocumentUrl,
    wireInternalLinks,
    docKindLabel,
    showDocument,
    openDocumentView,
  }: ReturnType<typeof createDocumentReader> = createDocumentReader(
    state,
    document,
    {
      api,
      esc,
      statusLabel,
      appPath,
      history,
      renderMarkdown,
      findTicket: (id) => treeIndex().byId.get(id),
      openTicket: (id, opts) => openTicket(id, opts),
      confirmLeaveDraft: () => confirmLeaveDraft(),
      openDocumentEditor: (options) => openDocumentEditor(options),
      setView: (view) => setView(view),
    },
    browserDocumentDecoders(),
  );
  const { openDocumentEditor, confirmLeaveDraft, installDocumentEditor }:
    ReturnType<typeof createDocumentEditor> = createDocumentEditor(
      state,
      boot,
      document,
      {
        api,
        esc,
        statusLabel,
        renderMarkdown,
        loadDocuments,
        renderDocumentList,
        showDocument,
        updateDocumentUrl,
        resolveEntity,
        docKindLabel,
      },
      browserDocumentDecoders(),
    );
  const { runSearch, loadSemanticStatus, enableSemantic, installSearch }:
    ReturnType<typeof createBrowserSearch> = createBrowserSearch(
      state,
      document,
      {
        api,
        esc,
        ui: sharedUi,
        openTicket: (id, opts) => openTicket(id, opts),
        loadDocuments,
        showDocument,
        setView: (view) => setView(view),
        updateTicketUrl,
        loadSimilar: (id, seq) => loadSimilar(id, seq),
        confirmLeaveDraft,
      },
      browserSearchDecoders(),
    );
  const { loadContextPacket, loadTicketPlan, loadDesign }: ReturnType<
    typeof createDesignPanels
  > = createDesignPanels(state, document, {
    api,
    esc,
    statusLabel,
    appPath,
    findTicket: (id) => treeIndex().byId.get(id),
    openTicket: (id, opts) => openTicket(id, opts),
  }, designPanelDecoders());
  const panelDecoders = ticketPanelDecoders();
  const panels: ReturnType<typeof createTicketPanels> = createTicketPanels(
    state,
    document,
    {
      api,
      esc,
      statusLabel,
      appPath,
      ui: sharedUi,
      openTicket: (id, opts) => openTicket(id, opts),
      loadTicketPlan,
      enableSemantic,
    },
    panelDecoders,
    browserSearchDecoders(),
  );
  const { loadSimilar, loadTicketRelations } = panels;
  const { loadTicketFields, collectEditFields }: ReturnType<
    typeof createTicketFields
  > = createTicketFields(state, document, {
    api,
    esc,
    flash,
    openTicket: (id) => openTicket(id),
    editingTicket: () => editingTicket(),
    decodeVersion: ticketDetailDecoders().version,
  }, browserFieldDecoders());
  const { loadChecklist }: ReturnType<typeof createChecklistPanel> =
    createChecklistPanel(state, document, {
      api,
      esc,
      appPath,
      openTicket: (id, opts) => openTicket(id, opts),
      loadTree,
      editingTicket: () => editingTicket(),
    }, checklistPanelDecoders());
  const { openTicket, editingTicket }: ReturnType<typeof createTicketDetail> =
    createTicketDetail(
      state,
      boot,
      document,
      {
        api,
        esc,
        statusLabel,
        priorityLabel,
        relTime,
        appPath,
        ui: sharedUi,
        history,
        listState,
        updateTicketUrl,
        setView: (view) => setView(view),
        restoreListState,
        renderTree,
        expandTo,
        ancestorsOf,
        keyOf,
        panels,
        panelDecoders,
        collectEditFields,
        loadTree,
        loadTicketFields,
        loadTicketPlan,
        loadChecklist,
        loadContextPacket,
        showTicketList,
        openCreateDialog: (ticket) => openCreateDialog(ticket),
      },
      ticketDetailDecoders(),
      saveTicketEdit,
    );
  const { openCreateDialog, closeCreateDialog, installCreate }: ReturnType<
    typeof createTicketDialog
  > = createTicketDialog(state, document, {
    api,
    storage: sessionStorage,
    uuid: () => crypto.randomUUID(),
    loadTree,
    openTicket,
    ref: ticketDetailDecoders().ref,
  }, browserCreateDecoders());
  const { pollVersion, manualRefresh }: ReturnType<
    typeof createBrowserRefresh
  > = createBrowserRefresh(state, document, {
    api,
    loadTree,
    loadDocuments,
    showDocument,
    editingTicket,
    hasTicket: (id) => treeIndex().byId.has(id),
    openTicket,
    runSearch,
    loadRoadmap,
    loadDesign,
    loadSemanticStatus,
    refreshNext: () => refreshNext(),
  }, decodeProjectVersion);
  const { renderSummary, refreshNext, renderBoard, installBoard }: ReturnType<
    typeof createTicketViews
  > = createTicketViews(state, boot, document, {
    api,
    esc,
    statusLabel,
    priorityLabel,
    typeIcon,
    priorityIcon,
    lozenge,
    avatarHtml,
    appPath,
    ticketHref,
    keyOf,
    findTicket: (id) => treeIndex().byId.get(id),
    ancestorsOf,
    flash,
    loadTree,
    openTicket,
  }, decodeNextTickets);
  const { loadBlueprints }: ReturnType<typeof createBlueprintEditor> =
    createBlueprintEditor(
      state,
      document,
      { api, esc },
      blueprintPanelDecoders(),
    );
  const { loadDecisions, install: installDecisions }: ReturnType<
    typeof createDecisionPanel
  > = createDecisionPanel(
    state,
    document,
    { api, esc },
    decisionPanelDecoders(),
  );
  const workspace: ReturnType<typeof createWorkspace> = createWorkspace(
    state,
    boot,
    document,
    {
      avatarColor,
      history,
      confirmLeaveDraft,
      loadProjects,
      renderProjects: () => renderProjects(),
      loadSemanticStatus,
      loadTree,
      pollVersion,
      renderRoadmapMode,
      loadRoadmap,
      loadDecisions,
      loadBlueprints,
      loadDocuments,
      loadDesign,
      renderBoard,
      renderSummary,
    },
  );
  const { selectProject, showProjects, setView } = workspace;
  const projectView: ReturnType<typeof createProjectView> = createProjectView(
    state,
    document,
    {
      registry,
      esc,
      avatarColor,
      relTime,
      appPath,
      renderProjectTable,
      selectProject,
      setView,
      updateTicketUrl,
    },
  );
  const renderProjects = projectView.renderProjects;
  async function routeFromUrl(
    { restore = null }: { restore?: ListState | null } = {},
  ) {
    return navigateFromLocation(state, location.href, {
      parseAppRoute,
      loadProjects,
      showProjects,
      findProject,
      selectProject,
      setRoadmapControls: (root, finished, graphRoot) => {
        (byId("roadmap-deps-root") as HTMLInputElement).value = root;
        (byId("roadmap-deps-finished") as HTMLInputElement).checked = finished;
        (byId("roadmap-graph-root") as HTMLInputElement).value = graphRoot;
      },
      openDocumentView,
      openTicket,
      setMobileDetail: (value) => {
        byId("app-shell").dataset.mobileDetail = String(value);
      },
      setView,
      restoreListState,
      renderTree,
    }, restore);
  }
  // ---------- summary ----------
  // ---------- board ----------
  function updateTicketUrl(
    id: string | null,
    commentId: string | null,
    mode: "push" | "replace",
    extra: TicketHistoryOptions = {},
  ) {
    updateBrowserHistory(
      state,
      id,
      commentId,
      mode,
      extra,
      appPath,
      listState,
      history,
    );
  }
  document.querySelectorAll<HTMLElement>("button[data-view],a[data-view]")
    .forEach((button) =>
      button.addEventListener("click", () => {
        const view = asView(button.dataset.view);
        if (!view) return;
        if (
          state.view === "documents" && view !== "documents" &&
          !confirmLeaveDraft()
        ) return;
        if (view === "tickets") showTicketList({ forceList: true });
        else {
          state.activeId = null;
          state.detailRequest++;
          byId("app-shell").dataset.mobileDetail = "false";
          setView(view);
          updateTicketUrl(null, null, "push", { view });
          renderTree();
        }
      })
    );
  byId("refresh-project").addEventListener("click", manualRefresh);
  setInterval(pollVersion, 5000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") pollVersion();
  });
  installDecisions();
  installList();
  installCreate();
  installSearch();
  installDocumentEditor(window);
  installBoard();
  installRoadmapControls(state, document, {
    href: () => location.href,
    history,
    renderRoadmapMode,
    loadRoadmap,
    loadRoadmapPage,
    loadRoadmapDeps,
    loadRoadmapGraph,
  });
  projectView.install();
  byId("brand-link").addEventListener("click", (event) => {
    event.preventDefault();
    showProjects({ push: true });
  });
  byId("nav-projects").addEventListener(
    "click",
    () => showProjects({ push: true }),
  );
  window.addEventListener("popstate", (event) => {
    if (state.docDraft && !confirmLeaveDraft()) {
      updateDocumentUrl(state.currentDocumentId, "replace");
      return;
    }
    routeFromUrl({ restore: event.state?.listState });
  });
  await routeFromUrl();
  return state;
}
