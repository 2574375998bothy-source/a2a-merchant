import { freshNegotiationSkill, negotiationSkill } from '../agent-skills/index.ts'

export function agentCard(baseUrl: string) {
  return {
    name: 'A2A Merchant', version: '0.1.0',
    description: 'Negotiate and confirm a merchant quote. Use returnImmediately=true and poll for approval.',
    supportedInterfaces: [{ url: baseUrl + '/a2a', protocolBinding: 'HTTP+JSON', protocolVersion: '1.0' }],
    capabilities: {},
    securitySchemes: { buyer: { httpAuthSecurityScheme: { scheme: 'Bearer' } } },
    securityRequirements: [{ schemes: { buyer: { list: [] } } }],
    defaultInputModes: ['application/json'], defaultOutputModes: ['application/json'],
    skills: [negotiationSkill],
  }
}

export function freshCard(baseUrl: string) {
  return {
    ...agentCard(baseUrl),
    name: 'FreshLink Food Supply',
    description: 'Negotiate next-day cold-chain delivery and shelf-life terms for an existing MCP quotation.',
    skills: [freshNegotiationSkill],
  }
}
