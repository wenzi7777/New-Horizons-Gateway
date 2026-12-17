// "Install NHOS" (flasher.ts) text, shared by NH Studio and NH Pocket
// (en, ja, zh-CN with the same keys).
import type { Locale } from '@nhgw/ui-tokens';

import type { FlashDownloadHint, FlasherPhase } from './flasher';

const en = {
  title: 'Install NHOS',
  toolCopy: 'Put NHOS on a blank or broken board over USB.',
  copy: 'Puts the NHOS firmware on a board that has none (new, or broken) over a USB cable. Boards that already run NHOS update over the air instead.',
  unsupported: 'This {app} cannot open USB serial ports.',
  stepPort: 'USB port',
  stepBoard: 'Board',
  portMismatch: '{board} does not connect through {usb}: check that you picked the right board.',
  noPorts: 'No board found. Plug one in with a data USB cable (not a charge-only one).',
  portJtag: 'ESP32-S3 USB',
  portUart: 'USB-serial (CP210x / CH340)',
  channel: 'Release',
  channelStable: 'Stable',
  channelBeta: 'Beta',
  wipe: 'Erase settings',
  wipeHint: 'Also clears Wi-Fi, settings and calibration a used board kept. A new board has none.',
  manual: 'Board already in download mode',
  manualHint: 'Turn on if you held BOOT and pressed RST yourself; {app} then does not reset the board.',
  noReset: 'This {app} cannot reset the board by itself: hold BOOT, press and release RST, release BOOT, then start.',
  hintAuto: 'Nothing to press: the board is reset into download mode through the cable.',
  hintHoldAction: 'Hold the Action button down from Start until the install finishes (it selects download mode on v1.0.F).',
  hintBootRst: 'Usually automatic. If it does not connect: hold BOOT, press and release RST, release BOOT, then try again with "Board already in download mode".',
  confirm: 'Install {version} for {board} on {port}?',
  confirmUnknownVersion: 'Install the latest {channel} firmware for {board} on {port}?',
  confirmNote: 'Only pick the board this really is: firmware for another board drives the wrong pins (it can be installed again, but do not leave it running).',
  start: 'Install',
  cancel: 'Cancel',
  again: 'Install another board',
  retry: 'Try again',
  cached: 'Saved for offline use: {version}',
  wiredPaused: 'The wired connection is paused while installing.',
  phaseDownloading: 'Downloading the firmware…',
  phaseConnecting: 'Connecting to the board…',
  phasePreparing: 'Preparing the board…',
  phaseWriting: 'Writing…',
  phaseVerifying: 'Checking what was written…',
  phaseResetting: 'Restarting the board…',
  phaseDone: 'NHOS {version} is installed.',
  phaseDoneCopy: 'The board is starting. Set up its Wi-Fi from the wired card (if the wired connection is on) or join its setup network NHOS-… and open http://nhos.os.',
  phaseCancelled: 'Cancelled. The board may have no working firmware now: install again before using it.',
  phaseError: 'The install failed.',
  mac: 'Chip MAC',
  log: 'Details',
  errNoSync: 'The board did not answer. It is not in download mode: see the hint above and try again.',
  errWrongChip: 'This is not an ESP32-S3 board.',
  errVerify: 'What was written does not match. Try again; if it keeps failing, use another cable or USB port.',
  errNoFactory: 'This release has no installer image yet. Try the other release channel, or install with the flashing scripts.',
  errDownload: 'Could not download the firmware ({detail}).',
  errPortClosed: 'The board was unplugged during the install. Plug it in and install again.',
  errOpen: 'Could not open the USB port (another program may be using it).',
  errOther: 'Error: {detail}',
};

export type FlasherStringKey = keyof typeof en;

