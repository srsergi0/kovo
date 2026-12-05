/**
 * TypeScript type definitions for writing Xiaomi Vela UI in TSX (React-style).
 * These types are consumed by the IDE / tsc only; the runtime is the Vela VM.
 */

type CSSObject = Record<string, string | number>;

type VelaDirectives = {
  if?: boolean | string;
  elif?: boolean | string;
  else?: boolean;
  show?: boolean | string;
  for?: string;
  switch?: string;
  case?: string;
  default?: boolean;
};

type CommonProps = {
  id?: string;
  ref?: any;
  class?: string;
  className?: string;
  style?: string | CSSObject;
  disabled?: boolean;
  tid?: string;
  static?: boolean;
  key?: string | number;
  children?: any;
};

type TouchEvents = {
  onKey?: any;
  onkey?: any;
  onClick?: any;
  onclick?: any;
  onLongPress?: any;
  onlongpress?: any;
  onSwipe?: any;
  onswipe?: any;
  onTouchStart?: any;
  ontouchstart?: any;
  onTouchMove?: any;
  ontouchmove?: any;
  onTouchEnd?: any;
  ontouchend?: any;
  onTouchCancel?: any;
  ontouchcancel?: any;
};

type FormEvents = {
  onChange?: any;
  onchange?: any;
  onFocus?: any;
  onfocus?: any;
  onBlur?: any;
  onblur?: any;
};

type ScrollEvents = {
  onScroll?: any;
  onscroll?: any;
  onScrollBottom?: any;
  onscrollbottom?: any;
  onScrollTop?: any;
  onscrolltop?: any;
  onScrollTouchUp?: any;
  onscrolltouchup?: any;
};

type VisibilityEvents = {
  onAppear?: any;
  onappear?: any;
  onDisappear?: any;
  ondisappear?: any;
};

type DivProps = CommonProps & VelaDirectives & TouchEvents & {
  clickable?: boolean;
};

type TextProps = CommonProps & VelaDirectives & TouchEvents & {
  lines?: number;
};

type SpanProps = CommonProps & VelaDirectives & {};

type ImageProps = CommonProps & VelaDirectives & TouchEvents & {
  src: string;
  alt?: string;
  fit?: "cover" | "contain" | "fill";
};

type InputProps = CommonProps & VelaDirectives & TouchEvents & FormEvents & {
  type: "button" | "checkbox" | "radio";
  value?: string;
  checked?: boolean;
  name?: string;
};

