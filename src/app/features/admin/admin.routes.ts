import { Routes } from '@angular/router';
import { permGuard } from '../../core/guards';
import { provideTranslations } from '../../core/i18n.service';
import { BN_ADMIN } from './i18n.bn';

export const ROUTES: Routes = [
  {
    path: '',
    providers: [provideTranslations(BN_ADMIN)],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'users' },
      {
        path: 'users', canActivate: [permGuard], data: { perm: 'ADMIN.USERS' }, title: 'Users',
        loadComponent: () => import('./users.component').then(m => m.UsersComponent)
      },
      {
        path: 'roles', canActivate: [permGuard], data: { perm: 'ADMIN.ROLES' }, title: 'Roles',
        loadComponent: () => import('./roles.component').then(m => m.RolesComponent)
      },
      {
        path: 'organisation', canActivate: [permGuard], data: { perm: 'ADMIN.ORG' }, title: 'Organisation',
        loadComponent: () => import('./organisation.component').then(m => m.OrganisationComponent)
      },
      {
        path: 'settings', canActivate: [permGuard], data: { perm: 'ADMIN.ORG' }, title: 'Settings',
        loadComponent: () => import('./settings.component').then(m => m.SettingsComponent)
      },
      {
        path: 'approval-steps', canActivate: [permGuard], data: { perm: 'WF.CONFIG' }, title: 'Approval steps',
        loadComponent: () => import('./approval-steps.component').then(m => m.ApprovalStepsComponent)
      },
      {
        path: 'audit', canActivate: [permGuard], data: { perm: 'ADMIN.AUDIT' }, title: 'Audit trail',
        loadComponent: () => import('./audit.component').then(m => m.AuditComponent)
      },
      {
        // open to every signed-in user: expired organisations and plan-gated modules are redirected here
        path: 'subscription', title: 'Subscription',
        loadComponent: () => import('./subscription.component').then(m => m.SubscriptionComponent)
      }
    ]
  }
];
