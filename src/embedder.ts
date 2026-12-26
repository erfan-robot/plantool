import path from "node:path";
import { createHash } from "node:crypto";
import { registryHome } from "./registry.ts";
import type { Embedder } from "./semantic-api-types.ts";

interface ModelConfig {
  dtype: "q8";
  pooling: "mean";
  normalize: boolean;
  prefix: string;
  queryPrefix?: string;
  maxTokens: number;
  license?: string;
}
export interface ModelEmbedder extends Embedder {
  config?: ModelConfig;
  libraryVersion?: string;
}
export const DEFAULT_MODEL = "Xenova/multilingual-e5-small";
export const KNOWN_MODELS: Readonly<Record<string, ModelConfig>> = Object
  .freeze({
    "Xenova/paraphrase-multilingual-MiniLM-L12-v2": {
      dtype: "q8",
      pooling: "mean",
      normalize: true,
      prefix: "",
      maxTokens: 128,
      license: "Apache-2.0",
    },
    "Xenova/all-MiniLM-L6-v2": {
      dtype: "q8",
      pooling: "mean",
      normalize: true,
      prefix: "",
      maxTokens: 256,
      license: "Apache-2.0",
    },
    "Xenova/multilingual-e5-small": {
      dtype: "q8",
      pooling: "mean",
      normalize: true,
      prefix: "passage: ",
      queryPrefix: "query: ",
      maxTokens: 512,
      license: "MIT",
    },
  });
export const modelsDir = (): string =>
  path.join(registryHome(), "cache", "models");
const fallbackConfig: ModelConfig = {
  dtype: "q8",
  pooling: "mean",
  normalize: true,
  prefix: "",
  maxTokens: 256,
};

function hashEmbedder(dim = 64): Embedder {
  const embedOne = (text: string): Float32Array => {
    const v = new Float32Array(dim), s = ` ${String(text).toLowerCase()} `;
    for (let i = 0; i < s.length - 2; i++) {
      const h = createHash("md5").update(s.slice(i, i + 3)).digest();
      v[h[0] % dim] += 1;
    }
    let n = 0;
    for (const x of v) n += x * x;
    n = Math.sqrt(n) || 1;
    for (let i = 0; i < dim; i++) v[i] /= n;
    return v;
  };
  return {
    id: `hash-trigram-${dim}`,
    model: "test:hash",
    dim,
    async embed(texts) {
      return texts.map(embedOne);
    },
  };
}

function unavailable(
  message: string,
  cause?: unknown,
): Error & { code: string } {
  return Object.assign(new Error(message, { cause }), {
    code: "SEMANTIC_UNAVAILABLE",
  });
}
const message = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);
const object = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null;
type Extractor = (
  texts: string[],
  options: { pooling: "mean"; normalize: boolean },
) => Promise<unknown>;
interface Provider {
  env: Record<string, unknown>;
  pipeline: (
    task: "feature-extraction",
    model: string,
    options: { dtype: "q8" },
  ) => Promise<unknown>;
}
function provider(v: unknown): Provider {
  if (!object(v) || !object(v.env) || typeof v.pipeline !== "function") {
    throw new Error("Invalid optional embedding provider");
  }
  return { env: v.env, pipeline: v.pipeline.bind(v) as Provider["pipeline"] };
}
function extract(v: unknown): Extractor {
  if (typeof v !== "function") {
    throw new Error("Invalid feature extraction pipeline");
  }
  return v as Extractor;
}
function decodeRows(result: unknown, count: number, dim?: number): number[][] {
  if (!object(result) || typeof result.tolist !== "function") {
    throw new Error("Embedding response lacks tolist()");
  }
  const rows: unknown = result.tolist();
  if (!Array.isArray(rows) || rows.length !== count) {
    throw new Error("Embedding response count mismatch");
  }
  return rows.map((row) => {
    if (
      !Array.isArray(row) || !row.length ||
      (dim !== undefined && row.length !== dim) || !row.every((x) =>
        typeof x === "number" && Number.isFinite(x)
      )
    ) throw new Error("Invalid embedding vector");
    return row;
  });
}
// Keep the optional provider out of the default checked import graph. The Deno
// core tasks use --no-npm and --no-remote, so this cannot fetch a package there.
const optionalSpecifier: string = "@huggingface/transformers";
type ImportProvider = () => Promise<unknown>;
export function createEmbedderLoader(
  importProvider: ImportProvider = () => import(optionalSpecifier),
) {
  const loaded = new Map<string, Promise<ModelEmbedder>>();
  return async function getEmbedder(
    { model = process.env.PLANTOOL_EMBED_MODEL || DEFAULT_MODEL }: {
      model?: string;
    } = {},
  ): Promise<ModelEmbedder> {
    if (process.env.PLANTOOL_EMBEDDER === "hash") return hashEmbedder();
    // Model instances must not leak across cache homes or offline/online modes.
    const cache = modelsDir(), offline = process.env.PLANTOOL_OFFLINE === "1";
    const key = JSON.stringify([model, cache, offline]);
    const existing = loaded.get(key);
    if (existing) return existing;
    const promise = (async (): Promise<ModelEmbedder> => {
      const cfg = Object.hasOwn(KNOWN_MODELS, model)
        ? KNOWN_MODELS[model]
        : fallbackConfig;
      let lib: Provider;
      try {
        lib = provider(await importProvider());
      } catch (e) {
        throw unavailable(
          "Local embeddings need the separately installed optional package @huggingface/transformers. The dependency-free Deno core works without it.",
          e,
        );
      }
      lib.env.cacheDir = cache;
      if (offline) lib.env.allowRemoteModels = false;
      try {
        const extractor = extract(
          await lib.pipeline("feature-extraction", model, { dtype: cfg.dtype }),
        );
        const version = typeof lib.env.version === "string"
          ? lib.env.version
          : "unknown";
        const opts = { pooling: cfg.pooling, normalize: cfg.normalize };
        const probe = decodeRows(await extractor(["probe"], opts), 1)[0];
        const dim = probe.length;
        const id = createHash("sha256").update(
          JSON.stringify({ model, version, ...cfg, dim }),
        ).digest("hex").slice(0, 16);
        return {
          id,
          model,
          dim,
          config: cfg,
          libraryVersion: version,
          async embed(texts, { query = false } = {}) {
            const out: Float32Array[] = [];
            const prefix = query ? (cfg.queryPrefix ?? cfg.prefix) : cfg.prefix;
            try {
              for (let i = 0; i < texts.length; i += 16) {
                const batch = texts.slice(i, i + 16).map((t) => prefix + t);
                const rows = decodeRows(
                  await extractor(batch, opts),
                  batch.length,
                  dim,
                );
                for (const r of rows) out.push(Float32Array.from(r));
                await new Promise<void>((r) => setImmediate(r));
              }
            } catch (e) {
              throw unavailable(
                "Embedding model " + model + " could not embed text: " +
                  message(e),
                e,
              );
            }
            return out;
          },
        };
      } catch (e) {
        throw unavailable(
          "Embedding model " + model + " could not be loaded: " + message(e),
          e,
        );
      }
    })();
    loaded.set(key, promise);
    try {
      return await promise;
    } catch (e) {
      if (loaded.get(key) === promise) loaded.delete(key);
      throw e;
    }
  };
}
export const getEmbedder = createEmbedderLoader();
