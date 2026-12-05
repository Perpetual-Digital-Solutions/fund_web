import { Routes } from '@angular/router';
import { authGuard, orgGuard, subscriptionGuard, superGuard } from './core/guards';
import {
  ChangePasswordComponent, ForbiddenComponent, ForgotPasswordComponent, LoginComponent, NotFoundComponent, RegisterComponent
} from './features/auth/login.component';
import { ShellComponent } from './layout/shell.component';

/**
 * Paths match the routes stored in FS_MENU (database seed). Each business area is lazy-loaded.
 */
export const routes: Routes = [
  { path: 'login', component: LoginComponent, title: 'Sign in · QuickTrade' },
  { path: 'register', component: RegisterComponent, title: 'Free trial · QuickTrade' },
  { path: 'forgot-password', component: ForgotPasswordComponent, title: 'Reset password · QuickTrade' },
  {
    path: '',
    component: ShellComponent,
    canActivate: [authGuard],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
      { path: 'change-password', component: ChangePasswordComponent, title: 'Change password' },
      { path: 'profile', loadComponent: () => import('./features/auth/profile.component').then(m => m.ProfileComponent), title: 'My profile' },
      { path: 'forbidden', component: ForbiddenComponent },
      {
        path: '',
        canActivate: [orgGuard],
        canActivateChild: [subscriptionGuard],
        children: [
          { path: 'dashboard', loadComponent: () => import('./features/dashboard/dashboard.component').then(m => m.DashboardComponent), title: 'Dashboard' },
          { path: 'trading', loadChildren: () => import('./features/trading/trading.routes').then(m => m.ROUTES) },
          { path: 'fi', loadChildren: () => import('./features/fi/fi.routes').then(m => m.ROUTES) },
          { path: 'nav', loadChildren: () => import('./features/nav/nav.routes').then(m => m.ROUTES) },
          { path: 'unit', loadChildren: () => import('./features/unit/unit.routes').then(m => m.ROUTES) },
          { path: 'gl', loadChildren: () => import('./features/gl/gl.routes').then(m => m.ROUTES) },
          { path: 'market', loadChildren: () => import('./features/market/market.routes').then(m => m.ROUTES) },
          { path: 'reports', loadChildren: () => import('./features/reports/reports.routes').then(m => m.ROUTES) },
          { path: 'setup', loadChildren: () => import('./features/setup/setup.routes').then(m => m.ROUTES) },
          { path: 'admin', loadChildren: () => import('./features/admin/admin.routes').then(m => m.ROUTES) }
        ]
      },
      { path: 'super', canActivate: [superGuard], loadChildren: () => import('./features/super/super.routes').then(m => m.ROUTES) }
    ]
  },
  { path: '**', component: NotFoundComponent }
];
