import { Routes } from '@angular/router';
import { permGuard } from '../../core/guards';
import { provideTranslations } from '../../core/i18n.service';
import { BN_GL } from './i18n.bn';

export const ROUTES: Routes = [
  {
    path: '',
    providers: [provideTranslations(BN_GL)],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'journals' },
      {
        path: 'journals', canActivate: [permGuard], data: { perm: 'GL.VIEW', module: 'GL' }, title: 'Vouchers',
        loadComponent: () => import('./journals.component').then(m => m.JournalsComponent)
      },
      {
        path: 'mapping', canActivate: [permGuard], data: { perm: 'SETUP.GL.EDIT', module: 'GL' }, title: 'GL codes & mapping',
        loadComponent: () => import('./mapping.component').then(m => m.GlMappingComponent)
      },
      {
        path: 'settings', canActivate: [permGuard], data: { perm: 'SETUP.GL.EDIT', module: 'GL' }, title: 'Accounts integration',
        loadComponent: () => import('./settings.component').then(m => m.GlSettingsComponent)
      }
    ]
  }
];
