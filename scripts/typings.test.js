const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const declaration = path.join(root, 'types/kovo.d.ts');
const configPath = path.join(root, 'tsconfig.json');
const formatHost = {
  getCanonicalFileName: (fileName) => fileName,
  getCurrentDirectory: () => root,
  getNewLine: () => '\n',
};

function assertNoDiagnostics(diagnostics) {
  assert.equal(diagnostics.length, 0, ts.formatDiagnosticsWithColorAndContext(diagnostics, formatHost));
}

function readConfig() {
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  assertNoDiagnostics(config.error ? [config.error] : []);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
  assertNoDiagnostics(parsed.errors);
  return parsed;
}

function checkFixture(t, source) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'kovo-typings-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const fixture = path.join(directory, 'fixture.tsx');
  fs.writeFileSync(fixture, source);
  const options = { ...readConfig().options, strict: true, skipLibCheck: false, noUncheckedSideEffectImports: true, types: [] };
  return ts.getPreEmitDiagnostics(ts.createProgram([declaration, fixture], options));
}

test('the demo type-checks using the repository tsconfig', () => {
  const { fileNames, options } = readConfig();
  assertNoDiagnostics(ts.getPreEmitDiagnostics(ts.createProgram(fileNames, options)));
});

test('hooks, Vela JSX and system modules type-check in a strict TSX app', (t) => {
  assertNoDiagnostics(checkFixture(t, `
    import { useState, useEffect, useMemo, useCallback, useRef } from 'kovo-ux';
    import { useState as useReactState } from 'react';
    import fetch from '@system.fetch';
    import router from '@system.router';
    import storage from '@system.storage';
    import device from '@system.device';
    import sensor from '@system.sensor';
    import interconnect from '@system.interconnect';
    import file from '@system.file';
    import vibrator from '@system.vibrator';
    import prompt from '@system.prompt';
    import battery from '@system.battery';
    import network from '@system.network';
    import crypto from '@system.crypto';
    import protobuf from '@system.protobuf';

    async function load() {
      const url = 'https://example.com';
      fetch.fetch({
        url,
        responseType: 'text',
        success: ({ code }) => code.toFixed(),
        fail: (data, code) => console.log(String(data), code.toFixed()),
      });
      const result = await fetch.fetch<{ message: string }>({ url, responseType: 'json' });
      const schema = await protobuf.load({ filePath: 'internal://files/messages.desc' });
      const messageType = schema.data.root.lookupType('Message');
      const encoded = messageType?.encode(result.data.data);
      if (encoded) messageType?.decode(encoded);
      protobuf.release(schema.data.root);
      return result.data.data.message.toUpperCase();
    }

    export default function Page() {
      const [message, setMessage] = useState<string>();
      const [count, setCount] = useReactState<number>();
      const element = useRef<string>();
      const label = useMemo(() => message ?? 'Loading', [message]);
      const next = useCallback(() => setCount((previous) => (previous ?? 0) + 1), []);
      useEffect(() => {
        storage.get({ key: 'label', success: (value) => setMessage(value.toUpperCase()) });
        device.getInfo({ success: ({ screenWidth }) => screenWidth.toFixed() });
        sensor.subscribeAccelerometer({ callback: ({ x }) => x.toFixed() });
        interconnect.instance().onmessage = ({ data }) => setMessage(data);
        file.readText({ uri: 'internal://files/label.txt', success: ({ text }) => setMessage(text) });
        battery.getStatus({ success: ({ level }) => level.toFixed() });
        network.subscribe({ callback: ({ type }) => console.log(type.toUpperCase()) });
        void load().then(setMessage);
        return () => {
          sensor.unsubscribeAccelerometer();
          network.unsubscribe();
        };
      }, []);

      function open() {
        router.push({ uri: '/settings', params: { count } });
        vibrator.vibrate({ mode: 'short' });
        prompt.showToast({ message: label });
      }

      return (
        <div ref={element} onKey={next} onClick={open}>
          <block if={true}>
            <scroll scroll-y={true} onScrollTouchUp={next}>
              <list onScrollTop={next} onScrollBottom={next}>
                <list-item type="row"><text onClick={open}>{label}</text></list-item>
              </list>
              <swiper onSwipeStart={next} onSwipeEnd={next} onChange={next}>
                <progress percent={count} />
                <qrcode value={crypto.hashDigest({ data: label, algo: 'SHA256' })} />
              </swiper>
              <component is="Summary" />
            </scroll>
          </block>
        </div>
      );
    }
  `));
});

