'use strict';

const UNSUPPORTED_HOOKS = new Set([
  'useContext', 'useImperativeHandle', 'useId', 'useTransition',
  'useDeferredValue', 'useSyncExternalStore', 'useInsertionEffect', 'useOptimistic',
  'useActionState', 'useFormStatus',
]);
const RESERVED_NAMES = new Set(['for', 'if', 'elif', 'else', 'show', 'tid']);
const CONTAINERS = new Set([
  'div', 'stack', 'list', 'list-item', 'scroll', 'swiper',
  'image-animator', 'marquee', 'block',
]);
const FUNCTIONS = ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'];

function rule(type, description, create) {
  return { meta: { type, docs: { description } }, create };
}

function callName(node) {
  if (node?.type !== 'CallExpression') return;
  const { callee } = node;
  if (callee.type === 'Identifier') return callee.name;
  if (callee.type === 'MemberExpression' && !callee.computed &&
      callee.object.type === 'Identifier' && callee.object.name === 'React') {
    return callee.property.name;
  }
}

function isMapCallback(node) {
  const call = node.parent;
  return call.type === 'CallExpression' && call.arguments[0] === node &&
    call.callee.type === 'MemberExpression' && !call.callee.computed &&
    call.callee.property.name === 'map';
}

function rendersJSX(node) {
  if (!node) return false;
  switch (node.type) {
    case 'JSXElement':
    case 'JSXFragment':
      return true;
    case 'ConditionalExpression':
      return rendersJSX(node.consequent) || rendersJSX(node.alternate);
    case 'LogicalExpression':
      return rendersJSX(node.left) || rendersJSX(node.right);
    default:
      return false;
  }
}

function renderFunctions(check) {
  const stack = [];
  const visitors = {
    ReturnStatement(node) {
      stack.at(-1)?.returns.push(node);
    },
  };
  for (const type of FUNCTIONS) {
    visitors[type] = () => stack.push({ returns: [] });
    visitors[type + ':exit'] = (fn) => {
      const { returns } = stack.pop();
      const outputs = fn.body.type === 'BlockStatement' ? returns.map(ret => ret.argument) : [fn.body];
      if (outputs.some(rendersJSX)) check(fn, returns, outputs);
    };
  }
  return visitors;
}

function hasContent(child) {
  if (child.type === 'JSXText') return Boolean(child.value.trim());
  return child.type !== 'JSXExpressionContainer' || child.expression.type !== 'JSXEmptyExpression';
}

function checkReserved(context, node) {
  const name = node?.name ?? node?.value;
  if (typeof name === 'string' && (/^[$_]/.test(name) || RESERVED_NAMES.has(name))) {
    context.report({ node, message: 'Rename `' + name + '`. Vela reserves this name in data, props, computed values and loops.' });
  }
}

function isWithin(node, ancestor) {
  for (let current = node; current; current = current.parent) {
    if (current === ancestor) return true;
  }
  return false;
}

const validKey = rule('suggestion', 'Use a property of the loop item for key.', (context) => ({
  JSXAttribute(node) {
    if (node.name.name !== 'key') return;
    const expr = node.value?.expression;
    if (expr?.type === 'MemberExpression' && !expr.computed &&
        expr.object.type === 'Identifier' && expr.property.type === 'Identifier') return;
    context.report({ node, message: 'Use `key={item.prop}` so Kovo can emit `tid="prop"` for the loop.' });
  },
}));

