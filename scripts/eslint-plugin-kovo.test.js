'use strict';

const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { test } = require('node:test');
const plugin = require('./eslint-plugin-kovo');

function loadESLint() {
  try {
    return require('eslint');
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    // The toolkit can keep ESLint in its own dependency tree.
    return createRequire(require.resolve('aiot-toolkit/package.json'))('eslint');
  }
}

const { Linter } = loadESLint();
const linter = new Linter({ configType: 'eslintrc' });
for (const [name, rule] of Object.entries(plugin.rules)) linter.defineRule('kovo/' + name, rule);

function verify(name, code, count, message) {
  const ruleId = 'kovo/' + name;
  const results = linter.verify(code, {
    parserOptions: { ecmaVersion: 2022, sourceType: 'module', ecmaFeatures: { jsx: true } },
    rules: { [ruleId]: 'warn' },
  });
  assert.deepEqual(results.map(result => result.ruleId), Array(count).fill(ruleId), JSON.stringify(results));
  if (message) for (const result of results) assert.match(result.message, message);
}

const unsupportedHooks = [
  'useContext', 'useImperativeHandle', 'useId', 'useTransition',
  'useDeferredValue', 'useSyncExternalStore', 'useInsertionEffect', 'useOptimistic',
  'useActionState', 'useFormStatus',
];

test('unsupported-hooks allows built-in compiler hooks and custom hooks', () => {
  verify('unsupported-hooks', 'useState(); useEffect(); useRef(); useMemo(); useCallback(); React.useLayoutEffect(); useCounter();', 0);
  verify('unsupported-hooks', 'useReducer(reducer, 0); React.useReducer(reducer, 0);', 0);
  for (const hook of unsupportedHooks) {
    verify('unsupported-hooks', hook + '(); React.' + hook + '();', 2, new RegExp(hook));
  }
});

test('async effects report cleanup returns in their own function scope', () => {
  const rule = 'no-async-effect-cleanup';
  verify(rule, 'useEffect(async () => { await load(); return () => dispose(); }, []);', 1, /cleanup function/);
  verify(rule, 'React.useLayoutEffect(async function () { if (ready) return function () {}; }, []);', 1);
  verify(rule, 'useEffect(async () => () => dispose(), []);', 1);
  verify(rule, 'useEffect(async () => { await load(); }, []);', 0);
  verify(rule, 'useEffect(async () => { function nested() { return () => dispose(); } await load(); }, []);', 0);
  verify(rule, 'useLayoutEffect(() => { return () => dispose(); }, []);', 0);
  verify(rule, 'other(async () => { return () => dispose(); });', 0);
});

test('no-spread-attributes reports only JSX spreads', () => {
  verify('no-spread-attributes', 'const copy = {...props}; <div id={props.id} />;', 0);
  verify('no-spread-attributes', '<div {...props} />;', 1, /each attribute/);
});

for (const name of ['valid-key-prop', 'no-key-prop']) {
  test(name + ' accepts dot notation and suggests a Vela tid for invalid keys', () => {
    verify(name, 'rows.map(item => <div key={item.id} />); <div />;', 0);
    verify(name, 'rows.map((item, index) => <div key={index} />);', 1, /key=\{item\.prop\}/);
    verify(name, '<div key={"k" + item.id} />; <div key={item["id"]} />; <div key="foo" />; <div key />; <div key={item.data.id} />;', 5);
  });
}

test('no-root-fragment reports direct component fragments and allows nested fragments', () => {
  verify('no-root-fragment', 'const Page = () => <div><><text /></>{rows.map(item => <><text /></>)}</div>;', 0);
  verify('no-root-fragment', 'export default function Page() { return <><text /></>; } const Card = () => <></>;', 2, /wraps a root fragment/);
});

test('no-early-return detects branch returns in JSX-rendering functions', () => {
  verify('no-early-return', 'function Page() { function helper() { if (ready) return null; return 1; } return <div>{ready ? <text /> : null}</div>; }', 0);
  verify('no-early-return', 'function helper() { if (ready) return 1; return 2; }', 0);
  verify('no-early-return', 'function Page() { if (!ready) return null; return <div />; }', 1, /returned JSX/);
  verify('no-early-return', 'const Page = () => { if (ready) return <text />; else return <div />; };', 2);
});

test('no-reserved-names checks state, props, computed values and JSX loops', () => {
  verify('no-reserved-names', 'const Page = ({ title: _alias }) => { const [count, _setCount] = useState(0); const _hoisted = 1; const update = () => { const _local = 1; }; return <div>{rows.map((item, index) => <text>{item.id}</text>)}</div>; };', 0);
  verify('no-reserved-names', 'const Page = ({ if: allowedAlias, $title }) => { const [_state] = useState(0); const show = useMemo(() => 1, []); const tid = _state + 1; return <div>{rows.map((_item, $index) => <text />)}</div>; };', 7, /Vela reserves/);
  verify('no-reserved-names', 'const Page = props => <text>{props.show}{props.show}{props.else}</text>;', 2);
  verify('no-reserved-names', 'const Page = () => <div>{rows.map(({ id: _id }, tid) => <text>{_id}</text>)}</div>;', 2);
});

test('no-effect-without-deps covers both effect hooks', () => {
  verify('no-effect-without-deps', 'useEffect(fn, []); React.useLayoutEffect(fn, [value]); useCustomEffect(fn);', 0);
  verify('no-effect-without-deps', 'useEffect(fn); React.useLayoutEffect(fn);', 2, /dependency array/);
});

test('no-children-on-custom-component ignores whitespace and comments', () => {
  verify('no-children-on-custom-component', '<div><Card title="Hi" /><Card>  {/* label */}</Card><text>Hi</text></div>;', 0);
  verify('no-children-on-custom-component', '<Card><text>Hi</text></Card>; <Card>{title}</Card>; <Card>Hi</Card>;', 3, /props/);
});

test('prefer-className recommends the React spelling', () => {
  verify('prefer-className', '<div className="row" />;', 0);
  verify('prefer-className', '<div class="row" />;', 1, /className/);
});

test('container-plain-text reports raw text in Vela containers', () => {
  verify('container-plain-text', '<div> <text>Hi<span>there</span></text>{label}</div>;', 0);
  verify('container-plain-text', '<div>Hi<block>There</block><>Again</></div>;', 3, /<text>/);
});

test('recommended enables each current rule once with appropriate severity', () => {
  const { plugins, rules } = plugin.configs.recommended;
  assert.deepEqual(plugins, ['kovo']);
  assert.deepEqual(Object.keys(rules).sort(), Object.keys(plugin.rules)
    .filter(name => name !== 'no-key-prop').map(name => 'kovo/' + name).sort());
  assert.equal(rules['kovo/no-spread-attributes'], 'error');
  assert.equal(rules['kovo/no-effect-without-deps'], 'warn');
  assert.equal(rules['kovo/no-async-effect-cleanup'], 'error');
  const results = linter.verify('const Page = () => <div class="row" {...props} />;', {
    parserOptions: { ecmaVersion: 2022, ecmaFeatures: { jsx: true } },
    rules,
  });
  assert.deepEqual(results.map(result => [result.ruleId, result.severity]), [
    ['kovo/prefer-className', 1],
    ['kovo/no-spread-attributes', 2],
  ]);
});
