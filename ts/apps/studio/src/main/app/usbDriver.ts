// The driver of the boards' USB-UART chip. TIA-CTL v1.0.F and the GCU LTS
// boards reach the computer through a Silicon Labs CP210x. Windows has no
// driver for it built in (Device Manager lists it under "Other devices" with a
// yellow mark and no COM port appears, so the wired link never sees the
// board); macOS (AppleUSBSLCOM) and Linux (the cp210x module) carry one.
// v1.5.F / v2.0.F use the ESP32-S3's own USB (CDC), built in everywhere.
//
// Windows: installed = the driver package is in the driver store (a folder
// listing, no process). Only while it is missing does a timer ask Windows
// (PowerShell, no admin) whether a CP210x without a driver is plugged in, for
// the prompt. Studio does not ship or install the driver (Silicon Labs'
// licence does not allow handing it out on its own): it opens Silicon Labs'
// download page.
//
// Linux: the driver is there, but /dev/ttyUSB* and /dev/ttyACM* belong to
// the dialout (Debian, Ubuntu, Fedora) or uucp (Arch) group, which a new user
// is usually not in; opening the port is then refused.
import { readdir, readFile } from 'node:fs/promises';

import type { UsbDriverState } from '../../shared/areas/app';

export const CP210X_DRIVER = {
  name: 'Silicon Labs CP210x',
  /** The package's INF; the driver store keeps it as FileRepository\silabser.inf_<arch>_<hash>. */
  inf: 'silabser.inf',
  pageUrl: 'https://www.silabs.com/developer-tools/usb-to-uart-bridge-vcp-drivers',
  /** Boards whose USB goes through this chip (they cannot be wired without it). */
  boards: ['TIA-CTL v1.0.F', 'GCU v2.1 LTS', 'GCU v2.2C LTS', 'GCU v2.3D LTS'],
} as const;

/** Groups that own serial ports on common Linux distributions. */
export const LINUX_SERIAL_GROUPS = ['dialout', 'uucp'] as const;

/** How often Windows is asked for a driverless CP210x while the driver is missing. */
export const USB_DRIVER_POLL_MS = 5_000;
const RUN_TIMEOUT_MS = 20_000;

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface UsbDriverDeps {
  platform: string;
  /** execFile without a shell. */
  run(file: string, args: string[], timeoutMs: number): Promise<RunResult>;
  /** %SystemRoot%\System32\DriverStore\FileRepository. */
  driverStoreDir: string;
  openExternal(url: string): Promise<void> | void;
  onChange(state: UsbDriverState): void;
  /** Linux: this process's group ids (process.getgroups) and /etc/group. */
  groups?: () => number[];
  etcGroupFile?: string;
}

/** PowerShell's -EncodedCommand: no quoting of the script through the command line. */
export function encodePowerShell(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

/** Counts plugged-in CP210x (VID 10C4) devices that Windows has no working driver for. */
export const WAITING_DEVICES_SCRIPT = [
  "$d = @(Get-CimInstance Win32_PnPEntity -Filter \"PNPDeviceID LIKE 'USB\\\\VID_10C4%'\" | Where-Object { $_.ConfigManagerErrorCode -ne 0 })",
  'Write-Output "COUNT $($d.Count)"',
].join('\n');

/** /etc/group -> the serial group this user lacks ('' when in one, or none exists). */
export function missingSerialGroup(etcGroup: string, myGroups: readonly number[]): string {
  const present: { name: string; gid: number }[] = [];
  for (const line of etcGroup.split('\n')) {
    const [name, , gid] = line.split(':');
    if (name && (LINUX_SERIAL_GROUPS as readonly string[]).includes(name) && gid && /^\d+$/.test(gid)) present.push({ name, gid: Number(gid) });
  }
  if (present.length === 0) return '';
  if (present.some((group) => myGroups.includes(group.gid))) return '';
  // dialout where it exists (Debian, Ubuntu, Fedora), else uucp (Arch).
  return (present.find((group) => group.name === 'dialout') ?? present[0]!).name;
}

export class UsbDriverService {
  private state_: UsbDriverState;
  private timer: ReturnType<typeof setInterval> | null = null;
  private scanning = false;

  constructor(private readonly deps: UsbDriverDeps) {
    const needed = deps.platform === 'win32';
    this.state_ = {
      needed,
      installed: !needed,
      checked: !needed,
      waitingDevices: 0,
      name: CP210X_DRIVER.name,
      boards: [...CP210X_DRIVER.boards],
      pageUrl: CP210X_DRIVER.pageUrl,
      linuxGroup: '',
    };
  }

  get state(): UsbDriverState {
    return { ...this.state_, boards: [...this.state_.boards] };
  }

  /** First check; on Windows, the timer while the driver is missing. */
  start(): void {
    if (this.deps.platform === 'linux') {
      void this.refresh();
      return;
    }
    if (!this.state_.needed) return;
    void this.refresh();
    if (this.timer === null) {
      this.timer = setInterval(() => {
        if (!this.state_.installed) void this.refresh();
      }, USB_DRIVER_POLL_MS);
      this.timer.unref?.();
    }
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  async isInstalled(): Promise<boolean> {
    try {
      const names = await readdir(this.deps.driverStoreDir);
      const prefix = `${CP210X_DRIVER.inf.toLowerCase()}_`;
      return names.some((name) => name.toLowerCase().startsWith(prefix));
    } catch {
      return false;
    }
  }

  async waitingDevices(): Promise<number> {
    try {
      const result = await this.deps.run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodePowerShell(WAITING_DEVICES_SCRIPT)], RUN_TIMEOUT_MS);
      const match = /COUNT\s+(\d+)/.exec(result.stdout);
      return match ? Number(match[1]) : 0;
    } catch {
      return 0;
    }
  }

  /** Looks again: the driver store and plugged-in devices (Windows) or the serial group (Linux). */
  async refresh(): Promise<UsbDriverState> {
    if (this.scanning) return this.state;
    this.scanning = true;
    try {
      if (this.deps.platform === 'linux') {
        let etcGroup = '';
        try {
          etcGroup = await readFile(this.deps.etcGroupFile ?? '/etc/group', 'utf8');
        } catch {
          etcGroup = '';
        }
        this.patch({ linuxGroup: missingSerialGroup(etcGroup, this.deps.groups?.() ?? []) });
      } else if (this.state_.needed) {
        const installed = await this.isInstalled();
        const waiting = installed ? 0 : await this.waitingDevices();
        this.patch({ installed, checked: true, waitingDevices: waiting });
      }
    } finally {
      this.scanning = false;
    }
    return this.state;
  }

  openDownloadPage(): void {
    void this.deps.openExternal(CP210X_DRIVER.pageUrl);
  }

  private patch(change: Partial<UsbDriverState>): void {
    const next = { ...this.state_, ...change };
    if (JSON.stringify(next) === JSON.stringify(this.state_)) return;
    this.state_ = next;
    this.deps.onChange(this.state);
  }
}
