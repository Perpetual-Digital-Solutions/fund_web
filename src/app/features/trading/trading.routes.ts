import { Routes } from '@angular/router';
import { permGuard } from '../../core/guards';
import { provideTranslations } from '../../core/i18n.service';
import { BN_TRADING } from './i18n.bn';

/** Trading area — paths match the database menu (/trading/...). */
export const ROUTES: Routes = [
  {
    path: '',
    providers: [provideTranslations(BN_TRADING)],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'portfolio' },
      {
        path: 'imports', canActivate: [permGuard], data: { perm: 'TRADE.IMPORT', module: 'TRADING' }, title: 'Trade files',
        loadComponent: () => import('./imports.component').then(m => m.ImportsComponent)
      },
      {
        path: 'imports/:id', canActivate: [permGuard], data: { perm: 'TRADE.VIEW', module: 'TRADING' }, title: 'Trade file',
        loadComponent: () => import('./import-detail.component').then(m => m.ImportDetailComponent)
      },
      {
        path: 'trades', canActivate: [permGuard], data: { perm: 'TRADE.VIEW', module: 'TRADING' }, title: 'Trades',
        loadComponent: () => import('./trades.component').then(m => m.TradesComponent)
      },
      {
        path: 'portfolio', canActivate: [permGuard], data: { perm: 'TRADE.VIEW', module: 'TRADING' }, title: 'Portfolio',
        loadComponent: () => import('./portfolio.component').then(m => m.PortfolioComponent)
      },
      {
        path: 'corporate-actions', canActivate: [permGuard], data: { perm: 'CA.VIEW', module: 'TRADING' }, title: 'Corporate actions',
        loadComponent: () => import('./corporate-actions.component').then(m => m.CorporateActionsComponent)
      },
      {
        path: 'settlements', canActivate: [permGuard], data: { perm: 'TRADE.VIEW', module: 'TRADING' }, title: 'Settlements',
        loadComponent: () => import('./settlements.component').then(m => m.SettlementsComponent)
      },
      {
        path: 'day-end', canActivate: [permGuard], data: { perm: 'DAYEND.RUN', module: 'TRADING' }, title: 'Day-end',
        loadComponent: () => import('./day-end.component').then(m => m.DayEndComponent)
      },
      {
        path: 'opening', canActivate: [permGuard], data: { perm: 'TRADE.MANUAL', module: 'TRADING' }, title: 'Opening positions',
        loadComponent: () => import('./opening.component').then(m => m.OpeningComponent)
      }
    ]
  }
];
