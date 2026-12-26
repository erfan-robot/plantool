/// <reference lib="dom" />
import type { BrowserInitialState } from "./browser-foundation.ts";
import type { FieldShape, FieldType } from "./fields.ts";
import type {
  DetailTicket,
  ticketDetailDecoders,
} from "./browser-ticket-detail.ts";

interface Field {
  field: string;
  label: string;
  type: FieldType;
  value: unknown;
  hint: string;
  optional: boolean;
  custom: boolean;
  expected: boolean;
  values?: unknown[];
  shape?: FieldShape;
}
interface Check {
  text: string;
  met?: boolean;
}
export function browserFieldDecoders() {
  const obj = (v: unknown): v is Record<string, unknown> =>
    typeof v === "object" && v !== null && !Array.isArray(v);
  const str = (v: unknown): v is string => typeof v === "string";
  const checks = (v: unknown): v is Check[] =>
    Array.isArray(v) &&
    v.every((x) =>
      obj(x) && str(x.text) &&
      (x.met === undefined || typeof x.met === "boolean")
    );
  const list = (v: unknown): v is string[] => Array.isArray(v) && v.every(str);
  function field(v: unknown): Field {
    if (
      !obj(v) || !str(v.field) || !str(v.label) || !str(v.type) ||
      !["text", "number", "bool", "list", "enum", "checklist", "object"]
        .includes(v.type)
    ) throw new Error("Invalid blueprint field");
    const type = v.type as FieldType, value = v.value;
    if (
      value !== undefined && value !== null &&
      ((type === "text" && !str(value)) ||
        (type === "number" &&
          (typeof value !== "number" || !Number.isFinite(value))) ||
        (type === "bool" && typeof value !== "boolean") ||
        (type === "list" && !list(value)) ||
        (type === "checklist" && !checks(value)) ||
        (type === "object" && !obj(value)))
    ) throw new Error("Invalid value for " + v.field);
    let shape: FieldShape | undefined;
    if (v.shape !== undefined) {
      if (!obj(v.shape)) throw new Error("Invalid field shape");
      const entries = Object.entries(v.shape).map(([k, x]) => {
        if (x !== "list" && x !== "text") {
          throw new Error("Invalid field shape");
        }
        return [k, x] as const;
      });
      shape = Object.fromEntries(entries);
    }
    if (v.values !== undefined && !Array.isArray(v.values)) {
      throw new Error("Invalid enum values");
    }
    return {
      field: v.field,
      label: v.label,
      type,
      value,
      hint: str(v.hint) ? v.hint : "",
      optional: v.optional === true,
      custom: v.custom === true,
      expected: v.expected === true,
      ...(Array.isArray(v.values) ? { values: v.values } : {}),
      ...(shape ? { shape } : {}),
    };
  }
  function page(raw: unknown) {
    if (
      !obj(raw) || !str(raw.ticketId) || !Array.isArray(raw.items) ||
      !Array.isArray(raw.others) || !Array.isArray(raw.editable)
    ) throw new Error("Invalid ticket fields");
    return {
      ticketId: raw.ticketId,
      items: raw.items.map(field),
      others: raw.others.map(field),
      editable: raw.editable.map(field),
    };
  }
  return { page, checks, list, obj };
}
interface FieldPorts {
  api(path: string, options?: RequestInit): Promise<unknown>;
  esc(v: unknown): string;
  flash(message: string, kind?: string): void;
  openTicket(id: string): Promise<unknown>;
  editingTicket(): boolean;
  decodeVersion: ReturnType<typeof ticketDetailDecoders>["version"];
}
export function createTicketFields(
  state: BrowserInitialState,
  doc: Document,
  p: FieldPorts,
  decode: ReturnType<typeof browserFieldDecoders>,
) {
  const { esc, api, flash } = p, NL = String.fromCharCode(10);
  let snapshot: {
    id: string;
    generation: number;
    sequence: number;
    fields: Field[];
  } | null = null;
  const matches = (a: unknown, b: unknown) =>
    JSON.stringify(a) === JSON.stringify(b);
  function get(id: string) {
    return doc.getElementById(id);
  }
  function message(error: unknown) {
    return error instanceof Error ? error.message : String(error);
  }
  function editFieldHtml(f: Field) {
    const id = "ef-" + f.field,
      hint = f.hint ? '<span class="ef-hint">' + esc(f.hint) + "</span>" : "",
      attrs = (type: FieldType, key?: string) =>
        ' data-ef="' + esc(f.field) + '" data-et="' + type + '"' +
        (key ? ' data-ek="' + esc(key) + '"' : "") +
        (f.custom ? ' data-custom="1"' : "");
    const lab = (text: string, forId: string) =>
        '<label for="' + esc(forId) + '">' + esc(text) +
        (f.expected ? "" : ' <span class="lead">(optional)</span>') +
        "</label>",
      v = f.value;
    const input = (contents: string) =>
      '<div class="form-field">' + lab(f.label, id) + hint + contents +
      "</div>";
    if (f.type === "checklist") {
      return input(
        '<span class="ef-hint">One per line. Ticks are kept for lines you do not change.</span><textarea id="' +
          esc(id) + '" class="ef-short"' + attrs("checklist") + ">" +
          esc(decode.checks(v) ? v.map((a) => a.text).join(NL) : "") +
          "</textarea>",
      );
    }
    if (f.type === "list") {
      return input(
        '<span class="ef-hint">One per line.</span><textarea id="' + esc(id) +
          '" class="ef-short"' + attrs("list") + ">" +
          esc(decode.list(v) ? v.join(NL) : "") + "</textarea>",
      );
    }
    if (f.type === "enum") {
      return input(
        '<select id="' + esc(id) + '"' + attrs("enum") +
          '><option value="">Not set</option>' + (f.values || []).map((x, i) =>
            '<option value="' + i + '"' + (matches(x, v) ? " selected" : "") +
            ">" + esc(x) + "</option>"
          ).join("") + "</select>",
      );
    }
    if (f.type === "bool") {
      return '<div class="form-field"><label><input type="checkbox" id="' +
        esc(id) + '"' + attrs("bool") + (v ? " checked" : "") + "> " +
        esc(f.label) + "</label>" + hint + "</div>";
    }
    if (f.type === "number") {
      return input(
        '<input type="number" step="any" id="' + esc(id) + '"' +
          attrs("number") + ' value="' + esc(v ?? "") + '">',
      );
    }
    if (f.type === "object") {
      return '<fieldset class="ef-group"><legend>' + esc(f.label) +
        (f.expected ? "" : " (optional)") + "</legend>" + hint +
        Object.entries(f.shape || {}).map(([key, type]) => {
          const sub = id + "-" + key, cur = decode.obj(v) ? v[key] : undefined;
          return '<div class="form-field"><label for="' + esc(sub) + '">' +
            esc(key) + "</label>" + (type === "list"
              ? '<span class="ef-hint">One per line.</span><textarea id="' +
                esc(sub) + '" class="ef-short"' + attrs("list", key) + ">" +
                esc(decode.list(cur) ? cur.join(NL) : "") + "</textarea>"
              : '<textarea id="' + esc(sub) + '" class="ef-short"' +
                attrs("text", key) + ">" + esc(cur ?? "") + "</textarea>") +
            "</div>";
        }).join("") + "</fieldset>";
    }
    return input(
      '<textarea id="' + esc(id) + '" class="ef-short"' + attrs("text") + ">" +
        esc(v ?? "") + "</textarea>",
    );
  }
  function collectEditFields(
    form: HTMLFormElement,
    ticket: DetailTicket,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = Object.create(null),
      props: Record<string, unknown> = { ...ticket.properties };
    let hasProps = false;
    const active = snapshot;
    if (
      !active || active.id !== ticket.id ||
      active.generation !== state.projectGeneration ||
      active.sequence !== state.detailRequest
    ) return out;
    const byName = new Map(active.fields.map((f) => [f.field, f]));
    const objectChanges = new Map<string, Record<string, unknown>>();
    form.querySelectorAll<HTMLElement>("[data-ef]").forEach((el) => {
      if (
        !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ||
          el instanceof HTMLSelectElement)
      ) return;
      const field = el.dataset.ef, type = el.dataset.et, key = el.dataset.ek;
      if (!field) return;
      const def = byName.get(field);
      if (!def || def.field === "description") return;
      if (
        key
          ? (def.type !== "object" || def.shape?.[key] !== type)
          : def.type !== type
      ) throw new Error("Unexpected editable field: " + field);
      const before = key && decode.obj(def.value) ? def.value[key] : def.value;
      const lines = () =>
        el.value.split(NL).map((x) => x.trim()).filter(Boolean);
      let value: unknown;
      if (type === "checklist") {
        const old = decode.checks(before) ? before : [];
        const texts = lines();
        if (matches(texts, old.map((x) => x.text))) return;
        value = texts.length
          ? texts.map((text) => ({
            text,
            met: !!old.find((x) => x.text === text)?.met,
          }))
          : null;
      } else if (type === "list") {
        const values = lines();
        value = values.length ? values : null;
      } else if (type === "bool") {
        if (!(el instanceof HTMLInputElement)) {
          throw new Error("Invalid boolean field");
        }
        if (el.checked === Boolean(before)) return;
        value = el.checked ? true : null;
      } else if (type === "number") {
        value = el.value === "" ? null : Number(el.value);
        if (value !== null && !Number.isFinite(value)) {
          throw new Error("Invalid number: " + field);
        }
      } else if (type === "enum") {
        if (el.value === "") value = null;
        else {
          const index = Number(el.value);
          if (
            !Number.isSafeInteger(index) || index < 0 ||
            index >= (def.values?.length || 0)
          ) throw new Error("Invalid choice: " + field);
          value = def.values?.[index];
        }
      } else value = el.value.trim() === "" ? null : el.value;
      if (
        matches(value ?? null, before ?? null) ||
        (type === "list" && value === null && decode.list(before) &&
          !before.length)
      ) return;
      if (key) {
        const group: Record<string, unknown> = objectChanges.get(field) ??
          { ...(decode.obj(def.value) ? def.value : {}) };
        objectChanges.set(field, group);
        if (value === null) delete group[key];
        else {Object.defineProperty(group, key, {
            value,
            writable: true,
            enumerable: true,
            configurable: true,
          });}
      } else if (def.custom) {
        hasProps = true;
        if (value === null) delete props[field];
        else {Object.defineProperty(props, field, {
            value,
            writable: true,
            enumerable: true,
            configurable: true,
          });}
      } else out[field] = value;
    });
    for (const [field, group] of objectChanges) {
      out[field] = Object.keys(group).length ? group : null;
    }
    if (hasProps) out.properties = props;
    return out;
  }
  function valueHtml(f: Field) {
    const v = f.value;
    if (f.type === "checklist" && decode.checks(v)) {
      return '<ul class="tk-checks">' + v.map((a, n) =>
        '<li><label><input type="checkbox" data-tk-field="' + esc(f.field) +
        '" data-tk-index="' + n + '"' + (a.met ? " checked" : "") + "><span" +
        (a.met ? ' class="tk-done"' : "") + ">" + esc(a.text) +
        "</span></label></li>"
      ).join("") + "</ul>";
    }
    if (Array.isArray(v)) {
      return '<ul class="tk-list">' + v.map((x) =>
        "<li>" + esc(x) + "</li>"
      ).join("") + "</ul>";
    }
    if (decode.obj(v)) {
      return '<dl class="tk-kv">' + Object.entries(v).filter(([, x]) =>
        Array.isArray(x) ? x.length : x
      ).map(([k, x]) =>
        "<dt>" + esc(k) + "</dt><dd>" + (Array.isArray(x)
          ? '<ul class="tk-list">' + x.map((y) =>
            "<li>" + esc(y) + "</li>"
          ).join("") + "</ul>"
          : esc(x)) +
        "</dd>"
      ).join("") + "</dl>";
    }
    return '<p class="tk-text">' + esc(v === true ? "Yes" : v) + "</p>";
  }
  function section(f: Field, body: string) {
    return '<section class="section tk-field"><h2>' +
      esc(f.field === "acceptance" ? "Individual checks" : f.label) + "</h2>" +
      body + "</section>";
  }
  async function loadTicketFields(id: string, sequence: number) {
    const host = get("ticket-fields"),
      project = state.projectId,
      generation = state.projectGeneration,
      valid = () =>
        project !== null && project === state.projectId &&
        generation === state.projectGeneration && id === state.activeId &&
        sequence === state.detailRequest;
    if (!host || !valid()) return;
    try {
      const raw = await api(
        "/api/tickets/" + encodeURIComponent(id) + "/blueprint",
      );
      if (!valid()) return;
      const page = decode.page(raw);
      if (page.ticketId !== id) {
        throw new Error("Ticket field response mismatch");
      }
      const ef = get("edit-fields");
      // One snapshot per detail instance. Do not overwrite text already edited in a field.
      if (
        !snapshot || snapshot.id !== id || snapshot.generation !== generation ||
        snapshot.sequence !== sequence || !p.editingTicket()
      ) {
        snapshot = { id, generation, sequence, fields: page.editable };
        if (ef) {
          ef.innerHTML = page.editable.filter((f) => f.field !== "description")
            .map(editFieldHtml).join("");
        }
      }
      const desc = page.items.find((i) => i.field === "description"),
        box = get("ticket-description");
      if (box && desc && desc.value === undefined) {
        box.textContent = desc.optional
          ? "No description yet."
          : "Missing. " + desc.hint;
      }
      host.innerHTML = page.items.filter((i) =>
        i.field !== "description"
      ).map((i) =>
        i.value !== undefined
          ? section(i, valueHtml(i))
          : i.optional
          ? ""
          : section(i, '<p class="tk-missing">Missing. ' + esc(i.hint) + "</p>")
      ).join("") + page.others.map((o) =>
        section(o, valueHtml(o))
      ).join("");
      host.querySelectorAll<HTMLInputElement>("input[data-tk-field]").forEach(
        (input) =>
          input.addEventListener("change", async () => {
            if (!valid()) return;
            const field = input.dataset.tkField,
              index = Number(input.dataset.tkIndex),
              item = page.items.concat(page.others).find((i) =>
                i.field === field
              );
            if (
              (field !== "acceptance" && field !== "todos") || !item ||
              !decode.checks(item.value) || !Number.isSafeInteger(index) ||
              index < 0 || index >= item.value.length
            ) {
              input.checked = !input.checked;
              return;
            }
            const old = item.value, checked = input.checked;
            if (p.editingTicket()) {
              input.checked = !!old[index].met;
              flash(
                "Save the open ticket edits before changing individual checks.",
                "error",
              );
              return;
            }
            input.disabled = true;
            try {
              const path = "/api/tickets/" + encodeURIComponent(id);
              const version = p.decodeVersion(await api(path + "/versioned"));
              if (!valid()) return;
              if (
                version.ticket.id !== id || !matches(version.ticket[field], old)
              ) {
                throw new Error(
                  "These checks changed elsewhere; reopen the ticket.",
                );
              }
              if (p.editingTicket()) {
                throw new Error("Save the open ticket edits first.");
              }
              const list = old.map((a, n) =>
                n === index ? { ...a, met: checked } : a
              );
              await api(path, {
                method: "PATCH",
                body: JSON.stringify({
                  [field]: list,
                  expectedRevision: version.revision,
                }),
              });
              if (!valid()) return;
              item.value = list;
              if (!p.editingTicket()) await p.openTicket(id);
              else {
                if (input.nextElementSibling) {
                  input.nextElementSibling.className = checked ? "tk-done" : "";
                }
                flash(
                  "Check saved. The open form is kept; reload it before editing these checks.",
                );
              }
            } catch (error) {
              if (valid()) {
                input.checked = !!old[index].met;
                flash("Could not save: " + message(error), "error");
              }
            } finally {
              input.disabled = false;
            }
          }),
      );
    } catch (error) {
      if (valid()) {
        host.innerHTML = '<p class="error-box" role="alert">' +
          esc(message(error)) + "</p>";
      }
    }
  }
  return { loadTicketFields, collectEditFields, editFieldHtml };
}
export function browserTicketFieldsScript() {
  return [browserFieldDecoders, createTicketFields].map((fn) => fn.toString())
    .join("\n");
}
