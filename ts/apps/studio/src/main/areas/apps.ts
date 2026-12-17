// Main-process handlers of the "apps" area (see ../../shared/areas/apps.ts):
// the App Library client (@nhgw/host apps; cache under <userData>/app-library),
// App Studio projects as files under <dataFolder>/apps/<project>/, and the
// open / save dialogs, and the .nhs / .nha files the OS opens with Studio
// (main.ts hands their paths to openedFiles). Electron is reached only through
// AppsAreaPorts, so the handlers are testable with fakes.

import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';

import { apps } from '@nhgw/host';

import { SOURCE_EXT, type IdeRun, type AppCatalog, type AppCatalogEntry, type AppKind, type AppPackage, type AppSource, type AppsAreaApi, type ExportFile, type OpenedFile, type StudioProject } from '../../shared/areas/apps';
import type { AreaContext, AreaHandlers, AreaModule } from './registry';

export interface AppsAreaPorts {
  http: apps.LibraryHttp;
  /** Open dialog: the chosen absolute path, or null. */
  openFile(options: { title: string; extensions: string[] }): Promise<string | null>;
  /** Folder picker: the chosen absolute path, or null. */
  chooseFolder(title: string): Promise<string | null>;
  /** Save dialog: the chosen absolute path, or null. */
  saveFile(options: { title: string; defaultName: string; extensions: string[] }): Promise<string | null>;
  reveal(path: string): Promise<void>;
}

export const PROJECT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_PROJECT_SOURCE = 256 * 1024;
const MAX_SOURCE_FILE = 256 * 1024;
const MAX_README_BYTES = 256 * 1024;
const MAX_ICON_BYTES = 256 * 1024;
const EXPORT_NAME_RE = /^(app\.nhs|app\.nha|README\.md)$/;
const KINDS: readonly AppKind[] = ['flow', 'readout', 'panel'];
const MAX_PACKAGE_FILE = 64 * 1024;
const PACKAGE_EXT = '.nha';
/** Beside project.json: { "path": <absolute .nhs path> }, written only by the main process. */
const LINK_FILE = 'file.json';

/** True for the files Studio opens from the OS: an app's source (.nhs) or package (.nha). */
export function isOpenableAppFile(path: string): boolean {
  const ext = extname(path).toLowerCase();
  return ext === SOURCE_EXT || ext === PACKAGE_EXT;
}

/**
 * Paths the OS asked Studio to open, kept until the renderer takes them.
 * macOS sends open-file before the app is ready (and before any window), so
 * main.ts queues here from the start and the window drains it once loaded.
 */
export class OpenedFileQueue {
  private paths: string[] = [];
  private listener: (() => void) | null = null;

  /** False (and nothing queued) for anything but an .nhs / .nha. */
  push(path: string): boolean {
    if (!path || !isOpenableAppFile(path)) return false;
    const full = resolve(path);
    if (!this.paths.includes(full)) this.paths.push(full);
    this.listener?.();
    return true;
  }

  take(): string[] {
    const out = this.paths;
    this.paths = [];
    return out;
  }

  onPush(listener: (() => void) | null): void {
    this.listener = listener;
  }
}

export const openedFiles = new OpenedFileQueue();

const MAX_IDE_RUNS = 32;

function ideText(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || !value || value.length > max) throw new Error(`invalid_${field}`);
  return value;
}

/**
 * Apps NH IDE started on devices and has not stopped, one per device and app.
 * The renderer reports them; main.ts asks about them on quit. In memory: a
 * run left going is still on the device after Studio quits, by choice.
 */
export class IdeRunList {
  private runs: IdeRun[] = [];

  list(): IdeRun[] {
    return this.runs.map((run) => ({ ...run }));
  }

  add(value: unknown): void {
    const raw = (value ?? {}) as Record<string, unknown>;
    const run: IdeRun = { uid: ideText(raw.uid, 'uid', 128), appId: ideText(raw.appId, 'app_id', 64), device: typeof raw.device === 'string' ? raw.device.slice(0, 128) : '' };
    this.runs = [...this.runs.filter((item) => !(item.uid === run.uid && item.appId === run.appId)), run].slice(-MAX_IDE_RUNS);
  }

  remove(uid: unknown, appId: unknown): void {
    this.runs = this.runs.filter((item) => !(item.uid === uid && item.appId === appId));
  }

  clear(): void {
    this.runs = [];
  }
}

export const ideRuns = new IdeRunList();

type IdeSend = (uid: string, payload: Record<string, unknown>) => Promise<{ ok: boolean; message: string }>;

