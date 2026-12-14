import { Routes } from '@angular/router';
import { permGuard } from '../../core/guards';
import { provideTranslations } from '../../core/i18n.service';
import { BN_PORTAL } from './i18n.bn';

/** The investor portal: what a unit holder signed in with his own login sees. */
export const ROUTES: Routes = [
  {
    path: '',
    providers: [provideTranslations(BN_PORTAL)],
    children: [
      {
        path: '', pathMatch: 'full', canActivate: [permGuard], data: { perm: 'PORTAL.SELF' }, title: 'My portfolio',
        loadComponent: () => import('./portfolio.component').then(m => m.PortfolioComponent)
      },
      {
        path: 'statements', canActivate: [permGuard], data: { perm: 'PORTAL.SELF' }, title: 'My statements',
        loadComponent: () => import('./statements.component').then(m => m.StatementsComponent)
      },
      {
        path: 'requests', canActivate: [permGuard], data: { perm: 'PORTAL.SELF' }, title: 'My requests',
        loadComponent: () => import('./my-requests.component').then(m => m.MyRequestsComponent)
      },
      {
        path: 'profile', canActivate: [permGuard], data: { perm: 'PORTAL.SELF' }, title: 'My information',
        loadComponent: () => import('./my-info.component').then(m => m.MyInfoComponent)
      }
    ]
  }
];
