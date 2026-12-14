import { Routes } from '@angular/router';
import { permGuard } from '../../core/guards';
import { provideTranslations } from '../../core/i18n.service';
import { BN_UNIT } from './i18n.bn';

export const ROUTES: Routes = [
  {
    path: '',
    providers: [provideTranslations(BN_UNIT)],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'holders' },
      {
        path: 'holders', canActivate: [permGuard], data: { perm: 'UNIT.VIEW', module: 'UNIT' }, title: 'Unit holders',
        loadComponent: () => import('./holders.component').then(m => m.HoldersComponent)
      },
      {
        path: 'online-applications', canActivate: [permGuard], data: { perm: 'UNIT.VIEW', module: 'UNIT' }, title: 'Online applications',
        loadComponent: () => import('./online-apps.component').then(m => m.OnlineAppsComponent)
      },
      {
        path: 'accounts', canActivate: [permGuard], data: { perm: 'UNIT.VIEW', module: 'UNIT' }, title: 'Accounts registration',
        loadComponent: () => import('./accounts.component').then(m => m.AccountsComponent)
      },
      {
        path: 'transactions', canActivate: [permGuard], data: { perm: 'UNIT.VIEW', module: 'UNIT', types: ['TRANSFER', 'TRANSMISSION'] },
        title: 'Transfer & transmission',
        loadComponent: () => import('./unit-ops.component').then(m => m.UnitOpsComponent)
      },
      {
        path: 'opening', canActivate: [permGuard], data: { perm: 'UNIT.VIEW', module: 'UNIT', types: ['OPENING'] }, title: 'Opening balance',
        loadComponent: () => import('./unit-ops.component').then(m => m.UnitOpsComponent)
      },
      {
        path: 'cert-requests', canActivate: [permGuard], data: { perm: 'UNIT.VIEW', module: 'UNIT', types: ['SPLIT', 'MERGE', 'REISSUE'] },
        title: 'Certificate split / merge / re-issue',
        loadComponent: () => import('./unit-ops.component').then(m => m.UnitOpsComponent)
      },
      {
        path: 'unit-transactions', canActivate: [permGuard], data: { perm: 'UNIT.VIEW', module: 'UNIT' }, title: 'Unit transactions',
        loadComponent: () => import('./transactions.component').then(m => m.TransactionsComponent)
      },
      {
        path: 'prices', canActivate: [permGuard], data: { perm: 'UNIT.VIEW', module: 'UNIT' }, title: 'Unit prices',
        loadComponent: () => import('./prices.component').then(m => m.PricesComponent)
      },
      {
        path: 'dividends', canActivate: [permGuard], data: { perm: 'UNIT.DIVIDEND', module: 'UNIT' }, title: 'Unit dividends',
        loadComponent: () => import('./dividends.component').then(m => m.DividendsComponent)
      },
      {
        path: 'approvals', canActivate: [permGuard], data: { perm: 'WF.VIEW', module: 'UNIT' }, title: 'Approval inbox',
        loadComponent: () => import('./approvals.component').then(m => m.ApprovalsComponent)
      },
      {
        path: 'agents', canActivate: [permGuard], data: { perm: 'UNIT.AGENT.VIEW', module: 'UNIT' }, title: 'Agents & branches',
        loadComponent: () => import('./agents.component').then(m => m.AgentsComponent)
      },
      {
        path: 'commission', canActivate: [permGuard], data: { perm: 'UNIT.AGENT.VIEW', module: 'UNIT' }, title: 'Agent commission',
        loadComponent: () => import('./commission.component').then(m => m.CommissionComponent)
      },
      {
        path: 'sip', canActivate: [permGuard], data: { perm: 'UNIT.VIEW', module: 'UNIT' }, title: 'SIP',
        loadComponent: () => import('./sip.component').then(m => m.SipComponent)
      },
      {
        path: 'pay-files', canActivate: [permGuard], data: { perm: 'UNIT.VIEW', module: 'UNIT' }, title: 'Payment files',
        loadComponent: () => import('./pay-files.component').then(m => m.PayFilesComponent)
      },
      {
        path: 'tax-returns', canActivate: [permGuard], data: { perm: 'UNIT.VIEW', module: 'UNIT' }, title: 'Income tax returns',
        loadComponent: () => import('./tax-returns.component').then(m => m.TaxReturnsComponent)
      },
      {
        path: 'migration', canActivate: [permGuard], data: { perm: 'UNIT.MIGRATE', module: 'UNIT' }, title: 'Readiness & data migration',
        loadComponent: () => import('./migration.component').then(m => m.MigrationComponent)
      },
      {
        path: 'purchase', canActivate: [permGuard], data: { perm: 'UNIT.VIEW', module: 'UNIT' }, title: 'Unit purchase',
        loadComponent: () => import('./purchase.component').then(m => m.PurchaseComponent)
      },
      {
        path: 'repurchase', canActivate: [permGuard], data: { perm: 'UNIT.VIEW', module: 'UNIT' }, title: 'Unit repurchase',
        loadComponent: () => import('./repurchase.component').then(m => m.RepurchaseComponent)
      },
      {
        path: 'withdraw', canActivate: [permGuard], data: { perm: 'UNIT.VIEW', module: 'UNIT' }, title: 'Wallet withdrawal',
        loadComponent: () => import('./withdraw.component').then(m => m.WithdrawComponent)
      },
      {
        path: 'certificates', canActivate: [permGuard], data: { perm: 'UNIT.VIEW', module: 'UNIT' }, title: 'Unit certificates',
        loadComponent: () => import('./certificates.component').then(m => m.CertificatesComponent)
      },
      {
        path: 'liens', canActivate: [permGuard], data: { perm: 'UNIT.VIEW', module: 'UNIT' }, title: 'Liens',
        loadComponent: () => import('./cert-liens.component').then(m => m.CertLiensComponent)
      }
    ]
  }
];