/**
 * Stops one run as NH IDE's Stop does: app_deactivate in maintenance mode,
 * entered (and left) only when the device was not in it already.
 */
export async function deactivateIdeRun(send: IdeSend, run: Pick<IdeRun, 'uid' | 'appId'>, alreadyInMaintenance: boolean): Promise<void> {
  if (!alreadyInMaintenance) {
    const entering = await send(run.uid, { command: 'enter_maintenance', reason: 'apps' });
    if (!entering.ok) throw new Error(entering.message || 'maintenance_refused');
  }
  try {
    const stopped = await send(run.uid, { command: 'app_deactivate', id: run.appId });
    if (!stopped.ok && !/not_active|already/.test(stopped.message)) throw new Error(stopped.message || 'device_error');
  } finally {
    if (!alreadyInMaintenance) await send(run.uid, { command: 'exit_maintenance' }).catch(() => undefined);
  }
}

/** A project's source on disk, whatever its kind. */
export const PROJECT_SOURCE = 'app.nhs';
/** Where projects saved before app.nhs kept their source, by kind; read once, then removed. */
const LEGACY_SOURCES: Record<AppKind, string> = { flow: 'app.ts', readout: 'readout.json', panel: 'panel.json' };

export function sourceFilename(_kind?: AppKind): string {
  return PROJECT_SOURCE;
}

export const sha256 = async (data: Uint8Array): Promise<string> => createHash('sha256').update(data).digest('hex');

/** Node's fetch as the library's HTTP port: every status resolves, a body is read up to maxBytes. */
export const fetchLibraryHttp: apps.LibraryHttp = {
  async get(url, { headers, timeoutMs, maxBytes }) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { headers, signal: controller.signal, redirect: 'follow' });
      const out: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        out[key.toLowerCase()] = value;
      });
      const chunks: Uint8Array[] = [];
      let total = 0;
      if (response.body) {
        const reader = response.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          chunks.push(value);
          total += value.length;
          if (maxBytes !== undefined && total >= maxBytes) {
            await reader.cancel().catch(() => undefined);
            break;
          }
        }
      }
      const body = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        body.set(chunk, offset);
        offset += chunk.length;
      }
      return { status: response.status, headers: out, body: maxBytes !== undefined ? body.subarray(0, maxBytes) : body };
    } finally {
      clearTimeout(timer);
    }
  },
};

/** The library's cache as files under one folder; paths are the library's own fixed names. */
export function folderStore(root: string): apps.LibraryStore {
  const full = (path: string) => {
    const target = resolve(root, path);
    if (!target.startsWith(resolve(root) + sep)) throw new Error('invalid_cache_path');
    return target;
  };
  return {
    async read(path) {
      try {
        return new Uint8Array(await readFile(full(path)));
      } catch {
        return null;
      }
    },
    async write(path, bytes) {
      const target = full(path);
      await mkdir(dirname(target), { recursive: true });
      const temp = `${target}.tmp`;
      await writeFile(temp, bytes);
      await rename(temp, target);
    },
  };
}

function electronPorts(): AppsAreaPorts {
  const electron = () => import('electron');
  return {
    http: fetchLibraryHttp,
    async openFile({ title, extensions }) {
      const { BrowserWindow, dialog } = await electron();
      const window = BrowserWindow.getFocusedWindow();
      const options = { title, properties: ['openFile' as const], filters: [{ name: title, extensions }] };
      const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
      return result.canceled ? null : result.filePaths[0] ?? null;
    },
    async saveFile({ title, defaultName, extensions }) {
      const { BrowserWindow, dialog } = await electron();
      const window = BrowserWindow.getFocusedWindow();
      const options = { title, defaultPath: defaultName, filters: [{ name: title, extensions }] };
      const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
      return result.canceled || !result.filePath ? null : result.filePath;
    },
    async chooseFolder(title) {
      const { BrowserWindow, dialog } = await electron();
      const window = BrowserWindow.getFocusedWindow();
      const options = { title, properties: ['openDirectory' as const, 'createDirectory' as const] };
      const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
      return result.canceled ? null : result.filePaths[0] ?? null;
    },
    async reveal(path) {
      const { shell } = await electron();
      shell.showItemInFolder(path);
    },
  };
}

function str(value: unknown, what: string, max = 256): string {
  if (typeof value !== 'string' || !value || value.length > max) throw new Error(`invalid_${what}`);
  return value;
}

function projectIdArg(value: unknown): string {
  const id = str(value, 'project_id', 64);
  if (!PROJECT_ID_RE.test(id)) throw new Error('invalid_project_id');
  return id;
}