const rules = {
  'unsupported-hooks': rule('problem', 'Disallow React hooks that Kovo does not support.', (context) => ({
    CallExpression(node) {
      const name = callName(node);
      if (UNSUPPORTED_HOOKS.has(name)) {
        context.report({ node, message: 'Hook `' + name + '` is not supported in Kovo.' });
      }
    },
  })),

  'no-spread-attributes': rule('problem', 'Disallow JSX spread attributes.', (context) => ({
    JSXSpreadAttribute(node) {
      context.report({ node, message: 'Spread attributes are unsupported in Kovo. Write each attribute explicitly.' });
    },
  })),

  'valid-key-prop': validKey,
  // Legacy rule name. Enable only valid-key-prop in the recommended config.
  'no-key-prop': validKey,

  'no-root-fragment': rule('suggestion', 'Prefer an explicit container for a root fragment.', (context) =>
    renderFunctions((fn, returns, outputs) => {
      if (isMapCallback(fn)) return;
      for (const node of outputs) {
        if (node?.type === 'JSXFragment') {
          context.report({ node, message: 'Kovo wraps a root fragment in <div>. Use an explicit <div>.' });
        }
      }
    })),

  'no-early-return': rule('problem', 'Disallow early returns in JSX-rendering components.', (context) =>
    renderFunctions((fn, returns) => {
      if (returns.length < 2 || isMapCallback(fn)) return;
      const rootReturn = returns.findLast(node => node.parent === fn.body);
      for (const node of returns) {
        if (node !== rootReturn) {
          context.report({ node, message: 'Move the branch into the returned JSX with a ternary or `condition && <Element />`.' });
        }
      }
    })),

  'no-reserved-names': rule('problem', 'Disallow reserved Vela names in component data and loop bindings.', (context) =>
    renderFunctions((fn, returns, outputs) => {
      if (isMapCallback(fn)) {
        for (const param of fn.params.slice(0, 2)) {
          if (param.type === 'Identifier') checkReserved(context, param);
          if (param.type === 'ObjectPattern') {
            for (const prop of param.properties) {
              const binding = prop.value?.type === 'AssignmentPattern' ? prop.value.left : prop.value;
              checkReserved(context, binding);
            }
          }
        }
        return;
      }

      const scope = context.sourceCode?.getScope ? context.sourceCode.getScope(fn) : context.getScope();
      const props = fn.params[0];
      if (props?.type === 'ObjectPattern') {
        for (const prop of props.properties) {
          if (prop.type === 'Property') checkReserved(context, prop.key);
        }
      } else if (props?.type === 'Identifier') {
        const seen = new Set();
        for (const ref of scope.set.get(props.name)?.references ?? []) {
          const node = ref.identifier.parent;
          if (node.type === 'MemberExpression' && node.object === ref.identifier && !node.computed &&
              !seen.has(node.property.name)) {
            checkReserved(context, node.property);
            seen.add(node.property.name);
          }
        }
      }

      const reactive = new Set();
      if (props?.type === 'Identifier') reactive.add(props.name);
      if (props?.type === 'ObjectPattern') {
        for (const prop of props.properties) {
          const binding = prop.value?.type === 'AssignmentPattern' ? prop.value.left : prop.value;
          if (binding?.type === 'Identifier') reactive.add(binding.name);
        }
      }

      for (const statement of fn.body.body ?? []) {
        if (statement.type !== 'VariableDeclaration') continue;
        for (const { id, init } of statement.declarations) {
          const name = callName(init);
          if (name === 'useState' && id.type === 'ArrayPattern') {
            checkReserved(context, id.elements[0]);
            for (const binding of id.elements.slice(0, 2)) {
              if (binding?.type === 'Identifier') reactive.add(binding.name);
            }
          } else if (id.type === 'Identifier' && init && !FUNCTIONS.includes(init.type) &&
                     name !== 'useRef' && name !== 'useCallback') {
            const usedInTemplate = scope.set.get(id.name)?.references.some(ref =>
              ref.isRead() && outputs.some(output => isWithin(ref.identifier, output)));
            const readsReactive = scope.references.some(ref =>
              ref.isRead() && reactive.has(ref.identifier.name) && isWithin(ref.identifier, init));
            if (name === 'useMemo' || usedInTemplate || readsReactive) {
              checkReserved(context, id);
              reactive.add(id.name);
            }
          }
        }
      }
    })),

  'no-effect-without-deps': rule('suggestion', 'Require explicit effect dependencies.', (context) => ({
    CallExpression(node) {
      const name = callName(node);
      if ((name === 'useEffect' || name === 'useLayoutEffect') && node.arguments.length === 1) {
        context.report({ node, message: 'Pass a dependency array to ' + name + '(). Use `[]` for a mount-only effect.' });
      }
    },
  })),

  'no-async-effect-cleanup': rule('problem', 'Disallow returning a cleanup function from an async effect.', (context) => {
    function checkCleanup(node, callback, result) {
      const call = callback?.parent;
      const name = callName(call);
      if (callback?.async && call?.arguments?.[0] === callback &&
          (name === 'useEffect' || name === 'useLayoutEffect') &&
          (result?.type === 'ArrowFunctionExpression' || result?.type === 'FunctionExpression')) {
        context.report({ node, message: 'An async effect returns a Promise and cannot return a cleanup function.' });
      }
    }

    return {
      ReturnStatement(node) {
        let callback = node.parent;
        while (callback && !FUNCTIONS.includes(callback.type)) callback = callback.parent;
        checkCleanup(node, callback, node.argument);
      },
      ArrowFunctionExpression(node) {
        checkCleanup(node.body, node, node.body);
      },
    };
  }),

  'no-children-on-custom-component': rule('suggestion', 'Disallow children on custom Vela components.', (context) => ({
    JSXElement(node) {
      const tag = node.openingElement.name;
      if (tag.type === 'JSXIdentifier' && /^[A-Z]/.test(tag.name) && node.children.some(hasContent)) {
        context.report({ node, message: 'Kovo custom components do not support slots. Pass values as props.' });
      }
    },
  })),

  'prefer-className': rule('suggestion', 'Prefer className for React-style consistency.', (context) => ({
    JSXAttribute(node) {
      if (node.name.name === 'class') {
        context.report({ node, message: 'Prefer `className`. Both spellings compile to `class` in .ux.' });
      }
    },
  })),

  'container-plain-text': rule('suggestion', 'Wrap plain text in a text element inside Vela containers.', (context) => ({
    JSXText(node) {
      const parent = node.parent;
      const tag = parent.type === 'JSXFragment' ? 'block' : parent.openingElement?.name.name;
      if (CONTAINERS.has(tag) && node.value.trim()) {
        context.report({ node, message: 'Kovo wraps plain text inside <' + tag + '> in <text>. Write the <text> element explicitly.' });
      }
    },
  })),
};

const recommendedRules = Object.fromEntries(
  Object.entries(rules)
    .filter(([name]) => name !== 'no-key-prop')
    .map(([name, entry]) => ['kovo/' + name, entry.meta.type === 'problem' ? 'error' : 'warn']),
);

module.exports = {
  rules,
  configs: { recommended: { plugins: ['kovo'], rules: recommendedRules } },
};
