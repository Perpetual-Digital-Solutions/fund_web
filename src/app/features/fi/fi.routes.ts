import { Routes } from '@angular/router';
import { permGuard } from '../../core/guards';
import { provideTranslations } from '../../core/i18n.service';
import { BN_FI } from './i18n.bn';

export const ROUTES: Routes = [
  {
    path: '',
    providers: [provideTranslations(BN_FI)],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'deposits' },
      {
        path: 'deposits', canActivate: [permGuard], data: { perm: 'FI.VIEW', module: 'FI' }, title: 'FDR, SND & bonds',
        loadComponent: () => import('./deposits.component').then(m => m.DepositsComponent)
      },
      {
        path: 'accruals', canActivate: [permGuard], data: { perm: 'FI.VIEW', module: 'FI' }, title: 'Profit accrual',
        loadComponent: () => import('./accruals.component').then(m => m.AccrualsComponent)
      }
    ]
  }
];
