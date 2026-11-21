export interface ExtensionManifest {
  id: string;
  title: string;
  icon: string;
  entry: string;
}

const KEY = "jini.extensions";

export const ALLOWED_METHODS = ["goals.list", "employees.list", "automations.list", "audit.list", "mindmap"] as const;

export function validManifest(v: unknown): v is ExtensionManifest {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return (
    ["id", "title", "icon", "entry"].every((k) => typeof o[k] === "string" && (o[k] as string).length > 0) &&
    /^[a-z0-9._-]+$/i.test(o.id as string)
  );
}

export class ExtensionRegistry {
  private items = new Map<string, ExtensionManifest>();
  private subs = new Set<() => void>();
  private snap: ExtensionManifest[] = [];

  constructor() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) (JSON.parse(raw) as unknown[]).filter(validManifest).forEach((m) => this.items.set(m.id, m));
    } catch {}
    this.snap = [...this.items.values()];
  }

  list = () => this.snap;

  subscribe = (f: () => void) => {
    this.subs.add(f);
    return () => {
      this.subs.delete(f);
    };
  };

  private commit() {
    this.snap = [...this.items.values()];
    try {
      localStorage.setItem(KEY, JSON.stringify(this.snap));
    } catch {}
    this.subs.forEach((f) => f());
  }

  registerJson(json: string): ExtensionManifest {
    const v = JSON.parse(json) as unknown;
    if (!validManifest(v)) throw new Error("manifest needs id,title,icon,entry");
    this.items.set(v.id, v);
    this.commit();
    return v;
  }

  remove(id: string) {
    this.items.delete(id);
    this.commit();
  }
}

export const registry = new ExtensionRegistry();
