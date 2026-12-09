import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';

/** Signed in (loads the profile after a reload). Forces a password change when the account requires it. */
export const authGuard: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (!auth.isLoggedIn()) return router.createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
  if (!auth.profile()) {
    const p = await auth.loadProfile();
    if (!p) return router.createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
  }
  if (auth.user()?.mustChangePwd === 'Y' && !state.url.startsWith('/change-password')) {
    return router.createUrlTree(['/change-password']);
  }
  return true;
};

/** Organisation workspace (not the platform console). */
export const orgGuard: CanActivateFn = (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (auth.isSuper()) return router.createUrlTree(['/super/dashboard']);
  // a unit holder only has the investor portal
  if (auth.isHolder() && !state.url.startsWith('/portal')) return router.createUrlTree(['/portal']);
  return true;
};

/** Platform console. */
export const superGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  return auth.isSuper() ? true : router.createUrlTree(['/dashboard']);
};

/** Route data: { perm: 'TRADE.VIEW' } or { perm: ['A', 'B'] }, optional { module: 'TRADING' } */
export const permGuard: CanActivateFn = route => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const perm = route.data?.['perm'] as string | string[] | undefined;
  const module = route.data?.['module'] as string | undefined;
  if (module && !auth.hasModule(module)) return router.createUrlTree(['/admin/subscription'], { queryParams: { module } });
  if (perm && !auth.hasPerm(perm)) return router.createUrlTree(['/forbidden']);
  return true;
};

/** Expired subscriptions can only reach the subscription page and their profile. */
export const subscriptionGuard: CanActivateFn = (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const org = auth.org();
  if (!org || auth.isSuper()) return true;
  const expired = org.status === 'EXPIRED' || org.status === 'SUSPENDED' || org.status === 'CANCELLED';
  if (expired && !state.url.startsWith('/admin/subscription') && !state.url.startsWith('/profile')) {
    return router.createUrlTree(['/admin/subscription']);
  }
  return true;
};