const ja: Record<FlasherStringKey, string> = {
  title: 'NHOS を書き込む',
  toolCopy: '空のボードや壊れたボードに USB で NHOS を書き込みます。',
  copy: 'ファームウェアが入っていない（新品・故障した）ボードに、USB ケーブルで NHOS を書き込みます。すでに NHOS が動いているボードは OTA で更新してください。',
  unsupported: 'この {app} は USB シリアルポートを開けません。',
  stepPort: 'USB ポート',
  stepBoard: 'ボード',
  portMismatch: '{board} は {usb} では接続しません。選んだボードが正しいか確認してください。',
  noPorts: 'ボードが見つかりません。データ通信できる USB ケーブル（充電専用でないもの）で接続してください。',
  portJtag: 'ESP32-S3 USB',
  portUart: 'USB シリアル（CP210x / CH340）',
  channel: 'リリース',
  channelStable: '安定版',
  channelBeta: 'ベータ版',
  wipe: '設定を消去',
  wipeHint: '使用済みボードに残っている Wi-Fi・設定・キャリブレーションも消します。新品のボードには何もありません。',
  manual: 'ボードはすでにダウンロードモード',
  manualHint: '自分で BOOT を押したまま RST を押した場合はオンにしてください。{app} はボードをリセットしません。',
  noReset: 'この {app} はボードを自動でリセットできません。BOOT を押したまま RST を押して離し、BOOT を離してから開始してください。',
  hintAuto: '操作は不要です。ケーブル経由でダウンロードモードに切り替えます。',
  hintHoldAction: '開始から書き込み完了まで Action ボタンを押し続けてください（v1.0.F ではこれでダウンロードモードになります）。',
  hintBootRst: '通常は自動です。つながらない場合は BOOT を押したまま RST を押して離し、BOOT を離してから「ボードはすでにダウンロードモード」をオンにして再試行してください。',
  confirm: '{port} の {board} に {version} を書き込みますか？',
  confirmUnknownVersion: '{port} の {board} に最新の{channel}ファームウェアを書き込みますか？',
  confirmNote: '必ず実際のボードを選んでください。別のボード用のファームウェアは違うピンを駆動します（書き直しはできますが、そのまま動かさないでください）。',
  start: '書き込む',
  cancel: 'キャンセル',
  again: '別のボードに書き込む',
  retry: '再試行',
  cached: 'オフライン用に保存済み: {version}',
  wiredPaused: '書き込み中は有線接続を一時停止します。',
  phaseDownloading: 'ファームウェアをダウンロード中…',
  phaseConnecting: 'ボードに接続中…',
  phasePreparing: 'ボードを準備中…',
  phaseWriting: '書き込み中…',
  phaseVerifying: '書き込み内容を確認中…',
  phaseResetting: 'ボードを再起動中…',
  phaseDone: 'NHOS {version} を書き込みました。',
  phaseDoneCopy: 'ボードが起動中です。有線接続がオンなら有線カードから、そうでなければセットアップ用ネットワーク NHOS-… に接続して http://nhos.os を開き、Wi-Fi を設定してください。',
  phaseCancelled: 'キャンセルしました。ボードに動作するファームウェアがない可能性があります。使う前にもう一度書き込んでください。',
  phaseError: '書き込みに失敗しました。',
  mac: 'チップ MAC',
  log: '詳細',
  errNoSync: 'ボードが応答しません。ダウンロードモードになっていません。上のヒントを確認して再試行してください。',
  errWrongChip: 'ESP32-S3 のボードではありません。',
  errVerify: '書き込んだ内容が一致しません。再試行し、続く場合は別のケーブルや USB ポートを使ってください。',
  errNoFactory: 'このリリースにはまだ書き込み用イメージがありません。別のリリースを選ぶか、書き込みスクリプトを使ってください。',
  errDownload: 'ファームウェアをダウンロードできませんでした（{detail}）。',
  errPortClosed: '書き込み中にボードが外れました。接続し直して、もう一度書き込んでください。',
  errOpen: 'USB ポートを開けませんでした（別のプログラムが使用中かもしれません）。',
  errOther: 'エラー: {detail}',
};