type StackProps = CommonProps & VelaDirectives;
type ScrollProps = CommonProps & VelaDirectives & TouchEvents & ScrollEvents & {
  "scroll-x"?: boolean;
  "scroll-y"?: boolean;
  "scroll-amount"?: number;
};
type SwiperProps = CommonProps & VelaDirectives & TouchEvents & FormEvents & {
  onSwipeStart?: any;
  onswipestart?: any;
  onSwipeEnd?: any;
  onswipeend?: any;
  index?: number;
  autoplay?: boolean;
  loop?: boolean;
  duration?: number;
};
type ListProps = CommonProps & VelaDirectives & TouchEvents & ScrollEvents & {
  scrollpage?: boolean;
  cached?: number;
  scrollable?: boolean;
};
type ListItemProps = CommonProps & VelaDirectives & TouchEvents & {
  type: string;
};
type SwitchProps = CommonProps & VelaDirectives & TouchEvents & FormEvents & {
  checked?: boolean;
  showtext?: boolean;
  texton?: string;
  textoff?: string;
};
type SliderProps = CommonProps & VelaDirectives & TouchEvents & FormEvents & {
  min?: number;
  max?: number;
  step?: number;
  value?: number;
};
type PickerProps = CommonProps & VelaDirectives & TouchEvents & FormEvents & {
  type: "text" | "time";
  range?: string[];
  selected?: number;
};
type ProgressProps = CommonProps & VelaDirectives & {
  type?: "linear" | "arc";
  percent?: number;
  "stroke-width"?: number;
  color?: string;
  "layer-color"?: string;
  "start-angle"?: string;
  "total-angle"?: string;
};
type MarqueeProps = CommonProps & VelaDirectives & {
  scrollamount?: number;
  loop?: boolean;
  delay?: number;
  text?: string;
};
type ChartProps = CommonProps & VelaDirectives & {
  type: "line" | "bar" | "pie";
  datasets?: unknown[];
  options?: unknown;
};
type QrcodeProps = CommonProps & VelaDirectives & {
  value: string;
  size?: number;
  bgcolor?: string;
  fgcolor?: string;
};
type BarcodeProps = CommonProps & VelaDirectives & {
  value: string;
  width?: number;
  height?: number;
  bgcolor?: string;
  fgcolor?: string;
};
type AnchorProps = CommonProps & VelaDirectives & {
  href: string;
  target?: string;
};
type ImageAnimatorProps = CommonProps & VelaDirectives & {
  images: string[];
  duration?: number;
  iterations?: number;
};
type RatingProps = CommonProps & VelaDirectives & {
  numstars?: number;
  rating?: number;
  starsize?: number;
};
type DialogProps = CommonProps & VelaDirectives & {
  "dialog-x"?: number;
  "dialog-y"?: number;
  width?: string;
  height?: string;
};
type PopupProps = CommonProps & VelaDirectives & {
  target?: string;
  placement?: string;
  offsetX?: number;
  offsetY?: number;
};
type RefreshProps = CommonProps & VelaDirectives & {
  refreshing?: boolean;
  "refresh-color"?: string;
  offset?: number;
};
type MenuProps = CommonProps & VelaDirectives & {
  type?: string;
  multiple?: boolean;
};

// React Hooks module
declare module 'kovo-ux' {
  export type SetState<T> = (newState: T | ((prev: T) => T)) => void;
  export type Reducer<S, A> = (prevState: S, action: A) => S;
  export type Dispatch<A> = (action: A) => void;
  export type ScreenShape = "circle" | "rect" | "pill-shaped";
  export interface ScreenShapeInfo {
    shape: ScreenShape;
    width: number;
    height: number;
    isCircle: boolean;
    isRect: boolean;
    isPill: boolean;
  }

  export function useState<T>(initialState: T | (() => T)): [T, SetState<T>];
  export function useState<T = undefined>(): [T | undefined, SetState<T | undefined>];
  export function useReducer<S, A>(reducer: Reducer<S, A>, initialState: S): [S, Dispatch<A>];
  export function useReducer<S, A, I>(reducer: Reducer<S, A>, initialArg: I, init: (arg: I) => S): [S, Dispatch<A>];
  export function useAppStore<T>(key: string, initialValue: T): [T, SetState<T>];
  export function useAppStore<T = undefined>(key: string): [T | undefined, SetState<T | undefined>];
  export function useScreenShape(): ScreenShapeInfo;
  export function useEffect(effect: () => void | (() => void) | Promise<void>, deps?: readonly unknown[]): void;
  export function useRef<T>(initialValue: T): { current: T };
  export function useRef<T = undefined>(): { current: T | undefined };
  export function useCallback<T extends (...args: any[]) => any>(callback: T, deps: readonly unknown[]): T;
  export function useMemo<T>(factory: () => T, deps: readonly unknown[]): T;
  export function useLayoutEffect(effect: () => void | (() => void) | Promise<void>, deps?: readonly unknown[]): void;
}

declare module 'kovo' {
  export * from 'kovo-ux';
}

declare module 'vela-jsx' {
  export * from 'kovo-ux';
}

declare module 'react' {
  export * from 'kovo-ux';
  const React: any;
  export default React;
}

declare module '*.css' {}
declare module '*.less' {}
declare module '*.scss' {}

