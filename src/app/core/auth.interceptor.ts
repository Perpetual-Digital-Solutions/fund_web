import { HttpErrorResponse, HttpInterceptorFn, HttpRequest } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, from, switchMap, throwError } from 'rxjs';
import { AuthService } from './auth.service';
import { I18nService } from './i18n.service';

const ANON = ['/auth/login', '/auth/refresh', '/auth/register', '/auth/forgot-password', '/auth/reset-password', '/auth/plans'];

/** Adds the bearer token and language; on 401 refreshes the token once and repeats the request. */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const i18n = inject(I18nService);
  const isAnon = ANON.some(p => req.url.includes(p));

  const withToken = (r: HttpRequest<unknown>) => {
    const headers: Record<string, string> = { 'X-Lang': i18n.lang() };
    const token = auth.accessToken;
    if (token && !isAnon) headers['Authorization'] = `Bearer ${token}`;
    return r.clone({ setHeaders: headers });
  };

  const send = () => next(withToken(req));

  // refresh ahead of expiry so long screens do not fail mid-way
  const start = !isAnon && auth.tokenExpiresSoon()
    ? from(auth.refresh()).pipe(switchMap(() => send()))
    : send();

  return start.pipe(
    catchError((err: unknown) => {
      if (err instanceof HttpErrorResponse && err.status === 401 && !isAnon) {
        return from(auth.refresh()).pipe(
          switchMap(ok => {
            if (ok) return send();
            auth.clear();
            if (!location.pathname.startsWith('/login')) location.assign('/login?expired=1');
            return throwError(() => err);
          })
        );
      }
      return throwError(() => err);
    })
  );
};
