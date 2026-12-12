export type Demand = { quantity: number; budget: number; maxDays: number };
export type Path = 'standard' | 'delegated';

export type Plan = {
  status: 'unavailable' | 'needs_revision' | 'awaiting_approval' | 'escalation_suggested' | 'awaiting_confirmation';
  reason: string;
  offer?: { total: number; days: number };
  internal: {
    listTotal: number;
    discountPercent: number;
    rationale: string;
    modelCalls: number;
    tokens: number;
  };
};

export function catalog(stock: number) {
  return {
    name: '模拟商品',
    stock,
    options: [
      { days: 1, unitPrice: 110 },
      { days: 3, unitPrice: 100 },
      { days: 5, unitPrice: 95 },
    ],
  };
}

// Compare whole-yuan amounts before rounding the percentage for display.
function authority(listTotal: number, total: number): keyof typeof rationale {
  const reduction = (listTotal - total) * 100;
  if (reduction === 0) return 'list';
  if (reduction <= listTotal * 5) return 'automatic';
  if (reduction <= listTotal * 15) return 'manual';
  return 'blocked';
}

const rationale = {
  list: '按目录价满足预算，选用其中最快的交付方式。',
  automatic: '目录价超出预算，选用降幅不超过 5% 的最快方案。',
  manual: '常规报价均超预算，选用降幅在 5% 以上且不超过 15% 的最快方案，需人工审批。',
  blocked: '期限内各方案所需降幅均超过 15%，建议调整需求。',
};

export function plan(demand: Demand, path: Path, stock: number): Plan {
  const { quantity, budget, maxDays } = demand;
  const usage = { modelCalls: 0, tokens: 0 };
  if (quantity > stock) {
    return {
      status: 'unavailable',
      reason: stock ? `目前仅剩 ${stock} 件，可调低数量后重新询价。` : '商品暂时缺货，请在补货后重新询价。',
      internal: { ...usage, listTotal: 0, discountPercent: 0, rationale: '库存不足，未生成报价。' },
    };
  }

  const candidates = catalog(stock).options.map(({ days, unitPrice }) => {
    const listTotal = quantity * unitPrice;
    const total = Math.min(budget, listTotal);
    return { days, unitPrice, listTotal, total, level: authority(listTotal, total) };
  });
  const eligible = candidates.filter(option => option.days <= maxDays);
  // Options are ordered by speed. Prefer less intervention before faster delivery.
  const choice = eligible.find(option => option.level === 'list')
    ?? eligible.find(option => option.level === 'automatic')
    ?? eligible.find(option => option.level === 'manual');

  if (!choice) {
    const later = candidates.find(option => option.days > maxDays && option.level !== 'blocked');
    // The published one-day option always meets the validated minimum deadline.
    const cheapest = eligible.reduce((a, b) => a.unitPrice <= b.unitPrice ? a : b);
    const affordable = Math.floor(budget / cheapest.unitPrice);
    let reason = `当前条件下无法报价，可将总预算提高至目录价 ¥${cheapest.listTotal} 后重新询价。`;
    if (later) {
      reason = `当前期限内无法报价，可将交付期限放宽至 ${later.days} 天后重新询价。`;
    } else if (affordable > 0) {
      reason = `当前预算按目录价可购买 ${affordable} 件，可调整数量或预算后重新询价。`;
    }
    return {
      status: 'needs_revision',
      reason,
      internal: {
        ...usage, listTotal: cheapest.listTotal, discountPercent: 0,
        rationale: rationale.blocked,
      },
    };
  }

  const { total, days, listTotal, level } = choice;
  const internal = {
    ...usage,
    listTotal,
    discountPercent: Math.round((listTotal - total) * 10000 / listTotal) / 100,
    rationale: rationale[level],
  };
  if (level === 'manual') {
    if (path === 'standard') {
      return { status: 'escalation_suggested', reason: '标准报价超出预算，可委派商家协商。', internal };
    }
    return { status: 'awaiting_approval', reason: '商家正在审核特殊报价。', internal, offer: { total, days } };
  }
  return {
    status: 'awaiting_confirmation',
    reason: '报价可供确认，提交时将重新核验库存。',
    internal,
    offer: { total, days },
  };
}
