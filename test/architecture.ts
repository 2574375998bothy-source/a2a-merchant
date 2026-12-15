import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { posix } from 'node:path'
import test from 'node:test'
import ts from 'typescript'

// Production edges, including type imports. Module tests may exercise other public APIs.
const dependencies: Record<string, string[]> = {
  'access/agent-gateway': [
    'discovery/system-card', 'discovery/agent-skills',
    'coordination/task-manager', 'security-governance/authn-authz'
  ],
  'discovery/system-card': ['discovery/agent-skills'],
  'discovery/agent-skills': [],
  'coordination/session-room': ['resource/memory-logs', 'security-governance/authn-authz'],
  'coordination/shared-context': [
    'security-governance/policy-enforcement', 'security-governance/privacy-protection',
    'security-governance/response-validation'
  ],
  'coordination/task-manager': [
    'coordination/session-room', 'coordination/shared-context',
    'execution/capability-engine', 'execution/merchant-agent', 'execution/human-approver',
    'resource/open-resources', 'resource/protected-business-resources', 'resource/memory-logs',
    'security-governance/authn-authz', 'security-governance/policy-enforcement', 'security-governance/audit'
  ],
  'execution/capability-engine': ['resource/open-resources'],
  'execution/merchant-agent': ['execution/capability-engine'],
  'execution/human-approver': [],
  'resource/open-resources': [],
  'resource/protected-business-resources': [],
  'resource/memory-logs': [],
  'security-governance/authn-authz': [],
  'security-governance/policy-enforcement': [],
  'security-governance/privacy-protection': [],
  'security-governance/audit': [],
  'security-governance/response-validation': []
}

const files = readdirSync('src', { recursive: true, encoding: 'utf8' })
  .filter(file => file.endsWith('.ts'))
  .map(file => file.replaceAll('\\', '/'))

test('each architecture module has a public entry and directly runnable tests', () => {
  for (const name of Object.keys(dependencies)) {
    assert.ok(files.includes(name + '/index.ts'), name + ' needs index.ts')
    assert.ok(files.some(file => posix.dirname(file) === name && file.endsWith('.test.ts')),
      name + ' needs a module test')
  }
})

test('candidate evaluation is independent of product pricing, storage and task coordination', () => {
  const source = readFileSync('src/execution/capability-engine/evaluation.ts', 'utf8')
  for (const { fileName } of ts.preProcessFile(source, true, true).importedFiles) {
    assert.ok(['node:crypto', '../../contracts.ts'].includes(fileName), 'Evaluation depends on ' + fileName)
  }
})

test('the local merchant selector only imports local modules and contract types', () => {
  for (const file of files.filter(path => path.startsWith('execution/merchant-agent/') && !path.endsWith('.test.ts'))) {
    const source = readFileSync('src/' + file, 'utf8')
    for (const { fileName } of ts.preProcessFile(source, true, true).importedFiles) {
      assert.ok(fileName.startsWith('.'), file + ' imports an external dependency ' + fileName)
    }
  }
})

test('the shared worker is independent of pricing and the history projection uses only contracts', () => {
  for (const [file, allowed] of [
    ['task-manager/worker.ts', '../../resource/memory-logs/index.ts'],
    ['shared-context/backhaul.ts', '../../contracts.ts']
  ]) {
    const source = readFileSync('src/coordination/' + file, 'utf8')
    for (const { fileName } of ts.preProcessFile(source, true, true).importedFiles) {
      assert.equal(fileName, allowed, file + ' depends on ' + fileName)
    }
  }
})

test('modules use declared dependencies through public entries, with no circular imports', () => {
  const edges = new Map<string, Set<string>>()
  for (const file of files) {
    const root = file === 'main.ts' || file === 'contracts.ts'
    const owner = file.split('/').slice(0, 2).join('/')
    if (!root) assert.ok(Object.hasOwn(dependencies, owner), 'Unregistered module in ' + file)
    const code = readFileSync('src/' + file, 'utf8')
    for (const { fileName } of ts.preProcessFile(code, true, true).importedFiles) {
      const label = file + ' → ' + fileName
      if (fileName === 'node:sqlite') assert.ok(file === 'main.ts' || owner.startsWith('resource/'), label)
      if (!fileName.startsWith('.')) continue
      const target = posix.join(posix.dirname(file), fileName)
      if (target === 'contracts.ts' || (!root && target.startsWith(owner + '/'))) continue
      const other = posix.dirname(target)
      assert.ok(Object.hasOwn(dependencies, other) && posix.basename(target) === 'index.ts', label)
      if (file === 'main.ts' || file.endsWith('.test.ts')) continue
      assert.ok(dependencies[owner]?.includes(other), 'Undeclared dependency ' + label)
      if (!edges.has(owner)) edges.set(owner, new Set())
      edges.get(owner)!.add(other)
    }
  }

  const visited = new Set<string>()
  function visit(name: string, path: string[]) {
    assert.ok(!path.includes(name), [...path, name].join(' → '))
    if (visited.has(name)) return
    for (const next of edges.get(name) ?? []) visit(next, [...path, name])
    visited.add(name)
  }
  for (const name of edges.keys()) visit(name, [])
  // Protocol handlers must not bypass the task transaction or project their own
  // decision context or call Merchant Agent directly.
  for (const module of ['coordination/session-room', 'coordination/shared-context', 'execution/merchant-agent']) {
    const callers = [...edges].filter(([, deps]) => deps.has(module)).map(([name]) => name)
    assert.deepEqual(callers, ['coordination/task-manager'], module)
  }
})