test('v0.5 hooks and stylesheet imports type-check in a strict app', (t) => {
  assertNoDiagnostics(checkFixture(t, `
    import { useReducer, useAppStore, useScreenShape, useEffect, useLayoutEffect } from 'kovo-ux';
    import { useEffect as useKovoEffect } from 'kovo';
    import { useLayoutEffect as useVelaLayoutEffect } from 'vela-jsx';
    import { useEffect as useReactEffect, useReducer as useReactReducer } from 'react';
    import type { Reducer, Dispatch, SetState, ScreenShape, ScreenShapeInfo } from 'kovo-ux';
    import fetch from '@system.fetch';
    import './page.css';
    import './page.less';
    import './page.scss';

    type Action = { type: 'add'; amount: number } | { type: 'reset' };
    const reducer: Reducer<number, Action> = (state, action) =>
      action.type === 'add' ? state + action.amount : 0;
    const [count, dispatch] = useReducer(reducer, 0);
    const [lazyCount, reset]: [number, Dispatch<Action>] = useReactReducer(
      reducer, '42', (initial) => Number(initial.toUpperCase())
    );
    dispatch({ type: 'add', amount: count + lazyCount });
    reset({ type: 'reset' });

    const [name, setName]: [string, SetState<string>] = useAppStore('name', 'watch');
    setName((previous) => previous + name);
    const [saved, setSaved] = useAppStore<number>('count');
    const optional: number | undefined = saved;
    setSaved((previous) => (previous ?? 0) + (optional ?? 0));
    const [missing, setMissing] = useAppStore('missing');
    const omitted: undefined = missing;
    setMissing(omitted);
    const info: ScreenShapeInfo = useScreenShape();
    const shape: ScreenShape = info.shape;
    const label: string = info.width.toFixed() + info.height.toFixed() + shape;
    const flags: boolean[] = [info.isCircle, info.isRect, info.isPill];

    useEffect(async () => { await fetch.fetch({ url: 'https://example.com' }); }, []);
    useLayoutEffect(async () => {}, []);
    useKovoEffect(async () => {}, []);
    useVelaLayoutEffect(async () => {}, []);
    useReactEffect(async () => {}, []);

    // @ts-expect-error Only the declared actions can be dispatched.
    dispatch({ type: 'subtract', amount: 1 });
    // @ts-expect-error The lazy initializer must return the reducer state type.
    useReducer(reducer, '42', (initial) => initial);
    // @ts-expect-error The store without a default can initially be undefined.
    const required: number = saved;
    // @ts-expect-error The initialized store only accepts its inferred state type.
    setName(123);
    // @ts-expect-error An async effect cannot return a cleanup function.
    useEffect(async () => () => {}, []);
  `));
});

test('typed router, state and intrinsic props reject invalid arguments', (t) => {
  const diagnostics = checkFixture(t, `import router from '@system.router';
import { useState } from 'kovo-ux';
router.push(123);
const [value, setValue] = useState<string>();
setValue(123);
const invalid = <input type="text" />;
`);
  assert.deepEqual(
    diagnostics.map(({ code, file, start }) => [code, file.getLineAndCharacterOfPosition(start).line + 1]),
    [[2345, 3], [2345, 5], [2322, 6]],
    ts.formatDiagnosticsWithColorAndContext(diagnostics, formatHost),
  );
});