declare namespace JSX {
  interface Element {}
  interface ElementClass {}
  interface ElementAttributesProperty {
    props: {};
  }
  interface ElementChildrenAttribute {
    children: {};
  }
  interface IntrinsicElements {
    block: CommonProps & VelaDirectives;
    component: CommonProps & VelaDirectives & { is?: string };
    div: DivProps;
    text: TextProps;
    image: ImageProps;
    input: InputProps;
    stack: StackProps;
    scroll: ScrollProps;
    swiper: SwiperProps;
    list: ListProps;
    "list-item": ListItemProps;
    switch: SwitchProps;
    slider: SliderProps;
    picker: PickerProps;
    progress: ProgressProps;
    marquee: MarqueeProps;
    chart: ChartProps;
    qrcode: QrcodeProps;
    barcode: BarcodeProps;
    a: AnchorProps & VisibilityEvents;
    span: SpanProps;
    "image-animator": ImageAnimatorProps;
    rating: RatingProps;
    dialog: DialogProps;
    popup: PopupProps;
    refresh: RefreshProps;
    menu: MenuProps;
    [elemName: string]: any;
  }
}

// Xiaomi Vela system modules. See https://iot.mi.com/vela/quickapp/en/features/.
interface VelaCallbackOptions<T = void> {
  success?: (data: T) => void;
  fail?: (data: unknown, code: number) => void;
  complete?: () => void;
}

interface VelaSubscriptionOptions<T> {
  callback: (data: T) => void;
  fail?: VelaCallbackOptions['fail'];
}

declare module '@system.router' {
  export interface RouteOptions {
    uri: string;
    params?: Record<string, unknown>;
  }
  export interface Page {
    name: string;
    path: string;
  }

  export function push(options: RouteOptions): void;
  export function replace(options: RouteOptions): void;
  export function back(options?: { path?: string }): void;
  export function clear(): void;
  export function getLength(): number;
  export function getState(): Page & { index: number };
  export function getPages(): Page[];

  const router: {
    push: typeof push;
    replace: typeof replace;
    back: typeof back;
    clear: typeof clear;
    getLength: typeof getLength;
    getState: typeof getState;
    getPages: typeof getPages;
  };
  export default router;
}

declare module '@system.app' {
  export interface AppInfo {
    packageName: string;
    icon: string;
    name: string;
    versionName: string;
    versionCode: number;
    logLevel: string;
    source: { packageName: string; type: string };
  }

  const app: {
    getInfo(): AppInfo;
    terminate(): void;
  };
  export default app;
}

declare module '@system.device' {
  export interface DeviceInfo {
    brand: string;
    manufacturer: string;
    model: string;
    product: string;
    osType: string;
    osVersionName: string;
    osVersionCode: number;
    platformVersionName: string;
    platformVersionCode: number;
    language: string;
    region: string;
    windowWidth?: number;
    windowHeight?: number;
    screenWidth: number;
    screenHeight: number;
    screenDensity?: number;
    screenShape: 'rect' | 'circle' | 'pill-shaped';
    deviceType?: 'watch' | 'band' | 'smartspeaker';
    APILevel?: number;
  }

  const device: {
    getInfo(options: VelaCallbackOptions<DeviceInfo>): void;
    getId(options: VelaCallbackOptions<{ device?: string; user?: string }> & {
      type: ('device' | 'user')[];
    }): void;
    getDeviceId(options: VelaCallbackOptions<{ deviceId: string }>): void;
    getSerial(options: VelaCallbackOptions<{ serial: string }>): void;
    getTotalStorage(options: VelaCallbackOptions<{ totalStorage: number }>): void;
    getAvailableStorage(options: VelaCallbackOptions<{ availableStorage: number }>): void;
  };
  export default device;
}

declare module '@system.fetch' {
  export interface FetchResponse<T = any> {
    code: number;
    data: T;
    headers: Record<string, string>;
  }

  export interface FetchOptions<T = any> extends VelaCallbackOptions<FetchResponse<T>> {
    url: string;
    data?: string | object | ArrayBuffer;
    header?: Record<string, string>;
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'HEAD' | 'OPTIONS' | 'TRACE' | 'CONNECT' | 'PATCH';
    responseType?: 'text' | 'json' | 'file' | 'arraybuffer';
  }

