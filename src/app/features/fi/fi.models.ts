import { Option } from '../../core/models';

/** Row of FI.LIST (fs_fi.fi_list) */
export interface FiRow {
  fiId: number; fundId: number; fundCode: string; fiType: string; fiNo: string; bankName?: string | null;
  branchName?: string | null; principal: number; originalPrincipal: number; ratePct: number; dayBasis: number;
  startDate: string; maturityDate?: string | null; tdsRate: number; accrued: number; accruedUpto?: string | null;
  daysToMaturity?: number | null; status: string; autoRenew: string;
}

/** Movement inside FI.GET */
export interface FiMovement {
  movId: number; movDate: string; movType: string; amount: number; principalEffect: number; profitEffect: number;
  tds: number; excise: number; journalId?: number | null; remarks?: string | null;
}

/** FI.GET (fs_fi.fi_get) */
export interface FiDetail {
  fiId: number; fundId: number; fundCode: string; fiType: string; fiNo: string; bankId?: number | null; bankName?: string | null;
  issuerName?: string | null; branchName?: string | null; principal: number; currentPrincipal: number; ratePct: number;
  dayBasis: number; startDate: string; maturityDate?: string | null; tdsRate: number; exciseDuty: number; autoRenew: string;
  renewWithProfit: string; bankAccountId?: number | null; parentFiId?: number | null; accruedUpto?: string | null;
  status: string; closedOn?: string | null; remarks?: string | null; accrued: number; grossToDate: number; tdsToDate: number;
  movements: FiMovement[];
}

/** Payload of FI.SAVE (keys read by fs_fi.fi_save) */
export interface FiForm {
  fiId: number | null; fundId: number | null; fiType: string; fiNo: string; bankId: number | null; issuerName: string | null;
  branchName: string | null; principal: number | null; ratePct: number | null; dayBasis: number; startDate: string | null;
  maturityDate: string | null; tdsRate: number | null; exciseDuty: number | null; autoRenew: string; renewWithProfit: string;
  bankAccountId: number | null; parentFiId: number | null; remarks: string | null; postPlacement: string; isOpening: string;
}

/** Row of FI.ACCRUALS (fs_fi.accrual_list) */
export interface FiAccrualRow {
  date: string; balance: number; ratePct: number; gross: number; tds: number; net: number; journalId?: number | null;
}

/** Row of FI.MATURITY_ALERTS */
export interface FiAlert {
  fiId: number; fundCode: string; fiType: string; fiNo: string; bankName?: string | null; principal: number;
  maturityDate: string; daysLeft: number;
}

/** fi_type values allowed by fs_fi_deposit_ck1 */
export const FI_TYPES: Option<string>[] = [
  { value: 'FDR', label: 'FDR', hint: 'Fixed deposit receipt' },
  { value: 'MTDR', label: 'MTDR', hint: 'Mudaraba term deposit' },
  { value: 'SND', label: 'SND', hint: 'Short notice deposit' },
  { value: 'BOND', label: 'Bond', hint: 'Corporate / government bond' },
  { value: 'SUKUK', label: 'Sukuk' },
  { value: 'TBILL', label: 'T-bill', hint: 'Treasury bill' },
  { value: 'OTHER', label: 'Other' }
];

export const FI_STATUSES: Option<string>[] = [
  { value: 'ACTIVE', label: 'Active' },
  { value: 'MATURED', label: 'Matured' },
  { value: 'ENCASHED', label: 'Encashed' },
  { value: 'RENEWED', label: 'Renewed' }
];

export const DAY_BASES: Option<number>[] = [
  { value: 365, label: '365 days' },
  { value: 360, label: '360 days' },
  { value: 366, label: '366 days' }
];

/** movement types accepted by FI.MOVEMENT_SAVE */
export const MOVEMENT_TYPES: Option<string>[] = [
  { value: 'DEPOSIT', label: 'Deposit (add to balance)' },
  { value: 'WITHDRAWAL', label: 'Withdrawal' },
  { value: 'PROFIT_CREDIT', label: 'Profit credited by bank' }
];

export function fiTypeLabel(v: string | null | undefined): string {
  return FI_TYPES.find(t => t.value === v)?.label ?? v ?? '';
}
