import { Routes } from '@angular/router';
import { permGuard } from '../../core/guards';
import { provideTranslations } from '../../core/i18n.service';
import { BN_MARKET } from './i18n.bn';

export const ROUTES: Routes = [
  {
    path: '',
    providers: [provideTranslations(BN_MARKET)],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'prices' },
      {
        path: 'prices', canActivate: [permGuard], data: { perm: 'MARKET.VIEW' }, title: 'Price board',
        loadComponent: () => import('./prices.component').then(m => m.PricesComponent)
      },
      {
        path: 'instruments', canActivate: [permGuard], data: { perm: 'MARKET.VIEW' }, title: 'Instruments',
        loadComponent: () => import('./instruments.component').then(m => m.InstrumentsComponent)
      },
      {
        path: 'holidays', canActivate: [permGuard], data: { perm: 'MARKET.VIEW' }, title: 'Holidays',
        loadComponent: () => import('./holidays.component').then(m => m.HolidaysComponent)
      }
    ]
  }
];