  const fetch: {
    fetch<T = any>(options: FetchOptions<T>): Promise<{ data: FetchResponse<T> }>;
  };
  export default fetch;
}

declare module '@system.request' {
  export interface UploadOptions extends VelaCallbackOptions<{
    code: number;
    data: string;
    headers: Record<string, string>;
  }> {
    url: string;
    header?: Record<string, string>;
    method?: 'POST' | 'PUT';
    files: { uri: string; name?: string; filename?: string; type?: string }[];
    data?: { name: string; value: string }[];
  }

  const request: {
    upload(options: UploadOptions): void;
    download(options: VelaCallbackOptions<{ token: string }> & {
      url: string;
      header?: Record<string, string>;
      filename?: string;
    }): void;
    onDownloadComplete(options: VelaCallbackOptions<{ uri: string }> & { token: string }): void;
  };
  export default request;
}

declare module '@system.uploadtask' {
  export interface UploadProgress {
    progress: number;
    totalBytesSent: number;
    totalBytesExpectedToSend: number;
  }

  export interface UploadTask {
    abort(): void;
    onProgressUpdate(callback: (event: UploadProgress) => void): void;
    offProgressUpdate(callback: (event: UploadProgress) => void): void;
    onHeadersReceived(callback: (event: { header: Record<string, string> }) => void): void;
  }

  const uploadtask: {
    uploadFile(options: VelaCallbackOptions<{
      statusCode: number;
      data: string;
      headers: Record<string, string>;
    }> & {
      url: string;
      filePath: string;
      name: string;
      header?: Record<string, string>;
      formData?: Record<string, unknown>;
      timeout?: number;
    }): UploadTask;
  };
  export default uploadtask;
}

declare module '@system.interconnect' {
  export interface Connection {
    getReadyState(options: VelaCallbackOptions<{ status: 1 | 2 }>): void;
    diagnosis(options: VelaCallbackOptions<{ status: number }> & { timeout?: number }): void;
    send(options: VelaCallbackOptions & { data: object | string }): void;
    onmessage?: (event: { data: string }) => void;
    onopen?: (event: { isReconnected: boolean }) => void;
    onclose?: (event: { code: number; data: string }) => void;
    onerror?: (event: { code: number; data: string }) => void;
  }

  const interconnect: {
    instance(): Connection;
  };
  export default interconnect;
}

declare module '@system.storage' {
  const storage: {
    get(options: VelaCallbackOptions<string> & { key: string; default?: string }): void;
    set(options: VelaCallbackOptions & { key: string; value?: string }): void;
    clear(options?: VelaCallbackOptions): void;
    delete(options: VelaCallbackOptions & { key: string }): void;
  };
  export default storage;
}

declare module '@system.file' {
  export interface FileEntry {
    uri: string;
    length: number;
    lastModifiedTime: number;
  }

  export interface FileInfo extends FileEntry {
    type: 'dir' | 'file';
    subFiles?: FileInfo[];
  }

  type FileOptions<T = void> = VelaCallbackOptions<T> & { uri: string };
  type TransferOptions = VelaCallbackOptions<string> & { srcUri: string; dstUri: string };

  const file: {
    move(options: TransferOptions): void;
    copy(options: TransferOptions): void;
    list(options: FileOptions<{ fileList: FileEntry[] }>): void;
    get(options: FileOptions<FileInfo> & { recursive?: boolean }): void;
    delete(options: FileOptions): void;
    writeText(options: FileOptions & { text: string; encoding?: string; append?: boolean }): void;
    writeArrayBuffer(options: FileOptions & { buffer: Uint8Array; position?: number; append?: boolean }): void;
    readText(options: FileOptions<{ text: string }> & { encoding?: string }): void;
    readArrayBuffer(options: FileOptions<{ buffer: Uint8Array }> & { position?: number; length?: number }): void;
    access(options: FileOptions): void;
    mkdir(options: FileOptions & { recursive?: boolean }): void;
    rmdir(options: FileOptions & { recursive?: boolean }): void;
  };
  export default file;
}