function appIdArg(value: unknown): string {
  const id = str(value, 'app_id', 32);
  if (!apps.APP_ID_RE.test(id)) throw new Error('invalid_id');
  return id;
}

function bytesArg(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (Array.isArray(value) && value.every((b) => Number.isInteger(b) && b >= 0 && b < 256)) return Uint8Array.from(value as number[]);
  throw new Error('invalid_bytes');
}

function allowedUrl(url: unknown, hosts: readonly string[]): string {
  const text = str(url, 'url', 2048);
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    throw new Error('invalid_url');
  }
  if (parsed.protocol !== 'https:' || !hosts.includes(parsed.hostname)) throw new Error('package_host_not_allowed');
  return text;
}

function projectFromDisk(id: string, meta: unknown, source: string): StudioProject | null {
  if (!meta || typeof meta !== 'object') return null;
  const record = meta as Record<string, unknown>;
  const kind = record.kind;
  if (!KINDS.includes(kind as AppKind)) return null;
  const project: StudioProject = { id, kind: kind as AppKind, source, updatedAt: Number(record.updatedAt) || 0 };
  const origin = record.origin as Record<string, unknown> | undefined;
  if (origin && typeof origin.appId === 'string' && typeof origin.version === 'string') {
    project.origin = { appId: origin.appId, version: origin.version };
    if (typeof origin.packageSha256 === 'string') project.origin.packageSha256 = origin.packageSha256;
  }
  return project;
}

function projectArg(value: unknown): StudioProject {
  if (!value || typeof value !== 'object') throw new Error('invalid_project');
  const record = value as Record<string, unknown>;
  const id = projectIdArg(record.id);
  if (!KINDS.includes(record.kind as AppKind)) throw new Error('invalid_project_kind');
  if (typeof record.source !== 'string' || record.source.length > MAX_PROJECT_SOURCE) throw new Error('invalid_project_source');
  const project = projectFromDisk(id, { kind: record.kind, origin: record.origin, updatedAt: record.updatedAt }, record.source);
  if (!project) throw new Error('invalid_project');
  return project;
}

export interface AppsAreaOptions {
  ports?: Partial<AppsAreaPorts>;
  /** Overrides the cache folder (default <userData>/app-library). */
  cacheDir?: string;
  indexUrl?: string;
  allowedHosts?: readonly string[];
  now?: () => number;
  /** Where the OS's opened files arrive (default: the process-wide openedFiles). */
  opened?: OpenedFileQueue;
}

