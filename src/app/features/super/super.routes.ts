import { Routes } from '@angular/router';
import { provideTranslations } from '../../core/i18n.service';
import { BN_SUPER } from './i18n.bn';

/**
 * Platform (super admin) console. Paths match FS_MENU routes '/super/...' (database seed).
 * superGuard is applied by the parent route in app.routes.ts.
 */
export const ROUTES: Routes = [
  {
    path: '',
    providers: [provideTranslations(BN_SUPER)],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
      { path: 'dashboard', title: 'Platform overview',
        loadComponent: () => import('./super-dashboard.component').then(m => m.SuperDashboardComponent) },
      { path: 'orgs', title: 'Organisations',
        loadComponent: () => import('./orgs.component').then(m => m.OrgsComponent) },
      { path: 'orgs/:id', title: 'Organisation',
        loadComponent: () => import('./org-detail.component').then(m => m.OrgDetailComponent) },
      { path: 'plans', title: 'Plans',
        loadComponent: () => import('./plans.component').then(m => m.PlansComponent) },
      { path: 'market', pathMatch: 'full', redirectTo: 'market/prices' },
      { path: 'market/prices', title: 'Prices & DSE fetch',
        loadComponent: () => import('./prices.component').then(m => m.PricesComponent) },
      { path: 'market/instruments', title: 'Instruments',
        loadComponent: () => import('./instruments.component').then(m => m.InstrumentsComponent) },
      { path: 'market/sectors', title: 'Sectors',
        loadComponent: () => import('./sectors.component').then(m => m.SectorsComponent) },
      { path: 'market/holidays', title: 'Exchange holidays',
        loadComponent: () => import('./holidays.component').then(m => m.HolidaysComponent) },
      { path: 'market/banks', title: 'Banks',
        loadComponent: () => import('./banks.component').then(m => m.BanksComponent) },
      { path: 'migration', title: 'Legacy migration',
        loadComponent: () => import('./migration.component').then(m => m.MigrationComponent) },
      { path: 'monitor', pathMatch: 'full', redirectTo: 'monitor/errors' },
      { path: 'monitor/errors', title: 'Errors',
        loadComponent: () => import('./monitor.components').then(m => m.ErrorsComponent) },
      { path: 'monitor/jobs', title: 'Background jobs',
        loadComponent: () => import('./monitor.components').then(m => m.JobsComponent) },
      { path: 'monitor/messages', title: 'Email & SMS',
        loadComponent: () => import('./monitor.components').then(m => m.MessagesComponent) },
      { path: 'monitor/audit', title: 'Audit trail',
        loadComponent: () => import('./monitor.components').then(m => m.AuditComponent) },
      { path: 'settings', title: 'System settings',
        loadComponent: () => import('./settings.component').then(m => m.SettingsComponent) },
      { path: 'users', title: 'Platform users',
        loadComponent: () => import('./users.component').then(m => m.SuperUsersComponent) }
    ]
  }
];
