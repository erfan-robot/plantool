/// <reference lib="dom" />
import type { BrowserInitialState } from "./browser-foundation.ts";
import type { BlueprintDescription, BlueprintSave } from "./blueprints.ts";
import type { TicketKind } from "./planning-types.ts";
import type { FieldType } from "./fields.ts";
interface BlueprintTab {
  kind: TicketKind;
  title: string;
  source: "built-in" | "project" | "none";
}
export function blueprintPanelDecoders() {
  const obj = (v: unknown): v is Record<string, unknown> =>
    typeof v === "object" && v !== null && !Array.isArray(v);
  const str = (v: unknown): v is string => typeof v === "string";
  const kind = (v: unknown): v is TicketKind =>
    str(v) && ["task", "feature", "bug", "decision", "option"].includes(v);
  const source = (v: unknown): v is BlueprintTab["source"] =>
    v === "built-in" || v === "project" || v === "none";
  const fieldType = (v: unknown): v is FieldType =>
    str(v) &&
    ["text", "number", "bool", "list", "enum", "checklist", "object"].includes(
      v,
    );
  function tab(v: unknown): BlueprintTab {
    if (!obj(v) || !kind(v.kind) || !str(v.title) || !source(v.source)) {
      throw new Error("Invalid blueprint tab");
    }
    return { kind: v.kind, title: v.title, source: v.source };
  }
  function field(v: unknown) {
    if (
      !obj(v) || !str(v.field) || !str(v.label) || !fieldType(v.type) ||
      typeof v.custom !== "boolean"
    ) throw new Error("Invalid blueprint field");
    return { field: v.field, label: v.label, type: v.type, custom: v.custom };
  }
  function description(v: unknown): BlueprintDescription {
    if (
      !obj(v) || !str(v.description) || !str(v.template) ||
      !Array.isArray(v.expects) || !Array.isArray(v.available) ||
      !Array.isArray(v.fieldTypes) || !v.fieldTypes.every(str)
    ) throw new Error("Invalid blueprint description");
    const expects = v.expects.map((e) => {
      if (
        !obj(e) || !str(e.hint) || typeof e.optional !== "boolean" ||
        typeof e.leaf !== "boolean"
      ) throw new Error("Invalid blueprint expectation");
      return { ...field(e), hint: e.hint, optional: e.optional, leaf: e.leaf };
    });
    return {
      ...tab(v),
      description: v.description,
      template: v.template,
      expects,
      available: v.available.map(field),
      fieldTypes: v.fieldTypes,
    };
  }
  function list(v: unknown) {
    if (!Array.isArray(v)) throw new Error("Invalid blueprint list");
    return v.map(tab);
  }
  return { description, list };
}
interface BlueprintPorts {
  api(path: string, options?: RequestInit): Promise<unknown>;
  esc(v: unknown): string;
}
export function createBlueprintEditor(
  state: BrowserInitialState,
  doc: Document,
  p: BlueprintPorts,
  decode: ReturnType<typeof blueprintPanelDecoders>,
) {
  const { api, esc } = p;
  let request = 0,
    selection: TicketKind | null = null,
    selectedProject: string | null = null;
  function byId(id: string) {
    const el = doc.getElementById(id);
    if (!el) throw new Error("Missing UI element: " + id);
    return el;
  }
  function control(el: Element | null) {
    if (
      el instanceof HTMLInputElement || el instanceof HTMLSelectElement ||
      el instanceof HTMLTextAreaElement
    ) return el;
    throw new Error("Invalid blueprint control");
  }
  function value(id: string) {
    return control(byId(id)).value;
  }
  function sameScope() {
    const project = state.projectId, generation = state.projectGeneration;
    return () =>
      project !== null && state.projectId === project &&
      state.projectGeneration === generation && state.view === "blueprints";
  }
  function message(error: unknown) {
    return error instanceof Error ? error.message : String(error);
  }
  function payload(bp: BlueprintDescription): BlueprintSave {
    return {
      expects: bp.expects.map((e) => ({
        field: e.field,
        hint: e.hint,
        optional: e.optional,
        leaf: e.leaf,
      })),
      template: bp.template,
    };
  }
  function signature(bp: BlueprintDescription) {
    return JSON.stringify({ source: bp.source, ...payload(bp) });
  }
  async function loadBlueprints(kind?: TicketKind, note = "") {
    const scope = sameScope();
    if (!scope()) return;
    const mine = ++request,
      valid = () => scope() && request === mine,
      host = byId("blueprint-editor"),
      tabs = byId("blueprint-kinds");
    host.innerHTML = '<p class="lead">Loading …</p>';
    try {
      const raw = await api("/api/blueprints");
      if (!valid()) return;
      const list = decode.list(raw);
      const want = kind ||
          (selectedProject === state.projectId ? selection : null),
        selected = list.find((b) => b.kind === want) || list[0];
      if (!selected) {
        host.innerHTML = '<p class="lead">No blueprints available.</p>';
        tabs.innerHTML = "";
        return;
      }
      selection = selected.kind;
      selectedProject = state.projectId;
      tabs.innerHTML = list.map((b) =>
        '<button type="button" class="button" data-bp-kind="' + esc(b.kind) +
        '" aria-pressed="' + (b.kind === selected.kind) + '">' + esc(b.title) +
        (b.source === "project" ? " ·  changed" : "") + "</button>"
      ).join("");
      tabs.querySelectorAll<HTMLElement>("[data-bp-kind]").forEach((b) =>
        b.addEventListener("click", () => {
          const target = list.find((x) => x.kind === b.dataset.bpKind);
          if (valid() && target) void loadBlueprints(target.kind);
        })
      );
      const value = await api(
        "/api/blueprints/" + encodeURIComponent(selected.kind),
      );
      if (!valid()) return;
      const bp = decode.description(value);
      if (bp.kind !== selected.kind) throw new Error("Blueprint kind mismatch");
      renderBlueprint(bp, signature(bp), valid, note);
    } catch (error) {
      if (valid()) {
        host.innerHTML =
          '<p class="error-box" role="alert">Blueprints could not be loaded: ' +
          esc(message(error)) + "</p>";
      }
    }
  }
  function renderBlueprint(
    bp: BlueprintDescription,
    baseline: string,
    scope: () => boolean,
    note = "",
  ) {
    if (!scope()) return;
    const host = byId("blueprint-editor");
    let busy = false;
    const rows = bp.expects.map((e, n) =>
      '<div class="bp-section" data-bp-index="' + n +
      '"><div><div class="bp-section-name">' + esc(e.label) + "<small>" +
      esc(e.field) + (e.custom ? " · project field" : "") +
      '</small></div><label class="ef-hint" for="bp-hint-' + n +
      '">What should be written here</label><input type="text" id="bp-hint-' +
      n + '" data-bp-hint value="' + esc(e.hint) +
      '"></div><div class="bp-section-tools"><button type="button" class="button button-small" data-bp-move="-1" aria-label="Move ' +
      esc(e.label) + ' up"' + (n === 0 ? " disabled" : "") +
      '>Up</button><button type="button" class="button button-small" data-bp-move="1" aria-label="Move ' +
      esc(e.label) + ' down"' +
      (n === bp.expects.length - 1 ? " disabled" : "") +
      '>Down</button><button type="button" class="button button-small" data-bp-remove aria-label="Remove ' +
      esc(e.label) +
      '">Remove</button></div><div class="bp-section-flags"><label><input type="checkbox" data-bp-optional' +
      (e.optional ? " checked" : "") +
      '> Optional</label><label><input type="checkbox" data-bp-leaf' +
      (e.leaf ? " checked" : "") +
      "> Only for tickets without child tickets</label></div></div>"
    ).join("");
    const avail = bp.available.map((a) =>
      '<option value="' + esc(a.field) + '">' + esc(a.label) + "</option>"
    ).join("");
    host.innerHTML = '<div class="bp-editor"><h2>' + esc(bp.title) +
      '</h2><p class="lead">' + esc(bp.description) + " " +
      (bp.source === "project" ? "Changed in this project." : "Built-in.") +
      '</p><h3 class="plan-heading">Sections, in the order a ticket shows them</h3>' +
      (rows || '<p class="lead">No sections yet.</p>') +
      '<h3 class="plan-heading">Add a section</h3><div class="bp-add"><label>Existing field<select id="bp-add-field">' +
      (avail || '<option value="">None left</option>') +
      '</select></label><button type="button" class="button" id="bp-add-existing"' +
      (avail ? "" : " disabled") +
      '>Add</button></div><div class="bp-add"><label>New section name<input type="text" id="bp-new-label" placeholder="Screenshots"></label><label>Type<select id="bp-new-type"><option value="text">Text</option><option value="list">List</option><option value="number">Number</option><option value="bool">Yes or no</option><option value="enum">One of several values</option></select></label><label>Values (comma separated)<input type="text" id="bp-new-values" placeholder="only for one of several values"></label><button type="button" class="button" id="bp-add-new">Create section</button></div><h3 class="plan-heading">Description template</h3><p class="lead">A new ' +
      esc(bp.kind) +
      ' created without a description starts with this text.</p><textarea class="bp-template" id="bp-template" aria-label="Description template">' +
      esc(bp.template) +
      '</textarea><div class="bp-actions-row"><button type="button" class="button button-primary" id="bp-save">Save blueprint</button><button type="button" class="button" id="bp-reset"' +
      (bp.source === "project" ? "" : " disabled") +
      '>Reset to built-in</button><span class="form-status" id="bp-edit-status" role="status" aria-live="polite">' +
      esc(note || "") + "</span></div></div>";
    const live = () => scope() && doc.getElementById("bp-save") === saveButton;
    const saveButton = byId("bp-save");
    function read() {
      host.querySelectorAll<HTMLElement>("[data-bp-index]").forEach((row) => {
        const index = Number(row.dataset.bpIndex), e = bp.expects[index];
        if (!Number.isSafeInteger(index) || !e) {
          throw new Error("Invalid blueprint index");
        }
        e.hint = control(row.querySelector("[data-bp-hint]")).value;
        const optional = row.querySelector("[data-bp-optional]"),
          leaf = row.querySelector("[data-bp-leaf]");
        if (
          !(optional instanceof HTMLInputElement) ||
          !(leaf instanceof HTMLInputElement)
        ) throw new Error("Invalid blueprint flags");
        e.optional = optional.checked;
        e.leaf = leaf.checked;
      });
      bp.template = value("bp-template");
    }
    function status(text: string) {
      if (live()) byId("bp-edit-status").textContent = text;
    }
    function local(edit: () => void) {
      if (!live() || busy) return;
      try {
        read();
        edit();
        renderBlueprint(bp, baseline, scope, "Not saved yet.");
      } catch (e) {
        status(message(e));
      }
    }
    async function remote(action: () => Promise<void>) {
      if (!live() || busy) return;
      busy = true;
      const enabled = [
        ...host.querySelectorAll<
          | HTMLInputElement
          | HTMLSelectElement
          | HTMLTextAreaElement
          | HTMLButtonElement
        >("input,select,textarea,button"),
      ].filter((el) => !el.disabled);
      enabled.forEach((el) => el.disabled = true);
      try {
        await action();
      } catch (e) {
        status(message(e));
      } finally {
        busy = false;
        enabled.forEach((el) => el.disabled = false);
      }
    }
    const path = "/api/blueprints/" + encodeURIComponent(bp.kind);
    async function recheck() {
      const raw = await api(path);
      if (!live()) return false;
      const latest = decode.description(raw);
      if (signature(latest) !== baseline) {
        throw new Error(
          "Blueprint changed elsewhere. Your edits are kept; reload before saving.",
        );
      }
      return true;
    }
    async function save(): Promise<boolean> {
      read();
      if (!await recheck() || !live()) return false;
      const raw = await api(path, {
        method: "PUT",
        body: JSON.stringify(payload(bp)),
      });
      if (!live()) return false;
      const updated = decode.description(raw);
      if (updated.kind !== bp.kind) throw new Error("Blueprint save mismatch");
      return true;
    }
    function index(b: HTMLElement) {
      const raw = b.closest<HTMLElement>("[data-bp-index]")?.dataset.bpIndex,
        n = Number(raw);
      if (
        raw === undefined || !Number.isSafeInteger(n) || n < 0 ||
        n >= bp.expects.length
      ) throw new Error("Invalid blueprint index");
      return n;
    }
    host.querySelectorAll<HTMLElement>("[data-bp-move]").forEach((b) =>
      b.addEventListener("click", () =>
        local(() => {
          const n = index(b), delta = Number(b.dataset.bpMove), m = n + delta;
          if (
            (delta !== -1 && delta !== 1) || m < 0 || m >= bp.expects.length
          ) return;
          [bp.expects[n], bp.expects[m]] = [bp.expects[m], bp.expects[n]];
        }))
    );
    host.querySelectorAll<HTMLElement>("[data-bp-remove]").forEach((b) =>
      b.addEventListener("click", () =>
        local(() => {
          const gone = bp.expects.splice(index(b), 1)[0];
          if (gone && !bp.available.some((f) => f.field === gone.field)) {
            bp.available.push({
              field: gone.field,
              label: gone.label,
              type: gone.type,
              custom: gone.custom,
            });
          }
        }))
    );
    byId("bp-add-existing").addEventListener("click", () =>
      local(() => {
        const f = value("bp-add-field"),
          n = bp.available.findIndex((a) => a.field === f);
        if (n < 0) return;
        const a = bp.available.splice(n, 1)[0];
        bp.expects.push({ ...a, hint: "", optional: false, leaf: false });
      }));
    byId("bp-add-new").addEventListener("click", () =>
      remote(async () => {
        const label = value("bp-new-label").trim(),
          field = label.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
            .toLowerCase(),
          type = value("bp-new-type"),
          values = value("bp-new-values").split(",").map((x) => x.trim())
            .filter(Boolean);
        if (!/^[a-z][a-z0-9-]{0,47}$/.test(field)) {
          throw new Error(
            "Give the section a name that starts with a letter (48 characters maximum).",
          );
        }
        if (!["text", "list", "number", "bool", "enum"].includes(type)) {
          throw new Error("Invalid field type");
        }
        if (type === "enum" && !values.length) {
          throw new Error("List the values, separated by commas.");
        }
        if ([...bp.available, ...bp.expects].some((f) => f.field === field)) {
          throw new Error(
            "That field already exists. Add the existing field instead.",
          );
        }
        if (!await save() || !live()) return;
        await api(path + "/expect", {
          method: "POST",
          body: JSON.stringify({ field, label, type, values }),
        });
        if (live()) {
          await loadBlueprints(
            bp.kind,
            "Section " + label + " created and saved.",
          );
        }
      }));
    saveButton.addEventListener("click", () =>
      remote(async () => {
        if (await save() && live()) await loadBlueprints(bp.kind, "Saved.");
      }));
    byId("bp-reset").addEventListener("click", () =>
      remote(async () => {
        if (!await recheck() || !live()) return;
        await api(path, { method: "DELETE" });
        if (live()) {
          await loadBlueprints(bp.kind, "Back to the built-in blueprint.");
        }
      }));
  }
  return { loadBlueprints };
}
export function browserBlueprintEditorScript() {
  return [blueprintPanelDecoders, createBlueprintEditor].map((fn) =>
    fn.toString()
  ).join("\n");
}
