import {
  RoolFileError,
  type MachineFileDeleteResult,
  type MachineFileDeleteTarget,
  type MachineFileInfo,
  type MachineFilePath,
  type MachineFiles,
} from "./files.js";

export type FieldType =
  | { kind: "string" }
  | { kind: "number" }
  | { kind: "boolean" }
  | { kind: "array"; inner?: FieldType }
  | { kind: "maybe"; inner: FieldType }
  | { kind: "enum"; values: string[] }
  | { kind: "literal"; value: string | number | boolean }
  | { kind: "ref" };

export interface FieldDef {
  name: string;
  type: FieldType;
}

export interface CollectionDef {
  fields: FieldDef[];
  schemaOrgType?: string;
}

export type SpaceSchema = Record<string, CollectionDef>;
export type MachineCollectionPath = `/space/${string}`;
export type RoolObjectPath = `/space/${string}/${string}.json`;

export interface MachineCollection {
  name: string;
  path: MachineCollectionPath;
  definition: CollectionDef;
  etag: string;
}

export interface RoolObject {
  path: RoolObjectPath;
  body: Record<string, unknown>;
}

export type RoolObjectRemoveResult = MachineFileDeleteResult<RoolObjectPath>;

export interface MachineStructuredRequestOptions {
  signal?: AbortSignal;
}

export interface RoolObjectMoveOptions extends MachineStructuredRequestOptions {
  overwrite?: boolean;
}

export interface MachineCollectionsApi {
  list(options?: MachineStructuredRequestOptions): Promise<MachineCollection[]>;
  get(
    name: string,
    options?: MachineStructuredRequestOptions,
  ): Promise<MachineCollection | undefined>;
  create(
    name: string,
    definition: CollectionDef,
    options?: MachineStructuredRequestOptions,
  ): Promise<MachineCollection>;
  replace(
    name: string,
    definition: CollectionDef,
    options?: MachineStructuredRequestOptions,
  ): Promise<MachineCollection>;
  remove(
    name: string,
    options?: MachineStructuredRequestOptions,
  ): Promise<void>;
}

export interface MachineObjectsApi {
  list(options?: { collection?: string; signal?: AbortSignal }): Promise<RoolObjectPath[]>;
  get(
    path: RoolObjectPath,
    options?: MachineStructuredRequestOptions,
  ): Promise<RoolObject | undefined>;
  getMultiple(
    paths: readonly RoolObjectPath[],
    options?: MachineStructuredRequestOptions,
  ): Promise<(RoolObject | undefined)[]>;
  create(
    path: RoolObjectPath,
    body: Record<string, unknown>,
    options?: MachineStructuredRequestOptions,
  ): Promise<RoolObject>;
  replace(
    path: RoolObjectPath,
    body: Record<string, unknown>,
    options?: MachineStructuredRequestOptions,
  ): Promise<RoolObject>;
  patch(
    path: RoolObjectPath,
    patch: Record<string, unknown>,
    options?: MachineStructuredRequestOptions,
  ): Promise<RoolObject>;
  move(
    source: RoolObjectPath,
    destination: RoolObjectPath,
    options?: RoolObjectMoveOptions,
  ): Promise<RoolObject>;
  remove(
    path: RoolObjectPath,
    options?: MachineStructuredRequestOptions,
  ): Promise<void>;
  removeMultiple(
    paths: readonly RoolObjectPath[],
    options?: MachineStructuredRequestOptions,
  ): Promise<RoolObjectRemoveResult[]>;
}

export interface MachineStructuredApis {
  readonly collections: MachineCollectionsApi;
  readonly objects: MachineObjectsApi;
}

type ReadFile = {
  path: MachineFilePath;
  etag: string;
  body: Uint8Array;
};

const COLLECTION_RE = /^[a-zA-Z][a-zA-Z0-9_-]*$/;
const OBJECT_RE =
  /^\/space\/([a-zA-Z][a-zA-Z0-9_-]*)\/([a-zA-Z0-9][a-zA-Z0-9_-]*)\.json$/;
const READ_MULTIPLE_FILE_LIMIT = 128;
const MULTIPLE_REMOVE_CONCURRENCY = 8;

class StructuredMachineState implements MachineStructuredApis {
  readonly collections: MachineCollectionsApi;
  readonly objects: MachineObjectsApi;