/** The handlers, given a context; exported for tests. */
export function appsHandlers(context: Pick<AreaContext, 'controller' | 'userDataDir'> & Partial<Pick<AreaContext, 'emit'>>, options: AppsAreaOptions = {}): AreaHandlers {
  const ports: AppsAreaPorts = { ...electronPorts(), ...options.ports };
  const allowedHosts = options.allowedHosts ?? apps.DEFAULT_ALLOWED_HOSTS;
  const library = new apps.AppLibrary({
    http: ports.http,
    store: folderStore(options.cacheDir ?? join(context.userDataDir, 'app-library')),
    sha256,
    now: options.now,
    indexUrl: options.indexUrl ?? process.env.NEWHORIZONS_APP_LIBRARY_URL ?? undefined,
    allowedHosts,
  });
  const projectsRoot = () => join(context.controller.settings().dataFolder, 'apps');
  const projectDir = (id: string) => join(projectsRoot(), id);
  const opened = options.opened ?? openedFiles;
  opened.onPush(() => context.emit?.('opened'));
  /** Link tokens handed to the renderer -> the .nhs path they stand for (this run only). */
  const links = new Map<string, string>();
  const newLink = (path: string) => {
    const token = randomUUID();
    links.set(token, path);
    return token;
  };

  const readText = async (path: string): Promise<string> => {
    const bytes = await readFile(path);
    if (bytes.length > MAX_SOURCE_FILE) throw new Error('source_too_large');
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new Error('source_not_utf8');
    }
  };
  /** The .nhs a project is linked to, or null (a link to a file of an older format is dropped). */
  const linkedPath = async (id: string): Promise<string | null> => {
    try {
      const path = (JSON.parse(await readFile(join(projectDir(id), LINK_FILE), 'utf8')) as { path?: unknown }).path;
      return typeof path === 'string' && extname(path).toLowerCase() === SOURCE_EXT ? path : null;
    } catch {
      return null;
    }
  };
  const writeLink = async (id: string, path: string) => {
    await mkdir(projectDir(id), { recursive: true });
    await writeFile(join(projectDir(id), LINK_FILE), `${JSON.stringify({ path }, null, 2)}\n`, 'utf8');
  };
  /** Writes next to the target, then renames over it, so a crash never leaves half a file. */
  const writeAtomic = async (path: string, text: string) => {
    const temp = join(dirname(path), `.${basename(path)}.${process.pid}.tmp`);
    await writeFile(temp, text, 'utf8');
    await rename(temp, path);
  };
  const projectLinkedTo = async (path: string): Promise<string | null> => {
    let names: string[];
    try {
      names = await readdir(projectsRoot());
    } catch {
      return null;
    }
    for (const name of names) {
      if (PROJECT_ID_RE.test(name) && (await linkedPath(name)) === path) return name;
    }
    return null;
  };
  const openOne = async (path: string): Promise<OpenedFile> => {
    const name = basename(path);
    try {
      if (extname(path).toLowerCase() === PACKAGE_EXT) {
        if ((await stat(path)).size > MAX_PACKAGE_FILE) throw new Error('package_too_large');
        return { type: 'package', name, pkg: (await library.importPackage(new Uint8Array(await readFile(path)))) as AppPackage };
      }
      const text = await readText(path);
      const projectId = await projectLinkedTo(path);
      return { type: 'source', name, text, link: newLink(path), ...(projectId ? { projectId } : {}) };
    } catch (error) {
      const code = (error as { code?: unknown }).code === 'ENOENT' ? 'file_not_found' : error instanceof Error ? error.message : String(error);
      return { type: 'error', name, error: code };
    }
  };

  const fetchSmall = async (url: string, maxBytes: number): Promise<{ bytes: Uint8Array; type: string } | null> => {
    try {
      const response = await ports.http.get(url, { timeoutMs: apps.FETCH_TIMEOUT_MS, maxBytes: maxBytes + 1 });
      if (response.status < 200 || response.status >= 300 || response.body.length > maxBytes) return null;
      return { bytes: response.body, type: response.headers['content-type'] ?? '' };
    } catch {
      return null;
    }
  };

  const api: AppsAreaApi = {
    async libraryIndex(refresh) {
      return (await library.catalog(refresh === true)) as unknown as AppCatalog;
    },
    async libraryApp(appId) {
      return (await library.entry(appIdArg(appId))) as unknown as AppCatalogEntry;
    },
    async librarySource(appId) {
      return (await library.fetchSource(appIdArg(appId))) as unknown as AppSource;
    },
    async libraryPackage(appId, version) {
      const wanted = typeof version === 'string' && version.trim() ? version.trim() : null;
      return (await library.downloadPackage(appIdArg(appId), wanted)) as AppPackage;
    },
    async libraryReadme(url) {
      const got = await fetchSmall(allowedUrl(url, allowedHosts), MAX_README_BYTES);
      if (!got) return null;
      try {
        return new TextDecoder('utf-8', { fatal: true }).decode(got.bytes);
      } catch {
        return null;
      }
    },
    async libraryIcon(url) {
      const target = allowedUrl(url, allowedHosts);
      const got = await fetchSmall(target, MAX_ICON_BYTES);
      if (!got) return null;
      const ext = extname(new URL(target).pathname).toLowerCase();
      // raw.githubusercontent.com serves every file as text/plain: go by the extension.
      const type = ext === '.svg' ? 'image/svg+xml' : ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : '';
      if (!type) return null;
      return `data:${type};base64,${Buffer.from(got.bytes).toString('base64')}`;
    },
    async importPackage() {
      const path = await ports.openFile({ title: 'App package', extensions: ['nha', 'json'] });
      if (!path) return null;
      const bytes = await readFile(path);
      if (bytes.length > 64 * 1024) throw new Error('package_too_large');
      return (await library.importPackage(new Uint8Array(bytes))) as AppPackage;
    },
    async validatePackageBytes(bytes) {
      return (await library.importPackage(bytesArg(bytes))) as AppPackage;
    },

    async listProjects() {
      let names: string[];
      try {
        names = await readdir(projectsRoot());
      } catch {
        return [];
      }
      const projects: StudioProject[] = [];
      for (const name of names) {
        if (!PROJECT_ID_RE.test(name)) continue;
        try {
          const meta = JSON.parse(await readFile(join(projectDir(name), 'project.json'), 'utf8')) as unknown;
          const kind = (meta as { kind?: AppKind }).kind;
          if (!kind || !KINDS.includes(kind)) continue;
          // A project saved before app.nhs still has its old file; the renderer
          // converts the text, and the next save writes app.nhs.
          const source = await readFile(join(projectDir(name), PROJECT_SOURCE), 'utf8')
            .catch(() => readFile(join(projectDir(name), LEGACY_SOURCES[kind]), 'utf8'));
          const project = projectFromDisk(name, meta, source);
          if (!project) continue;
          const file = await linkedPath(name);
          if (file) project.file = basename(file);
          projects.push(project);
        } catch {
          // Not a project (or half written): skipped, never deleted.
        }
      }
      return projects.sort((a, b) => b.updatedAt - a.updatedAt);
    },
    async saveProject(value) {
      const project = projectArg(value);
      const dir = projectDir(project.id);
      await mkdir(dir, { recursive: true });
      const write = async (name: string, text: string) => {
        const temp = join(dir, `.${name}.tmp`);
        await writeFile(temp, text, 'utf8');
        await rename(temp, join(dir, name));
      };
      await write(PROJECT_SOURCE, project.source);
      // A project saved before app.nhs leaves no old source beside it.
      for (const kind of KINDS) await rm(join(dir, LEGACY_SOURCES[kind]), { force: true });
      const meta = { kind: project.kind, origin: project.origin, updatedAt: project.updatedAt || Date.now() };
      await write('project.json', `${JSON.stringify(meta, null, 2)}\n`);
      // A project opened from an .nhs keeps that file up to date.
      const file = await linkedPath(project.id);
      if (file) {
        let current: string | null = null;
        try {
          current = await readFile(file, 'utf8');
        } catch {
          // Gone or unreadable: written anew below.
        }
        if (current !== project.source) {
          try {
            await writeAtomic(file, project.source);
          } catch {
            throw new Error('linked_file_unwritable');
          }
        }
      }
    },
    async deleteProject(projectId) {
      const id = projectIdArg(projectId);
      await rm(projectDir(id), { recursive: true, force: true });
    },
    async openSourceFile() {
      const path = await ports.openFile({ title: 'App source', extensions: ['nhs'] });
      if (!path) return null;
      if (extname(path).toLowerCase() !== SOURCE_EXT) throw new Error('not_an_app_source');
      const text = await readText(path);
      return { name: basename(path), text, link: newLink(path) };
    },
    async takeOpenedFiles() {
      const out: OpenedFile[] = [];
      for (const path of opened.take()) out.push(await openOne(path));
      return out;
    },
    async linkProjectFile(projectId, link) {
      const id = projectIdArg(projectId);
      const path = typeof link === 'string' ? links.get(link) : undefined;
      if (!path) throw new Error('invalid_link');
      await writeLink(id, path);
      return basename(path);
    },
    async saveSourceAs(projectId, source, defaultName) {
      const id = projectIdArg(projectId);
      if (typeof source !== 'string' || source.length > MAX_PROJECT_SOURCE) throw new Error('invalid_project_source');
      const base = typeof defaultName === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(defaultName) ? defaultName : 'app';
      const chosen = await ports.saveFile({ title: 'NH App source', defaultName: `${base}${SOURCE_EXT}`, extensions: ['nhs'] });
      if (!chosen) return null;
      const path = extname(chosen).toLowerCase() === SOURCE_EXT ? chosen : `${chosen}${SOURCE_EXT}`;
      await writeAtomic(path, source);
      await writeLink(id, path);
      return basename(path);
    },
    async exportFiles(appId, files) {
      const id = appIdArg(appId);
      if (!Array.isArray(files) || files.length === 0 || files.length > 8) throw new Error('invalid_files');
      const checked = (files as ExportFile[]).map((file) => {
        if (!file || typeof file.filename !== 'string' || !EXPORT_NAME_RE.test(file.filename)) throw new Error('invalid_filename');
        const content = typeof file.content === 'string' ? file.content : bytesArg(file.content);
        return { filename: file.filename, content };
      });
      const folder = await ports.chooseFolder('Export app');
      if (!folder) return null;
      const target = join(folder, id);
      await mkdir(target, { recursive: true });
      for (const file of checked) await writeFile(join(target, file.filename), file.content);
      return target;
    },
    async revealProject(projectId) {
      const dir = projectDir(projectIdArg(projectId));
      await ports.reveal(dir);
    },
    async projectsFolder() {
      return projectsRoot();
    },
    async ideRuns() {
      return ideRuns.list();
    },
    async addIdeRun(run) {
      ideRuns.add(run);
    },
    async removeIdeRun(uid, appId) {
      ideRuns.remove(uid, appId);
    },
  };
  return api as unknown as AreaHandlers;
}

export function createAppsArea(options: AppsAreaOptions = {}): AreaModule {
  return { area: 'apps', register: (context) => appsHandlers(context, options) };
}

export const appsArea: AreaModule = createAppsArea();
