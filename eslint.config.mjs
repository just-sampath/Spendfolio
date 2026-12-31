import { dirname, relative, resolve, sep } from 'node:path'
import reactHooks from 'eslint-plugin-react-hooks'
import typescript from 'typescript-eslint'

// After fixing an inherited violation, run npm run lint -- --prune-suppressions.
// Do not add unrelated allowances to eslint-suppressions.json.
const sourceDirectory = resolve(import.meta.dirname, 'src')
const sourceFiles = ['src/**/*.{ts,tsx}']
const forbiddenLayers = {
  domain: ['data', 'ui'],
  data: ['ui'],
}
// Features that other features may use. They must not use other features themselves.
const sharedFeatures = ['entries', 'statements']

function uiProblem(from, to) {
  const [area, feature] = from, [target, targetFeature] = to
  if (area === 'shared' && target !== 'shared' && target !== undefined) return 'src/ui/shared must not import src/ui/' + target
  if (area !== 'features') return
  if (target === 'shell') return 'A feature must not import src/ui/shell'
  if (target !== 'features' || targetFeature === feature) return
  if (sharedFeatures.includes(feature) || !sharedFeatures.includes(targetFeature)) {
    return 'The ' + feature + ' feature must not import the ' + targetFeature + ' feature. Move what both need to src/ui/shared'
  }
}

function memberName(member) {
  if (member?.type !== 'MemberExpression') return
  if (!member.computed && member.property.type === 'Identifier') return member.property.name
  if (member.computed && member.property.type === 'Literal') return member.property.value
}