  constructor(
    private readonly files: MachineFiles,
  ) {
    this.collections = {
      list: (options) => this.listCollections(options),
      get: (name, options) => this.getCollection(name, options),
      create: (name, definition, options) =>
        this.createCollection(name, definition, options),
      replace: (name, definition, options) =>
        this.replaceCollection(name, definition, options),
      remove: (name, options) => this.removeCollection(name, options),
    };
    this.objects = {
      list: (options) => this.listObjects(options),
      get: (path, options) => this.getObject(path, options),
      getMultiple: (paths, options) => this.getMultipleObjects(paths, options),
      create: (path, body, options) => this.createObject(path, body, options),
      replace: (path, body, options) => this.replaceObject(path, body, options),
      patch: (path, patch, options) => this.patchObject(path, patch, options),
      move: (source, destination, options) =>
        this.moveObject(source, destination, options),
      remove: (path, options) => this.removeObject(path, options),
      removeMultiple: (paths, options) =>
        this.removeMultipleObjects(paths, options),
    };
  }

  private async listCollections(
    options: MachineStructuredRequestOptions = {},
  ): Promise<MachineCollection[]> {
    const entries = await this.spaceEntries(options.signal);
    const schemaPaths = entries.flatMap((entry) => {
      const name = collectionNameFromSchemaPath(entry.path);
      return name && entry.kind === "file" ? [entry.path] : [];
    });
    const filesByPath = await this.readFiles(schemaPaths, options.signal);

    return schemaPaths.flatMap((path) => {
      const collection = collectionFromFile(filesByPath.get(path));
      return collection ? [collection] : [];
    });
  }

  private async getCollection(
    name: string,
    options: MachineStructuredRequestOptions = {},
  ): Promise<MachineCollection | undefined> {
    const path = schemaPath(name);
    return collectionFromFile(await this.readOptionalFile(path, options.signal));
  }

  private async createCollection(
    name: string,
    definition: CollectionDef,
    options: MachineStructuredRequestOptions = {},
  ): Promise<MachineCollection> {
    const path = schemaPath(name);
    requireDefinition(definition, name);
    await this.files.write(
      path,
      serializeJsonObject(definition, `Collection ${name}`),
      {
        contentType: "application/json",
        createParents: true,
        ifNoneMatch: "*",
        signal: options.signal,
      },
    );
    return requireCollection(await this.readFile(path, options.signal));
  }

  private async replaceCollection(
    name: string,
    definition: CollectionDef,
    options: MachineStructuredRequestOptions = {},
  ): Promise<MachineCollection> {
    const path = schemaPath(name);
    requireDefinition(definition, name);
    const etag = await this.etag(path, options.signal);
    await this.files.write(
      path,
      serializeJsonObject(definition, `Collection ${name}`),
      {
        contentType: "application/json",
        ifMatch: etag,
        signal: options.signal,
      },
    );
    return requireCollection(await this.readFile(path, options.signal));
  }

  private async removeCollection(
    name: string,
    options: MachineStructuredRequestOptions = {},
  ): Promise<void> {
    const path = collectionPath(name);
    await this.files.delete(path, { signal: options.signal });
  }

  private async listObjects(options: { collection?: string; signal?: AbortSignal } = {}): Promise<RoolObjectPath[]> {
    if (options.collection) validateCollectionName(options.collection);
    let entries: MachineFileInfo[];
    try {
      entries = await this.files.list(options.collection ? collectionPath(options.collection) : "/space", { recursive: !options.collection, signal: options.signal });
    } catch (error) {
      if (error instanceof RoolFileError && error.status === 404) return [];
      throw error;
    }
    return entries.flatMap((entry) => {
        const parsed = parseObjectPath(entry.path);
        if (!parsed || entry.kind !== "file") return [];
        if (options.collection && parsed.collection !== options.collection) {
          return [];
        }
        return [entry.path as RoolObjectPath];
      });
  }

  private async getObject(
    path: RoolObjectPath,
    options: MachineStructuredRequestOptions = {},
  ): Promise<RoolObject | undefined> {
    requireObjectPath(path);
    return objectFromFile(await this.readOptionalFile(path, options.signal));
  }

  private async getMultipleObjects(
    paths: readonly RoolObjectPath[],
    options: MachineStructuredRequestOptions = {},
  ): Promise<(RoolObject | undefined)[]> {
    const uniquePaths: RoolObjectPath[] = [];
    const seen = new Set<RoolObjectPath>();
    for (const path of paths) {
      requireObjectPath(path);
      if (seen.has(path)) continue;
      seen.add(path);
      uniquePaths.push(path);
    }

    const filesByPath = await this.readFiles(uniquePaths, options.signal);
    return paths.map((path) => objectFromFile(filesByPath.get(path)));
  }

  private async createObject(
    path: RoolObjectPath,
    objectBody: Record<string, unknown>,
    options: MachineStructuredRequestOptions = {},
  ): Promise<RoolObject> {
    requireObjectPath(path);
    await this.files.write(
      path,
      serializeJsonObject(objectBody, `Object ${path}`),
      {
        contentType: "application/json",
        ifNoneMatch: "*",
        signal: options.signal,
      },
    );
    return requireObject(await this.readFile(path, options.signal));
  }

