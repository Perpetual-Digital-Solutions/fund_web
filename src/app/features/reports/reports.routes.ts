import { Routes } from '@angular/router';
import { permGuard } from '../../core/guards';
import { provideTranslations } from '../../core/i18n.service';
import { BN_REPORTS } from './i18n.bn';

export const ROUTES: Routes = [
  {
    path: '',
    providers: [provideTranslations(BN_REPORTS)],
    children: [
      {
        path: '', canActivate: [permGuard], data: { perm: 'REPORT.VIEW' }, title: 'Reports',
        loadComponent: () => import('./reports.component').then(m => m.ReportsComponent)
      }
    ]
  }
];