declare module '@system.prompt' {
  export interface DialogOptions extends VelaCallbackOptions<{ index: number }> {
    title?: string;
    message?: string;
    buttons?: { text: string; color?: string }[];
  }

  export function showToast(options: { message: string; duration?: number }): void;
  export function showDialog(options: DialogOptions): void;

  const prompt: {
    showToast: typeof showToast;
    showDialog: typeof showDialog;
  };
  export default prompt;
}

declare module '@system.audio' {
  export interface AudioState {
    state: 'play' | 'pause' | 'stop';
    src: string;
    currentTime: number;
    percent: number;
    autoplay: boolean;
    loop: boolean;
    volume: number;
    muted: boolean;
    duration: number;
  }

  const audio: {
    play(): void;
    pause(): void;
    stop(): void;
    getPlayState(options: VelaCallbackOptions<AudioState>): void;
    src: string;
    currentTime: number;
    readonly duration: number;
    autoplay: boolean;
    loop: boolean;
    muted: boolean;
    volume: number;
    onplay?: () => void;
    onpause?: () => void;
    onstop?: () => void;
    onloadeddata?: () => void;
    onended?: () => void;
    ondurationchange?: () => void;
    onerror?: (data: unknown, code: number) => void;
    ontimeupdate?: () => void;
  };
  export default audio;
}

declare module '@system.record' {
  export interface RecordOptions extends VelaCallbackOptions<{ uri: string }> {
    duration?: number;
    sampleRate?: number;
    numberOfChannels?: number;
    encodeBitRate?: number;
    frameSize?: number;
    format?: string;
  }

  const record: {
    start(options: RecordOptions): void;
    stop(): void;
    onframerecorded?: (event: { frameBuffer: Uint8Array; isLastFrame: boolean }) => void;
  };
  export default record;
}

declare module '@system.vibrator' {
  export interface VibrateOptions {
    mode?: 'short' | 'long';
  }
  export function vibrate(options?: VibrateOptions): void;

  const vibrator: {
    vibrate: typeof vibrate;
  };
  export default vibrator;
}

declare module '@system.sensor' {
  type Pressure = { pressure: number };

  const sensor: {
    subscribeAccelerometer(options: VelaSubscriptionOptions<{ x: number; y: number; z: number }> & {
      interval?: 'game' | 'ui' | 'normal';
    }): void;
    unsubscribeAccelerometer(): void;
    subscribeCompass(options: VelaSubscriptionOptions<{ direction: number; accuracy: number }>): void;
    unsubscribeCompass(): void;
    subscribeProximity(options: VelaSubscriptionOptions<{ distance: number }>): void;
    unsubscribeProximity(): void;
    subscribeLight(options: VelaSubscriptionOptions<{ intensity: number }>): void;
    unsubscribeLight(): void;
    subscribeStepCounter(options: VelaSubscriptionOptions<{ steps: number }>): void;
    unsubscribeStepCounter(): void;
    subscribeBarometer(options: VelaSubscriptionOptions<Pressure>): void;
    unsubscribeBarometer(): void;
    subscribePressure(options: VelaSubscriptionOptions<Pressure>): void;
    unsubscribePressure(): void;
  };
  export default sensor;
}

declare module '@system.geolocation' {
  export interface Location {
    longitude: number;
    latitude: number;
    altitude: number;
    speed: number;
    accuracy: number;
  }

  export type CoordinateType = 'wgs84' | 'gcj02';

  const geolocation: {
    getLocation(options: VelaCallbackOptions<Location & {
      accuracyInfo: { horizontal: number; vertical: number };
    }> & { timeout?: number; coordType?: CoordinateType }): void;
    subscribe(options: VelaSubscriptionOptions<Location> & { coordType?: CoordinateType }): void;
    unsubscribe(): void;
    getSupportedCoordTypes(): CoordinateType[];
  };
  export default geolocation;
}

declare module '@system.battery' {
  const battery: {
    getStatus(options: VelaCallbackOptions<{ charging: boolean; level: number }>): void;
  };
  export default battery;
}