  private async replaceObject(
    path: RoolObjectPath,
    objectBody: Record<string, unknown>,
    options: MachineStructuredRequestOptions = {},
  ): Promise<RoolObject> {
    requireObjectPath(path);
    const etag = await this.etag(path, options.signal);
    await this.files.write(
      path,
      serializeJsonObject(objectBody, `Object ${path}`),
      {
        contentType: "application/json",
        ifMatch: etag,
        signal: options.signal,
      },
    );
    return requireObject(await this.readFile(path, options.signal));
  }

  private async patchObject(
    path: RoolObjectPath,
    patch: Record<string, unknown>,
    options: MachineStructuredRequestOptions = {},
  ): Promise<RoolObject> {
    requireObjectPath(path);
    const current = await this.readFile(path, options.signal);
    const { body } = requireObject(current);
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === undefined) delete body[key];
      else body[key] = value;
    }

    await this.files.write(path, serializeJsonObject(body, `Object ${path}`), {
      contentType: "application/json",
      ifMatch: current.etag,
      signal: options.signal,
    });
    return requireObject(await this.readFile(path, options.signal));
  }

  private async moveObject(
    source: RoolObjectPath,
    destination: RoolObjectPath,
    options: RoolObjectMoveOptions = {},
  ): Promise<RoolObject> {
    requireObjectPath(source);
    requireObjectPath(destination);
    const current = await this.readFile(source, options.signal);
    requireObject(current);
    await this.files.move(source, destination, {
      ifMatch: current.etag,
      overwrite: options.overwrite ?? false,
      signal: options.signal,
    });
    return requireObject(await this.readFile(destination, options.signal));
  }

  private async removeObject(
    path: RoolObjectPath,
    options: MachineStructuredRequestOptions = {},
  ): Promise<void> {
    requireObjectPath(path);
    const etag = await this.etag(path, options.signal);
    await this.files.delete(path, {
      ifMatch: etag,
      signal: options.signal,
    });
  }

  private async removeMultipleObjects(
    paths: readonly RoolObjectPath[],
    options: MachineStructuredRequestOptions = {},
  ): Promise<RoolObjectRemoveResult[]> {
    for (const path of paths) requireObjectPath(path);

    const results = new Array<RoolObjectRemoveResult | undefined>(paths.length);
    const targets: {
      index: number;
      target: MachineFileDeleteTarget<RoolObjectPath>;
    }[] = [];
    for (
      let start = 0;
      start < paths.length;
      start += MULTIPLE_REMOVE_CONCURRENCY
    ) {
      const batch = paths.slice(start, start + MULTIPLE_REMOVE_CONCURRENCY);
      const etags = await Promise.all(
        batch.map(async (path, offset) => {
          try {
            return {
              index: start + offset,
              target: { path, ifMatch: await this.etag(path, options.signal) },
            };
          } catch (error) {
            if (options.signal?.aborted) throw options.signal.reason;
            results[start + offset] = { ok: false, path, error };
            return undefined;
          }
        }),
      );
      targets.push(...etags.filter((target) => target !== undefined));
    }

    const deleted = await this.files.deleteMultiple(
      targets.map(({ target }) => target),
      options,
    );
    for (const [deletedIndex, result] of deleted.entries()) {
      results[targets[deletedIndex]!.index] = result;
    }
    return results.map((result) => {
      if (!result) throw new Error("BUG: object removal omitted a result");
      return result;
    });
  }

  private async spaceEntries(signal?: AbortSignal): Promise<MachineFileInfo[]> {
    return this.files.list("/space", { recursive: true, signal });
  }

  private async readOptionalFile(
    path: MachineFilePath,
    signal?: AbortSignal,
  ): Promise<ReadFile | undefined> {
    try {
      return await this.readFile(path, signal);
    } catch (error) {
      if (error instanceof RoolFileError && error.status === 404) {
        return undefined;
      }
      throw error;
    }
  }

  private async readFile(
    path: MachineFilePath,
    signal?: AbortSignal,
  ): Promise<ReadFile> {
    const response = await this.files.read(path, { signal });
    const etag = response.headers.get("ETag");
    if (!etag)
      throw new Error(`Machine file response omitted ETag for ${path}`);
    return {
      path,
      etag,
      body: new Uint8Array(await response.arrayBuffer()),
    };
  }

  private async readFiles(
    paths: readonly MachineFilePath[],
    signal?: AbortSignal,
  ): Promise<Map<MachineFilePath, ReadFile>> {
    const filesByPath = new Map<MachineFilePath, ReadFile>();
    for (const batch of this.readMultipleBatches(paths)) {
      await this.readFileBatch(batch, filesByPath, signal);
    }
    return filesByPath;
  }

  private *readMultipleBatches(
    paths: readonly MachineFilePath[],
  ): Generator<MachineFilePath[]> {
    // No implicit metadata cache: batch by count and split on 413 below.
    for (let offset = 0; offset < paths.length; offset += READ_MULTIPLE_FILE_LIMIT) {
      yield paths.slice(offset, offset + READ_MULTIPLE_FILE_LIMIT);
    }
  }

  private async readFileBatch(
    paths: MachineFilePath[],
    filesByPath: Map<MachineFilePath, ReadFile>,
    signal?: AbortSignal,
  ): Promise<void> {
    let results;
    try {
      results = await this.files.readMultiple(paths, { signal });
    } catch (error) {
      const canSplit =
        error instanceof RoolFileError &&
        error.status === 413 &&
        paths.length > 1;
      if (!canSplit) throw error;
      const middle = Math.ceil(paths.length / 2);
      await this.readFileBatch(paths.slice(0, middle), filesByPath, signal);
      await this.readFileBatch(paths.slice(middle), filesByPath, signal);
      return;
    }

    for (const result of results) {
      if (result.ok) {
        filesByPath.set(result.path, {
          path: result.path,
          etag: result.etag,
          body: result.body,
        });
        continue;
      }
      if (result.status === 404) continue;
      filesByPath.set(result.path, await this.readFile(result.path, signal));
    }
  }

  private async etag(
    path: MachineFilePath,
    signal?: AbortSignal,
  ): Promise<string> {
    return (await this.files.stat(path, signal)).etag;
  }
}

