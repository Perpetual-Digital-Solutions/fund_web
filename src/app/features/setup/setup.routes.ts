import { Routes } from '@angular/router';
import { permGuard } from '../../core/guards';
import { provideTranslations } from '../../core/i18n.service';
import { BN_GL } from '../gl/i18n.bn';
import { BN_SETUP } from './i18n.bn';

export const ROUTES: Routes = [
  {
    path: '',
    providers: [provideTranslations(BN_SETUP)],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'funds' },
      {
        path: 'gl-mapping', canActivate: [permGuard], data: { perm: 'SETUP.GL.EDIT' }, title: 'GL codes & mapping',
        providers: [provideTranslations(BN_GL)],
        loadComponent: () => import('../gl/mapping.component').then(m => m.GlMappingComponent)
      },
      {
        path: 'checklist', canActivate: [permGuard], data: { perm: 'SETUP.FUND.VIEW' }, title: 'Setup checklist',
        loadComponent: () => import('./checklist.component').then(m => m.ChecklistComponent)
      },
      {
        path: 'funds', canActivate: [permGuard], data: { perm: 'SETUP.FUND.VIEW' }, title: 'Funds',
        loadComponent: () => import('./funds.component').then(m => m.FundsComponent)
      },
      {
        path: 'brokers', canActivate: [permGuard], data: { perm: 'SETUP.BROKER.VIEW' }, title: 'Brokers & accounts',
        loadComponent: () => import('./brokers.component').then(m => m.BrokersComponent)
      },
      {
        path: 'commission', canActivate: [permGuard], data: { perm: 'SETUP.BROKER.VIEW' }, title: 'Commission & charges',
        loadComponent: () => import('./commission.component').then(m => m.CommissionComponent)
      },
      {
        path: 'settlement-rules', canActivate: [permGuard], data: { perm: 'SETUP.BROKER.VIEW' }, title: 'Settlement rules',
        loadComponent: () => import('./settlement-rules.component').then(m => m.SettlementRulesComponent)
      },
      {
        path: 'bank-accounts', canActivate: [permGuard], data: { perm: 'SETUP.BANK.EDIT' }, title: 'Bank accounts',
        loadComponent: () => import('./bank-accounts.component').then(m => m.BankAccountsComponent)
      }
    ]
  }
];