declare module '@system.brightness' {
  type BrightnessMode = 0 | 1;

  const brightness: {
    getValue(options: VelaCallbackOptions<{ value: number }>): void;
    setValue(options: VelaCallbackOptions & { value: number }): void;
    getMode(options: VelaCallbackOptions<{ mode: BrightnessMode }>): void;
    setMode(options: VelaCallbackOptions & { mode: BrightnessMode }): void;
    setKeepScreenOn(options: VelaCallbackOptions & { keepScreenOn: boolean }): void;
  };
  export default brightness;
}

declare module '@system.volume' {
  const volume: {
    getMediaValue(options: VelaCallbackOptions<{ value: number }>): void;
    setMediaValue(options: VelaCallbackOptions & { value: number }): void;
    onMediaValueChanged?: (event: { value: number }) => void;
  };
  export default volume;
}

declare module '@system.network' {
  export type NetworkType = '2g' | '3g' | '4g' | '5g' | 'wifi' | 'none' | 'bluetooth' | 'others';

  const network: {
    getType(options: VelaCallbackOptions<{ type: NetworkType }>): void;
    subscribe(options: Partial<VelaSubscriptionOptions<{ type: NetworkType }>>): void;
    unsubscribe(): void;
  };
  export default network;
}

declare module '@system.bluetooth.ble' {
  export interface ScanResult {
    deviceId: string;
    rssi: number;
    data: ArrayBuffer;
    addressType: string;
  }

  export interface ScanFilter {
    deviceId?: string;
    name?: string;
    serviceUuid?: string;
  }

  export interface Scanner {
    startBLEScan(options: VelaCallbackOptions & {
      filters: ScanFilter[];
      options?: { dutyMode: 0 | 1 | 2 };
    }): void;
    stopBLEScan(): void;
    getScanState(options: VelaCallbackOptions<{ scanState: 0 | 1 }>): void;
    subscribeBLEDeviceFind(options: Partial<VelaSubscriptionOptions<ScanResult[]>>): number;
    unsubscribeBLEDeviceFind(subscribeId: number): void;
    close(): void;
  }

  export interface BLEDescriptor {
    serviceUuid: string;
    characteristicUuid: string;
    descriptorUuid: string;
    descriptorValue: ArrayBuffer;
  }

  export interface BLECharacteristic {
    serviceUuid: string;
    characteristicUuid: string;
    characteristicValue: ArrayBuffer;
    descriptors: BLEDescriptor[];
    properties?: {
      read?: boolean;
      write?: boolean;
      writeNoResponse?: boolean;
      notify?: boolean;
      indicate?: boolean;
    };
  }

  export interface GattService {
    serviceUuid: string;
    isPrimary: boolean;
    characteristics: BLECharacteristic[];
    includeServices: GattService[];
  }

  export interface GattClientDevice {
    connect(options?: VelaCallbackOptions): void;
    disconnect(options?: VelaCallbackOptions): void;
    close(): boolean;
    getServices(options: VelaCallbackOptions<GattService[]>): void;
    readCharacteristicValue(options: VelaCallbackOptions<BLECharacteristic> & {
      characteristic: BLECharacteristic;
    }): void;
    readDescriptorValue(options: VelaCallbackOptions<BLEDescriptor> & { descriptor: BLEDescriptor }): void;
    writeCharacteristicValue(options: VelaCallbackOptions & { characteristic: BLECharacteristic }): void;
    writeDescriptorValue(options: VelaCallbackOptions & { descriptor: BLEDescriptor }): void;
    setBLEMtuSize(options: VelaCallbackOptions & { mtu: number }): void;
    setNotifyCharacteristicChanged(options: VelaCallbackOptions & {
      characteristic: BLECharacteristic;
      enable: boolean;
    }): void;
    getDeviceName(options: VelaCallbackOptions<{ deviceName: string }>): void;
    getRssiValue(options: VelaCallbackOptions<{ rssi: number }>): void;
    onBLECharacteristicChange?: (characteristic: BLECharacteristic) => void;
    onBLEConnectionStateChange?: (state: 0 | 1 | 2 | 3) => void;
  }

