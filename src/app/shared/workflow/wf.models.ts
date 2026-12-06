/** Approval steps, request tracking and documents (fs_wf package: WF.* and DOC.* actions). */

export type WfStatus = 'PENDING' | 'SENT_BACK' | 'APPROVED' | 'DECLINED' | 'CANCELLED' | 'COMPLETED';
export type DocEntity = 'HOLDER' | 'ACCOUNT' | 'REQUEST' | 'CERTIFICATE' | 'AGENT' | 'BRANCH' | 'NOMINEE' | 'LIEN' | 'TXN';

/** one step of a flow (WF.FLOW_LIST / WF.FLOW_SAVE) */
export interface WfFlowStage {
  stageNo?: number;
  stageCode: string;
  stageName: string;
  stageNameBn: string | null;
  permCode: string;
  approveLabel: string | null;
  declineLabel: string | null;
  canSendBack: 'Y' | 'N';
  canDecline: 'Y' | 'N';
  distinctUser: 'Y' | 'N';
  needDocs: string | null;
}

export interface WfFlow {
  flowCode: string;
  flowName: string;
  flowNameBn: string | null;
  entryPerm: string | null;
  customised: 'Y' | 'N';
  makerChecker: 'Y' | 'N';
  updatedAt: string | null;
  stages: WfFlowStage[];
}

/** WF.INBOX / WF.REQUEST_LIST row */
export interface WfRequestRow {
  requestId: number;
  requestNo: string;
  flowCode: string;
  flowName: string;
  flowNameBn: string | null;
  title: string | null;
  fundCode: string | null;
  regNo: string | null;
  holderName: string | null;
  amount: number | null;
  units: number | null;
  source: string;
  status: WfStatus;
  stageName: string | null;
  stageNameBn: string | null;
  revisionNo: number;
  makerName: string | null;
  madeAt: string;
  lastAt: string;
  closedAt?: string | null;
  canAct?: 'Y' | 'N';
}

export interface WfReqStage {
  stageNo: number;
  stageCode: string;
  stageName: string;
  stageNameBn: string | null;
  state: 'WAITING' | 'CURRENT' | 'DONE';
  decision: 'APPROVED' | 'DECLINED' | null;
  actedBy: string | null;
  actedAt: string | null;
  remarks: string | null;
}

export interface WfEvent {
  eventId: number;
  eventAt: string;
  eventType: string;
  stageName: string | null;
  title: string | null;
  remarks: string | null;
  userName: string | null;
  revisionNo: number | null;
  holderVisible: 'Y' | 'N';
}

/** WF.REQUEST_GET */
export interface WfRequest extends WfRequestRow {
  refType: string | null;
  refId: number | null;
  fundId: number | null;
  accountId: number | null;
  stageNo: number;
  approveLabel: string | null;
  declineLabel: string | null;
  canSendBack: 'Y' | 'N';
  canDecline: 'Y' | 'N';
  needDocs: string | null;
  canAct: 'Y' | 'N';
  canResubmit: 'Y' | 'N';
  canCancel: 'Y' | 'N';
  data: unknown;
  stages: WfReqStage[];
  events: WfEvent[];
}

export interface DocType {
  docType: string;
  docName: string;
  docNameBn: string | null;
  entityTypes: string | null;
}

export interface DocRow {
  docId: number;
  entityType: DocEntity;
  entityId: number;
  docType: string;
  docName: string;
  docNameBn: string | null;
  fileId: number;
  fileName: string;
  contentType: string | null;
  sizeBytes: number | null;
  title: string | null;
  remarks: string | null;
  requestId: number | null;
  requestNo: string | null;
  status: 'A' | 'D';
  uploadedBy: string | null;
  uploadedAt: string;
  removedBy: string | null;
  removedAt: string | null;
  removeReason: string | null;
}

export const WF_STATUS_OPTIONS = [
  { value: 'PENDING', label: 'Waiting for approval' },
  { value: 'SENT_BACK', label: 'Sent back' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'DECLINED', label: 'Declined' },
  { value: 'CANCELLED', label: 'Cancelled' }
];

/** "Waiting for Audit", "Sent back to the maker" ... in English; translate with I18nService.t(text, params) */
export function wfStatusText(r: { status: WfStatus; stageName: string | null }, stage: string | null): { text: string; params?: Record<string, string> } {
  switch (r.status) {
    case 'PENDING': return { text: 'Waiting for {stage}', params: { stage: stage ?? r.stageName ?? '' } };
    case 'SENT_BACK': return { text: 'Sent back to the maker for correction' };
    case 'APPROVED': return { text: 'Approved' };
    case 'COMPLETED': return { text: 'Completed' };
    case 'DECLINED': return { text: 'Declined' };
    case 'CANCELLED': return { text: 'Cancelled' };
    default: return { text: r.status };
  }
}