const zhCN: Record<FlasherStringKey, string> = {
  title: '刷入 NHOS',
  toolCopy: '通过 USB 给空白或损坏的板子刷入 NHOS。',
  copy: '通过 USB 数据线给没有固件的板子（新板或损坏的板子）刷入 NHOS。已经运行 NHOS 的板子请用无线（OTA）更新。',
  unsupported: '此 {app} 无法打开 USB 串口。',
  stepPort: 'USB 端口',
  stepBoard: '板型',
  portMismatch: '{board} 不会通过 {usb} 连接，请确认板型是否选对。',
  noPorts: '没有找到板子。请用能传数据的 USB 线（不是只能充电的线）连接。',
  portJtag: 'ESP32-S3 USB',
  portUart: 'USB 串口（CP210x / CH340）',
  channel: '版本通道',
  channelStable: '稳定版',
  channelBeta: '测试版',
  wipe: '清除设置',
  wipeHint: '同时清除旧板子保存的 Wi-Fi、设置和校准。新板子没有这些。',
  manual: '板子已在下载模式',
  manualHint: '如果你已经按住 BOOT 再按 RST，请打开此项；{app} 就不会重置板子。',
  noReset: '此 {app} 无法自动重置板子：按住 BOOT，按下并松开 RST，再松开 BOOT，然后开始。',
  hintAuto: '无需按键：通过数据线自动进入下载模式。',
  hintHoldAction: '从开始到刷完，一直按住 Action 键（v1.0.F 靠它进入下载模式）。',
  hintBootRst: '通常是自动的。如果连不上：按住 BOOT，按下并松开 RST，再松开 BOOT，然后打开“板子已在下载模式”重试。',
  confirm: '要把 {version} 刷入 {port} 上的 {board} 吗？',
  confirmUnknownVersion: '要把最新的{channel}固件刷入 {port} 上的 {board} 吗？',
  confirmNote: '请务必选择实际的板型：其他板子的固件会驱动错误的引脚（可以重新刷，但不要让它继续运行）。',
  start: '开始刷入',
  cancel: '取消',
  again: '刷另一块板子',
  retry: '重试',
  cached: '已保存供离线使用：{version}',
  wiredPaused: '刷入期间暂停有线连接。',
  phaseDownloading: '正在下载固件…',
  phaseConnecting: '正在连接板子…',
  phasePreparing: '正在准备板子…',
  phaseWriting: '正在写入…',
  phaseVerifying: '正在校验写入内容…',
  phaseResetting: '正在重启板子…',
  phaseDone: '已刷入 NHOS {version}。',
  phaseDoneCopy: '板子正在启动。如果有线连接已打开，可在有线卡片里设置 Wi-Fi；否则连接它的设置网络 NHOS-… 并打开 http://nhos.os。',
  phaseCancelled: '已取消。板子现在可能没有可用的固件，使用前请重新刷入。',
  phaseError: '刷入失败。',
  mac: '芯片 MAC',
  log: '详细信息',
  errNoSync: '板子没有响应，未处于下载模式。请看上方提示后重试。',
  errWrongChip: '这不是 ESP32-S3 板子。',
  errVerify: '写入内容校验不一致。请重试；若一直失败，请换数据线或 USB 口。',
  errNoFactory: '此版本还没有刷机用镜像。请换另一个版本通道，或用刷机脚本。',
  errDownload: '无法下载固件（{detail}）。',
  errPortClosed: '刷入过程中板子被拔出。请重新连接后再刷一次。',
  errOpen: '无法打开 USB 端口（可能被其他程序占用）。',
  errOther: '错误：{detail}',
};

export const FLASHER_STRINGS: Readonly<Record<Locale, Readonly<Record<FlasherStringKey, string>>>> = { en, ja, 'zh-CN': zhCN };

export function flasherText(locale: Locale, key: FlasherStringKey, vars?: Readonly<Record<string, unknown>>): string {
  let text: string = FLASHER_STRINGS[locale]?.[key] || en[key] || key;
  for (const [name, value] of Object.entries(vars ?? {})) {
    text = text.split(`{${name}}`).join(value === undefined || value === null || value === '' ? '-' : String(value));
  }
  return text;
}

export function flasherHintKey(hint: FlashDownloadHint): FlasherStringKey {
  return hint === 'hold_action' ? 'hintHoldAction' : hint === 'auto' ? 'hintAuto' : 'hintBootRst';
}

/** The status line of a phase (done / cancelled / error have their own). */
export function flasherPhaseKey(phase: FlasherPhase): FlasherStringKey | null {
  switch (phase) {
    case 'downloading':
      return 'phaseDownloading';
    case 'connecting':
      return 'phaseConnecting';
    case 'preparing':
      return 'phasePreparing';
    case 'writing':
      return 'phaseWriting';
    case 'verifying':
      return 'phaseVerifying';
    case 'resetting':
      return 'phaseResetting';
    case 'done':
      return 'phaseDone';
    case 'cancelled':
      return 'phaseCancelled';
    case 'error':
      return 'phaseError';
    default:
      return null;
  }
}

/** The text of an error code (view.error). */
export function flasherErrorKey(code: string): FlasherStringKey {
  switch (code) {
    case 'no_sync':
      return 'errNoSync';
    case 'wrong_chip':
      return 'errWrongChip';
    case 'verify_failed':
      return 'errVerify';
    case 'no_factory_image':
      return 'errNoFactory';
    case 'download_failed':
      return 'errDownload';
    case 'port_closed':
      return 'errPortClosed';
    case 'open_failed':
      return 'errOpen';
    default:
      return 'errOther';
  }
}