function sourceName(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value
  if (node?.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked
}

// Only these take all of ScreenProps. Add a new screen here.
const screens = new Set([
  'Accounts', 'Activity', 'Budgets', 'CardAnalytics', 'Cards', 'Holdings', 'Overview', 'People', 'Plans', 'Projects',
  'Reports', 'Subscriptions',
])
const nativeControls = new Set(['button', 'input', 'select', 'textarea'])
const sharedControls = /^(\w+Input|Select|TextArea|Tick)$/

const isDrawing = node => node?.type === 'JSXElement' || node?.type === 'JSXFragment' ||
  (node?.type === 'ConditionalExpression' && (isDrawing(node.consequent) || isDrawing(node.alternate))) ||
  (node?.type === 'LogicalExpression' && isDrawing(node.right))

const checks = {
  rules: {
    'no-empty-catch': {
      meta: {
        type: 'problem',
        schema: [],
        messages: { empty: 'Handle the failure, or document why it is safe to ignore.' },
      },
      create(context) {
        function check(block) {
          if (block?.type !== 'BlockStatement' || block.body.length || context.sourceCode.getCommentsInside(block).length) return
          context.report({ node: block, messageId: 'empty' })
        }
        return {
          CatchClause(node) { check(node.body) },
          CallExpression(node) {
            if (memberName(node.callee) !== 'catch') return
            const handler = node.arguments[0]
            if (handler?.type === 'ArrowFunctionExpression' || handler?.type === 'FunctionExpression') check(handler.body)
          },
        }
      },
    },
    'layer-imports': {
      meta: {
        type: 'problem',
        schema: [],
        messages: { layer: '{{layer}} must not import {{dependency}}.', ui: '{{problem}}.' },
      },
      create(context) {
        const [layer, ...inside] = relative(sourceDirectory, context.filename).split(sep)
        const forbidden = forbiddenLayers[layer]
        if (!forbidden && layer !== 'ui') return {}
        function check(node) {
          const name = sourceName(node)
          if (!name) return
          let destination
          if (name.startsWith('./') || name.startsWith('../')) destination = resolve(dirname(context.filename), name)
          else if (name.startsWith('/src/')) destination = resolve(sourceDirectory, name.slice('/src/'.length))
          else return
          const [dependency, ...target] = relative(sourceDirectory, destination).split(sep)
          if (forbidden?.includes(dependency)) context.report({ node, messageId: 'layer', data: { layer, dependency } })
          const problem = layer === 'ui' && dependency === 'ui' && uiProblem(inside, target)
          if (problem) context.report({ node, messageId: 'ui', data: { problem } })
        }
        return {
          ImportDeclaration(node) { check(node.source) },
          ExportNamedDeclaration(node) { check(node.source) },
          ExportAllDeclaration(node) { check(node.source) },
          ImportExpression(node) { check(node.source) },
          TSImportType(node) { check(node.source ?? node.argument?.literal) },
          TSExternalModuleReference(node) { check(node.expression) },
          CallExpression(node) {
            if (node.callee.type === 'Identifier' && node.callee.name === 'require') check(node.arguments[0])
          },
        }
      },
    },
    'form-field-names': {
      meta: {
        type: 'problem',
        schema: [],
        messages: { raw: 'Use the typed form field contract for this name, not an inline string.' },
      },
      create(context) {
        const formControls = new Set(['Amount', 'Amt', 'Picker', 'EntryWhen', 'IconPicker', 'TintPicker'])
        return {
          JSXAttribute(node) {
            if (node.name.type !== 'JSXIdentifier' || node.name.name !== 'name') return
            const tag = node.parent.name
            if (tag.type !== 'JSXIdentifier' || !(formControls.has(tag.name) || nativeControls.has(tag.name) || sharedControls.test(tag.name))) return
            const value = node.value?.type === 'JSXExpressionContainer' ? node.value.expression : node.value
            if (value?.type === 'Literal' || value?.type === 'TemplateLiteral' || value?.type === 'BinaryExpression') {
              context.report({ node, messageId: 'raw' })
            }
          },
        }
      },
    },
    'shared-controls': {
      meta: {
        type: 'problem',
        schema: [],
        messages: { native: 'Use {{shared}} from src/ui/shared/components, so that every {{name}} changes in one place.' },
      },
      create(context) {
        return {
          JSXOpeningElement(node) {
            const name = node.name.name
            if (!nativeControls.has(name)) return
            const type = node.attributes.find(attribute => attribute.name?.name === 'type')?.value?.value
            // Nobody sees a hidden field, and the one colour box is already a control of its own.
            if (name === 'input' && (type === 'hidden' || type === 'color')) return
            context.report({ node, messageId: 'native', data: { name, shared: name === 'button' ? 'Button' : 'the shared inputs' } })
          },
        }
      },
    },
    'named-props': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          type: "Only a screen named in this rule takes all of ScreenProps. Name what this uses, as in Pick<ScreenProps, 'ledger' | 'rev'>.",
          pass: 'Pass only the values that are used there, not the whole screen.',
        },
      },
      create(context) {
        const isScreen = node =>
          node?.type === 'FunctionDeclaration' && screens.has(node.id?.name) && node.params.length === 1 &&
          node.parent.type.startsWith('Export')
        return {
          'TSTypeReference[typeName.name="ScreenProps"]'(node) {
            const { parent } = node
            if (parent.type === 'TSIndexedAccessType' && parent.objectType === node) return
            if (parent.parent?.type === 'TSTypeReference' && parent.parent.typeName.name === 'Pick') return
            const parameter = parent.type === 'TSTypeAnnotation' && parent.parent,
              screen = parameter && parameter.parent
            if (!isScreen(screen) || screen.params[0] !== parameter) return context.report({ node, messageId: 'type' })
            if (parameter.type !== 'Identifier') {
              for (const part of parameter.properties ?? []) {
                if (part.type === 'RestElement') context.report({ node: part, messageId: 'pass' })
              }
              return
            }
            // A screen may read a value or take values out by name. Anything else hands all of them on.
            const props = context.sourceCode.getDeclaredVariables(screen).find(variable => variable.name === parameter.name)
            for (const { identifier } of props.references) {
              const use = identifier.parent
              if (use.type === 'MemberExpression' && use.object === identifier) continue
              if (
                use.type === 'VariableDeclarator' && use.id.type === 'ObjectPattern' &&
                use.id.properties.every(part => part.type !== 'RestElement')
              ) continue
              context.report({ node: identifier, messageId: 'pass' })
            }
          },
        }
      },
    },
    'no-inner-drawing': {
      meta: {
        type: 'problem',
        schema: [],
        messages: { inner: 'Make {{name}} a component of its own, outside the component that uses it.' },
      },
      create(context) {
        const open = []
        return {
          ':function'(node) {
            // Only a named function inside another one. A callback that draws the items of a list is fine.
            const name = node.id?.name ?? (node.parent.type === 'VariableDeclarator' ? node.parent.id.name : undefined)
            open.push({ name, draws: isDrawing(node.body) })
          },
          ReturnStatement(node) { if (open.length && isDrawing(node.argument)) open.at(-1).draws = true },
          ':function:exit'(node) {
            const { name, draws } = open.pop()
            if (name && draws && open.length) context.report({ node, messageId: 'inner', data: { name } })
          },
        }
      },
    },
  },
}

export default [
  {
    files: sourceFiles,
    languageOptions: {
      parser: typescript.parser,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    plugins: { '@typescript-eslint': typescript.plugin, spendfolio: checks },
    rules: {
      'spendfolio/no-empty-catch': 'error',
      'spendfolio/layer-imports': 'error',
      '@typescript-eslint/no-floating-promises': ['error', { ignoreVoid: false }],
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { attributes: false } }],
    },
  },
  {
    files: ['src/ui/**/*.tsx'],
    rules: { 'spendfolio/form-field-names': 'error' },
  },
  {
    // The shell puts the props together and hands them to the screen.
    files: ['src/ui/{features,shared}/**/*.{ts,tsx}'],
    rules: { 'spendfolio/named-props': 'error' },
  },
  {
    files: ['src/ui/**/*.tsx'],
    ignores: ['src/ui/shared/components/{button,inputs}.tsx'],
    rules: { 'spendfolio/shared-controls': 'error' },
  },
  {
    files: ['src/ui/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      'react-hooks/static-components': 'error',
      'spendfolio/no-inner-drawing': 'error',
      'max-lines-per-function': ['error', { max: 150, skipBlankLines: true, skipComments: true }],
    },
  },
]
