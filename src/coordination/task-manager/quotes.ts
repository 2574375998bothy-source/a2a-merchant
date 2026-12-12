import type { Demand, Path, Plan } from '../../contracts.ts'
import { assess } from '../../execution/capability-engine/index.ts'
import { proposeTerms } from '../../execution/merchant-agent/index.ts'

export function plan(demand: Demand, path: Path, stock: number): Plan {
  const assessment = assess(demand, stock)
  return path === 'delegated' ? proposeTerms(assessment) : assessment.standard
}
