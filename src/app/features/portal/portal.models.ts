export interface PortalCert { certId: number; certNo: string; units: number; issueDate: string; status: string; received: 'Y' | 'N' }

export interface PortalAccount {
  accountId: number;
  regNo: string;
  fundId: number;
  fundName: string;
  fundNameBn?: string;
  openDate: string;
  status: string;
  dividendOption: string;
  role: 'MAIN' | 'JOINT';
  units: number;
  lienUnits: number;
  costAmount: number;
  repurchaseRate: number | null;
  saleRate: number | null;
  marketValue: number;
  wallet: number;
  priceDate: string;
  certificates: PortalCert[];
}

export interface PortalHolder {
  holderId: number;
  holderCode: string;
  holderType: string;
  fullName: string;
  fullNameBn?: string;
  fatherName?: string;
  motherName?: string;
  dob?: string;
  mobile?: string;
  email?: string;
  occupation?: string;
  presentAddress?: string;
  permanentAddress?: string;
  boId?: string;
  tin?: string;
  bankName?: string;
  bankBranch?: string;
  bankAccountNo?: string;
  routingNo?: string;
  kycStatus?: string;
  status: string;
}

export interface PortalMe {
  holder: PortalHolder;
  accounts: PortalAccount[];
  openRequests: number;
  changePending: 'Y' | 'N';
}

/** PORTAL.SUMMARY: the investor's money and value in all his accounts */
export interface PortalSummaryTotals {
  units: number; marketValue: number; cost: number; unrealized: number; moneyIn: number; paidOut: number; dividends: number;
  tax: number; cashBalance: number; netInvested: number; netGain: number; returnPct: number | null; accounts: number; funds: number;
}
export interface PortalSummary {
  asOf: string;
  holder: { holderId: number; holderCode: string; name: string; tin?: string; mobile?: string };
  totals: PortalSummaryTotals;
  accounts: (Omit<PortalSummaryTotals, 'accounts' | 'funds' | 'netInvested'> & {
    accountId: number; regNo: string; fundId: number; fundCode: string; fundName: string; role: string; status: string;
    openDate: string; price: number | null;
  })[];
  allocation: { fundCode: string; fundName: string; units: number; value: number }[];
  history: { date: string; value: number; netInvested: number }[];
}
