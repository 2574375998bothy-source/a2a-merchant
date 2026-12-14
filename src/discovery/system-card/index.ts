import { backhaulSkill, negotiationSkill } from '../agent-skills/index.ts'

export function agentCard(baseUrl: string) {
  return {
    name: 'A2A Merchant', version: '0.1.0',
    description: 'Negotiate and confirm a merchant quote. Use returnImmediately=true and poll during planning or approval. ' +
      'Use MCP list_rooms to find sessions and close_room to close one and cancel its unfinished tasks.',
    supportedInterfaces: [{ url: baseUrl + '/a2a', protocolBinding: 'HTTP+JSON', protocolVersion: '1.0' }],
    capabilities: {},
    securitySchemes: { buyer: { httpAuthSecurityScheme: { scheme: 'Bearer' } } },
    securityRequirements: [{ schemes: { buyer: { list: [] } } }],
    defaultInputModes: ['application/json'], defaultOutputModes: ['application/json'],
    skills: [negotiationSkill],
  }
}

export function backhaulCard(baseUrl: string) {
  return {
    ...agentCard(baseUrl), name: 'Yakima apple backhaul · historical simulation',
    description: backhaulSkill.description, skills: [backhaulSkill]
  }
}