  const bluetoothBLE: {
    createScanner(): Scanner;
    createGattClientDevice(deviceId: string, addressType?: string): GattClientDevice;
  };
  export default bluetoothBLE;
}

declare module '@system.alarm' {
  export interface AlarmOptions {
    hour: number;
    minute: number;
    message?: string;
    vibrate?: boolean;
    days?: number[];
    ringtone?: string;
  }

  const alarm: {
    setAlarm(options: AlarmOptions & VelaCallbackOptions): void;
    getAlarm(options: VelaCallbackOptions<AlarmOptions> & { id: number }): void;
    cancelAlarm(options: VelaCallbackOptions & { id: number }): void;
    getProvider(): string;
  };
  export default alarm;
}

declare module '@system.event' {
  const event: {
    publish(options: {
      eventName: string;
      options?: { params?: object; permissions?: string[] };
    }): void;
    subscribe(options: {
      eventName: string;
      callback: (event: { params?: Record<string, unknown>; package?: string }) => void;
    }): number | undefined;
    unsubscribe(options: { id: number }): void;
  };
  export default event;
}

declare module '@system.crypto' {
  type BinaryData = string | Uint8Array;
  type DataSource = { data: BinaryData; uri?: string } | { data?: BinaryData; uri: string };
  type HashAlgorithm = 'MD5' | 'SHA1' | 'SHA256' | 'SHA512';
  type SignatureAlgorithm = 'RSA-MD5' | 'RSA-SHA1' | 'RSA-SHA256' | 'RSA-SHA512';
  type CipherOptions = {
    transformation?: string;
    iv?: string;
    ivOffset?: number;
    ivLen?: number;
    aad?: BinaryData;
  };
  type CipherInput<T extends BinaryData> = { data: T; algo?: string; key: BinaryData };

  const crypto: {
    hashDigest(options: DataSource & { algo?: HashAlgorithm }): string;
    hmacDigest(options: VelaCallbackOptions<{ data: string }> & {
      data: string;
      key: string;
      algo?: HashAlgorithm;
    }): void;
    sign(options: DataSource & VelaCallbackOptions<{ data: BinaryData }> & {
      privateKey: string;
      algo?: SignatureAlgorithm;
    }): void;
    verify(options: DataSource & VelaCallbackOptions<boolean> & {
      signature: BinaryData;
      publicKey: string;
      algo?: SignatureAlgorithm;
    }): void;
    encrypt<T extends BinaryData>(options: CipherInput<T> & VelaCallbackOptions<{
      data: T extends string ? string : Uint8Array;
      tag?: T extends string ? string : Uint8Array;
    }> & { options?: CipherOptions & { tagLen?: number } }): void;
    decrypt<T extends BinaryData>(options: CipherInput<T> & VelaCallbackOptions<{
      data: T extends string ? string : Uint8Array;
    }> & { options?: CipherOptions & { tag?: BinaryData } }): void;
    btoa(text: string): string;
    atob(text: string): string;
  };
  export default crypto;
}

declare module '@system.zip' {
  const zip: {
    decompress(options: VelaCallbackOptions & { srcUri: string; dstUri: string }): void;
  };
  export default zip;
}

declare module '@system.protobuf' {
  export interface ProtobufType {
    verify(data: object): boolean;
    encode(data: object): Uint8Array | null;
    decode(buffer: Uint8Array): Record<string, unknown> | null;
  }

  export interface ProtobufRoot {
    syntax: 'proto2' | 'proto3';
    lookupType(messageType: string): ProtobufType | null;
  }

  const protobuf: {
    load(options: VelaCallbackOptions<{ root: ProtobufRoot }> & {
      filePath: string;
    }): Promise<{ data: { root: ProtobufRoot } }>;
    release(root: ProtobufRoot): boolean;
  };
  export default protobuf;
}

declare module '@system.*' {
  const sysModule: any;
  export default sysModule;
}
