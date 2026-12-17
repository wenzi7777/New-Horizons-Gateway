// Typed API of the "apps" area (see ../areas.ts): the device App Library
// (catalog, packages, validation -- @nhgw/host apps), App Studio projects
// saved as files under <dataFolder>/apps/<project>/, and the import/export
// dialogs. Device commands (install, activate, app_view …) do not come
// through here: the renderer sends them with api.sendCommand, one at a time.

export type AppKind = 'flow' | 'readout' | 'panel';

/** A per-locale catalog string; only `en` is guaranteed. */
export type Localised = { en: string; ja?: string; 'zh-CN'?: string };

export interface AppCatalogEntry {
  id: string;
  name: Localised | string;
  summary: Localised | string;
  version: string;
  author: string;
  license?: string;
  category?: string;
  capabilities?: string[];
  kind?: AppKind;
  permissions?: string[];
  min_os: string;
  nodes?: number;
  estimated_us?: number;
  memory_bytes?: number;
  device_path: string;
  icon_url?: string;
  readme_url?: Partial<Record<'en' | 'ja' | 'zh-CN', string>>;
  homepage?: string;
  package: { url: string; sha256: string; size: number };
}

export interface AppCatalog {
  items: AppCatalogEntry[];
  generated_at?: string;
  cell_count?: number;
  source?: string;
  /** A cached copy served because the library was unreachable. */
  stale?: boolean;
  error?: string | null;
}

/** A validated package, ready to be written to a device. */
export interface AppPackage {
  id: string;
  version: string;
  min_os: string;
  kind: AppKind;
  nodes: number;
  capabilities: string[];
  permissions?: string[];
  device_path: string;
  sha256: string;
  size: number;
  cache_key: string;
  /** Hex, because file_write_chunk takes hex. */
  data_hex: string;
}

/** A library app's source, for App Studio to open. */
export interface AppSource {
  id: string;
  version: string;
  kind: AppKind;
  filename: string;
  source: string;
  /** What the source must compile to, byte for byte, if it is the published version. */
  package_sha256?: string;
}

/** An App Studio project as saved in <dataFolder>/apps/<id>/ (project.json + its source file). */
export interface StudioProject {
  id: string;
  kind: AppKind;
  source: string;
  /** Set when the project was opened from the App Library. */
  origin?: { appId: string; version: string; packageSha256?: string };
  updatedAt: number;
  /**
   * The .nhs file the project is linked to (its name only; the path stays in
   * the main process): every save is written back to it. Set by the main
   * process (linkProjectFile / saveSourceAs), never taken from the renderer.
   */
  file?: string;
}

/** The extension of an app's source, whatever its kind (a project keeps it as app.nhs). */
export const SOURCE_EXT = '.nhs';

/**
 * A file the OS handed to NH Studio (double-click, Open With, dropped on the
 * Dock icon), as takeOpenedFiles returns it. `link` is an opaque token for
 * linkProjectFile; `projectId` names a project already linked to that file.
 */
export type OpenedFile =
  | { type: 'source'; name: string; text: string; link: string; projectId?: string }
  | { type: 'package'; name: string; pkg: AppPackage }
  | { type: 'error'; name: string; error: string };

/** A file App Studio exports (app.nhs, app.nha, README.md). */
export interface ExportFile {
  filename: string;
  content: string | Uint8Array;
}

/** An app NH IDE started on a device (Run) and has not stopped. */
export interface IdeRun {
  uid: string;
  appId: string;
  /** The device's name when the run started, for the quit dialog. */
  device: string;
}

export interface AppsAreaApi {
  /** The catalog (cached for 15 min, ETag-revalidated; stale copy when offline). */
  libraryIndex(refresh?: boolean): Promise<AppCatalog>;
  libraryApp(appId: string): Promise<AppCatalogEntry>;
  librarySource(appId: string): Promise<AppSource>;
  /** Downloaded, size- and sha256-checked against the catalog, validated. */
  libraryPackage(appId: string, version?: string): Promise<AppPackage>;
  /** An app's README (allowlisted hosts only), or null. */
  libraryReadme(url: string): Promise<string | null>;
  /** An app's icon as a data: URL (the renderer's CSP allows no remote images), or null. */
  libraryIcon(url: string): Promise<string | null>;
  /** Open dialog for a .nha; validated. Null when cancelled. */
  importPackage(): Promise<AppPackage | null>;
  /** A package built in App Studio, validated like any other. */
  validatePackageBytes(bytes: Uint8Array): Promise<AppPackage>;

  listProjects(): Promise<StudioProject[]>;
  saveProject(project: StudioProject): Promise<void>;
  deleteProject(projectId: string): Promise<void>;
  /** Open dialog for an .nhs source; null when cancelled. It comes with a link token. */
  openSourceFile(): Promise<{ name: string; text: string; link?: string } | null>;
  /** Files the OS asked Studio to open since the last call (then forgotten). */
  takeOpenedFiles(): Promise<OpenedFile[]>;
  /** Links a project to the .nhs behind a link token: saves are written back to it. Resolves with the file's name. */
  linkProjectFile(projectId: string, link: string): Promise<string>;
  /** Save dialog for an .nhs; writes the source there and links the project to it. Resolves with the file's name or null. */
  saveSourceAs(projectId: string, source: string, defaultName: string): Promise<string | null>;
  /** Folder picker, then writes the files into <folder>/<appId>/. Resolves with that folder or null. */
  exportFiles(appId: string, files: ExportFile[]): Promise<string | null>;
  /** Show the project's folder in Finder / Explorer. */
  revealProject(projectId: string): Promise<void>;
  /** Where projects are kept (<dataFolder>/apps). */
  projectsFolder(): Promise<string>;

  /**
   * NH IDE's runs, kept by the main process so they outlive a project switch,
   * the page and the window; quitting asks whether to stop them.
   */
  ideRuns(): Promise<IdeRun[]>;
  addIdeRun(run: IdeRun): Promise<void>;
  removeIdeRun(uid: string, appId: string): Promise<void>;
}

export interface AppsAreaEvents {
  /** The OS handed Studio an .nhs / .nha: call takeOpenedFiles. */
  opened: undefined;
}