export function createMachineStructuredApis(
  files: MachineFiles,
): MachineStructuredApis {
  return new StructuredMachineState(files);
}

function collectionPath(name: string): MachineCollectionPath {
  validateCollectionName(name);
  return `/space/${name}`;
}

function schemaPath(name: string): MachineFilePath {
  return `${collectionPath(name)}/.schema.json`;
}

function validateCollectionName(name: string): void {
  if (!COLLECTION_RE.test(name)) {
    throw new Error(
      `Collection name must start with a letter and contain only letters, digits, hyphens, and underscores: ${name}`,
    );
  }
}

function collectionNameFromSchemaPath(path: MachineFilePath): string | null {
  const match = /^\/space\/([^/]+)\/\.schema\.json$/.exec(path);
  if (!match || !COLLECTION_RE.test(match[1])) return null;
  return match[1];
}

export function isRoolObjectPath(path: string): path is RoolObjectPath {
  return OBJECT_RE.test(path);
}

function parseObjectPath(
  path: string,
): { collection: string; basename: string } | null {
  const match = OBJECT_RE.exec(path);
  return match ? { collection: match[1], basename: match[2] } : null;
}

function requireObjectPath(path: RoolObjectPath): void {
  if (isRoolObjectPath(path)) return;
  throw new Error(
    `Object path must be /space/<collection>/<basename>.json: ${path}`,
  );
}

// A file whose content is not what it should be reads as missing: an object file
// that is not a JSON object, a schema file that is not a definition.
function collectionFromFile(file: ReadFile | undefined): MachineCollection | undefined {
  if (!file) return undefined;
  const name = collectionNameFromSchemaPath(file.path);
  if (!name) {
    throw new Error(`Invalid collection schema path: ${file.path}`);
  }
  const definition = jsonObject(file);
  if (!definition || !isDefinition(definition)) return undefined;
  return {
    name,
    path: collectionPath(name),
    definition: definition as unknown as CollectionDef,
    etag: file.etag,
  };
}

// A JSON object whose fields are a list, each with a name and a type that has a
// kind. What a type holds beyond its kind is not checked.
function isDefinition(value: unknown): boolean {
  const fields = (value as { fields?: unknown } | null)?.fields;
  return (
    Array.isArray(fields) &&
    fields.every(
      (field) => typeof field?.name === "string" && typeof field.type?.kind === "string",
    )
  );
}

function requireDefinition(definition: unknown, name: string): void {
  if (isDefinition(definition)) return;
  throw new Error(
    `Collection ${name} needs a fields list in which each field has a name and a type`,
  );
}

function objectFromFile(file: ReadFile | undefined): RoolObject | undefined {
  const body = file && jsonObject(file);
  return body && { path: file.path as RoolObjectPath, body };
}

function requireCollection(file: ReadFile): MachineCollection {
  const collection = collectionFromFile(file);
  if (!collection) throw new Error(`${file.path} does not hold a collection definition`);
  return collection;
}

function requireObject(file: ReadFile): RoolObject {
  const object = objectFromFile(file);
  if (!object) throw new Error(`${file.path} does not hold a JSON object`);
  return object;
}

function serializeJsonObject(value: unknown, label: string): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be a JSON object`);
  }
  return JSON.stringify(value);
}

function jsonObject(file: ReadFile): Record<string, unknown> | undefined {
  let value: unknown;
  try {
    value = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(file.body),
    );
  } catch {
    return undefined;
  }
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
