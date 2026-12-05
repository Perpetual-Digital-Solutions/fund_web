import { Routes } from '@angular/router';
import { permGuard } from '../../core/guards';
import { provideTranslations } from '../../core/i18n.service';
import { BN_NAV } from './i18n.bn';

export const ROUTES: Routes = [
  {
    path: '',
    providers: [provideTranslations(BN_NAV)],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'runs' },
      {
        path: 'runs', canActivate: [permGuard], data: { perm: 'NAV.VIEW', module: 'NAV' }, title: 'NAV calculation',
        loadComponent: () => import('./nav-runs.component').then(m => m.NavRunsComponent)
      },
      {
        path: 'runs/:id', canActivate: [permGuard], data: { perm: 'NAV.VIEW', module: 'NAV' }, title: 'NAV statement',
        loadComponent: () => import('./nav-statement.component').then(m => m.NavStatementComponent)
      },
      {
        path: 'manual', canActivate: [permGuard], data: { perm: 'NAV.RUN', module: 'NAV' }, title: 'Manual values',
        loadComponent: () => import('./nav-manual.component').then(m => m.NavManualComponent)
      },
      {
        path: 'fees', canActivate: [permGuard], data: { perm: 'NAV.VIEW', module: 'NAV' }, title: 'Fees',
        loadComponent: () => import('./nav-fees.component').then(m => m.NavFeesComponent)
      },
      {
        path: 'fee-payments', canActivate: [permGuard], data: { perm: 'FEE.PAY', module: 'NAV' }, title: 'Fee payments',
        loadComponent: () => import('./fee-payments.component').then(m => m.FeePaymentsComponent)
      },
      {
        path: 'templates', canActivate: [permGuard], data: { perm: 'NAV.SETUP', module: 'NAV' }, title: 'NAV templates',
        loadComponent: () => import('./nav-templates.component').then(m => m.NavTemplatesComponent)
      }
    ]
  }
];
