import type { Demand, Path, Plan } from '../../contracts.ts'
import { assess } from '../../execution/capability-engine/index.ts'
import { proposeTerms } from '../../execution/merchant-agent/index.ts'
import type { ServiceOption } from '../../resource/open-resources/index.ts'

export function plan(demand: Demand, path: Path, stock: number, options?: readonly ServiceOption[]): Plan {
  const assessment = assess(demand, stock, options)
  return path === 'delegated' ? proposeTerms(assessment) : assessment.standard
}
