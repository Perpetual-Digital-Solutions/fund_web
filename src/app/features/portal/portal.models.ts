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
